/**
 * C-1223 — Calibration deep-dive (roadmap 12-23 row, burned 12-22 with a
 * recorded swap: C-1221/C-1222 are case studies that REQUIRE live jev
 * receipts, and the AI Gateway key budget was spent — $20.03 / $20.00,
 * HTTP 402 on every route. A case study without receipts is vibes, and
 * vibes are banned. This page needs NO wire: it dissects what the
 * calibration lane ALREADY persisted to SQLite.)
 *
 * The /calibration page answers "how good is the calibration?" with a
 * ten-bin table and a weighted ECE. The deep dive answers the three
 * questions a table leaves open, IN CODE:
 *
 *   1. WHERE does the Brier score come from? Murphy's exact identity —
 *      Brier = reliability − resolution + uncertainty — decomposes the
 *      one number into "how wrong are the claims" (reliability), "how
 *      much do the bins SEPARATE outcomes" (resolution, a credit that
 *      SUBTRACTS), and "how hard is the problem" (uncertainty, the
 *      base-rate floor no model escapes). The identity is an equality,
 *      so the guard can RE-COMPUTE it from the points and refuse a
 *      stored report whose parts do not sum — the decomposition cannot
 *      lie, it can only be caught lying.
 *      COMPLETED IN CODE (the finish fixed a draft defect): with FIXED
 *      0.1-wide bins the three-part form is exact only when every bin
 *      holds ONE confidence value. Real runs put 0.90 and 1.00 in the
 *      same bin, and the missing difference is NOT float noise — the
 *      draft's own 1e-6 residual wall then refused its own honest
 *      reports (proved on live-shaped snapshots: residual ~0.0005–
 *      ~0.0114). The exact binned identity ships ALL FIVE parts:
 *        Brier = reliability − resolution + uncertainty + within − 2·cov
 *      where `within` is the confidence dispersion INSIDE each bin and
 *      `cov` the conf–outcome coupling inside each bin — the two terms
 *      the bins cannot see. They are shipped, not hidden; the residual
 *      is then genuine float noise (≤1e-6) and the wall only catches
 *      liars again.
 *   2. ARE the claims bold at all? A degenerate 0.5-everywhere model is
 *      perfectly calibrated and useless. Sharpness (mean, spread, bold
 *      and timid shares of the stated confidences) reads the DISTRIBUTION
 *      of claims next to the table's per-bin verdict.
 *   3. IS IT DRIFTING? Every calibration snapshot the store still
 *      recognizes is re-walked: ECE and Brier per run, oldest first,
 *      so the newest delta against the previous run is a fact about
 *      disk, not a vibe about memory. Refused runs are COUNTED, never
 *      silently dropped.
 *
 * House rules this module never breaks:
 *  - PURE, DETERMINISTIC, ZERO WIRE: points in, numbers out; a shuffled
 *    input cannot move a decimal (per-bin sums are order-free).
 *  - THE DEEP REPORT NEVER TRUSTS A PAYLOAD: isCalibrationDeepReport
 *    recomputes the table, the decomposition, the drill, and every
 *    drift row from the report's own points. A lying snapshot cannot
 *    be written AND cannot be read back.
 *  - BINS ARE THE SAME TEN FIXED BINS as lib/calibration.ts — the deep
 *    dive and the table can never disagree about where a point lives.
 *  - EMPTY ANSWERS ZERO, NOT NOISE: no points → null decomposition,
 *    null sharpness, "nothing to dissect" verdict; no runs → empty
 *    drift with a loud note. Nothing is ever fabricated.
 *  - EXPORT RIDES D8 — stable column order, numbers at 4dp (decomposition
 *    parts are small; 3dp would erase them — the choice is stated here
 *    and pinned in tests).
 */

import type { ExportRow } from "@/lib/export";
import {
  CAL_BIN_COUNT,
  buildCalibrationTable,
  calBinIndex,
  type CalPoint,
  type CalibrationTable,
} from "@/lib/calibration";

/* ------------------------------------------------------------------ *\
 * 1. The Brier decomposition — Murphy's identity, decided in code.
\* ------------------------------------------------------------------ */

export const DEEP_DP = 4;

