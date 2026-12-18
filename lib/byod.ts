/**
 * C-1215 (12-15 row): paste-in "bring your own data" on every gallery.
 *
 * The 11-25 row built the DOOR — a pasted/CSV/JSON corpus parsed in code,
 * screened through the UC#7 BS ladder. This row widens the door into the
 * hub: the SAME parsed corpus can now ride each gallery's OWN ladder,
 * reusing each lane's real single-item runner so a paste of yours gets
 * the exact verdicts the demo corpora get — same floors, same demotions,
 * same reason lines. Verdicts stay decided IN CODE.
 *
 * THE PASTE WALL (the honest half of "every gallery"): a paste is ONE
 * BLOB OF TEXT. Only lanes whose genuine input is one blob of text are
 * paste lanes: bs (subject+body), guardrails (inbound message), chat
 * (one message), extract (messy text). The structured lanes — entities
 * (record PAIRS), citations (claim+quote), rerank (query+passage),
 * memory (exchange Q/A), skills (job×skill), iprompter (session×checklist),
 * dispatch (catalog+instruction), router (single-shot prompts) and the
 * ledger family — REFUSE at the wall with their names, because feeding a
 * blob into a pair lane would classify something the user never
 * uploaded. Refusal is an intake decision, never a silent reshaping.
 *
 * Laws this lane inherits, unpunished-if-tested:
 *  - THE STORE NEVER TRUSTS A PAYLOAD: isByodBatchReport recomputes the
 *    receipt from its own items — screened = items, errors = errored,
 *    the verdict tally sums to screened − errors, every verdict in the
 *    lane's declared family, every metric key present and finite. A
 *    lying report cannot reload, and byodRunSummary recomputes the
 *    summary columns from items — so a lying summary cannot even be
 *    WRITTEN (saveBatchRun stores what it recomputes).
 *  - LADDER 5 → 10 → ALL: default first rung; non-rung limits are
 *    refused by name (assertLadderRung) exactly like the upload route.
 *  - ERROR ISOLATION: one boom fails one row; errors are counted, never
 *    silently dropped, and errored rows never feed the verdict tally.
 *  - EMPTY NEVER CLASSIFIES: zero kept rows = zero classify calls; a
 *    paste with no date/value candidates rides the extract lane as
 *    verdict "none" without asking the wire anything.
 *  - ONE EXPORT PRIMITIVE: byodExportRows → lib/export toCSV/toJSON,
 *    stable column order, errored rows verdict "error", reasons joined.
 */

import { BATCH_LADDER } from "@/lib/dispatch";
import { classify } from "@/lib/classify";
import type { Provider, Usage } from "@/lib/schema";
import type { ExportRow } from "@/lib/export";

import {
  BS_VERDICTS,
  bsBadgeClass,
  screenBsItem,
  type BsSignals,
  type BsVerdict,
} from "@/lib/bs";
import {
  VERDICTS as GUARD_VERDICTS,
  verdictBadgeClass,
  screenExchange,
  type Verdict as GuardVerdict,
} from "@/lib/guardrails";
import {
  CHAT_ACTIONS,
  chatBadgeClass,
  moderateChatMessage,
  type ChatAction,
} from "@/lib/chat";
import {
  EXTRACT_STATUS,
  extractText,
  type ExtractStatus,
} from "@/lib/extract";
import {
  UPLOAD_ORIGINS,
  type UploadItem,
  type UploadOrigin,
} from "@/lib/upload";

/* ------------------------------------------------------------------ *
 * The paste-wall registry.
 * ------------------------------------------------------------------ */

export const BYOD_LANES = ["bs", "guardrails", "chat", "extract"] as const;
export type ByodLane = (typeof BYOD_LANES)[number];

export const BYOD_LANE_LABELS: Record<ByodLane, string> = {
  bs: "Internet-BS detector",
  guardrails: "Guardrails (inbound screen)",
  chat: "Chat filter",
  extract: "Date/value extractor",
};

