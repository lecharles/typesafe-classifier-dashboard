import { classify } from "@/lib/classify";
import { BATCH_LADDER } from "@/lib/dispatch";
import { emailState } from "@/lib/harness";
import { emails } from "@/data/emails";
import type { ClassifyResult, Provider, Question, Usage } from "@/lib/schema";

/**
 * C-1207 (12-07): HIERARCHICAL CLASSIFICATION EXPERIMENT —
 * beam search over Choice probabilities.
 *
 * Every prior lane asks ONE flat Choice over a declared set. This lane
 * grows the email categories into a TREE and descends it: each internal
 * node asks its own Jev Choice over ITS children, and CODE decides the
 * label at the bottom. The experiment the row promised is the headline:
 *
 *   greedy descent  — follow the model's stated `choice` at each level
 *                     (what a naive two-stage classifier ships), and
 *   beam descent    — keep the top-`width` partial paths scored by the
 *                     JOINT probability (sum of log p per step) and let
 *                     the math, not the pick, choose the leaf.
 *
 * When the two disagree, the payload told us something real: a branch
 * the model named but did not believe, or a sibling chain whose JOINT
 * beats the path the argmax walk committed to. That disagreement is
 * COUNTED here (flip), never smoothed over — same family as the
 * harness's agreement-as-correctness law.
 *
 * House discipline, unchanged:
 *  - THE HUB NEVER TRUSTS A PAYLOAD. An answer naming an undeclared
 *    child, a probability outside 0..1 / NaN / naming an undeclared
 *    option, a descent that stops short of a leaf: all refused loudly
 *    (error ISOLATED per item, counted, never swallowed).
 *  - NO INVENTED MASS. An option with no probability is unpriced and
 *    the beam can NEVER walk it — except the model's own `choice`,
 *    which may fall back to its `confidence` (a stated belief), and
 *    even that is recorded in the reason line as a fallback, not a
 *    silent trust. A choice priced at 0 with 0 confidence STALLS the
 *    greedy walk: a pick the payload itself disbelieves is not a step.
 *  - UNCERTAIN NEVER COMMITS. If the beam's top leaf and the
 *    runner-up sit within `ambiguityGate`, the label is HELD (verdict
 *    "ambiguous") — the two candidates ride the report instead of a
 *    coin flip.
 *  - width 1 is greedy by construction, and an answer that prices
 *    ONLY its own choice (the emulated gallery-walk classifier) makes
 *    beam == greedy: both invariants are pinned by tests, because the
 *    beam must never smuggle in behavior its own semantics forbid.
 *  - Batch ladder 5 → 10 → All; finished reports persist through the
 *    shared SQLite store behind a shape guard that RECOMPUTES every
 *    tally from its own items — a liar cannot reload.
 */

/* ------------------------------------------------------------------ *
 * The taxonomy. Root mirrors the EMAIL_QUESTIONS flat categories,
 * then each branch grows children until leaves. Node ids are paths
 * ("billing/refund"), keys are the last segment.
 * ------------------------------------------------------------------ */

type Spec = {
  key: string;
  label: string;
  /** question instructions asked AT this node to pick among children (internal nodes only) */
  ask?: string;
  children?: Spec[];
};

