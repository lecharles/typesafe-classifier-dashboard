import { classify } from "@/lib/classify";
import { compareResults, latencyLabel, type Agreement } from "@/lib/compare";
import { BATCH_LADDER } from "@/lib/dispatch";
import { emails, type Email } from "@/data/emails";
import { videos, type Video } from "@/data/youtube";
import { EMAIL_QUESTIONS, YOUTUBE_QUESTIONS } from "@/data/questions";
import { bsQuestions, buildBsCorpus } from "@/lib/bs";
import { chatQuestions, buildChatCorpus } from "@/lib/chat";
import { entityQuestions, buildEntityCorpus } from "@/lib/entities";
import { memoryQuestions, curateState } from "@/lib/memory";
import { memoryCandidates } from "@/data/memory-candidates";
import { extractQuestions, extractState, detectCandidates } from "@/lib/extract";
import { extractionCorpus } from "@/data/extraction-corpus";
import {
  buildCalibrationTable,
  calPointsFromItems,
  type CalibrationTable,
  type HarnessDerivation,
} from "@/lib/calibration";
import type { ExportRow } from "@/lib/export";
import type { Answer, ClassifyResult, Provider, Question, Usage } from "@/lib/schema";

/**
 * D14 (11-14 calendar row): the emulated-vs-Jev comparison harness.
 *
 * Runs the SAME state through BOTH backends — the real TypeSafe/Jev System
 * One API and the primitives emulated over the Vercel AI Gateway — and lets
 * CODE (lib/compare's answersMatch, never a free-model "do these agree?")
 * decide per question whether they match. The headline number is the
 * agreement rate: how much of the app's behavior survives swapping the
 * emulated primitives for the real API.
 *
 * HARNESS v2 (C-1205, 12-05 row): agreement + calibration ACROSS ALL
 * DATASETS. The corpus grew from two dashboards to the seven shipped
 * single-call lanes (emails, youtube, bs, chat, entities, memory,
 * extract) — each dataset rides ITS OWN lane's real state builders and
 * question sets, so the harness never invents a state the dashboard
 * would not classify. And every report now carries, per dataset AND
 * overall: the agreement roll-up, plus the calibration table the
 * 11-26 lane defines (agreement-as-correctness — a match is a hit, a
 * diff is a miss, an n/a side is EXCLUDED AND COUNTED, never graded
 * either way). Empty datasets stay visible with zeros, same law as
 * empty bins.
 *
 * Lane discipline holds: batch 5 → 10 → All, a failure on one item (or one
 * side of one item) is isolated to that item's report, and the full corpus
 * run stays cheap on gateway credits.
 */

/* ------------------------------------------------------------------ *
 * Datasets + state builders (identical to the live dashboards).
 * ------------------------------------------------------------------ */

export type HarnessDatasetId =
  | "emails"
  | "youtube"
  | "bs"
  | "chat"
  | "entities"
  | "memory"
  | "extract";

export const HARNESS_DATASETS: { id: HarnessDatasetId; label: string }[] = [
  { id: "emails", label: "Email triage (40)" },
  { id: "youtube", label: "YouTube analyzer (50)" },
  { id: "bs", label: "Internet-BS unified (90)" },
  { id: "chat", label: "Chat stream (28)" },
  { id: "entities", label: "Entity audit (25)" },
  { id: "memory", label: "Memory candidates (14)" },
  { id: "extract", label: "Value extraction (16)" },
];

/** Every shipped dataset id, in registry order. */
export const ALL_HARNESS_DATASETS: HarnessDatasetId[] = HARNESS_DATASETS.map((d) => d.id);

/** The v1 default pair — kept honest: the home dashboard and the regression walk ride it. */
export const DEFAULT_HARNESS_DATASETS: HarnessDatasetId[] = ["emails", "youtube"];

export type HarnessItem = {
  id: string;
  dataset: HarnessDatasetId;
  state: string;
};

/** Same email state the /emails dashboard classifies. */
export function emailState(e: Email): string {
  return `Subject: ${e.subject}\n\n${e.body}`;
}