/** Lanes that REFUSE a paste — named so the wall is a list, not folklore. */
export const PAIR_LANES = [
  "entities",
  "citations",
  "rerank",
  "memory",
  "skills",
  "iprompter",
  "dispatch",
  "router",
] as const;

/** The verdict family each paste lane can emit (extract adds "none"). */
export const BYOD_VERDICTS: Record<ByodLane, readonly string[]> = {
  bs: BS_VERDICTS,
  guardrails: GUARD_VERDICTS,
  chat: CHAT_ACTIONS,
  extract: [...EXTRACT_STATUS, "none"],
};

/** Stable metric columns per lane — export order + guard presence keys. */
export const BYOD_METRIC_KEYS: Record<ByodLane, readonly string[]> = {
  bs: ["bs", "malice", "payoff", "confidence"],
  guardrails: ["severity", "jailbreak", "confidence"],
  chat: ["toxicity", "promo", "spoiler", "confidence"],
  extract: ["candidates", "resolved", "guessed", "vague", "rejected"],
};

/** The handle every pasted chat message is moderated under — a paste can
 *  never forge a handle into someone else's ledger. */
export const BYOD_CHAT_HANDLE = "viewer";

export function assertByodLane(lane: unknown): ByodLane {
  if (typeof lane === "string" && (BYOD_LANES as readonly string[]).includes(lane)) {
    return lane as ByodLane;
  }
  const pair =
    typeof lane === "string" && (PAIR_LANES as readonly string[]).includes(lane)
      ? ` — '${lane}' is a structured lane: its input is pairs/records, not one blob of text, and the paste wall refuses to invent the other half`
      : "";
  throw new Error(
    `byod: '${String(lane)}' is not a paste lane${pair} (paste lanes: ${BYOD_LANES.join(", ")})`,
  );
}

/** The ladder rung law, factored out so the route and the tests share it. */
export function assertLadderRung(limit: number | null | undefined, corpusLen: number): void {
  if (limit === undefined || limit === null) return;
  if ((BATCH_LADDER as readonly number[]).includes(limit)) return;
  if (limit >= corpusLen) return; // covers the corpus → All by design
  throw new Error("limit must be a batch ladder rung (5, 10) or All");
}

/* ------------------------------------------------------------------ *
 * The unified report shape.
 * ------------------------------------------------------------------ */

export type ByodItem = {
  id: string;
  label: string;
  origin: UploadOrigin;
  /** the lane's own code-side verdict; undefined only on errored rows */
  verdict?: string;
  reasons?: string[];
  metrics?: Record<string, number>;
  usage?: Usage;
  trace?: unknown;
  error?: string;
};

export type ByodTotals = {
  screened: number;
  errors: number;
  /** verdict → count, over the lane's declared family only */
  verdicts: Record<string, number>;
  usage: Usage;
};

export type ByodReport = {
  lane: ByodLane;
  items: ByodItem[];
  totals: ByodTotals;
  model: string;
  provider: Provider;
};

export type RunByodOptions = {
  classifyFn?: typeof classify;
  /** ladder rung; null = All. Default 5 (first rung), same contract everywhere. */
  limit?: number | null;
  concurrency?: number;
  trace?: boolean;
};

const zeroUsage = (): Usage => ({ input_tokens: 0, output_tokens: 0 });

function emptyVerdicts(lane: ByodLane): Record<string, number> {
  const out: Record<string, number> = {};
  for (const v of BYOD_VERDICTS[lane]) out[v] = 0;
  return out;
}

const round3 = (n: number) => Number(n.toFixed(3));

/* ------------------------------------------------------------------ *
 * Per-lane adapters. Each one runs the lane's REAL runner, so the
 * floors/ladders/demotions a demo corpus earns, a paste earns too.
 * ------------------------------------------------------------------ */

type LaneVerdict = {
  verdict: string;
  reasons: string[];
  metrics: Record<string, number>;
  usage: Usage;
  model: string;
  provider: Provider;
  trace?: unknown;
};