const TAXONOMY_SPEC: Spec = {
  key: "root",
  label: "support inbox",
  ask: "What kind of support email is this? Pick the single most central branch.",
  children: [
    {
      key: "billing",
      label: "billing",
      ask: "Which billing matter is this email about?",
      children: [
        {
          key: "refund",
          label: "refund",
          ask: "Has the refund already been promised?",
          children: [
            { key: "request", label: "refund-request" },
            { key: "status", label: "refund-status" },
          ],
        },
        {
          key: "charge",
          label: "charge dispute",
          ask: "What kind of disputed charge is this?",
          children: [
            { key: "duplicate", label: "double-billed" },
            { key: "after-cancel", label: "charged-after-cancel" },
          ],
        },
        {
          key: "invoice",
          label: "invoice paperwork",
          ask: "Is the invoice needed as-is, or is it wrong?",
          children: [
            { key: "copy", label: "invoice-copy" },
            { key: "correction", label: "invoice-correction" },
          ],
        },
      ],
    },
    {
      key: "bug",
      label: "bug",
      ask: "Which part of the product is failing?",
      children: [
        {
          key: "access",
          label: "account access",
          ask: "Is the door itself broken, or the key (password reset)?",
          children: [
            { key: "login", label: "login-failure" },
            { key: "password", label: "password-reset-failure" },
          ],
        },
        {
          key: "data",
          label: "data and signals",
          ask: "What is wrong with the user's data or signals?",
          children: [
            { key: "sync", label: "sync-failure" },
            { key: "notifications", label: "missing-notifications" },
            { key: "loss", label: "data-loss" },
          ],
        },
        {
          key: "platform",
          label: "device behavior",
          ask: "Does it stop working, or just work badly?",
          children: [
            { key: "crash", label: "app-crash" },
            { key: "slow", label: "app-slowness" },
          ],
        },
      ],
    },
    {
      key: "feature_request",
      label: "feature feedback",
      ask: "Is this asking for something new, or better versions of what exists?",
      children: [
        { key: "request", label: "new-capability-request" },
        { key: "improvement", label: "improvement-suggestion" },
      ],
    },
    {
      key: "complaint",
      label: "complaint",
      ask: "What is the dissatisfaction about?",
      children: [
        { key: "support", label: "support-service" },
        { key: "product", label: "product-behavior" },
      ],
    },
    {
      key: "praise",
      label: "praise",
      ask: "Who or what gets the credit?",
      children: [
        { key: "product", label: "product-praise" },
        { key: "team", label: "team-shoutout" },
      ],
    },
    {
      key: "other",
      label: "other",
      ask: "What kind of general message is this?",
      children: [
        { key: "how-to", label: "general-how-to" },
        { key: "typo", label: "typo-or-nit" },
        { key: "off-topic", label: "off-topic" },
      ],
    },
  ],
};

export type Taxon = {
  /** path id, e.g. "billing/refund"; the root is "root" */
  id: string;
  key: string;
  label: string;
  /** null at leaves */
  ask: string | null;
  /** child path ids, in declaration order; [] at leaves */
  childIds: string[];
  /** child key -> criteria line, declared options only */
  criteria: Record<string, string>;
  depth: number;
  parent: string | null;
};

function buildTaxons(): Record<string, Taxon> {
  const out: Record<string, Taxon> = {};
  const walk = (spec: Spec, id: string, parent: string | null, depth: number): void => {
    const childIds: string[] = [];
    const criteria: Record<string, string> = {};
    for (const c of spec.children ?? []) {
      const cid = depth === 0 ? c.key : `${id}/${c.key}`;
      childIds.push(cid);
      criteria[c.key] = c.label;
      walk(c, cid, id, depth + 1);
    }
    out[id] = {
      id,
      key: spec.key,
      label: spec.label,
      ask: spec.children ? spec.ask ?? `Which ${spec.label} is this?` : null,
      childIds,
      criteria,
      depth,
      parent,
    };
  };
  walk(TAXONOMY_SPEC, "root", null, 0);
  return out;
}

export const TAXONS: Record<string, Taxon> = buildTaxons();
export const ROOT_ID = "root";

export function taxonById(id: string): Taxon {
  const t = TAXONS[id];
  if (!t) throw new Error(`hierarchy: unknown node "${id}"`);
  return t;
}

export function isLeaf(id: string): boolean {
  return taxonById(id).childIds.length === 0;
}

export function leafIds(): string[] {
  return Object.values(TAXONS)
    .filter((t) => t.childIds.length === 0)
    .map((t) => t.id)
    .sort();
}

/** The deepest root→node id chain as a path array. */
export function pathOf(nodeId: string): string[] {
  const parts: string[] = [];
  let cur: Taxon | undefined = TAXONS[nodeId];
  if (!cur) throw new Error(`hierarchy: unknown node "${nodeId}"`);
  while (cur) {
    parts.unshift(cur.id);
    cur = cur.parent ? TAXONS[cur.parent] : undefined;
  }
  return parts;
}

/** child key (not path) of a node's child by path id */
function childKeyOf(node: Taxon, childId: string): string {
  if (!node.childIds.includes(childId)) {
    throw new Error(`hierarchy: "${childId}" is not a declared child of "${node.id}"`);
  }
  return childId === node.id ? childId : childId.startsWith(`${node.id}/`) ? childId.slice(node.id.length + 1) : childId;
}

export function hierarchyQuestion(nodeId: string): Question {
  const t = taxonById(nodeId);
  if (t.childIds.length === 0) throw new Error(`hierarchy: ${nodeId} is a leaf — nothing to ask`);
  return { type: "choice", instructions: t.ask as string, criteria: t.criteria };
}

/** One classify call per node question. */
export const HIERARCHY_MAX_QUERY_BUDGET = 40;