/** Same video state the /youtube dashboard classifies. */
export function videoState(v: Video): string {
  return `Title: ${v.title}\nChannel: ${v.channel}\nDescription: ${v.description}`;
}

export function questionsForDataset(id: HarnessDatasetId): Record<string, Question> {
  switch (id) {
    case "emails":
      return EMAIL_QUESTIONS;
    case "youtube":
      return YOUTUBE_QUESTIONS;
    case "bs":
      return bsQuestions();
    case "chat":
      return chatQuestions();
    case "entities":
      return entityQuestions();
    case "memory":
      return memoryQuestions();
    case "extract":
      return extractQuestions();
  }
}

/** The bundled comparison corpus: every email + every video (the v1 default),
 *  or any selection over the seven shipped single-call lanes. */
export function buildHarnessItems(
  datasets: HarnessDatasetId[] = DEFAULT_HARNESS_DATASETS,
): HarnessItem[] {
  const out: HarnessItem[] = [];
  if (datasets.includes("emails")) {
    for (const e of emails) out.push({ id: e.id, dataset: "emails", state: emailState(e) });
  }
  if (datasets.includes("youtube")) {
    for (const v of videos) out.push({ id: `yt-${v.id}`, dataset: "youtube", state: videoState(v) });
  }
  // v2 datasets: each rides its lane's REAL corpus builder + state, so the
  // harness compares exactly what the dashboard classifies. Ids are prefixed
  // per dataset — the bs lane reuses the email/video states, and the chat and
  // memory corpora both open their ids with m; a prefix keeps every id unique.
  if (datasets.includes("bs")) {
    for (const b of buildBsCorpus()) out.push({ id: `bs-${b.id}`, dataset: "bs", state: b.state });
  }
  if (datasets.includes("chat")) {
    for (const c of buildChatCorpus()) out.push({ id: `chat-${c.id}`, dataset: "chat", state: c.state });
  }
  if (datasets.includes("entities")) {
    for (const p of buildEntityCorpus()) out.push({ id: `ent-${p.id}`, dataset: "entities", state: p.state });
  }
  if (datasets.includes("memory")) {
    for (const m of memoryCandidates)
      out.push({ id: `mem-${m.id}`, dataset: "memory", state: curateState(m.request, m.answer) });
  }
  if (datasets.includes("extract")) {
    // one harness item per snippet, anchored on the lane's OWN deterministic
    // in-code detector: the first detected candidate token rides the lane's
    // extractState(context, token). A snippet with nothing to detect has no
    // state to compare — skipped honestly (tests pin 16 of 17 snippets carry
    // a candidate), never classified against an empty CANDIDATE.
    for (const s of extractionCorpus) {
      const dets = detectCandidates(s.text);
      if (dets.length === 0) continue;
      out.push({ id: `ext-${s.id}`, dataset: "extract", state: extractState(s.text, dets[0].token) });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Per-side outcome + display decisions.
 * ------------------------------------------------------------------ */

export type HarnessSide = {
  provider: Provider;
  ok: boolean;
  answers?: Record<string, Answer>;
  model?: string;
  usage?: Usage;
  latency_ms?: number;
  error?: string;
};

/** Reduce one answer to a human label: the option key, the level name, yes/no. */
export function decisionLabel(q: Question | undefined, a: Answer | undefined): string | null {
  if (!a) return null;
  switch (a.type) {
    case "choice":
      return a.choice;
    case "score": {
      const levels = q && q.type === "score" ? q.criteria : undefined;
      const idx =
        levels && levels.length > 0
          ? Math.max(0, Math.min(Math.round(a.score), levels.length - 1))
          : Math.round(a.score);
      const name = levels?.[idx];
      return name ? `${idx} · ${name}` : String(idx);
    }
    case "noul":
      return a.noul >= 0.5 ? "yes" : "no";
  }
}

/** Display decisions for every question id a side answered. */
export function sideDecisions(
  side: HarnessSide,
  questions: Record<string, Question>,
): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const id of Object.keys(questions)) {
    out[id] = decisionLabel(questions[id], side.answers?.[id]);
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Item-level comparison — pure, testable, CODE decides agreement.
 * ------------------------------------------------------------------ */

export type ItemStatus = "match" | "diff" | "na";

export type HarnessItemReport = {
  id: string;
  dataset: HarnessDatasetId;
  status: ItemStatus;
  agreement: Record<string, Agreement>;
  diffQuestions: string[];
  jev: HarnessSide;
  emulated: HarnessSide;
  jevDecisions: Record<string, string | null>;
  emulatedDecisions: ReportDecisions;
};

type ReportDecisions = Record<string, string | null>;

/**
 * Compare two (possibly missing) results: match when both sides answered and
 * every question agrees; diff when both answered but something disagrees;
 * n/a when either side failed or lacks the question. Reuses the exact
 * answersMatch semantics the Playground's ask-both mode uses.
 */
export function compareSides(
  jev: HarnessSide,
  emulated: HarnessSide,
): { status: ItemStatus; agreement: Record<string, Agreement>; diffQuestions: string[] } {
  if (!jev.ok || !emulated.ok) {
    return { status: "na", agreement: {}, diffQuestions: [] };
  }
  const jevResult: ClassifyResult = {
    answers: jev.answers ?? {},
    usage: jev.usage ?? { input_tokens: 0, output_tokens: 0 },
    model: jev.model ?? "",
    provider: "jev",
  };
  const gwResult: ClassifyResult = {
    answers: emulated.answers ?? {},
    usage: emulated.usage ?? { input_tokens: 0, output_tokens: 0 },
    model: emulated.model ?? "",
    provider: "gateway",
  };
  const agreement = compareResults(jevResult, gwResult);
  const diffQuestions = Object.keys(agreement).filter((id) => agreement[id] === "diff");
  const na = Object.keys(agreement).some((id) => agreement[id] === "n/a");
  const status: ItemStatus = na ? "na" : diffQuestions.length > 0 ? "diff" : "match";
  return { status, agreement, diffQuestions };
}

export function harnessStatusBadgeClass(s: ItemStatus): "good" | "warn" | "neutral" {
  return s === "match" ? "good" : s === "diff" ? "warn" : "neutral";
}

export function agreementBadgeClass(a: Agreement): "good" | "warn" | "neutral" {
  return a === "match" ? "good" : a === "diff" ? "warn" : "neutral";
}

/* ------------------------------------------------------------------ *
 * Totals — the agreement rate is the product answer of this page.
 * ------------------------------------------------------------------ */

export type QuestionAgreement = {
  match: number;
  diff: number;
  na: number;
  /** match / (match + diff), or null when nothing comparable. */
  rate: number | null;
};

export type HarnessTotals = {
  items: number;
  compared: number;
  matches: number;
  diffs: number;
  na: number;
  jevErrors: number;
  emulatedErrors: number;
  /** matches / compared, or null when no item completed on both sides. */
  agreementRate: number | null;
  perQuestion: Record<string, QuestionAgreement>;
  jevUsage: Usage;
  emulatedUsage: Usage;
  jevModel: string;
  emulatedModel: string;
  jevAvgLatency: number | null;
  emulatedAvgLatency: number | null;
  jevP95Latency: number | null;
  emulatedP95Latency: number | null;
};

function avg(xs: number[]): number | null {
  return xs.length === 0 ? null : xs.reduce((a, b) => a + b, 0) / xs.length;
}

/** Nearest-rank p95 (no interpolation): ceil(0.95·n)th of the sorted list. */
export function p95(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const sorted = [...xs].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(0.95 * sorted.length) - 1));
  return sorted[idx];
}

export function computeHarnessTotals(
  reports: HarnessItemReport[],
  questionsFor: (dataset: HarnessDatasetId) => Record<string, Question> = questionsForDataset,
): HarnessTotals {
  const totals: HarnessTotals = {
    items: reports.length,
    compared: 0,
    matches: 0,
    diffs: 0,
    na: 0,
    jevErrors: 0,
    emulatedErrors: 0,
    agreementRate: null,
    perQuestion: {},
    jevUsage: { input_tokens: 0, output_tokens: 0 },
    emulatedUsage: { input_tokens: 0, output_tokens: 0 },
    jevModel: "",
    emulatedModel: "",
    jevAvgLatency: null,
    emulatedAvgLatency: null,
    jevP95Latency: null,
    emulatedP95Latency: null,
  };
  const jevLat: number[] = [];
  const gwLat: number[] = [];

  for (const r of reports) {
    if (r.status === "match") totals.matches += 1;
    else if (r.status === "diff") totals.diffs += 1;
    else totals.na += 1;
    if (!r.jev.ok) totals.jevErrors += 1;
    if (!r.emulated.ok) totals.emulatedErrors += 1;
    if (r.jev.usage) {
      totals.jevUsage.input_tokens += r.jev.usage.input_tokens;
      totals.jevUsage.output_tokens += r.jev.usage.output_tokens;
    }
    if (r.emulated.usage) {
      totals.emulatedUsage.input_tokens += r.emulated.usage.input_tokens;
      totals.emulatedUsage.output_tokens += r.emulated.usage.output_tokens;
    }
    if (r.jev.model) totals.jevModel = r.jev.model;
    if (r.emulated.model) totals.emulatedModel = r.emulated.model;
    if (typeof r.jev.latency_ms === "number") jevLat.push(r.jev.latency_ms);
    if (typeof r.emulated.latency_ms === "number") gwLat.push(r.emulated.latency_ms);

    if (r.status === "match" || r.status === "diff") {
      totals.compared += 1;
      // Only questions both declared AND answered contribute to the rate.
      for (const qid of Object.keys(questionsFor(r.dataset))) {
        const a = r.agreement[qid];
        if (!a) continue;
        const row = (totals.perQuestion[qid] ??= { match: 0, diff: 0, na: 0, rate: null });
        if (a === "match") row.match += 1;
        else if (a === "diff") row.diff += 1;
        else row.na += 1;
      }
    }
  }

  totals.agreementRate = totals.compared > 0 ? totals.matches / totals.compared : null;
  for (const row of Object.values(totals.perQuestion)) {
    const denom = row.match + row.diff;
    row.rate = denom > 0 ? row.match / denom : null;
  }
  totals.jevAvgLatency = avg(jevLat);
  totals.emulatedAvgLatency = avg(gwLat);
  totals.jevP95Latency = p95(jevLat);
  totals.emulatedP95Latency = p95(gwLat);
  return totals;
}

export function agreementRateLabel(rate: number | null): string {
  return rate === null ? "—" : `${(rate * 100).toFixed(1)}%`;
}

/** Reuses lib/compare's latencyLabel so both pages speak the same units. */
export function sideLatencyLabel(side: HarnessSide): string {
  return latencyLabel(side.latency_ms);
}

/* ------------------------------------------------------------------ *
 * HARNESS v2 (C-1205): agreement + calibration ACROSS ALL DATASETS.
 *
 * computeDatasetAgreement answers "does the emulated stack agree with
 * Jev, per corpus?" and calibrateHarness answers "and when they DISAGREE,
 * was the confident side the right one?" — the 11-26 calibration law
 * (agreement-as-correctness) run per dataset AND overall, inside every
 * report. Empty datasets are shown with zeros, never skipped: the same
 * law as the calibration lane's empty bins.
 * ------------------------------------------------------------------ */

export type DatasetAgreement = {
  items: number;
  compared: number;
  matches: number;
  diffs: number;
  na: number;
  /** matches / compared, or null when this dataset has nothing comparable. */
  agreementRate: number | null;
};

export type HarnessCalEntry = {
  /** the full ten-bin table (empty bins included) — the receipt, not a summary */
  table: CalibrationTable;
  /** table.points, restated for row-level readers */
  points: number;
  ece: number | null;
  overallAccuracy: number | null;
  verdict: string;
  /** the derivation receipt: what the numbers looked at and what they refused to grade */
  counts: HarnessDerivation["counts"];
};

export type HarnessCalibration = {
  all: HarnessCalEntry;
  byDataset: Record<HarnessDatasetId, HarnessCalEntry>;
};

export function computeDatasetAgreement(
  reports: HarnessItemReport[],
): Record<HarnessDatasetId, DatasetAgreement> {
  const out = {} as Record<HarnessDatasetId, DatasetAgreement>;
  for (const { id } of HARNESS_DATASETS) {
    out[id] = { items: 0, compared: 0, matches: 0, diffs: 0, na: 0, agreementRate: null };
  }
  for (const r of reports) {
    const d = out[r.dataset];
    if (!d) continue; // a client-sent dataset outside the registry never crashes the roll-up
    d.items += 1;
    if (r.status === "match") {
      d.matches += 1;
      d.compared += 1;
    } else if (r.status === "diff") {
      d.diffs += 1;
      d.compared += 1;
    } else {
      d.na += 1;
    }
  }
  for (const d of Object.values(out)) {
    d.agreementRate = d.compared > 0 ? d.matches / d.compared : null;
  }
  return out;
}

function calEntry(items: HarnessItemReport[]): HarnessCalEntry {
  const der = calPointsFromItems(items);
  const table = buildCalibrationTable(der.points);
  return {
    table,
    points: table.points,
    ece: table.ece,
    overallAccuracy: table.overallAccuracy,
    verdict: table.verdict,
    counts: der.counts,
  };
}

export function calibrateHarness(reports: HarnessItemReport[]): HarnessCalibration {
  const byDataset = {} as Record<HarnessDatasetId, HarnessCalEntry>;
  for (const { id } of HARNESS_DATASETS) {
    byDataset[id] = calEntry(reports.filter((r) => r.dataset === id));
  }
  return { all: calEntry(reports), byDataset };
}

export type HarnessAnalysis = {
  totals: HarnessTotals;
  byDataset: Record<HarnessDatasetId, DatasetAgreement>;
  calibration: HarnessCalibration;
};

/** The ONE analysis entry: runHarness uses it, and the page's localStorage
 *  restore recomputes through it — a restored receipt always shows the
 *  table its own items justify, never a stored fiction. */
export function analyzeHarness(reports: HarnessItemReport[]): HarnessAnalysis {
  return {
    totals: computeHarnessTotals(reports),
    byDataset: computeDatasetAgreement(reports),
    calibration: calibrateHarness(reports),
  };
}

/* ------------------------------------------------------------------ *
 * D8 export surface for the v2 roll-up — stable columns, run total on
 * row 0, then one row per dataset in registry order (empty shown).
 * ------------------------------------------------------------------ */

export const HARNESS_DATASET_EXPORT_COLUMNS = [
  "scope",
  "items",
  "compared",
  "matches",
  "diffs",
  "na",
  "agreementRate",
  "gradedPoints",
  "gradedAccuracy",
  "ece",
  "verdict",
  "answersSeen",
  "naExcluded",
  "noConfidenceExcluded",
  "erroredItems",
] as const;

const rate4 = (n: number | null): string | number => (n === null ? "" : Number(n.toFixed(4)));

export function harnessDatasetExportRows(
  byDataset: Record<HarnessDatasetId, DatasetAgreement>,
  calibration: HarnessCalibration,
): ExportRow[] {
  const rowFor = (
    scope: string,
    ag: DatasetAgreement,
    cal: HarnessCalEntry,
  ): ExportRow => ({
    scope,
    items: ag.items,
    compared: ag.compared,
    matches: ag.matches,
    diffs: ag.diffs,
    na: ag.na,
    agreementRate: rate4(ag.agreementRate),
    gradedPoints: cal.points,
    gradedAccuracy: rate4(cal.overallAccuracy),
    ece: rate4(cal.ece),
    verdict: cal.verdict,
    answersSeen: cal.counts.answersSeen,
    naExcluded: cal.counts.naExcluded,
    noConfidenceExcluded: cal.counts.noConfidenceExcluded,
    erroredItems: cal.counts.erroredItems,
  });
  const allAg: DatasetAgreement = { items: 0, compared: 0, matches: 0, diffs: 0, na: 0, agreementRate: null };
  for (const id of ALL_HARNESS_DATASETS) {
    const d = byDataset[id];
    allAg.items += d.items;
    allAg.compared += d.compared;
    allAg.matches += d.matches;
    allAg.diffs += d.diffs;
    allAg.na += d.na;
  }
  allAg.agreementRate = allAg.compared > 0 ? allAg.matches / allAg.compared : null;
  const rows: ExportRow[] = [rowFor("run (all datasets)", allAg, calibration.all)];
  for (const { id, label } of HARNESS_DATASETS) rows.push(rowFor(label, byDataset[id], calibration.byDataset[id]));
  return rows;
}

/* ------------------------------------------------------------------ *
 * The live runner: every item through BOTH backends.
 * ------------------------------------------------------------------ */

export type HarnessReport = {
  items: HarnessItemReport[];
  totals: HarnessTotals;
  /** v2 (C-1205): agreement per dataset — every registered dataset, zeros shown. */
  byDataset: Record<HarnessDatasetId, DatasetAgreement>;
  /** v2 (C-1205): the 11-26 calibration table per dataset AND for the whole run. */
  calibration: HarnessCalibration;
  ladder: number[];
  generatedAt: string;
};

export type RunHarnessOptions = {
  classifyFn?: typeof classify;
  /** Ladder rung; null = All. Default 5 (first rung). */
  limit?: number | null;
  /** ITEMS in flight; each item fires 2 backend calls. Default 3. */
  concurrency?: number;
  now?: () => number;
};

async function runSide(
  provider: Provider,
  item: HarnessItem,
  run: typeof classify,
  now: () => number,
): Promise<HarnessSide> {
  const questions = questionsForDataset(item.dataset);
  const t0 = now();
  try {
    const res = await run(
      { state: item.state, questions },
      { provider }, // explicit backend; NO fallback — we want each side to answer as itself
    );
    return {
      provider,
      ok: true,
      answers: res.answers,
      model: res.model,
      usage: res.usage,
      latency_ms: Math.max(0, now() - t0),
    };
  } catch (err) {
    return {
      provider,
      ok: false,
      error: err instanceof Error ? err.message : `${provider} call failed`,
      latency_ms: Math.max(0, now() - t0),
    };
  }
}

/**
 * Run the corpus through Jev AND the emulated gateway, comparing every item
 * in code. Errors are isolated per side per item (a dead Jev key still
 * yields a full emulated column and n/a rows, not a dead batch).
 */
export async function runHarness(
  items: HarnessItem[],
  opts: RunHarnessOptions = {},
): Promise<HarnessReport> {
  const run = opts.classifyFn ?? classify;
  const now = opts.now ?? (() => Date.now());
  const limit =
    opts.limit === null ? items.length : (opts.limit ?? BATCH_LADDER[0]);
  const scoped = items.slice(0, Math.max(0, Math.min(limit, items.length)));
  const concurrency = Math.min(Math.max(1, opts.concurrency ?? 3), scoped.length || 1);

  const reports: (HarnessItemReport | undefined)[] = new Array(scoped.length);
  let cursor = 0;

  async function worker() {
    while (true) {
      const i = cursor++;
      if (i >= scoped.length) return;
      const item = scoped[i];
      const [jev, emulated] = await Promise.all([
        runSide("jev", item, run, now),
        runSide("gateway", item, run, now),
      ]);
      const { status, agreement, diffQuestions } = compareSides(jev, emulated);
      const questions = questionsForDataset(item.dataset);
      reports[i] = {
        id: item.id,
        dataset: item.dataset,
        status,
        agreement,
        diffQuestions,
        jev,
        emulated,
        jevDecisions: sideDecisions(jev, questions),
        emulatedDecisions: sideDecisions(emulated, questions),
      };
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const done = reports.filter((r): r is HarnessItemReport => !!r);
  const analysis = analyzeHarness(done);
  return {
    items: done,
    totals: analysis.totals,
    byDataset: analysis.byDataset,
    calibration: analysis.calibration,
    ladder: [...BATCH_LADDER],
    generatedAt: new Date(now()).toISOString(),
  };
}
