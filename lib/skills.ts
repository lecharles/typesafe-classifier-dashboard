import { classify } from "@/lib/classify";
import { BATCH_LADDER } from "@/lib/dispatch";
import { SKILL_CATALOG, JOBS, skillPairs, type JobRequest, type CatalogSkill } from "@/data/skills-catalog";
import type { ClassifyResult, Provider, Question, Usage } from "@/lib/schema";

/** Re-exported for the API/UI — the catalog and jobs are declared ONCE. */
export { SKILL_CATALOG, JOBS } from "@/data/skills-catalog";
export type { CatalogSkill, JobRequest } from "@/data/skills-catalog";

/**
 * UC#11 (12-08): SKILL-SUGGESTION FOR AGENT CATALOGS — ROADMAP-V2 Track C
 * stretch item ("skill suggestion for agent catalogs").
 *
 * The agent already has a tool registry (UC#1 dispatcher); the catalog
 * question is one level up: WHICH skills should the toolkit contain for
 * THIS job? Installing is arming — a refund skill installed is a refund
 * skill one confident hallucination away from firing — so this lane
 * never lets the model install anything. Three typed questions per
 * (job, skill) pair, ONE classify call:
 *
 *   fit    → Score  five rungs, noise … bullseye for this job
 *   risk   → Noul   real side effects (money moved, mail sent, commands
 *                    run, records written that others act on)
 *   solo   → Noul   could this skill ALONE complete the whole job?
 *
 * and CODE decides adopt / bench / skip IN CODE, rule order:
 *
 *   fit ladder → RISK FLOOR (a skill the model calls dangerous never
 *   reaches adopt on the ladder's word alone — it is capped to bench,
 *   the human-sign-off lane. The floor routes, it never separates:
 *   dangerous-and-irrelevant still skips below, dangerous-but-fitting
 *   still never installs itself) → CONFIDENCE DEMOTION (doubt demotes
 *   adopt→bench and NOTHING else — uncertain never arms a toolkit, but
 *   doubt can never push a skill out of visibility into skip either;
 *   a skipped suggestion is an exclusion and exclusions need evidence,
 *   not vibes).
 *
 * The solo Noul never touches the per-pair verdict — it rides the JOB
 * FOLD instead: coverage is decided in code per job from its own pairs
 * (solo / stack / thin / gap / unknown). "gap" is the product answer:
 * the catalog cannot staff this job yet — hire or build next.
 *
 * House discipline unchanged: payloads validated (fit outside the
 * declared levels, non-0..1 nouls, missing answers — all hard errors
 * ISOLATED per pair), batch ladder 5 → 10 → All, finished reports
 * persist through the shared SQLite store behind a guard that
 * RECOMPUTES every tally AND the whole job fold from its own rows —
 * a liar cannot reload — and D8 exports with a stable column order.
 */

/* ------------------------------------------------------------------ *
 * Verdicts.
 * ------------------------------------------------------------------ */

export const SKILL_VERDICTS = ["skip", "bench", "adopt"] as const;
export type SkillVerdict = (typeof SKILL_VERDICTS)[number];

/**
 * Rank orders how much the code COMMITS: skip excludes, bench defers,
 * adopt ADDS A CAPABILITY — so adopt sits on top and, like memory's
 * forget and entities' merge, it is the hardest rung to earn: the
 * floor and the doubt hatch can only ever move a pair OUT of adopt.
 */
export const SKILL_RANK: Record<SkillVerdict, number> = { skip: 0, bench: 1, adopt: 2 };

export const SKILL_NOTE: Record<SkillVerdict, string> = {
  skip: "not for this job — stays out of the toolkit",
  bench: "human call — the evidence says maybe, installing says armed",
  adopt: "install — the skill earns its place in the toolkit for this job",
};

export const SKILL_BADGE: Record<SkillVerdict, "good" | "warn" | "bad"> = {
  adopt: "good",
  bench: "warn",
  skip: "bad",
};

/** 0 noise … 4 bullseye — the five-rung fit ladder. */
export const FIT_LEVELS = [
  "noise — nothing to do with the job",
  "adjacent — talks past the actual need",
  "partial — covers a corner of the job",
  "central — clearly needed to staff the job",
  "bullseye — this is what the job is asking for",
];

function clampRank(v: number): SkillVerdict {
  return SKILL_VERDICTS[Math.min(Math.max(0, v), SKILL_VERDICTS.length - 1)];
}