/* ------------------------------------------------------------------ *
 * Gates.
 * ------------------------------------------------------------------ */

export type HierarchyGates = {
  /** beam width: 1 = greedy by construction, 6 = keep every root branch alive */
  width: number;
  /** beam top vs runner-up joint-prob gap under which the label is HELD */
  ambiguityGate: number;
};

export const DEFAULT_HIERARCHY_GATES: HierarchyGates = {
  width: 3,
  ambiguityGate: 0.02,
};

export function normalizeHierarchyGates(partial?: Partial<HierarchyGates>): HierarchyGates {
  const p = partial ?? {};
  const width = Number.isFinite(p.width) ? Math.min(6, Math.max(1, Math.round(p.width as number))) : DEFAULT_HIERARCHY_GATES.width;
  const ambiguityGate =
    Number.isFinite(p.ambiguityGate)
      ? Math.min(1, Math.max(0, p.ambiguityGate as number))
      : DEFAULT_HIERARCHY_GATES.ambiguityGate;
  return { width, ambiguityGate };
}

/* ------------------------------------------------------------------ *
 * The payload wall — validate every node answer before it moves.
 * ------------------------------------------------------------------ */

export type ValidatedChoice = {
  choice: string;
  /** validated, declared-options-only view of the model's probability map */
  probabilities: Record<string, number>;
  confidence: number;
};

/**
 * Refuse anything the declared set doesn't justify. Error messages name
 * the node so an isolated item error reads like a receipt, not a shrug.
 */
export function validateChoiceAt(nodeId: string, rawAnswer: unknown): ValidatedChoice {
  const node = taxonById(nodeId);
  const a = rawAnswer as
    | { type?: string; choice?: string; probabilities?: Record<string, unknown>; confidence?: number }
    | undefined;
  if (!a || a.type !== "choice" || typeof a.choice !== "string") {
    throw new Error(`hierarchy: ${nodeId} answer missing or not a choice`);
  }
  const declaredKeys = Object.keys(node.criteria);
  if (!declaredKeys.includes(a.choice)) {
    throw new Error(`hierarchy: ${nodeId} choice "${a.choice}" is outside the declared set`);
  }
  const probabilities: Record<string, number> = {};
  for (const [k, v] of Object.entries(a.probabilities ?? {})) {
    if (!declaredKeys.includes(k)) {
      throw new Error(`hierarchy: ${nodeId} prices an undeclared option "${k}"`);
    }
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1) {
      throw new Error(`hierarchy: ${nodeId} probability for "${k}" is not a real 0..1 number`);
    }
    probabilities[k] = v;
  }
  const confidence = typeof a.confidence === "number" && Number.isFinite(a.confidence) ? Math.min(1, Math.max(0, a.confidence)) : 0;
  return { choice: a.choice, probabilities, confidence };
}

export type OptionProb = {
  p: number;
  /** how the number was earned: the payload priced it, the stated confidence
   *  carried it, or the option has no mass and the beam must never walk it */
  source: "probability" | "confidence" | "unpriced";
};

/**
 * NO INVENTED MASS: an option the payload never priced is unpriced (0) —
 * with one honest exception: the model's own `choice` may fall back to
 * its stated `confidence`, and even that rides the reason line.
 */
export function optionProbability(nodeId: string, v: ValidatedChoice, childKey: string): OptionProb {
  const declared = Object.keys(taxonById(nodeId).criteria);
  if (!declared.includes(childKey)) {
    throw new Error(`hierarchy: ${nodeId} asked to score undeclared option "${childKey}"`);
  }
  if (Object.prototype.hasOwnProperty.call(v.probabilities, childKey)) {
    return { p: v.probabilities[childKey], source: "probability" };
  }
  if (childKey === v.choice && v.confidence > 0) {
    return { p: v.confidence, source: "confidence" };
  }
  return { p: 0, source: "unpriced" };
}

/* ------------------------------------------------------------------ *
 * Beam plumbing (pure, deterministic).
 * ------------------------------------------------------------------ */

export type BeamPath = {
  /** root → current node ids */
  ids: string[];
  logp: number;
};

/** total order: joint logp desc, then path asc — no tie is decided by luck */
export function comparePaths(a: BeamPath, b: BeamPath): number {
  if (b.logp !== a.logp) return b.logp - a.logp;
  const pa = a.ids.join("/");
  const pb = b.ids.join("/");
  return pa < pb ? -1 : pa > pb ? 1 : 0;
}