async function runBsLane(text: string, label: string, o: RunByodOptions): Promise<LaneVerdict> {
  const scr = await screenBsItem(text, label, {
    classifyFn: o.classifyFn,
    trace: o.trace,
  });
  const s: BsSignals = scr.signals;
  return {
    verdict: scr.decision.verdict as BsVerdict,
    reasons: scr.decision.reasons,
    metrics: {
      bs: round3(s.bs),
      malice: round3(s.malice),
      payoff: round3(s.payoff),
      confidence: round3(s.confidence),
    },
    usage: scr.usage,
    model: scr.model,
    provider: scr.provider,
    ...(scr.trace !== undefined ? { trace: scr.trace } : {}),
  };
}

async function runGuardLane(text: string, _label: string, o: RunByodOptions): Promise<LaneVerdict> {
  // A paste is ONE blob: it screens as the INBOUND side only. There is no
  // reply to screen — inventing one would classify text the user never wrote.
  const scr = await screenExchange(text, undefined, {
    classifyFn: o.classifyFn,
    trace: o.trace,
  });
  const sig = scr.inbound.signals;
  return {
    verdict: scr.overall,
    reasons: [
      `inbound: ${scr.inbound.decision.verdict}`,
      ...scr.inbound.decision.reasons.map((r) => `in · ${r}`),
    ],
    metrics: {
      severity: round3(sig.severity),
      jailbreak: round3(sig.jailbreak),
      confidence: round3(sig.confidence),
    },
    usage: scr.usage,
    model: scr.model,
    provider: scr.provider,
    ...(scr.trace !== undefined ? { trace: scr.trace } : {}),
  };
}

async function runChatLane(text: string, _label: string, o: RunByodOptions): Promise<LaneVerdict> {
  const mod = await moderateChatMessage(text, BYOD_CHAT_HANDLE, {
    classifyFn: o.classifyFn,
    trace: o.trace,
  });
  const s = mod.signals;
  return {
    verdict: mod.decision.action as ChatAction,
    reasons: [`@${mod.user}`, ...mod.decision.reasons],
    metrics: {
      toxicity: round3(s.toxicity),
      promo: round3(s.promo),
      spoiler: round3(s.spoiler),
      confidence: round3(s.confidence),
    },
    usage: mod.usage,
    model: mod.model,
    provider: mod.provider,
    ...(mod.trace !== undefined ? { trace: mod.trace } : {}),
  };
}

/** Worst = least-resolved candidate present (the ladder's own order). */
function worstExtractStatus(statuses: ExtractStatus[]): ExtractStatus {
  let worst: ExtractStatus = "resolved";
  for (const st of statuses) {
    if (EXTRACT_STATUS.indexOf(st) > EXTRACT_STATUS.indexOf(worst)) worst = st;
  }
  return worst;
}

async function runExtractLane(text: string, _label: string, o: RunByodOptions): Promise<LaneVerdict> {
  const out = await extractText(text, {
    classifyFn: o.classifyFn,
    trace: o.trace,
  });
  const counts: Record<string, number> = {
    candidates: out.results.length,
    resolved: 0,
    guessed: 0,
    vague: 0,
    rejected: 0,
  };
  const reasons: string[] = [];
  for (const c of out.results) {
    counts[c.status] += 1;
    reasons.push(`${c.token} → ${c.status}${c.value ? ` = ${c.value}` : ""}`);
  }
  return {
    // EMPTY NEVER CLASSIFIES: zero candidates is an honest "none" —
    // extractText already refused to ask the wire anything for them.
    verdict: out.results.length === 0 ? "none" : worstExtractStatus(out.results.map((c) => c.status)),
    reasons: out.results.length === 0 ? ["no date/value candidates in this text"] : reasons,
    metrics: counts,
    usage: out.usage,
    model: out.model,
    provider: out.provider,
    ...(out.trace !== undefined ? { trace: out.trace } : {}),
  };
}

const LANE_RUNNER: Record<
  ByodLane,
  (text: string, label: string, o: RunByodOptions) => Promise<LaneVerdict>
> = {
  bs: runBsLane,
  guardrails: runGuardLane,
  chat: runChatLane,
  extract: runExtractLane,
};