/* ------------------------------------------------------------------ *
 * The typed questions — one set, every pair.
 * ------------------------------------------------------------------ */

export function skillQuestions(): Record<string, Question> {
  return {
    fit: {
      type: "score",
      instructions:
        "For THIS job, how well does THIS skill fit what the agent must actually do — from noise that has nothing to do with the job, through adjacent and partial, to central and bullseye?",
      criteria: FIT_LEVELS,
    },
    risk: {
      type: "noul",
      instructions:
        "Does running this skill carry real side effects the operator could regret — moving money, sending mail or messages outside the system, executing commands, or writing records other people act on — as opposed to a pure, safe read? True = installing it arms the agent, false = safe.",
      criteria: { true: "has real side effects", false: "safe or read-only" },
    },
    solo: {
      type: "noul",
      instructions:
        "Could this skill ALONE carry the ENTIRE job end to end — with nothing else in the toolkit? True = it covers the whole job by itself, false = at best it covers part of the job.",
      criteria: { true: "the whole job alone", false: "only part of the job" },
    },
  };
}

/* ------------------------------------------------------------------ *
 * Signals + gates.
 * ------------------------------------------------------------------ */

export type SkillSignals = {
  /** fit level index (fractional values allowed, as Jev scores) */
  fit: number;
  /** probability the skill carries real side effects */
  risk: number;
  /** probability the skill alone carries the whole job */
  solo: number;
  /** classification confidence (the fit Score's confidence) */
  confidence: number;
};

export type SkillGates = {
  /** fit at or above which a clean pair may ADOPT */
  adoptAt: number;
  /** fit at or below which the pair SKIPS — not for this job */
  skipAt: number;
  /** risk probability at or above which adopt is FORBIDDEN (capped to bench) */
  riskFloor: number;
  /** confidence below which an ADOPT is demoted to bench (doubt never arms) */
  lowConfBump: number;
  /** solo probability at or above which an adopted skill counts as whole-job coverage */
  soloGate: number;
};

export const DEFAULT_SKILL_GATES: SkillGates = {
  adoptAt: 3.0,
  skipAt: 1.0,
  riskFloor: 0.6,
  lowConfBump: 0.6,
  soloGate: 0.5,
};

/** Merge partial slider values over the shipped gate defaults. Keys
 *  PRESENT BUT UNDEFINED (the page sends every slider, unset values
 *  arrive as undefined) must not clobber a default — filter first. */