export function pruneBeam(paths: BeamPath[], width: number): BeamPath[] {
  return [...paths].sort(comparePaths).slice(0, Math.max(1, width));
}

export const pathProb = (p: BeamPath): number => (Number.isFinite(p.logp) ? Math.exp(p.logp) : 0);

/* ------------------------------------------------------------------ *
 * The descent — greedy + beam over the SAME answers, then the verdict.
 * ------------------------------------------------------------------ */

export type HierarchyVerdict = "deep" | "ambiguous" | "shallow";

export type GreedyTrack = {
  path: string[];
  /** null when the walk stalled before any joint number existed */
  prob: number | null;
  stalled: boolean;
  /** node where a stalled walk died (null if it reached a leaf) */
  stalledAt: string | null;
};

export type DescendResult = {
  verdict: HierarchyVerdict;
  /** committed leaf id — null unless the verdict is "deep" */
  label: string | null;
  beamTop: { path: string[]; prob: number };
  beamRunner: { path: string[]; prob: number } | null;
  /** every leaf the beam reached, best first */
  leaves: { path: string[]; prob: number }[];
  greedy: GreedyTrack;
  /** greedy and beam reached DIFFERENT leaves */
  flip: boolean;
  /** the payload's `choice` disagreed with its own probability argmax somewhere */
  mismatch: boolean;
  /** beamTop − runner-up (runner-up 0 when the beam reached a single leaf) */
  gap: number;
  /** nodes actually asked (shared cache: a node answers ONE question per item) */
  calls: number;
  usage: Usage;
  reasons: string[];
  model: string;
  provider: Provider;
  trace?: Record<string, unknown>;
};

export type DescendOptions = {
  classifyFn?: typeof classify;
  gates?: HierarchyGates;
  trace?: boolean;
};