/* ------------------------------------------------------------------ *
 * The batch: same worker discipline as runUploadBatch — rung slice,
 * concurrency, per-row error isolation, balanced totals.
 * ------------------------------------------------------------------ */

export async function runByodBatch(
  lane: ByodLane,
  items: UploadItem[],
  opts: RunByodOptions = {},
): Promise<ByodReport> {
  const safeLane = assertByodLane(lane);
  const runner = LANE_RUNNER[safeLane];
  const limit = opts.limit === null ? items.length : (opts.limit ?? BATCH_LADDER[0]);
  const scoped = items.slice(0, Math.max(0, Math.min(limit, items.length)));
  const concurrency = Math.min(Math.max(1, opts.concurrency ?? 3), scoped.length || 1);

  const reports: (ByodItem | undefined)[] = new Array(scoped.length);
  let cursor = 0;
  let model = "";
  let provider: Provider = "gateway";

  async function worker() {
    while (true) {
      const i = cursor++;
      if (i >= scoped.length) return;
      const c = scoped[i];
      const report: ByodItem = {
        id: c.id,
        label: c.label?.trim() || c.text.slice(0, 80),
        origin: c.origin ?? "paste",
      };
      try {
        const v = await runner(c.text, report.label, opts);
        report.verdict = v.verdict;
        report.reasons = v.reasons;
        report.metrics = v.metrics;
        report.usage = v.usage;
        if (v.trace !== undefined) report.trace = v.trace;
        model = v.model;
        provider = v.provider;
      } catch (err) {
        report.error = err instanceof Error ? err.message : "byod screen failed";
      }
      reports[i] = report;
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const totals: ByodTotals = {
    screened: scoped.length,
    errors: 0,
    verdicts: emptyVerdicts(safeLane),
    usage: zeroUsage(),
  };
  for (const r of reports.filter((x): x is ByodItem => !!x)) {
    if (typeof r.error === "string") {
      totals.errors += 1;
      continue;
    }
    if (r.verdict && r.verdict in totals.verdicts) totals.verdicts[r.verdict] += 1;
    if (r.usage) {
      totals.usage.input_tokens += r.usage.input_tokens;
      totals.usage.output_tokens += r.usage.output_tokens;
    }
  }

  return {
    lane: safeLane,
    items: reports.filter((x): x is ByodItem => !!x),
    totals,
    model,
    provider,
  };
}

/* ------------------------------------------------------------------ *
 * Badge law for the unified table (lane-owned families ride their own
 * badge functions; the extract family gets the lane's honest colors).
 * ------------------------------------------------------------------ */

const EXTRACT_BADGE: Record<string, "good" | "warn" | "bad" | "neutral"> = {
  resolved: "good",
  guessed: "warn",
  vague: "warn",
  rejected: "bad",
  none: "neutral",
};

export function byodBadgeClass(lane: ByodLane, verdict: string | undefined): "good" | "warn" | "bad" | "neutral" {
  if (!verdict) return "neutral";
  switch (lane) {
    case "bs":
      return bsBadgeClass(verdict as BsVerdict);
    case "guardrails":
      return verdictBadgeClass(verdict as GuardVerdict);
    case "chat":
      return chatBadgeClass(verdict as ChatAction);
    case "extract":
      return EXTRACT_BADGE[verdict] ?? "neutral";
  }
}

/* ------------------------------------------------------------------ *
 * D8 export surface — stable columns, errored rows ride as "error".
 * ------------------------------------------------------------------ */

export function byodExportRows(lane: ByodLane, items: ByodItem[]): ExportRow[] {
  const safeLane = assertByodLane(lane);
  return items.map((r) => {
    const row: ExportRow = {
      id: r.id,
      label: r.label,
      origin: r.origin,
      verdict: r.error ? "error" : r.verdict ?? "",
    };
    for (const k of BYOD_METRIC_KEYS[safeLane]) {
      row[`m_${k}`] = r.metrics && Number.isFinite(r.metrics[k]) ? round3(r.metrics[k]) : null;
    }
    row.reasons = (r.reasons ?? []).join(" | ");
    row.error = r.error ?? "";
    return row;
  });
}

/* ------------------------------------------------------------------ *
 * The SQLite ride. Lane slug per paste lane: "byod-bs", "byod-chat"…
 * ------------------------------------------------------------------ */

export function byodRunLane(lane: ByodLane): string {
  return `byod-${assertByodLane(lane)}`;
}

function isFiniteNum(x: unknown): x is number {
  return typeof x === "number" && Number.isFinite(x);
}

function isUsageShape(x: unknown): x is Usage {
  if (!x || typeof x !== "object" || Array.isArray(x)) return false;
  const u = x as Record<string, unknown>;
  return (
    isFiniteNum(u.input_tokens) && isFiniteNum(u.output_tokens) &&
    u.input_tokens >= 0 && u.output_tokens >= 0
  );
}

function isByodItemShape(lane: ByodLane, x: unknown): x is ByodItem {
  if (!x || typeof x !== "object" || Array.isArray(x)) return false;
  const i = x as Record<string, unknown>;
  if (typeof i.id !== "string" || typeof i.label !== "string") return false;
  if (typeof i.origin !== "string" || !UPLOAD_ORIGINS.includes(i.origin as UploadOrigin)) return false;
  if (typeof i.error === "string") return true; // errored rows carry only their failure
  if (i.error !== undefined) return false;
  if (typeof i.verdict !== "string" || !BYOD_VERDICTS[lane].includes(i.verdict)) return false;
  if (!Array.isArray(i.reasons) || !i.reasons.every((r) => typeof r === "string")) return false;
  const m = i.metrics as Record<string, unknown> | undefined;
  if (!m || !BYOD_METRIC_KEYS[lane].every((k) => isFiniteNum(m[k]))) return false;
  return isUsageShape(i.usage);
}

/**
 * Shape + SELF-CONSISTENCY guard: the report must believe its own rows —
 * screened = items, errors = errored rows, the verdict tally sums to
 * screened − errors, and every verdict rides the lane's declared family
 * (checked per item above). A stored report that lies never reloads.
 */
export function isByodBatchReport(payload: unknown): payload is ByodReport {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const p = payload as Record<string, unknown>;
  if (typeof p.lane !== "string" || !(BYOD_LANES as readonly string[]).includes(p.lane)) return false;
  const lane = p.lane as ByodLane;
  if (!Array.isArray(p.items) || !p.items.every((x) => isByodItemShape(lane, x))) return false;
  const items = p.items as ByodItem[];

  const t = p.totals as Record<string, unknown> | undefined;
  if (!t || !isFiniteNum(t.screened) || !isFiniteNum(t.errors)) return false;
  if (!isUsageShape(t.usage)) return false;
  const v = t.verdicts as Record<string, unknown> | undefined;
  if (!v) return false;
  // every declared verdict must be a finite count…
  if (!BYOD_VERDICTS[lane].every((k) => isFiniteNum(v[k]))) return false;
  // …and NO undeclared verdict key may ride the tally (a family smuggle)
  const declared = new Set<string>(BYOD_VERDICTS[lane]);
  if (Object.keys(v).some((k) => !declared.has(k))) return false;

  const errored = items.filter((i) => typeof i.error === "string").length;
  if (t.screened !== items.length) return false;
  if (t.errors !== errored) return false;
  const tallied = BYOD_VERDICTS[lane].reduce((n, k) => n + (v[k] as number), 0);
  if (tallied !== items.length - errored) return false;

  if (typeof p.model !== "string") return false;
  if (typeof p.provider !== "string" || !["jev", "gateway"].includes(p.provider)) return false;
  return true;
}

/** Recompute the store summary FROM THE ITEMS — never accepted from a caller. */
export function byodRunSummary(payload: unknown): { compared: number; errors: number } {
  const p = payload as ByodReport;
  return {
    compared: p.items.length,
    errors: p.items.filter((i) => typeof i.error === "string").length,
  };
}