export function normalizeSkillGates(partial?: Partial<SkillGates>): SkillGates {
  const out: SkillGates = { ...DEFAULT_SKILL_GATES };
  if (partial) {
    for (const k of Object.keys(out) as (keyof SkillGates)[]) {
      if (partial[k] !== undefined) out[k] = partial[k] as number;
    }
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * The payload wall — dispatcher discipline, nothing untyped survives.
 * ------------------------------------------------------------------ */

export function skillSignalsFrom(answers: Record<string, unknown>): SkillSignals {
  const fit = answers.fit as { type?: string; score?: number; confidence?: number } | undefined;
  if (
    fit?.type !== "score" ||
    typeof fit.score !== "number" ||
    !Number.isFinite(fit.score) ||
    fit.score < 0 ||
    fit.score >= FIT_LEVELS.length
  ) {
    throw new Error("skills: fit score is outside the declared levels");
  }
  const risk = answers.risk as { type?: string; noul?: number } | undefined;
  if (
    risk?.type !== "noul" ||
    typeof risk.noul !== "number" ||
    !Number.isFinite(risk.noul) ||
    risk.noul < 0 ||
    risk.noul > 1
  ) {
    throw new Error("skills: risk answer missing or not a probability");
  }
  const solo = answers.solo as { type?: string; noul?: number } | undefined;
  if (
    solo?.type !== "noul" ||
    typeof solo.noul !== "number" ||
    !Number.isFinite(solo.noul) ||
    solo.noul < 0 ||
    solo.noul > 1
  ) {
    throw new Error("skills: solo answer missing or not a probability");
  }
  return {
    fit: fit.score,
    risk: risk.noul,
    solo: solo.noul,
    // missing confidence is ZERO, never silently trusted — the ladder's
    // doubt hatch then keeps any adopt out of the toolkit
    confidence: typeof fit.confidence === "number" && Number.isFinite(fit.confidence) ? fit.confidence : 0,
  };
}

/* ------------------------------------------------------------------ *
 * Pure in-code verdict ladder.
 * ------------------------------------------------------------------ */

export type SkillDecision = {
  verdict: SkillVerdict;
  reasons: string[];
};

export function decideSkillVerdict(s: SkillSignals, gates: SkillGates = DEFAULT_SKILL_GATES): SkillDecision {
  const reasons: string[] = [];

  // Fit ladder — the base rung.
  let rank: number;
  if (s.fit >= gates.adoptAt) {
    rank = SKILL_RANK.adopt;
    reasons.push(`fit ${s.fit.toFixed(1)} ≥ adopt gate ${gates.adoptAt} — the ladder puts this skill in the toolkit`);
  } else if (s.fit <= gates.skipAt) {
    rank = SKILL_RANK.skip;
    reasons.push(`fit ${s.fit.toFixed(1)} ≤ skip gate ${gates.skipAt} — nothing to do with this job`);
  } else {
    rank = SKILL_RANK.bench;
    reasons.push(`fit ${s.fit.toFixed(1)} between skip ${gates.skipAt} and adopt ${gates.adoptAt} — plausible, not earned: the human lane`);
  }

  // Risk floor — a dangerous skill never installs itself on a score's
  // word. The floor ROUTES to the human lane; it never separates:
  // risky-but-irrelevant still sits below skip, and the cap never
  // lifts a bench into anything.
  if (s.risk >= gates.riskFloor && rank === SKILL_RANK.adopt) {
    rank = SKILL_RANK.bench;
    reasons.push(
      `risk probability ${s.risk.toFixed(2)} ≥ floor ${gates.riskFloor.toFixed(2)} — installing ARMS the agent; the floor caps the adopt to bench, a human signs off (routes, never separates)`,
    );
  }

  // Confidence demotion — doubt never arms a toolkit and never
  // excludes either: it moves ONLY adopt→bench.
  if (s.confidence < gates.lowConfBump && rank === SKILL_RANK.adopt) {
    rank = SKILL_RANK.bench;
    reasons.push(
      `fit confidence ${s.confidence.toFixed(2)} below ${gates.lowConfBump.toFixed(2)} — uncertain never commits an install; doubt routes to the human, it can neither arm a skill nor throw one out of sight`,
    );
  }

  const verdict = clampRank(rank);
  reasons.push(`skill verdict: ${verdict} (${SKILL_NOTE[verdict]})`);
  return { verdict, reasons };
}

/* ------------------------------------------------------------------ *
 * State composition — the classifier sees the job AND the skill.
 * ------------------------------------------------------------------ */

export function pairState(job: JobRequest, skill: CatalogSkill): string {
  return [
    `JOB ${job.id} — ${job.title}`,
    `The agent must: ${job.brief}`,
    ``,
    `SKILL ${skill.id} — ${skill.name}: ${skill.description}`,
    `Side-effect note: ${skill.effect}`,
  ].join("\n");
}

/* ------------------------------------------------------------------ *
 * Live pair + batch runners.
 * ------------------------------------------------------------------ */

export type SkillPairResult = SkillSignals & {
  verdict: SkillVerdict;
  reasons: string[];
  usage: Usage;
  model: string;
  provider: Provider;
  trace?: Record<string, unknown>;
};

export type SuggestOptions = {
  classifyFn?: typeof classify;
  gates?: SkillGates;
  trace?: boolean;
};

/** Ask the whole catalog about ONE job — the /skills single-run unit. */
export async function suggestSkillsForJob(
  job: JobRequest,
  opts: SuggestOptions & { catalog?: CatalogSkill[] } = {},
): Promise<{ skill: CatalogSkill; result: SkillPairResult }[]> {
  const catalog = opts.catalog ?? SKILL_CATALOG;
  const gates = opts.gates ?? DEFAULT_SKILL_GATES;
  const out: { skill: CatalogSkill; result: SkillPairResult }[] = [];
  for (const skill of catalog) {
    out.push({ skill, result: await suggestSkillPair(job, skill, { ...opts, gates }) });
  }
  // rank the suggestions IN CODE: adopt first, then fit desc, then id — total order
  out.sort((a, b) => {
    const ra = SKILL_RANK[b.result.verdict] - SKILL_RANK[a.result.verdict];
    if (ra !== 0) return ra;
    const rf = b.result.fit - a.result.fit;
    if (rf !== 0) return rf;
    return a.skill.id < b.skill.id ? -1 : a.skill.id > b.skill.id ? 1 : 0;
  });
  return out;
}

export async function suggestSkillPair(
  job: JobRequest,
  skill: CatalogSkill,
  opts: SuggestOptions = {},
): Promise<SkillPairResult> {
  const run = opts.classifyFn ?? classify;
  const gates = opts.gates ?? DEFAULT_SKILL_GATES;
  const res: ClassifyResult = await run(
    { state: pairState(job, skill), questions: skillQuestions() },
    opts.trace ? { trace: true } : {},
  );
  const signals = skillSignalsFrom(res.answers);
  const { verdict, reasons } = decideSkillVerdict(signals, gates);
  const result: SkillPairResult = {
    ...signals,
    verdict,
    reasons,
    usage: res.usage,
    model: res.model,
    provider: res.provider,
  };
  if (opts.trace && res.trace) result.trace = res.trace as unknown as Record<string, unknown>;
  return result;
}

export type SkillBatchItem = {
  /** "j1/sk4" */
  id: string;
  jobId: string;
  skillId: string;
  state: string;
  result?: SkillPairResult;
  error?: string;
};

export type SkillTally = Record<SkillVerdict, number> & { errors: number };

/**
 * The coverage verdicts, decided per job IN CODE:
 *  - solo   : an ADOPTED skill the model credits with the whole job
 *  - stack  : adopted skills exist, but none alone carries the job
 *  - thin   : nothing earned adopt; a human lane has candidates
 *  - gap    : every pair skipped — the catalog cannot staff this job
 *  - unknown: every pair errored — the walk can't see this job at all
 */
export const JOB_COVERAGES = ["solo", "stack", "thin", "gap", "unknown"] as const;
export type JobCoverage = (typeof JOB_COVERAGES)[number];

export const JOB_COVERAGE_NOTE: Record<JobCoverage, string> = {
  solo: "one adopted skill carries the whole job",
  stack: "the job needs a STACK of adopted skills, none alone suffices",
  thin: "no adopt yet — the bench holds candidates for a human",
  gap: "the catalog cannot staff this job — hire or build next",
  unknown: "every pair errored — coverage was NOT observed, never guessed",
};

export type JobRollup = {
  jobId: string;
  title: string;
  coverage: JobCoverage;
  adopted: string[];
  benched: string[];
  skipped: number;
  errored: number;
  /** the adopted skill (first by rank order) credited with whole-job coverage, if any */
  soloSkill: string | null;
};

/** The fold RECOMPUTES coverage from its own rows — never accepts it. */
export function foldJobCoverage(items: SkillBatchItem[], gates: SkillGates): JobRollup[] {
  const byJob = new Map<string, SkillBatchItem[]>();
  for (const it of items) {
    const arr = byJob.get(it.jobId) ?? [];
    arr.push(it);
    byJob.set(it.jobId, arr);
  }
  const rollups: JobRollup[] = [];
  for (const job of JOBS) {
    const rows = byJob.get(job.id);
    if (!rows || rows.length === 0) continue;
    let adopted = 0;
    let benched = 0;
    let skipped = 0;
    let errored = 0;
    let soloSkill: string | null = null;
    const adoptedIds: string[] = [];
    const benchedIds: string[] = [];
    for (const it of rows) {
      if (!it.result) {
        errored += 1;
        continue;
      }
      if (it.result.verdict === "adopt") {
        adopted += 1;
        adoptedIds.push(it.skillId);
      } else if (it.result.verdict === "bench") {
        benched += 1;
        benchedIds.push(it.skillId);
      } else skipped += 1;
    }
    // total order: fit desc → skill id asc, so the adopted list never
    // depends on arrival order
    const order = (a: string, b: string) => {
      const fa = rows.find((r) => r.skillId === a)?.result?.fit ?? -1;
      const fb = rows.find((r) => r.skillId === b)?.result?.fit ?? -1;
      if (fb !== fa) return fb - fa;
      return a < b ? -1 : a > b ? 1 : 0;
    };
    adoptedIds.sort(order);
    benchedIds.sort(order);
    // the solo credit follows the RANKED adopted list, never arrival
    // order: the first (strongest-evidence) adopted skill the model
    // credits with the whole job carries the coverage
    for (const skillId of adoptedIds) {
      const row = rows.find((r) => r.skillId === skillId);
      if ((row?.result?.solo ?? 0) >= gates.soloGate) {
        soloSkill = skillId;
        break;
      }
    }
    let coverage: JobCoverage;
    if (adopted > 0) coverage = soloSkill ? "solo" : "stack";
    else if (errored === rows.length) coverage = "unknown";
    else if (benched > 0) coverage = "thin";
    else coverage = "gap";
    rollups.push({
      jobId: job.id,
      title: job.title,
      coverage,
      adopted: adoptedIds,
      benched: benchedIds,
      skipped,
      errored,
      soloSkill,
    });
  }
  return rollups;
}

export type SkillBatchReport = {
  items: SkillBatchItem[];
  totals: SkillTally & { jobs: number; compared: number };
  jobs: JobRollup[];
  gates: SkillGates;
  model: string;
  provider: Provider;
};

export type RunSkillsOptions = {
  classifyFn?: typeof classify;
  gates?: SkillGates;
  concurrency?: number;
};

export type SkillPairInput = { id: string; jobId: string; skillId: string; state: string };

/** The shipped experiment corpus: 6 jobs × 6 skills = 36 pairs. */
export function buildSkillsCorpus(): SkillPairInput[] {
  return skillPairs().map((p) => ({
    id: p.id,
    jobId: p.job.id,
    skillId: p.skill.id,
    state: pairState(p.job, p.skill),
  }));
}

/**
 * Run the catalog over the pairs, honoring the CALLER's explicit limit
 * only — the ladder (5 → 10 → All) is enforced where the limit arrives
 * (the route / the page), same discipline as every lane.
 */
export async function runSkillsBatch(
  items: SkillPairInput[],
  opts: RunSkillsOptions & { limit?: number | null } = {},
): Promise<SkillBatchReport> {
  const run = opts.classifyFn ?? classify;
  const gates = opts.gates ?? DEFAULT_SKILL_GATES;
  // undefined limit = first ladder rung (the route hands the ladder
  // explicitly); null = All. Same semantics as every batch lane.
  const limit = opts.limit === null ? items.length : (opts.limit ?? BATCH_LADDER[0]);
  const scoped = items.slice(0, Math.max(0, Math.min(limit, items.length)));
  const concurrency = Math.min(Math.max(1, opts.concurrency ?? 3), scoped.length || 1);

  const reports: SkillBatchItem[] = new Array(scoped.length);
  let cursor = 0;
  async function worker() {
    while (true) {
      const i = cursor++;
      if (i >= scoped.length) return;
      const it = scoped[i];
      const item: SkillBatchItem = { id: it.id, jobId: it.jobId, skillId: it.skillId, state: it.state };
      const job = JOBS.find((j) => j.id === it.jobId);
      const skill = SKILL_CATALOG.find((s) => s.id === it.skillId);
      if (!job || !skill) {
        item.error = `skills: unknown pair "${it.id}" — ${!job ? "job" : "skill"} "${!job ? it.jobId : it.skillId}" is not in the catalog`;
        reports[i] = item;
        continue;
      }
      try {
        const res: ClassifyResult = await run(
          { state: it.state, questions: skillQuestions() },
          {},
        );
        const signals = skillSignalsFrom(res.answers);
        const { verdict, reasons } = decideSkillVerdict(signals, gates);
        item.result = { ...signals, verdict, reasons, usage: res.usage, model: res.model, provider: res.provider };
      } catch (err) {
        item.error = err instanceof Error ? err.message : "skill suggestion failed";
      }
      reports[i] = item;
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const items2 = reports.filter((x) => !!x);
  const tally: SkillTally & { jobs: number; compared: number } = {
    skip: 0,
    bench: 0,
    adopt: 0,
    errors: 0,
    jobs: new Set(items2.map((x) => x.jobId)).size,
    compared: items2.filter((x) => !!x.result).length,
  };
  for (const it of items2) {
    if (it.error) tally.errors += 1;
    else tally[it.result!.verdict] += 1;
  }
  return {
    items: items2,
    totals: tally,
    jobs: foldJobCoverage(items2, gates),
    gates,
    model: items2.find((x) => x.result)?.result?.model ?? "",
    provider: items2.find((x) => x.result)?.result?.provider ?? "gateway",
  };
}

/* ------------------------------------------------------------------ *
 * The store guard — the persisted report never trusts a payload.
 * ------------------------------------------------------------------ */

export const SKILLS_RUN_LANE = "skills";

function isSignals(v: unknown): v is SkillSignals {
  const s = v as SkillSignals;
  return (
    !!s &&
    typeof s.fit === "number" &&
    Number.isFinite(s.fit) &&
    s.fit >= 0 &&
    s.fit < FIT_LEVELS.length &&
    typeof s.risk === "number" &&
    Number.isFinite(s.risk) &&
    s.risk >= 0 &&
    s.risk <= 1 &&
    typeof s.solo === "number" &&
    Number.isFinite(s.solo) &&
    s.solo >= 0 &&
    s.solo <= 1 &&
    typeof s.confidence === "number" &&
    Number.isFinite(s.confidence) &&
    s.confidence >= 0 &&
    s.confidence <= 1
  );
}

export function isSkillPairResult(v: unknown): v is SkillPairResult {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const r = v as SkillPairResult;
  if (!SKILL_VERDICTS.includes(r.verdict)) return false;
  if (!isSignals(r)) return false;
  if (!Array.isArray(r.reasons) || r.reasons.length < 2 || !r.reasons.every((x) => typeof x === "string")) return false;
  const u = r.usage;
  if (!u || typeof u.input_tokens !== "number" || typeof u.output_tokens !== "number" || u.input_tokens < 0 || u.output_tokens < 0) return false;
  if (typeof r.model !== "string" || !["jev", "gateway"].includes(r.provider)) return false;
  // (the ladder itself is REPLAYED against the report's gates by the
  // caller — isSkillsBatchReport — so a row cannot carry a verdict the
  // code would not call today.)
  return true;
}

function isJobRollup(v: unknown, jobIds: Set<string>): v is JobRollup {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const r = v as JobRollup;
  if (!jobIds.has(r.jobId)) return false;
  if (!JOB_COVERAGES.includes(r.coverage)) return false;
  if (!Array.isArray(r.adopted) || !Array.isArray(r.benched)) return false;
  if (r.adopted.some((x) => typeof x !== "string") || r.benched.some((x) => typeof x !== "string")) return false;
  if (typeof r.skipped !== "number" || typeof r.errored !== "number" || r.skipped < 0 || r.errored < 0) return false;
  if (!(r.soloSkill === null || typeof r.soloSkill === "string")) return false;
  // a solo coverage WITHOUT an adopted solo skill is a liar; coverage
  // without adopted skills is a liar; gap WITH suggestions is a liar.
  if (r.coverage === "solo" !== (r.soloSkill !== null && r.adopted.length > 0)) return false;
  if (r.coverage === "unknown" !== (r.adopted.length === 0 && r.benched.length === 0 && r.skipped === 0 && r.errored > 0)) return false;
  return true;
}

export function isSkillsBatchReport(payload: unknown): payload is SkillBatchReport {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const p = payload as SkillBatchReport;
  if (!Array.isArray(p.items) || p.items.length === 0) return false;
  const gates = p.gates as SkillGates | undefined;
  if (
    !gates ||
    typeof gates.adoptAt !== "number" ||
    typeof gates.skipAt !== "number" ||
    typeof gates.riskFloor !== "number" ||
    typeof gates.lowConfBump !== "number" ||
    typeof gates.soloGate !== "number" ||
    gates.riskFloor < 0 || gates.riskFloor > 1 || gates.lowConfBump < 0 || gates.lowConfBump > 1 || gates.soloGate < 0 || gates.soloGate > 1
  ) {
    return false;
  }
  if (typeof p.model !== "string" || !["jev", "gateway"].includes(p.provider as string)) return false;

  // EVERY number is recomputed from the rows — a liar cannot reload.
  const jobIds = new Set(JOBS.map((j) => j.id));
  const skillIds = new Set(SKILL_CATALOG.map((s) => s.id));
  let skip = 0;
  let bench = 0;
  let adopt = 0;
  let errors = 0;
  const seenPair = new Set<string>();
  for (const raw of p.items as unknown[]) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
    const it = raw as SkillBatchItem;
    if (typeof it.id !== "string" || typeof it.state !== "string" || it.state.length === 0) return false;
    if (!jobIds.has(it.jobId) || !skillIds.has(it.skillId)) return false;
    if (it.id !== `${it.jobId}/${it.skillId}`) return false;
    if (seenPair.has(it.id)) return false; // the same pair twice = a padded tally
    seenPair.add(it.id);
    if (typeof it.error === "string") {
      errors += 1;
      if (it.result !== undefined) return false; // a row may not carry both
      continue;
    }
    if (!isSkillPairResult(it.result)) return false;
    const r = it.result;
    // the ladder REPLAYED on the row's own signals — the verdict the
    // disk carries must be the verdict the code would call now
    const replay = decideSkillVerdict({ fit: r.fit, risk: r.risk, solo: r.solo, confidence: r.confidence }, gates);
    if (replay.verdict !== r.verdict) return false;
    if (r.verdict === "skip") skip += 1;
    else if (r.verdict === "bench") bench += 1;
    else adopt += 1;
  }
  const t = p.totals as SkillBatchReport["totals"] | undefined;
  if (!t) return false;
  if (t.skip !== skip || t.bench !== bench || t.adopt !== adopt || t.errors !== errors) return false;
  if (skip + bench + adopt + errors !== p.items.length) return false;
  if (t.jobs !== new Set(p.items.map((x) => x.jobId)).size) return false;
  if (t.compared !== skip + bench + adopt) return false;
  // the fold itself is RECOMPUTED, not accepted
  const fold = foldJobCoverage(p.items, gates);
  if (!Array.isArray(p.jobs) || p.jobs.length !== fold.length) return false;
  for (let i = 0; i < fold.length; i++) {
    const a = p.jobs[i];
    const b = fold[i];
    if (!isJobRollup(a, jobIds)) return false;
    if (a.jobId !== b.jobId || a.coverage !== b.coverage || a.skipped !== b.skipped || a.errored !== b.errored) return false;
    if (a.adopted.join(",") !== b.adopted.join(",") || a.benched.join(",") !== b.benched.join(",")) return false;
    if (a.soloSkill !== b.soloSkill) return false;
  }
  return true;
}

/** Recomputed FROM THE ROWS — errors ≤ compared is structural. */
export function skillsRunSummary(payload: unknown): { compared: number; errors: number } {
  const p = payload as SkillBatchReport;
  let errors = 0;
  for (const it of p.items) if (typeof it.error === "string") errors += 1;
  return { compared: p.items.length, errors };
}

/* ------------------------------------------------------------------ *
 * D8 export — one row per pair, stable column order.
 * ------------------------------------------------------------------ */

export function skillsExportRows(report: SkillBatchReport): Record<string, string | number | boolean | null>[] {
  const cols = (extra: Partial<Record<string, string | number | boolean | null>> = {}) => ({
    pair: "",
    job: "",
    skill: "",
    fit: "",
    risk: "",
    solo: "",
    confidence: "",
    verdict: "",
    in_tokens: "",
    out_tokens: "",
    error: "",
    ...extra,
  });
  return report.items.map((it) => {
    if (it.error) return cols({ pair: it.id, job: it.jobId, skill: it.skillId, error: it.error });
    const r = it.result!;
    return cols({
      pair: it.id,
      job: it.jobId,
      skill: it.skillId,
      fit: r.fit.toFixed(2),
      risk: r.risk.toFixed(2),
      solo: r.solo.toFixed(2),
      confidence: r.confidence.toFixed(2),
      verdict: r.verdict,
      in_tokens: r.usage.input_tokens,
      out_tokens: r.usage.output_tokens,
      error: "",
    });
  });
}

/** The job fold, exported alongside the pairs — coverage in one row each. */
export function skillsJobExportRows(report: SkillBatchReport): Record<string, string | number | boolean | null>[] {
  const cols = (extra: Partial<Record<string, string | number | boolean | null>> = {}) => ({
    job: "",
    title: "",
    coverage: "",
    adopted: "",
    benched: "",
    skipped: "",
    errored: "",
    solo_skill: "",
    ...extra,
  });
  return report.jobs.map((j) =>
    cols({
      job: j.jobId,
      title: j.title,
      coverage: j.coverage,
      adopted: j.adopted.join(" "),
      benched: j.benched.join(" "),
      skipped: j.skipped,
      errored: j.errored,
      solo_skill: j.soloSkill ?? "",
    }),
  );
}