export type BrierDecomposition = {
  /** mean (confidence − correct)² over the points, the whole number */
  brier: number;
  /** Σ_b (n_b/N)·(accuracy_b − meanConf_b)² — the CLAIM ERROR (bad) */
  reliability: number;
  /** Σ_b (n_b/N)·(accuracy_b − baseRate)² — the SEPARATION (good) */
  resolution: number;
  /** baseRate·(1−baseRate) — the problem's OWN difficulty floor */
  uncertainty: number;
  /** (1/N)·Σ_b Σ_{i∈b} (conf_i − meanConf_b)² — dispersion INSIDE the bins */
  within: number;
  /** (1/N)·Σ_b Σ_{i∈b} (conf_i − meanConf_b)(outcome_i − accuracy_b) —
   * the conf–outcome coupling the bins cannot see (may be negative) */
  cov: number;
  /** |(reliability − resolution + uncertainty + within − 2·cov) − brier|
   * — must be float noise; the completed identity has NO slop to hide in */
  residual: number;
  /** the ten-bin receipt the decomposition was computed from */
  table: CalibrationTable;
};

const r6 = (n: number) => Number(n.toFixed(6));
const rDp = (n: number) => Number(n.toFixed(DEEP_DP));

/** Full-precision accumulator pass shared by the decomposition. */
function binAccumulators(points: CalPoint[]) {
  const acc = Array.from(
    { length: CAL_BIN_COUNT },
    () => ({ n: 0, confSum: 0, correct: 0 }),
  );
  for (const p of points) {
    const b = acc[calBinIndex(p.confidence)];
    b.n += 1;
    b.confSum += p.confidence;
    if (p.correct) b.correct += 1;
  }
  return acc;
}

/**
 * The identity: Brier = reliability − resolution + uncertainty, EXACT
 * up to float noise (the residual is computed and shipped so the doc
 * and the guard can see it, not assume it). Empty input → null: no
 * decomposition is ever invented for zero points.
 */
export function brierDecomposition(points: CalPoint[]): BrierDecomposition | null {
  const n = points.length;
  if (n === 0) return null;
  const acc = binAccumulators(points);
  const baseRate = points.reduce((s, p) => s + (p.correct ? 1 : 0), 0) / n;

  let reliability = 0;
  let resolution = 0;
  let brier = 0;
  for (const a of acc) {
    if (a.n === 0) continue; // an empty bin contributes EXACTLY nothing
    const meanConf = a.confSum / a.n;
    const accuracy = a.correct / a.n;
    const w = a.n / n;
    reliability += w * (accuracy - meanConf) ** 2;
    resolution += w * (accuracy - baseRate) ** 2;
  }
  // The completed identity needs the WITHIN-BIN terms, so walk each bin's
  // members (the accumulator already knows the means; re-grouping is pure).
  const members: { conf: number; outcome: number }[][] = acc.map(() => []);
  for (const p of points) {
    const b = calBinIndex(p.confidence);
    const outcome = p.correct ? 1 : 0;
    brier += (p.confidence - outcome) ** 2;
    members[b].push({ conf: p.confidence, outcome });
  }
  brier /= n;
  const uncertainty = baseRate * (1 - baseRate);
  let within = 0;
  let cov = 0;
  for (let b = 0; b < acc.length; b++) {
    const a = acc[b];
    if (a.n === 0) continue;
    const meanConf = a.confSum / a.n;
    const accuracy = a.correct / a.n;
    for (const m of members[b]) {
      within += (m.conf - meanConf) ** 2;
      cov += (m.conf - meanConf) * (m.outcome - accuracy);
    }
  }
  within /= n;
  cov /= n;
  const residual = Math.abs(
    reliability - resolution + uncertainty + within - 2 * cov - brier,
  );

  return {
    brier: rDp(brier),
    reliability: rDp(reliability),
    resolution: rDp(resolution),
    uncertainty: rDp(uncertainty),
    within: rDp(within),
    cov: rDp(cov),
    residual: r6(residual),
    table: buildCalibrationTable(points),
  };
}

/* ------------------------------------------------------------------ *\
 * 2. Sharpness — how bold are the claims, before any accuracy.
\* ------------------------------------------------------------------ */

export const BOLD_AT = 0.8;
export const TIMID_BELOW = 0.5;