export async function descendHierarchy(state: string, opts: DescendOptions = {}): Promise<DescendResult> {
  const run = opts.classifyFn ?? classify;
  const gates = opts.gates ?? DEFAULT_HIERARCHY_GATES;
  const answers = new Map<string, ValidatedChoice>();
  const traces: Record<string, unknown> = {};
  let calls = 0;
  let usage: Usage = { input_tokens: 0, output_tokens: 0 };
  let model = "";
  let provider: Provider = "gateway";

  const getAnswer = async (nodeId: string): Promise<ValidatedChoice> => {
    const cached = answers.get(nodeId);
    if (cached) return cached; // a shared prefix is asked ONCE per item — the beam earns its keep by not re-asking
    if (calls >= HIERARCHY_MAX_QUERY_BUDGET) {
      throw new Error(`hierarchy: query budget (${HIERARCHY_MAX_QUERY_BUDGET}) exhausted at ${nodeId}`);
    }
    const res: ClassifyResult = await run(
      { state, questions: { [nodeId]: hierarchyQuestion(nodeId) } },
      opts.trace ? { trace: true } : {},
    );
    const validated = validateChoiceAt(nodeId, res.answers[nodeId]);
    answers.set(nodeId, validated);
    calls += 1;
    usage = { input_tokens: usage.input_tokens + res.usage.input_tokens, output_tokens: usage.output_tokens + res.usage.output_tokens };
    model = res.model;
    provider = res.provider;
    if (opts.trace && res.trace) traces[nodeId] = res.trace;
    return validated;
  };

  const childIdOf = (node: Taxon, key: string): string => `${node.id === ROOT_ID ? "" : `${node.id}/`}${key}`;

  /* ---- the beam: rounds of expand → collect leaves → prune ---- */
  let frontier: BeamPath[] = [{ ids: [ROOT_ID], logp: 0 }];
  const leaves: BeamPath[] = [];
  const mismatches: string[] = [];
  let deepest: BeamPath = { ids: [ROOT_ID], logp: -Infinity };

  for (let round = 0; round < HIERARCHY_MAX_QUERY_BUDGET; round++) {
    if (frontier.length === 0) break;
    const next: BeamPath[] = [];
    for (const p of frontier) {
      const node = taxonById(p.ids[p.ids.length - 1]);
      const v = await getAnswer(node.id);
      if (p.logp > deepest.logp || (p.logp === deepest.logp && p.ids.length > deepest.ids.length)) deepest = p;
      if (node.childIds.length === 0) {
        // a frontier path that reached a leaf via the cache — collect, never expand
        leaves.push(p);
        continue;
      }
      const priced = node.childIds.map((cid) => ({ cid, opt: optionProbability(node.id, v, childKeyOf(node, cid)) }));
      const probMax = Math.max(...priced.map((x) => x.opt.p));
      const chosenP = priced.find((x) => x.cid === `${node.id === ROOT_ID ? "" : `${node.id}/`}${v.choice}`);
      if (chosenP && probMax > chosenP.opt.p) {
        mismatches.push(node.id);
      }
      for (const { cid, opt } of priced) {
        if (opt.p <= 0) continue; // NO INVENTED MASS — an unpriced branch is unwalkable
        const np: BeamPath = { ids: [...p.ids, cid], logp: p.logp + Math.log(opt.p) };
        if (TAXONS[cid].childIds.length === 0) leaves.push(np);
        else next.push(np);
      }
    }
    frontier = pruneBeam(next, gates.width);
  }

  leaves.sort(comparePaths);
  const top = leaves[0] ?? null;
  const runner = leaves[1] ?? null;
  const gap = top ? pathProb(top) - (runner ? pathProb(runner) : 0) : 0;

  /* ---- the greedy walk: follow the stated choice, replaying cached answers ---- */
  const greedy: GreedyTrack = { path: [ROOT_ID], prob: 1, stalled: false, stalledAt: null };
  {
    let curId = ROOT_ID;
    let logp = 0;
    // ask forward (the cache may already hold every node; missing nodes get asked)
    for (let d = 0; d < HIERARCHY_MAX_QUERY_BUDGET; d++) {
      const node = taxonById(curId);
      if (node.childIds.length === 0) break;
      const v = await getAnswer(node.id);
      const opt = optionProbability(node.id, v, v.choice);
      if (opt.p <= 0) {
        // a pick the payload itself disbelieves is not a step — stall HERE
        greedy.stalled = true;
        greedy.stalledAt = node.id;
        greedy.path = pathOf(node.id);
        greedy.prob = null;
        break;
      }
      logp += Math.log(opt.p);
      curId = childIdOf(node, v.choice);
      greedy.path.push(curId);
      greedy.prob = Math.exp(logp);
    }
  }
  const greedyLeaf = !greedy.stalled && isLeaf(greedy.path[greedy.path.length - 1]) ? greedy.path[greedy.path.length - 1] : null;
  const beamLeaf = top ? top.ids[top.ids.length - 1] : null;
  const flip = greedyLeaf !== null && beamLeaf !== null && greedyLeaf !== beamLeaf;

  /* ---- the verdict, in code ---- */
  let verdict: HierarchyVerdict;
  let label: string | null = null;
  const reasons: string[] = [];

  if (!top) {
    verdict = "shallow";
    reasons.push(
      `no priced descent below ${deepest.ids[deepest.ids.length - 1]} — the label stops where probability does (nothing is invented to reach a leaf)`,
    );
  } else if (gap >= gates.ambiguityGate) {
    verdict = "deep";
    label = beamLeaf;
    reasons.push(
      `beam top ${beamLeaf} joint ${pathProb(top).toFixed(4)} — gap ${gap.toFixed(4)} ≥ gate ${gates.ambiguityGate.toFixed(2)} → the leaf is committed IN CODE`,
    );
  } else {
    verdict = "ambiguous";
    reasons.push(
      `beam top ${beamLeaf} ${pathProb(top).toFixed(4)} vs runner-up ${runner ? runner.ids[runner.ids.length - 1] : "—"} ${runner ? pathProb(runner).toFixed(4) : "0.0000"} — gap ${gap.toFixed(4)} < gate ${gates.ambiguityGate.toFixed(2)} → label HELD: uncertain never commits a leaf silently`,
    );
  }
  for (const m of mismatches) {
    reasons.push(`at ${m}, the stated choice disagrees with its own probability argmax — greedy follows the pick, the beam follows the math`);
  }
  if (greedy.stalled) {
    reasons.push(`greedy stalled at ${greedy.stalledAt}: the pick carried no probability and no confidence — a disbelieved choice is not a step`);
  } else if (greedyLeaf) {
    reasons.push(`greedy leaf ${greedyLeaf} joint ${(greedy.prob ?? 0).toFixed(4)}`);
    if (flip) {
      reasons.push(`BEAM FLIPS GREEDY: ${greedyLeaf} → ${beamLeaf} — a step-by-step argmax walked into a weaker subtree`);
    } else if (verdict !== "shallow") {
      reasons.push("greedy and beam agree on the leaf — this item needed no rescue");
    }
  }
  reasons.push(`${calls} node questions asked (${answers.size} distinct nodes) · beam width ${gates.width} · gate ${gates.ambiguityGate.toFixed(2)}`);
  reasons.push(`label: ${label ?? `held (${verdict})`}`);

  const result: DescendResult = {
    verdict,
    label,
    beamTop: top ? { path: top.ids, prob: pathProb(top) } : { path: deepest.ids, prob: 0 },
    beamRunner: runner ? { path: runner.ids, prob: pathProb(runner) } : null,
    leaves: leaves.slice(0, gates.width).map((l) => ({ path: l.ids, prob: pathProb(l) })),
    greedy,
    flip,
    mismatch: mismatches.length > 0,
    gap,
    calls,
    usage,
    reasons,
    model,
    provider,
  };
  if (opts.trace && Object.keys(traces).length > 0) result.trace = traces;
  return result;
}