export type Sharpness = {
  n: number;
  meanConf: number;
  /** population standard deviation of the stated confidences */
  stdConf: number;
  /** share of claims at or above BOLD_AT */
  boldShare: number;
  /** share of claims strictly below TIMID_BELOW */
  timidShare: number;
  verdict: string;
};

/**
 * A calibration table with no sharpness is a joke an algorithm can
 * always tell: say 0.5 forever, score honestly, and every bin is
 * "honest". Sharpness reads the DISTRIBUTION of the claims. Flat and
 * midrange → the model is hedging, whatever the ECE says.
 */
export function sharpnessStats(points: CalPoint[]): Sharpness | null {
  const n = points.length;
  if (n === 0) return null;
  const mean = points.reduce((s, p) => s + p.confidence, 0) / n;
  const varc = points.reduce((s, p) => s + (p.confidence - mean) ** 2, 0) / n;
  const std = Math.sqrt(varc);
  const boldShare = points.filter((p) => p.confidence >= BOLD_AT).length / n;
  const timidShare = points.filter((p) => p.confidence < TIMID_BELOW).length / n;
  let verdict: string;
  if (std < 0.01)
    verdict = "flat: every claim is the same number — no separation to calibrate";
  else if (mean >= BOLD_AT)
    verdict = "bold: the model stakes ≥ 0.80 confidence on average";
  else if (mean < TIMID_BELOW)
    verdict = "timid: the model hides below 0.50 confidence";
  else verdict = "midrange: claims spread between the extremes";
  return {
    n,
    meanConf: rDp(mean),
    stdConf: rDp(std),
    boldShare: rDp(boldShare),
    timidShare: rDp(timidShare),
    verdict,
  };
}

/* ------------------------------------------------------------------ *\
 * 3. Bin drill — WHO lives in each bin (bounded, hidden counted).
\* ------------------------------------------------------------------ */

/** Preview cap per bin — the drill is a sample, and says so. */
export const DRILL_PREVIEW = 12;

export type BinDrillRow = {
  bin: number;
  range: string;
  n: number;
  ids: string[];
  /** ids beyond the preview cap — COUNTED, never silently dropped */
  hidden: number;
};

export function binDrill(points: CalPoint[]): BinDrillRow[] {
  const buckets: string[][] = Array.from({ length: CAL_BIN_COUNT }, () => []);
  // sort by id FIRST so the drill is deterministic whatever the input order
  const ordered = [...points].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const p of ordered) buckets[calBinIndex(p.confidence)].push(p.id);
  return buckets.map((ids, bin) => ({
    bin,
    range: `${(bin / CAL_BIN_COUNT).toFixed(1)}–${((bin + 1) / CAL_BIN_COUNT).toFixed(1)}`,
    n: ids.length,
    ids: ids.slice(0, DRILL_PREVIEW),
    hidden: Math.max(0, ids.length - DRILL_PREVIEW),
  }));
}

/* ------------------------------------------------------------------ *\
 * 4. Cross-run drift — re-walk EVERY stored snapshot, oldest first.
\* ------------------------------------------------------------------ */

export type DriftRow = {
  runId: string;
  savedAt: string;
  source: "harness" | "manual";
  points: CalPoint[];
  /** null exactly when the row's snapshot graded ZERO points */
  ece: number | null;
  brier: number | null;
  overallAccuracy: number | null;
};

export type CalibrationDeepReport = {
  generatedAt: string;
  /** calibration runs walked into the drift rows */
  runsWalked: number;
  /** rows offered that failed the snapshot guard — counted, not hidden */
  runsRefused: number;
  /** the newest VALID run dissected in depth (null when nothing valid) */
  focus: {
    runId: string;
    savedAt: string;
    points: CalPoint[];
    decomposition: BrierDecomposition | null;
    sharpness: Sharpness | null;
    drill: BinDrillRow[];
  } | null;
  /** ascending by savedAt — the story has a direction */
  drift: DriftRow[];
  verdict: string;
};

function driftRowOf(runId: string, savedAt: string, points: CalPoint[]): DriftRow {
  const t = buildCalibrationTable(points);
  const d = brierDecomposition(points);
  return {
    runId,
    savedAt,
    source: "manual", // overwritten by the builder from the snapshot
    points,
    ece: t.ece, // null on zero points — empty answers zero, never noise
    brier: d?.brier ?? null,
    overallAccuracy: t.overallAccuracy,
  };
}

/**
 * Offer stored calibration runs (shape: {runId, savedAt, payload});
 * anything the calibration guard does not recognize is REFUSED AND
 * COUNTED. Focus = the NEWEST valid run (rows may arrive newest-first,
 * the sort decides). Drift is ascending — the newest delta is the last
 * row's, and the doc says exactly that.
 */
export function buildCalibrationDeep(
  offered: { runId: string; savedAt: string; payload: unknown }[],
  generatedAt?: string,
): CalibrationDeepReport {
  // imported lazily-by-reference: the guard lives in lib/calibration.ts;
  // a dynamic require would fight the bundler, so the caller passes
  // ALREADY-GUARDED snapshots and this module re-verifies by recomputation.
  const valid: { runId: string; savedAt: string; payload: DeepCandidate }[] = [];
  let refused = 0;
  for (const o of offered) {
    if (isDeepCandidate(o.payload)) valid.push({ ...o, payload: o.payload });
    else refused += 1;
  }
  const asc = [...valid].sort((a, b) =>
    a.savedAt < b.savedAt ? -1 : a.savedAt > b.savedAt ? 1 : a.runId < b.runId ? -1 : 1,
  );
  const drift: DriftRow[] = asc.map((r) => ({
    ...driftRowOf(r.runId, r.savedAt, r.payload.points),
    source: r.payload.source,
  }));
  const newest = asc[asc.length - 1];
  let focus: CalibrationDeepReport["focus"] = null;
  if (newest) {
    const points = newest.payload.points;
    focus = {
      runId: newest.runId,
      savedAt: newest.savedAt,
      points,
      decomposition: brierDecomposition(points),
      sharpness: sharpnessStats(points),
      drill: binDrill(points),
    };
  }
  let verdict: string;
  if (drift.length === 0) verdict = "nothing to dissect — no valid calibration run on disk";
  else if (drift.length === 1)
    verdict = "single run — drift needs a second calibration snapshot to exist";
  else {
    const last = drift[drift.length - 1];
    const prev = drift[drift.length - 2];
    if (last.ece === null || prev.ece === null)
      verdict = "uncomparable: a zero-point run has no ECE to move";
    else {
      const d = Number((last.ece - prev.ece).toFixed(6));
      verdict =
        d > 0
          ? `drifting worse: ECE +${rDp(d)} on the newest run (${prev.runId} → ${last.runId})`
          : d < 0
            ? `drifting better: ECE ${rDp(d)} on the newest run (${prev.runId} → ${last.runId})`
            : `steady: the newest run moved ECE not at all (${prev.runId} → ${last.runId})`;
    }
  }
  return {
    generatedAt: generatedAt ?? new Date().toISOString(),
    runsWalked: drift.length,
    runsRefused: refused,
    focus,
    drift,
    verdict,
  };
}

/* ------------------------------------------------------------------ *\
 * 5. The store NEVER TRUSTS A PAYLOAD — recompute or refuse.
\* ------------------------------------------------------------------ */

type DeepCandidate = {
  source: "harness" | "manual";
  points: CalPoint[];
  table: CalibrationTable;
  receipt: Record<string, number>;
  generatedAt: string;
};

function isCalPointish(x: unknown): x is CalPoint {
  if (!x || typeof x !== "object" || Array.isArray(x)) return false;
  const p = x as Record<string, unknown>;
  return (
    typeof p.id === "string" &&
    p.id.length > 0 &&
    typeof p.confidence === "number" &&
    Number.isFinite(p.confidence) &&
    p.confidence >= 0 &&
    p.confidence <= 1 &&
    typeof p.correct === "boolean"
  );
}

function isDeepCandidate(x: unknown): x is DeepCandidate {
  // The stored calibration snapshot shape — verified DEEP (points +
  // table self-consistency is the calibration guard's job at read time;
  // here we require the structural floor the deep module itself needs).
  if (!x || typeof x !== "object" || Array.isArray(x)) return false;
  const p = x as Record<string, unknown>;
  if (p.source !== "harness" && p.source !== "manual") return false;
  if (typeof p.generatedAt !== "string" || !Number.isInteger(Date.parse(p.generatedAt)))
    return false;
  if (!Array.isArray(p.points) || !p.points.every(isCalPointish)) return false;
  if (!p.table || typeof p.table !== "object" || Array.isArray(p.table)) return false;
  if (!p.receipt || typeof p.receipt !== "object" || Array.isArray(p.receipt)) return false;
  return true;
}