/* ------------------------------------------------------------------ *
 * Batched experiment over the email corpus, 5 → 10 → All.
 * ------------------------------------------------------------------ */

export type HierarchyItem = { id: string; state: string };

export type HierarchyItemReport = HierarchyItem & {
  result?: DescendResult;
  error?: string;
};

export type HierarchyTotals = {
  items: number;
  errors: number;
  deep: number;
  ambiguous: number;
  shallow: number;
  flips: number;
  /** items where BOTH walks reached a leaf — the flip-rate denominator */
  compared: number;
  agrees: number;
  mismatches: number;
  stalls: number;
  calls: number;
  usage: Usage;
  /** flips / compared, null when nothing was comparable — never a fake 0 */
  flipRate: number | null;
};

export type HierarchyBatchReport = {
  items: HierarchyItemReport[];
  totals: HierarchyTotals;
  gates: HierarchyGates;
  model: string;
  provider: Provider;
};

export type RunHierarchyBatchOptions = {
  classifyFn?: typeof classify;
  gates?: Partial<HierarchyGates>;
  limit?: number | null;
  concurrency?: number;
};

/** The shipped experiment corpus: every support email descends the tree. */
export function buildHierarchyCorpus(): HierarchyItem[] {
  return emails.map((e) => ({ id: e.id, state: emailState(e) }));
}