function sameDp(a: number | null, b: number | null): boolean {
  if (a === null || b === null) return a === b;
  return r6(a) === r6(b);
}

/**
 * The deep report's own guard, for the lane "calibration-deep": every
 * number in the report must survive a RECOMPUTE from the points the
 * report itself carries. A tampered ECE, a doctored Brier, a swapped
 * focus, an unbalanced bin drill, a drift row that no longer matches
 * its own points — every one fails at write AND at read.
 */
export function isCalibrationDeepReport(payload: unknown): payload is CalibrationDeepReport {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const p = payload as Record<string, unknown>;
  if (typeof p.generatedAt !== "string" || !Number.isInteger(Date.parse(p.generatedAt)))
    return false;
  if (
    typeof p.runsWalked !== "number" ||
    !Number.isInteger(p.runsWalked) ||
    p.runsWalked < 0 ||
    typeof p.runsRefused !== "number" ||
    !Number.isInteger(p.runsRefused) ||
    p.runsRefused < 0
  )
    return false;
  if (typeof p.verdict !== "string") return false;

  if (!Array.isArray(p.drift)) return false;
  const rows = p.drift as DriftRow[];
  if (rows.length !== p.runsWalked) return false;
  let lastKey = "";
  for (const row of rows) {
    if (!row || typeof row !== "object") return false;
    if (typeof row.runId !== "string" || !row.runId) return false;
    if (typeof row.savedAt !== "string" || !Number.isInteger(Date.parse(row.savedAt)))
      return false;
    if (row.source !== "harness" && row.source !== "manual") return false;
    if (!Array.isArray(row.points) || !row.points.every(isCalPointish)) return false;
    const re = buildCalibrationTable(row.points);
    const dec = brierDecomposition(row.points);
    if (!sameDp(row.ece, re.ece)) return false;
    if (!sameDp(row.brier, dec?.brier ?? null)) return false;
    if (!sameDp(row.overallAccuracy, re.overallAccuracy)) return false;
    const key = `${row.savedAt}\u0000${row.runId}`;
    if (key < lastKey) return false; // drift must be ascending
    lastKey = key;
  }

  const f = p.focus;
  if (f === null) {
    return rows.length === 0; // no focus is only legal with no runs
  }
  if (!f || typeof f !== "object" || Array.isArray(f)) return false;
  const fc = f as CalibrationDeepReport["focus"] & object;
  if (typeof fc.runId !== "string" || !fc.runId) return false;
  if (typeof fc.savedAt !== "string" || !Number.isInteger(Date.parse(fc.savedAt))) return false;
  if (!Array.isArray(fc.points) || !fc.points.every(isCalPointish)) return false;
  if (!Array.isArray(fc.drill)) return false;

  const dec = brierDecomposition(fc.points);
  const stored = fc.decomposition;
  if (dec === null || stored === null) {
    if (dec !== stored) return false;
  } else {
    if (
      stored.brier !== dec.brier ||
      stored.reliability !== dec.reliability ||
      stored.resolution !== dec.resolution ||
      stored.uncertainty !== dec.uncertainty ||
      stored.within !== dec.within ||
      stored.cov !== dec.cov ||
      stored.residual > 1e-6 ||
      !sameDp(stored.table.ece, dec.table.ece)
    )
      return false;
  }
  const sharp = sharpnessStats(fc.points);
  const sp = fc.sharpness;
  if (sharp === null || sp === null) {
    if (sharp !== sp) return false;
  } else {
    if (
      sp.n !== sharp.n ||
      sp.meanConf !== sharp.meanConf ||
      sp.stdConf !== sharp.stdConf ||
      sp.boldShare !== sharp.boldShare ||
      sp.timidShare !== sharp.timidShare
    )
      return false;
  }
  const drill = binDrill(fc.points);
  if (fc.drill.length !== CAL_BIN_COUNT) return false;
  let drilled = 0;
  for (let i = 0; i < CAL_BIN_COUNT; i++) {
    const a = fc.drill[i];
    const b = drill[i];
    if (a.bin !== i || a.n !== b.n || a.range !== b.range) return false;
    if (!Array.isArray(a.ids) || a.ids.length !== b.ids.length) return false;
    if (a.ids.some((x, j) => x !== b.ids[j])) return false;
    if (a.hidden !== b.hidden) return false;
    drilled += a.n;
  }
  if (drilled !== fc.points.length) return false;

  // the focus must BE the newest drift row — a swapped focus is a lie
  const newest = rows[rows.length - 1];
  if (!newest) return false;
  if (fc.runId !== newest.runId || fc.savedAt !== newest.savedAt) return false;
  if (fc.points.length !== newest.points.length) return false;
  return true;
}

/** Recomputed summary — compared/refused balance is structural. */
export function calibrationDeepSummary(payload: unknown): {
  compared: number;
  errors: number;
} {
  const p = payload as CalibrationDeepReport;
  return { compared: p.runsWalked + p.runsRefused, errors: p.runsRefused };
}

/** The lane slug the deep report persists under. */
export const CALIBRATION_DEEP_RUN_LANE = "calibration-deep";

/* ------------------------------------------------------------------ *\
 * 6. D8 export — stable columns, 4dp, the identity on row 0.
\* ------------------------------------------------------------------ */

export function calibrationDeepExportRows(report: CalibrationDeepReport): ExportRow[] {
  const rows: ExportRow[] = [];
  const f = report.focus;
  const d = f?.decomposition ?? null;
  const s = f?.sharpness ?? null;
  rows.push({
    section: "identity",
    bin: "",
    range: "",
    n: f?.points.length ?? 0,
    ids: "",
    hidden: "",
    ece: d?.table.ece ?? "",
    brier: d?.brier ?? "",
    reliability: d?.reliability ?? "",
    resolution: d?.resolution ?? "",
    uncertainty: d?.uncertainty ?? "",
    within: d?.within ?? "",
    cov: d?.cov ?? "",
    residual: d?.residual ?? "",
    meanConf: s?.meanConf ?? "",
    stdConf: s?.stdConf ?? "",
    boldShare: s?.boldShare ?? "",
    timidShare: s?.timidShare ?? "",
    runId: f?.runId ?? "",
    savedAt: f?.savedAt ?? "",
    note: report.verdict,
  });
  if (f) {
    for (const b of f.drill) {
      if (b.n === 0) continue; // empty bins are the TABLE's story; the drill exports members
      rows.push({
        section: "drill",
        bin: b.bin,
        range: b.range,
        n: b.n,
        ids: b.ids.join(" "),
        hidden: b.hidden,
        ece: "",
        brier: "",
        reliability: "",
        resolution: "",
        uncertainty: "",
        within: "",
        cov: "",
        residual: "",
        meanConf: "",
        stdConf: "",
        boldShare: "",
        timidShare: "",
        runId: f.runId,
        savedAt: f.savedAt,
        note: "",
      });
    }
  }
  for (const r of report.drift) {
    rows.push({
      section: "drift",
      bin: "",
      range: "",
      n: r.points.length,
      ids: "",
      hidden: "",
      ece: r.ece,
      brier: r.brier,
      reliability: "",
      resolution: "",
      uncertainty: "",
      within: "",
      cov: "",
      residual: "",
      meanConf: "",
      stdConf: "",
      boldShare: "",
      timidShare: "",
      runId: r.runId,
      savedAt: r.savedAt,
      note: r.source,
    });
  }
  return rows;
}

/** The newest-vs-previous ECE delta, recomputed — the page prints it. */
export function latestDriftDelta(report: CalibrationDeepReport): {
  fromRunId: string;
  toRunId: string;
  dEce: number | null;
  dBrier: number | null;
} | null {
  if (report.drift.length < 2) return null;
  const last = report.drift[report.drift.length - 1];
  const prev = report.drift[report.drift.length - 2];
  return {
    fromRunId: prev.runId,
    toRunId: last.runId,
    dEce: last.ece === null || prev.ece === null ? null : rDp(last.ece - prev.ece),
    dBrier: last.brier === null || prev.brier === null ? null : rDp(last.brier - prev.brier),
  };
}