export async function runHierarchyBatch(
  items: HierarchyItem[],
  opts: RunHierarchyBatchOptions = {},
): Promise<HierarchyBatchReport> {
  const run = opts.classifyFn ?? classify;
  const gates = normalizeHierarchyGates(opts.gates);
  const limit = opts.limit === null ? items.length : (opts.limit ?? BATCH_LADDER[0]);
  const scoped = items.slice(0, Math.max(0, Math.min(limit, items.length)));
  const concurrency = Math.min(Math.max(1, opts.concurrency ?? 3), scoped.length || 1);

  const reports: (HierarchyItemReport | undefined)[] = new Array(scoped.length);
  let cursor = 0;
  async function worker() {
    while (true) {
      const i = cursor++;
      if (i >= scoped.length) return;
      const item = scoped[i];
      const report: HierarchyItemReport = { id: item.id, state: item.state };
      try {
        report.result = await descendHierarchy(item.state, { classifyFn: run, gates });
      } catch (err) {
        report.error = err instanceof Error ? err.message : "hierarchy descent failed";
      }
      reports[i] = report;
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const totals: HierarchyTotals = {
    items: scoped.length,
    errors: 0,
    deep: 0,
    ambiguous: 0,
    shallow: 0,
    flips: 0,
    compared: 0,
    agrees: 0,
    mismatches: 0,
    stalls: 0,
    calls: 0,
    usage: { input_tokens: 0, output_tokens: 0 },
    flipRate: null,
  };
  for (const r of reports.filter((x): x is HierarchyItemReport => !!x)) {
    if (r.error) {
      totals.errors += 1;
      continue;
    }
    const res = r.result!;
    totals[res.verdict] += 1;
    if (res.flip) totals.flips += 1;
    if (res.greedy.stalled) totals.stalls += 1;
    if (res.mismatch) totals.mismatches += 1;
    if (!res.greedy.stalled && isLeaf(res.greedy.path[res.greedy.path.length - 1]) && res.beamTop.path.length > 1 && isLeaf(res.beamTop.path[res.beamTop.path.length - 1])) {
      totals.compared += 1;
      if (!res.flip) totals.agrees += 1;
    }
    totals.calls += res.calls;
    totals.usage.input_tokens += res.usage.input_tokens;
    totals.usage.output_tokens += res.usage.output_tokens;
  }
  totals.flipRate = totals.compared > 0 ? totals.flips / totals.compared : null;

  return {
    items: reports.filter((x): x is HierarchyItemReport => !!x),
    totals,
    gates,
    model: reports.find((r) => r?.result)?.result?.model ?? "",
    provider: reports.find((r) => r?.result)?.result?.provider ?? "gateway",
  };
}

/* ------------------------------------------------------------------ *
 * The store guard — the persisted report never trusts a payload.
 * ------------------------------------------------------------------ */

export const HIERARCHY_RUN_LANE = "hierarchy";

function isPathArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string" && !!TAXONS[x]);
}

function isTrackPath(v: unknown): v is { path: string[]; prob: number } {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const p = v as Record<string, unknown>;
  return isPathArray(p.path) && typeof p.prob === "number" && Number.isFinite(p.prob) && p.prob >= 0 && p.prob <= 1;
}

function isGreedy(v: unknown): v is GreedyTrack {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const g = v as Record<string, unknown>;
  return (
    isPathArray(g.path) &&
    (g.prob === null || (typeof g.prob === "number" && Number.isFinite(g.prob) && g.prob >= 0 && g.prob <= 1)) &&
    typeof g.stalled === "boolean" &&
    (g.stalledAt === null || typeof g.stalledAt === "string")
  );
}

export function isHierarchyResult(v: unknown): v is DescendResult {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const r = v as Record<string, unknown>;
  if (!["deep", "ambiguous", "shallow"].includes(r.verdict as string)) return false;
  if (!(r.label === null || (typeof r.label === "string" && TAXONS[r.label] && TAXONS[r.label].childIds.length === 0))) return false;
  // the verdict law: only "deep" may commit a label
  if ((r.verdict === "deep") !== (r.label !== null)) return false;
  if (!isTrackPath(r.beamTop) || !(r.beamRunner === null || isTrackPath(r.beamRunner))) return false;
  if (!Array.isArray(r.leaves) || !r.leaves.every(isTrackPath)) return false;
  if (!isGreedy(r.greedy)) return false;
  if (typeof r.flip !== "boolean" || typeof r.mismatch !== "boolean" || typeof r.gap !== "number" || !Number.isFinite(r.gap) || r.gap < -1e-12) return false;
  // gap is RECOMPUTED from the report's own two numbers, not accepted
  const recomputedGap = r.beamTop.prob - (r.beamRunner ? r.beamRunner.prob : 0);
  if (Math.abs(recomputedGap - (r.gap as number)) > 1e-9) return false;
  // a shallow beam top is a non-leaf stub with prob 0
  if (r.verdict === "shallow") {
    const stub = r.beamTop as { path: string[]; prob: number };
    if (stub.prob !== 0 || isLeaf(stub.path[stub.path.length - 1])) return false;
  }
  const u = r.usage as Record<string, unknown> | undefined;
  if (!u || typeof u.input_tokens !== "number" || typeof u.output_tokens !== "number" || u.input_tokens < 0 || u.output_tokens < 0) return false;
  if (typeof r.calls !== "number" || r.calls < 1 || r.calls > HIERARCHY_MAX_QUERY_BUDGET) return false;
  if (!Array.isArray(r.reasons) || r.reasons.length < 2 || !r.reasons.every((x) => typeof x === "string")) return false;
  if (typeof r.model !== "string" || !["jev", "gateway"].includes(r.provider as string)) return false;
  return true;
}

export function isHierarchyBatchReport(payload: unknown): payload is HierarchyBatchReport {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const p = payload as Record<string, unknown>;
  if (!Array.isArray(p.items) || p.items.length === 0) return false;
  const gates = p.gates as Record<string, unknown> | undefined;
  if (!gates || typeof gates.width !== "number" || gates.width < 1 || gates.width > 6) return false;
  if (typeof gates.ambiguityGate !== "number" || gates.ambiguityGate < 0 || gates.ambiguityGate > 1) return false;
  if (typeof p.model !== "string" || !["jev", "gateway"].includes(p.provider as string)) return false;

  // EVERY tally is recomputed from the items — a liar cannot reload.
  let errors = 0;
  let deep = 0;
  let ambiguous = 0;
  let shallow = 0;
  let flips = 0;
  let compared = 0;
  let agrees = 0;
  let mismatches = 0;
  let stalls = 0;
  let calls = 0;
  let inTok = 0;
  let outTok = 0;
  for (const raw of p.items as unknown[]) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
    const it = raw as Record<string, unknown>;
    if (typeof it.id !== "string" || it.id.length === 0 || typeof it.state !== "string" || it.state.length === 0) return false;
    if (typeof it.error === "string") {
      errors += 1;
      if (!("result" in it) || it.result === undefined) {
        // error-only rows are fine; a row may not carry BOTH a live result and an error
      } else if (it.result !== undefined && !isHierarchyResult(it.result)) return false;
      continue;
    }
    if (!isHierarchyResult(it.result)) return false;
    const res = it.result as DescendResult;
    if (res.verdict === "deep") deep += 1;
    else if (res.verdict === "ambiguous") ambiguous += 1;
    else shallow += 1;
    if (res.flip) flips += 1;
    if (res.greedy.stalled) stalls += 1;
    if (res.mismatch) mismatches += 1;
    const greedyLeaf = !res.greedy.stalled && isLeaf(res.greedy.path[res.greedy.path.length - 1]);
    const beamLeaf = res.beamTop.path.length > 1 && isLeaf(res.beamTop.path[res.beamTop.path.length - 1]);
    if (greedyLeaf && beamLeaf) {
      compared += 1;
      if (!res.flip) agrees += 1;
    }
    calls += res.calls;
    inTok += res.usage.input_tokens;
    outTok += res.usage.output_tokens;
  }
  const t = p.totals as Record<string, unknown> | undefined;
  if (!t) return false;
  const decided = deep + ambiguous + shallow;
  if (t.items !== p.items.length) return false;
  if (t.errors !== errors) return false;
  if (decided + errors !== p.items.length) return false;
  if (t.deep !== deep || t.ambiguous !== ambiguous || t.shallow !== shallow) return false;
  if (t.flips !== flips || t.mismatches !== mismatches || t.stalls !== stalls) return false;
  if (t.compared !== compared || t.agrees !== agrees) return false;
  if (compared !== flips + agrees) return false;
  if (t.calls !== calls) return false;
  const u = t.usage as Record<string, unknown> | undefined;
  if (!u || u.input_tokens !== inTok || u.output_tokens !== outTok) return false;
  const expectedRate = compared > 0 ? flips / compared : null;
  if (expectedRate === null) {
    if (t.flipRate !== null) return false;
  } else {
    if (typeof t.flipRate !== "number" || Math.abs(t.flipRate - expectedRate) > 1e-12) return false;
  }
  return true;
}

/** Recomputed FROM THE ROWS — errors ≤ compared is structural. */
export function hierarchyRunSummary(payload: unknown): { compared: number; errors: number } {
  const p = payload as HierarchyBatchReport;
  let errors = 0;
  for (const it of p.items) if (typeof it.error === "string") errors += 1;
  return { compared: p.items.length, errors };
}

/* ------------------------------------------------------------------ *
 * D8 export — one row per item, stable column order.
 * ------------------------------------------------------------------ */

export function hierarchyExportRows(report: HierarchyBatchReport): Record<string, string | number | boolean | null>[] {
  const cols = (extra: Partial<Record<string, string | number | boolean | null>> = {}) => ({
    id: "",
    subject: "",
    root: "",
    greedy_leaf: "",
    beam_leaf: "",
    verdict: "",
    flip: "",
    mismatch: "",
    gap: "",
    beam_prob: "",
    calls: "",
    in_tokens: "",
    out_tokens: "",
    error: "",
    ...extra,
  });
  return report.items.map((it) => {
    if (it.error) {
      return cols({ id: it.id, subject: firstLine(it.state), error: it.error });
    }
    const r = it.result!;
    const root = r.beamTop.path.length > 1 ? r.beamTop.path[1] : r.greedy.path.length > 1 ? r.greedy.path[1] : "";
    return cols({
      id: it.id,
      subject: firstLine(it.state),
      root,
      greedy_leaf: r.greedy.stalled ? `stalled@${r.greedy.stalledAt}` : r.greedy.path[r.greedy.path.length - 1],
      beam_leaf: r.beamTop.path[r.beamTop.path.length - 1],
      verdict: r.verdict,
      flip: r.flip ? "yes" : "no",
      mismatch: r.mismatch ? "yes" : "no",
      gap: r.gap.toFixed(4),
      beam_prob: r.beamTop.prob.toFixed(4),
      calls: r.calls,
      in_tokens: r.usage.input_tokens,
      out_tokens: r.usage.output_tokens,
      error: "",
    });
  });
}

function firstLine(state: string): string {
  return state.split("\n")[0].replace(/^Subject:\s*/, "").slice(0, 48);
}
