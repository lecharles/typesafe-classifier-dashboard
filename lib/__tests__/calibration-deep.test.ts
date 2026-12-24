// @vitest-environment node
import { describe, it, expect, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BOLD_AT,
  CALIBRATION_DEEP_RUN_LANE,
  DRILL_PREVIEW,
  TIMID_BELOW,
  brierDecomposition,
  binDrill,
  buildCalibrationDeep,
  calibrationDeepExportRows,
  calibrationDeepSummary,
  isCalibrationDeepReport,
  latestDriftDelta,
  sharpnessStats,
  type CalibrationDeepReport,
} from "@/lib/calibration-deep";
import {
  CAL_BIN_COUNT,
  buildCalibrationTable,
  calBinIndex,
  type CalPoint,
} from "@/lib/calibration";
import { toCSV } from "@/lib/export";
import {
  closeResultsDb,
  listRecentRuns,
  loadLatestRun,
  openResultsDb,
  saveBatchRun,
} from "@/lib/sqlite";

/* ------------------------------------------------------------------ *
 * Fixtures — a snapshot payload the calibration lane would have written
 * ------------------------------------------------------------------ */

const P = (id: string, confidence: number, correct: boolean): CalPoint => ({
  id,
  confidence,
  correct,
});

/** Snapshot payload shaped like lib/calibration.ts's CalibrationSnapshot. */
function snap(source: "harness" | "manual", points: CalPoint[], generatedAt: string) {
  return {
    source,
    points,
    table: buildCalibrationTable(points),
    receipt: { seen: points.length, kept: points.length, rejected: 0 },
    generatedAt,
  };
}

const offered = (runId: string, savedAt: string, payload: unknown) => ({
  runId,
  savedAt,
  payload,
});

/**
 * Underconfident ladder: conf 0.1..1.0; correct from 0.6 up. Bin 9 holds
 * TWO different claims (0.9 and 1.0), so the bin-blind terms do real work.
 * Hand-checked against the completed Murphy identity:
 * reliability 0.0845, resolution 0.25, uncertainty 0.25, within 0.0005,
 * cov 0 → Brier 0.085. ECE of the same run is 0.25.
 */
const LADDER: CalPoint[] = [
  P("L01", 0.1, false),
  P("L02", 0.2, false),
  P("L03", 0.3, false),
  P("L04", 0.4, false),
  P("L05", 0.5, false),
  P("L06", 0.6, true),
  P("L07", 0.7, true),
  P("L08", 0.8, true),
  P("L09", 0.9, true),
  P("L10", 1.0, true),
];

/** Flat hedge: 0.5 everywhere, honest 50/50 outcomes → ECE 0, Brier 0.25. */
const FLAT: CalPoint[] = Array.from({ length: 8 }, (_, i) =>
  P(`F${i + 1}`, 0.5, i % 2 === 0),
);

/** All-wrong at 0.9: the pure overclaim — reliability = Brier, no credit. */
const ALLWRONG: CalPoint[] = Array.from({ length: 10 }, (_, i) =>
  P(`W${i + 1}`, 0.9, false),
);

const oneRunReport = (
  points: CalPoint[] = LADDER,
): CalibrationDeepReport =>
  buildCalibrationDeep(
    [offered("calibration-r1", "2026-12-01T00:00:00.000Z", snap("harness", points, "2026-12-01T00:00:00.000Z"))],
    "2026-12-23T12:00:00.000Z",
  );

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

/* ------------------------------------------------------------------ *
 * 1. The identity: Brier = reliability − resolution + uncertainty
 * ------------------------------------------------------------------ */

describe("brierDecomposition — Murphy's identity, in code", () => {
  it("empty input answers null, never a zero-table dressed as math", () => {
    expect(brierDecomposition([])).toBeNull();
  });

  it("the ladder run decomposes to the hand-checked parts", () => {
    const d = brierDecomposition(LADDER)!;
    expect(d.brier).toBe(0.085);
    expect(d.reliability).toBe(0.0845);
    expect(d.resolution).toBe(0.25);
    expect(d.uncertainty).toBe(0.25);
    // bin 9 holds 0.9 AND 1.0 — the dispersion the bins cannot see is shipped
    expect(d.within).toBe(0.0005);
    expect(d.cov).toBe(0);
  });

  it("the identity is an EQUALITY: the shipped residual is float noise", () => {
    for (const pts of [LADDER, FLAT, ALLWRONG, [P("s", 0.42, true)]]) {
      const d = brierDecomposition(pts)!;
      expect(d.residual, `residual for ${pts.length} pts`).toBeLessThanOrEqual(1e-6);
      expect(d.brier).toBeCloseTo(
        d.reliability - d.resolution + d.uncertainty + d.within - 2 * d.cov,
        4,
      );
    }
  });

  it("the three-part form is NOT exact over fixed bins — that is why within/cov ship", () => {
    // the draft defect, pinned: LADDER's bin 9 (0.9 + 1.0) moves the
    // naive 3-part identity by EXACTLY the within term, not by float noise
    const d = brierDecomposition(LADDER)!;
    const naive = Math.abs(d.reliability - d.resolution + d.uncertainty - d.brier);
    expect(naive).toBeGreaterThan(1e-6); // the old wall would have refused this honest run
    expect(naive).toBeCloseTo(d.within - 2 * d.cov, 4);
  });

  it("within is pure dispersion: one bin, three claims, all correct", () => {
    const pts = [P("v1", 0.9, true), P("v2", 0.95, true), P("v3", 1.0, true)];
    const d = brierDecomposition(pts)!;
    expect(d.within).toBe(0.0017); // ((0.05²+0+0.05²)/3 → 0.0016667 at 4dp
    expect(d.cov).toBe(0); // one outcome value → nothing to couple
    expect(d.residual).toBeLessThanOrEqual(1e-6);
  });

  it("cov turns NEGATIVE when the boldest claim inside a bin was WRONG — the bins cannot see the penalty", () => {
    const pts = [P("k1", 0.9, true), P("k2", 0.91, true), P("k3", 0.92, false)];
    const d = brierDecomposition(pts)!;
    expect(d.within).toBeGreaterThan(0);
    expect(d.cov).toBeLessThan(0); // bolder k3 was wrong; −2·cov adds the penalty the bin hides
    expect(d.residual).toBeLessThanOrEqual(1e-6); // the exact proof (pre-rounding)
    // display parts are each shipped at 4dp — summing ROUNDED parts inherits
    // rounding noise, so the check rides 3dp; the residual is the 1e-6 truth
    expect(d.brier).toBeCloseTo(
      d.reliability - d.resolution + d.uncertainty + d.within - 2 * d.cov,
      3,
    );
  });

  it("cov turns POSITIVE when the bold claims earned it — the credit runs the other way", () => {
    const pts = [P("j1", 0.9, false), P("j2", 0.91, false), P("j3", 0.94, true)];
    expect(brierDecomposition(pts)!.cov).toBeGreaterThan(0);
  });

  it("a perfect oracle books zero error and zero for every part", () => {
    const d = brierDecomposition(Array.from({ length: 6 }, (_, i) => P(`G${i}`, 1.0, true)))!;
    expect(d).toMatchObject({ brier: 0, reliability: 0, resolution: 0, uncertainty: 0, within: 0, cov: 0 });
  });

  it("the flat hedge is 'perfectly calibrated' — and the parts SAY so", () => {
    const d = brierDecomposition(FLAT)!;
    expect(d.reliability).toBe(0); // claims match outcomes bin-for-bin
    expect(d.resolution).toBe(0); // but the bins separate NOTHING
    expect(d.uncertainty).toBe(0.25); // all the error is the problem's own
    expect(d.brier).toBe(0.25);
  });

  it("pure overclaim: reliability carries the whole Brier, no credit anywhere", () => {
    const d = brierDecomposition(ALLWRONG)!;
    expect(d.reliability).toBe(0.81);
    expect(d.resolution).toBe(0); // baseRate 0, every bin's accuracy 0 → no separation
    expect(d.uncertainty).toBe(0); // a never-right problem has no base-rate floor
    expect(d.within).toBe(0); // one claim value inside the bin — no dispersion
    expect(d.cov).toBe(0);
    expect(d.brier).toBe(0.81);
  });

  it("the shipped table IS the calibration lane's table — same bins, same ECE", () => {
    const d = brierDecomposition(LADDER)!;
    const t = buildCalibrationTable(LADDER);
    expect(d.table).toEqual(t);
    expect(d.table.ece).toBe(0.25); // ECE and reliability are different animals
  });

  it("determinism: shuffling the points cannot move a decimal", () => {
    const a = brierDecomposition(LADDER)!;
    const shuffled = [...LADDER].reverse();
    expect(brierDecomposition(shuffled)).toEqual(a);
  });

  it("empty bins contribute EXACTLY nothing", () => {
    // all six claims inside [0.4, 0.5): the other nine bins stay untouched
    const pts = [P("q1", 0.45, true), P("q2", 0.45, false), P("q3", 0.46, true)];
    const d = brierDecomposition(pts)!;
    const t = buildCalibrationTable(pts);
    expect(t.bins.filter((b) => b.n > 0).length).toBe(1);
    expect(d.table.bins.filter((b) => b.n === 0).length).toBe(CAL_BIN_COUNT - 1);
    expect(d.residual).toBeLessThanOrEqual(1e-6);
  });

  it("confidence 1.0 is legal — the top bin stays CLOSED", () => {
    expect(calBinIndex(1.0)).toBe(CAL_BIN_COUNT - 1);
    const d = brierDecomposition([P("t", 1.0, true)])!;
    expect(d.brier).toBe(0);
  });
});

/* ------------------------------------------------------------------ *
 * 2. Sharpness — boldness read before any accuracy
 * ------------------------------------------------------------------ */

describe("sharpnessStats — the distribution of the claims", () => {
  it("empty answers null", () => {
    expect(sharpnessStats([])).toBeNull();
  });

  it("flat hedge verdict: std below the floor names 'flat'", () => {
    const s = sharpnessStats(FLAT)!;
    expect(s.n).toBe(8);
    expect(s.stdConf).toBe(0);
    expect(s.verdict).toContain("flat");
  });

  it("a single claim is trivially flat — one number is one number", () => {
    expect(sharpnessStats([P("solo", 0.9, true)])!.verdict).toContain("flat");
  });

  it("bold: mean at or above the gate, spread past the flat floor", () => {
    const pts = [P("b1", 0.8, true), P("b2", 1.0, true), P("b3", 0.9, false), P("b4", 0.85, true)];
    const s = sharpnessStats(pts)!;
    expect(s.meanConf).toBeGreaterThanOrEqual(BOLD_AT);
    expect(s.verdict).toContain("bold");
  });

  it("the bold gate is inclusive: a run of exactly 0.8 claims counts bold", () => {
    const pts = [P("c1", 0.8, true), P("c2", 0.8, false), P("c3", 0.84, true), P("c4", 0.83, false)];
    expect(sharpnessStats(pts)!.boldShare).toBeGreaterThan(0);
    const exactly = [P("d1", 0.8, true), P("d2", 0.8, true), P("d3", 0.83, true), P("d4", 0.82, false)];
    const s = sharpnessStats(exactly)!;
    expect(s.boldShare).toBe(1); // every claim sits exactly ON the gate
  });

  it("timid: the mean hides below the floor but still spreads", () => {
    const pts = [P("t1", 0.2, false), P("t2", 0.4, true), P("t3", 0.15, false), P("t4", 0.35, false)];
    const s = sharpnessStats(pts)!;
    expect(s.meanConf).toBeLessThan(TIMID_BELOW);
    expect(s.verdict).toContain("timid");
    expect(s.timidShare).toBe(1); // strictly-below 0.5 — all four are
  });

  it("exactly 0.5 is NOT timid — the timid door is strictly below", () => {
    const pts = [P("h1", 0.5, true), P("h2", 0.5, false), P("h3", 0.54, true), P("h4", 0.49, false)];
    const s = sharpnessStats(pts)!;
    expect(s.timidShare).toBeCloseTo(0.25, 4); // only h4
  });

  it("midrange: between the extremes with real spread", () => {
    const s = sharpnessStats(LADDER)!;
    expect(s.verdict).toContain("midrange");
    expect(s.boldShare).toBeCloseTo(0.3, 4); // 0.8, 0.9, 1.0 of ten
    expect(s.timidShare).toBeCloseTo(0.4, 4); // 0.1..0.4
    expect(s.stdConf).toBeGreaterThan(0.01);
  });

  it("determinism under shuffle", () => {
    expect(sharpnessStats([...LADDER].reverse())).toEqual(sharpnessStats(LADDER));
  });
});

/* ------------------------------------------------------------------ *
 * 3. The bin drill — who lives where, bounded, hidden counted
 * ------------------------------------------------------------------ */

describe("binDrill — the membership list behind the table", () => {
  it("always ships all ten bins — zero-members bins say zero", () => {
    const drill = binDrill([P("only", 0.95, true)]);
    expect(drill.length).toBe(CAL_BIN_COUNT);
    expect(drill.filter((b) => b.n === 0).length).toBe(CAL_BIN_COUNT - 1);
    expect(drill[9].n).toBe(1);
    expect(drill[9].range).toBe("0.9–1.0");
  });

  it("ids sort by id, not by arrival — shuffle cannot move a name", () => {
    const a = binDrill([P("a3", 0.55, true), P("a1", 0.55, false), P("a2", 0.55, true)]);
    const b = binDrill([P("a2", 0.55, true), P("a3", 0.55, true), P("a1", 0.55, false)]);
    expect(a[5].ids).toEqual(["a1", "a2", "a3"]);
    expect(b).toEqual(a);
  });

  it("the preview cap is VISIBLE: 12 shown, the rest COUNTED as hidden", () => {
    const pts = Array.from({ length: DRILL_PREVIEW + 7 }, (_, i) =>
      P(`z${String(i).padStart(3, "0")}`, 0.75, i % 2 === 0),
    );
    const row = binDrill(pts).find((b) => b.bin === 7)!;
    expect(row.n).toBe(DRILL_PREVIEW + 7);
    expect(row.ids.length).toBe(DRILL_PREVIEW);
    expect(row.hidden).toBe(7);
  });

  it("exactly at the cap hides nothing", () => {
    const pts = Array.from({ length: DRILL_PREVIEW }, (_, i) => P(`m${i}`, 0.25, true));
    const row = binDrill(pts).find((b) => b.bin === 2)!;
    expect(row.hidden).toBe(0);
    expect(row.ids.length).toBe(DRILL_PREVIEW);
  });

  it("drilled total = every point — nothing is dropped between the columns", () => {
    const drill = binDrill(LADDER);
    expect(drill.reduce((s, b) => s + b.n, 0)).toBe(LADDER.length);
  });

  it("empty input: ten loud zeros, never a phantom", () => {
    const drill = binDrill([]);
    expect(drill.every((b) => b.n === 0 && b.ids.length === 0 && b.hidden === 0)).toBe(true);
  });
});

/* ------------------------------------------------------------------ *
 * 4. buildCalibrationDeep — the whole report, drift included
 * ------------------------------------------------------------------ */

describe("buildCalibrationDeep — dissecting the store", () => {
  it("an empty store answers 'nothing to dissect', loudly and honestly", () => {
    const r = buildCalibrationDeep([], "2026-12-23T12:00:00.000Z");
    expect(r.runsWalked).toBe(0);
    expect(r.runsRefused).toBe(0);
    expect(r.focus).toBeNull();
    expect(r.drift).toEqual([]);
    expect(r.verdict).toContain("nothing to dissect");
    expect(r.generatedAt).toBe("2026-12-23T12:00:00.000Z");
  });

  it("a single run cannot drift — the report says so", () => {
    const r = oneRunReport();
    expect(r.runsWalked).toBe(1);
    expect(r.verdict).toContain("single run");
    expect(r.focus!.runId).toBe("calibration-r1");
    expect(r.focus!.decomposition!.brier).toBe(0.085);
    expect(latestDriftDelta(r)).toBeNull();
  });

  it("rows may arrive newest-first — the sort decides, drift rides ascending", () => {
    const r2 = buildCalibrationDeep(
      [
        offered("calibration-new", "2026-12-03T00:00:00.000Z", snap("manual", FLAT, "2026-12-03T00:00:00.000Z")),
        offered("calibration-old", "2026-12-01T00:00:00.000Z", snap("harness", LADDER, "2026-12-01T00:00:00.000Z")),
      ],
      "2026-12-23T12:00:00.000Z",
    );
    expect(r2.drift.map((d) => d.runId)).toEqual(["calibration-old", "calibration-new"]);
    expect(r2.focus!.runId).toBe("calibration-new"); // focus = NEWEST, not last-offered
  });

  it("junk payloads are REFUSED AND COUNTED, never walked", () => {
    const r = buildCalibrationDeep(
      [
        offered("calibration-good", "2026-12-01T00:00:00.000Z", snap("harness", LADDER, "2026-12-01T00:00:00.000Z")),
        offered("calibration-junk", "2026-12-02T00:00:00.000Z", { nope: true }),
        offered("calibration-null", "2026-12-03T00:00:00.000Z", null),
        offered("calibration-lies", "2026-12-04T00:00:00.000Z", {
          ...snap("harness", LADDER, "2026-12-04T00:00:00.000Z"),
          source: "vibes", // undeclared source
        }),
        offered("calibration-clock", "2026-12-05T00:00:00.000Z", {
          ...snap("harness", LADDER, "2026-12-05T00:00:00.000Z"),
          generatedAt: "not a date",
        }),
        offered("calibration-smuggled", "2026-12-06T00:00:00.000Z", {
          ...snap("harness", LADDER, "2026-12-06T00:00:00.000Z"),
          points: [...LADDER, P("bad", 7.5, true)], // out-of-range confidence
        }),
      ],
      "2026-12-23T12:00:00.000Z",
    );
    expect(r.runsWalked).toBe(1);
    expect(r.runsRefused).toBe(5);
    expect(r.drift.length).toBe(1);
  });

  it("drifting BETTER: the newest ECE drop is named with both run ids", () => {
    const r = buildCalibrationDeep(
      [
        offered("run-a", "2026-12-01T00:00:00.000Z", snap("harness", ALLWRONG, "2026-12-01T00:00:00.000Z")), // ECE 0.9
        offered("run-b", "2026-12-02T00:00:00.000Z", snap("harness", LADDER, "2026-12-02T00:00:00.000Z")), // ECE 0.25
      ],
      "2026-12-23T12:00:00.000Z",
    );
    expect(r.verdict).toContain("drifting better");
    expect(r.verdict).toContain("-0.65"); // 0.25 − 0.9
    expect(r.verdict).toContain("run-a → run-b");
    const delta = latestDriftDelta(r)!;
    expect(delta).toEqual({ fromRunId: "run-a", toRunId: "run-b", dEce: -0.65, dBrier: expect.any(Number) });
  });

  it("drifting WORSE books the plus sign", () => {
    const r = buildCalibrationDeep(
      [
        offered("run-a", "2026-12-01T00:00:00.000Z", snap("harness", LADDER, "2026-12-01T00:00:00.000Z")),
        offered("run-b", "2026-12-02T00:00:00.000Z", snap("harness", ALLWRONG, "2026-12-02T00:00:00.000Z")),
      ],
      "2026-12-23T12:00:00.000Z",
    );
    expect(r.verdict).toContain("drifting worse");
    expect(r.verdict).toContain("+0.65");
  });

  it("steady: identical ECE across runs moves the verdict to 'steady'", () => {
    const r = buildCalibrationDeep(
      [
        offered("run-1", "2026-12-01T00:00:00.000Z", snap("harness", LADDER, "2026-12-01T00:00:00.000Z")),
        offered("run-2", "2026-12-02T00:00:00.000Z", snap("harness", LADDER, "2026-12-02T00:00:00.000Z")),
      ],
      "2026-12-23T12:00:00.000Z",
    );
    expect(r.verdict).toContain("steady");
    expect(latestDriftDelta(r)!.dEce).toBe(0);
  });

  it("a zero-point newest run is UNCOMPARABLE — no ECE to move", () => {
    const r = buildCalibrationDeep(
      [
        offered("run-1", "2026-12-01T00:00:00.000Z", snap("harness", LADDER, "2026-12-01T00:00:00.000Z")),
        offered("run-0", "2026-12-02T00:00:00.000Z", snap("manual", [], "2026-12-02T00:00:00.000Z")),
      ],
      "2026-12-23T12:00:00.000Z",
    );
    expect(r.verdict).toContain("uncomparable");
    expect(r.drift[1]).toMatchObject({ ece: null, brier: null, overallAccuracy: null });
    expect(latestDriftDelta(r)!.dEce).toBeNull();
    // focus is the zero run: decomposition + sharpness go null, drill stays ten zeros
    expect(r.focus!.decomposition).toBeNull();
    expect(r.focus!.sharpness).toBeNull();
    expect(r.focus!.drill.every((b) => b.n === 0)).toBe(true);
  });

  it("drift rows carry per-run re-derived numbers and echo the source", () => {
    const r = buildCalibrationDeep(
      [
        offered("m1", "2026-12-01T00:00:00.000Z", snap("manual", FLAT, "2026-12-01T00:00:00.000Z")),
        offered("h1", "2026-12-02T00:00:00.000Z", snap("harness", LADDER, "2026-12-02T00:00:00.000Z")),
      ],
      "2026-12-23T12:00:00.000Z",
    );
    expect(r.drift.map((d) => d.source)).toEqual(["manual", "harness"]);
    for (const drow of r.drift) {
      const re = buildCalibrationTable(drow.points);
      expect(drow.ece).toBe(re.ece);
      expect(drow.brier).toBe(brierDecomposition(drow.points)!.brier);
      expect(drow.overallAccuracy).toBe(re.overallAccuracy);
    }
  });

  it("savedAt ties fall back to runId order — the ledger stays a total order", () => {
    const at = "2026-12-01T00:00:00.000Z";
    const r = buildCalibrationDeep(
      [
        offered("calibration-zz", at, snap("harness", LADDER, at)),
        offered("calibration-aa", at, snap("harness", FLAT, at)),
      ],
      "2026-12-23T12:00:00.000Z",
    );
    expect(r.drift.map((d) => d.runId)).toEqual(["calibration-aa", "calibration-zz"]);
  });

  it("determinism: offered order cannot move a number or a row", () => {
    const rows = [
      offered("r2", "2026-12-02T00:00:00.000Z", snap("manual", FLAT, "2026-12-02T00:00:00.000Z")),
      offered("r1", "2026-12-01T00:00:00.000Z", snap("harness", LADDER, "2026-12-01T00:00:00.000Z")),
      offered("r0", "2026-11-30T00:00:00.000Z", snap("harness", ALLWRONG, "2026-11-30T00:00:00.000Z")),
    ];
    const a = buildCalibrationDeep(rows, "2026-12-23T12:00:00.000Z");
    const b = buildCalibrationDeep([...rows].reverse(), "2026-12-23T12:00:00.000Z");
    expect(b).toEqual(a);
  });
});

/* ------------------------------------------------------------------ *
 * 5. THE STORE NEVER TRUSTS A PAYLOAD — recompute or refuse
 * ------------------------------------------------------------------ */

describe("isCalibrationDeepReport — the liar wall", () => {
  const honest = () => oneRunReport();
  const twoRuns = () =>
    buildCalibrationDeep(
      [
        offered("run-a", "2026-12-01T00:00:00.000Z", snap("harness", LADDER, "2026-12-01T00:00:00.000Z")),
        offered("run-b", "2026-12-02T00:00:00.000Z", snap("manual", FLAT, "2026-12-02T00:00:00.000Z")),
      ],
      "2026-12-23T12:00:00.000Z",
    );

  it("every honestly-built report — empty, single, multi, zero-point — passes", () => {
    expect(isCalibrationDeepReport(buildCalibrationDeep([], "2026-12-23T12:00:00.000Z"))).toBe(true);
    expect(isCalibrationDeepReport(honest())).toBe(true);
    expect(isCalibrationDeepReport(twoRuns())).toBe(true);
  });

  it("a JSON round trip keeps the report legal (store-shaped bytes reload clean)", () => {
    expect(isCalibrationDeepReport(clone(twoRuns()))).toBe(true);
  });

  it("non-objects, arrays, and junk are refused at the wall", () => {
    for (const junk of [null, undefined, 42, "report", [], {}]) {
      expect(isCalibrationDeepReport(junk), `junk ${JSON.stringify(junk)}`).toBe(false);
    }
  });

  it("an unparseable generatedAt is a liar's clock", () => {
    const r = clone(honest());
    (r as { generatedAt: string }).generatedAt = "yesterday-ish";
    expect(isCalibrationDeepReport(r)).toBe(false);
  });

  it("runsWalked must EQUAL the drift length — a padded counter fails", () => {
    const r = clone(twoRuns());
    r.runsWalked = 3;
    expect(isCalibrationDeepReport(r)).toBe(false);
  });

  it("negative or fractional run counters are refused", () => {
    const r = clone(honest());
    r.runsRefused = -1;
    expect(isCalibrationDeepReport(r)).toBe(false);
    const r2 = clone(honest());
    r2.runsWalked = 0.5;
    expect(isCalibrationDeepReport(r2)).toBe(false);
  });

  it("a tampered ECE in a drift row dies against the row's own points", () => {
    const r = clone(twoRuns());
    r.drift[0].ece = 0.001;
    expect(isCalibrationDeepReport(r)).toBe(false);
  });

  it("a doctored Brier in a drift row is recomputed away", () => {
    const r = clone(twoRuns());
    r.drift[0].brier = 0.0;
    expect(isCalibrationDeepReport(r)).toBe(false);
  });

  it("a doctored accuracy in a drift row fails too", () => {
    const r = clone(twoRuns());
    r.drift[1].overallAccuracy = 0.999;
    expect(isCalibrationDeepReport(r)).toBe(false);
  });

  it("drift must be ASCENDING — walking the clock backwards is refused", () => {
    const r = clone(twoRuns());
    [r.drift[0], r.drift[1]] = [r.drift[1], r.drift[0]];
    // swapped: focus no longer matches the last row AND order breaks — both walls fire
    expect(isCalibrationDeepReport(r)).toBe(false);
  });

  it("a same-instant tie walked the wrong runId order is refused", () => {
    const at = "2026-12-01T00:00:00.000Z";
    const r = buildCalibrationDeep(
      [
        offered("calibration-zz", at, snap("harness", LADDER, at)),
        offered("calibration-aa", at, snap("manual", FLAT, at)),
      ],
      "2026-12-23T12:00:00.000Z",
    );
    const bad = clone(r);
    [bad.drift[0], bad.drift[1]] = [bad.drift[1], bad.drift[0]];
    bad.focus = { ...bad.focus!, runId: "calibration-zz", savedAt: at }; // re-match the new last row
    expect(isCalibrationDeepReport(bad)).toBe(false);
  });

  it("an undeclared source in a drift row smuggles nothing", () => {
    const r = clone(twoRuns());
    r.drift[0].source = "vibes" as "harness";
    expect(isCalibrationDeepReport(r)).toBe(false);
  });

  it("a focus with no runs is illegal; runs with no focus are illegal", () => {
    const withRunsNoFocus = clone(honest());
    withRunsNoFocus.focus = null;
    expect(isCalibrationDeepReport(withRunsNoFocus)).toBe(false);

    const emptyFocusOnly = clone(buildCalibrationDeep([], "2026-12-23T12:00:00.000Z"));
    emptyFocusOnly.focus = honest().focus;
    expect(isCalibrationDeepReport(emptyFocusOnly)).toBe(false);
  });

  it("a SWAPPED focus is a lie: the focus must BE the newest row", () => {
    const r = clone(twoRuns());
    r.focus!.runId = "run-a";
    expect(isCalibrationDeepReport(r)).toBe(false);
  });

  it("focus points edited out of step with the drift row are refused", () => {
    const r = clone(twoRuns());
    r.focus!.points = r.focus!.points.slice(0, 3);
    expect(isCalibrationDeepReport(r)).toBe(false);
  });

  it("a doctored Brier in the focus decomposition cannot reload", () => {
    const r = clone(honest());
    r.focus!.decomposition!.brier = 0.0001;
    expect(isCalibrationDeepReport(r)).toBe(false);
  });

  it("hiding the bin-blind terms is a lie the recompute catches", () => {
    const r = clone(honest());
    r.focus!.decomposition!.within = 0; // smooth the dispersion under the rug
    expect(isCalibrationDeepReport(r)).toBe(false);
    const r2 = clone(honest());
    (r2.focus!.decomposition as Record<string, unknown>).cov = -0.5;
    expect(isCalibrationDeepReport(r2)).toBe(false);
  });

  it("a doctored reliability/resolution/uncertainty part is caught", () => {
    for (const part of ["reliability", "resolution", "uncertainty"] as const) {
      const r = clone(honest());
      (r.focus!.decomposition as Record<string, unknown>)[part] = 0.1111;
      expect(isCalibrationDeepReport(r), `tampered ${part}`).toBe(false);
    }
  });

  it("an identity the parts refuse to sum for is refused (residual > 1e-6)", () => {
    const r = clone(honest());
    r.focus!.decomposition!.residual = 0.5;
    expect(isCalibrationDeepReport(r)).toBe(false);
  });

  it("a tampered table ECE inside the decomposition dies too", () => {
    const r = clone(honest());
    (r.focus!.decomposition!.table as { ece: number | null }).ece = 0.01;
    expect(isCalibrationDeepReport(r)).toBe(false);
  });

  it("a padded sharpness claim is recomputed away", () => {
    const r = clone(honest());
    r.focus!.sharpness!.boldShare = 1;
    expect(isCalibrationDeepReport(r)).toBe(false);
    const r2 = clone(honest());
    (r2.focus!.sharpness as { meanConf: number }).meanConf = 0.4444;
    expect(isCalibrationDeepReport(r2)).toBe(false);
  });

  it("the drill cannot edit membership or hide counts", () => {
    const flip = (mut: (r: CalibrationDeepReport) => void) => {
      const r = clone(honest());
      mut(r);
      expect(isCalibrationDeepReport(r)).toBe(false);
    };
    flip((r) => {
      r.focus!.drill[1].n = 5; // bin 1 says five when LADDER gives it one
    });
    flip((r) => {
      r.focus!.drill[0].ids = ["L01", "L01"]; // same length, wrong membership
    });
    flip((r) => {
      r.focus!.drill[2].hidden = 3; // nothing is hidden at n=1
    });
    flip((r) => {
      r.focus!.drill.pop(); // nine bins is not the ten-bin law
    });
    flip((r) => {
      const row = r.focus!.drill[3];
      row.ids.push("L04");
      row.n = row.ids.length; // total still balances per-bin but not against the points
      void row;
    });
  });

  it("a smuggled out-of-range point inside the report is refused", () => {
    const r = clone(honest());
    r.focus!.points.push({ id: "evil", confidence: 1.5, correct: true });
    expect(isCalibrationDeepReport(r)).toBe(false);
  });

  it("a missing verdict string is refused", () => {
    const r = clone(honest()) as unknown as Record<string, unknown>;
    r.verdict = 42;
    expect(isCalibrationDeepReport(r)).toBe(false);
  });
});

describe("calibrationDeepSummary — the balanced receipt", () => {
  it("compared = walked + refused, errors = refused — structural", () => {
    const r = buildCalibrationDeep(
      [
        offered("good", "2026-12-01T00:00:00.000Z", snap("harness", LADDER, "2026-12-01T00:00:00.000Z")),
        offered("junk1", "2026-12-02T00:00:00.000Z", {}),
        offered("junk2", "2026-12-03T00:00:00.000Z", "nope"),
      ],
      "2026-12-23T12:00:00.000Z",
    );
    expect(calibrationDeepSummary(r)).toEqual({ compared: 3, errors: 2 });
  });

  it("the empty store answers zeros, not nulls", () => {
    const r = buildCalibrationDeep([], "2026-12-23T12:00:00.000Z");
    expect(calibrationDeepSummary(r)).toEqual({ compared: 0, errors: 0 });
  });
});

/* ------------------------------------------------------------------ *
 * 6. D8 export — stable columns, the identity on row 0
 * ------------------------------------------------------------------ */

describe("calibrationDeepExportRows — one export primitive", () => {
  const DEEP_COLUMNS = [
    "section",
    "bin",
    "range",
    "n",
    "ids",
    "hidden",
    "ece",
    "brier",
    "reliability",
    "resolution",
    "uncertainty",
    "within",
    "cov",
    "residual",
    "meanConf",
    "stdConf",
    "boldShare",
    "timidShare",
    "runId",
    "savedAt",
    "note",
  ];

  it("row 0 is the identity receipt with the focus run's parts", () => {
    const rows = calibrationDeepExportRows(oneRunReport());
    expect(rows[0]).toMatchObject({
      section: "identity",
      n: LADDER.length,
      ece: 0.25,
      brier: 0.085,
      reliability: 0.0845,
      resolution: 0.25,
      uncertainty: 0.25,
      within: 0.0005,
      cov: 0,
      runId: "calibration-r1",
    });
    expect(rows[0].note).toContain("single run");
  });

  it("drill rows name only the occupied bins, capped ids + hidden", () => {
    const pts = [
      ...LADDER,
      ...Array.from({ length: 14 }, (_, i) => P(`x${String(i).padStart(2, "0")}`, 0.95, true)),
    ];
    const rows = calibrationDeepExportRows(oneRunReport(pts));
    const drill = rows.filter((r) => r.section === "drill");
    // GROUND TRUTH (bin math re-checked in code, not by hand): LADDER runs
    // 0.1..1.0, so bin 0 — [0.0, 0.1) — is EMPTY; bins 1–9 are occupied and
    // the export names OCCUPIED bins only → nine drill rows, and bin 0 is
    // structurally absent (this is the empty-bin filter's only proof — a
    // regression that exported all ten bins must fail HERE, not pass).
    expect(drill.length).toBe(CAL_BIN_COUNT - 1);
    expect(drill.some((r) => r.bin === 0)).toBe(false);
    // bin 9 is the crowded one: LADDER's 0.9 + 1.0 (top bin CLOSED) plus all
    // fourteen 0.95 extras = SIXTEEN members → 12 shown, 4 hidden, counted.
    const bin9 = drill.find((r) => r.bin === 9)!;
    expect(bin9.n).toBe(16);
    expect(String(bin9.ids).split(" ").length).toBe(DRILL_PREVIEW);
    expect(bin9.hidden).toBe(4);
    // empty-bin case: a single-claim run exports exactly one drill row
    const solo = calibrationDeepExportRows(oneRunReport([P("s", 0.2, true)]));
    const soloDrill = solo.filter((r) => r.section === "drill");
    expect(soloDrill.length).toBe(1);
    expect(soloDrill[0].bin).toBe(2);
  });

  it("drift rows ride after the drill with source in the note", () => {
    const r = buildCalibrationDeep(
      [
        offered("run-a", "2026-12-01T00:00:00.000Z", snap("harness", LADDER, "2026-12-01T00:00:00.000Z")),
        offered("run-b", "2026-12-02T00:00:00.000Z", snap("manual", FLAT, "2026-12-02T00:00:00.000Z")),
      ],
      "2026-12-23T12:00:00.000Z",
    );
    const rows = calibrationDeepExportRows(r);
    const drift = rows.filter((x) => x.section === "drift");
    expect(drift.length).toBe(2);
    expect(drift[0]).toMatchObject({ runId: "run-a", note: "harness", ece: 0.25 });
    expect(drift[1]).toMatchObject({ runId: "run-b", note: "manual", ece: 0 });
  });

  it("the empty store exports one honest zero row, never nothing", () => {
    const r = buildCalibrationDeep([], "2026-12-23T12:00:00.000Z");
    const rows = calibrationDeepExportRows(r);
    expect(rows.length).toBe(1);
    expect(rows[0]).toMatchObject({ section: "identity", n: 0, brier: "" });
    expect(rows[0].note).toContain("nothing to dissect");
  });

  it("column order is stable through toCSV — 4dp math parts, header on row 0", () => {
    const csv = toCSV(calibrationDeepExportRows(oneRunReport()));
    const header = csv.split("\r\n")[0];
    expect(header).toBe(DEEP_COLUMNS.join(","));
    // the 0.085 parts would be ERASED at 3dp formatting only if they were rounded
    // again — 4dp ships them intact
    expect(csv).toContain("0.085");
  });
});

/* ------------------------------------------------------------------ *
 * 7. SQLite ride: the dissection survives the restart
 * ------------------------------------------------------------------ */

describe("SQLite ride (lane calibration-deep)", () => {
  const tmp = mkdtempSync(join(tmpdir(), "cal-deep-lane-"));
  const dbPath = join(tmp, "results.db");
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  it("persists a real report, reads it back after a restart, refuses a liar at write", () => {
    const db = openResultsDb(dbPath);
    try {
      const report = buildCalibrationDeep(
        [
          offered("run-a", "2026-12-01T00:00:00.000Z", snap("harness", LADDER, "2026-12-01T00:00:00.000Z")),
          offered("run-b", "2026-12-02T00:00:00.000Z", snap("manual", FLAT, "2026-12-02T00:00:00.000Z")),
        ],
        "2026-12-23T12:00:00.000Z",
      );
      const saved = saveBatchRun(db, {
        lane: CALIBRATION_DEEP_RUN_LANE,
        payload: report,
        guard: isCalibrationDeepReport,
        summarize: calibrationDeepSummary,
        limit: null,
      });
      expect(saved.runId.startsWith("calibration-deep-")).toBe(true);
      expect(saved.summary).toEqual({ compared: 2, errors: 0 });

      const loaded = loadLatestRun<CalibrationDeepReport>(
        db,
        CALIBRATION_DEEP_RUN_LANE,
        isCalibrationDeepReport,
      );
      expect(loaded).not.toBeNull();
      expect(loaded!.payload).toEqual(report);
    } finally {
      closeResultsDb(db);
    }

    // the restart: a fresh handle on the same file still answers the truth
    const db2 = openResultsDb(dbPath);
    try {
      const reloaded = loadLatestRun<CalibrationDeepReport>(
        db2,
        CALIBRATION_DEEP_RUN_LANE,
        isCalibrationDeepReport,
      );
      expect(reloaded).not.toBeNull();
      expect(reloaded!.payload.drift.map((d) => d.runId)).toEqual(["run-a", "run-b"]);
      expect(reloaded!.payload.focus!.decomposition!.resolution).toBe(0); // FLAT run focus

      const lie = JSON.parse(JSON.stringify(reloaded!.payload));
      lie.focus.decomposition.brier = 0.0001;
      expect(() =>
        saveBatchRun(db2, {
          lane: CALIBRATION_DEEP_RUN_LANE,
          payload: lie,
          guard: isCalibrationDeepReport,
          summarize: calibrationDeepSummary,
        }),
      ).toThrow(/does not recognize/);

      const recent = listRecentRuns<CalibrationDeepReport>(
        db2,
        CALIBRATION_DEEP_RUN_LANE,
        isCalibrationDeepReport,
        25,
      );
      expect(recent.length).toBe(1); // the liar never made it to disk
    } finally {
      closeResultsDb(db2);
    }
  });
});

/* ------------------------------------------------------------------ *
 * 8. latestDriftDelta — the headline the page prints
 * ------------------------------------------------------------------ */

describe("latestDriftDelta", () => {
  it("null below two runs — drift needs a direction to exist", () => {
    expect(latestDriftDelta(oneRunReport())).toBeNull();
    expect(latestDriftDelta(buildCalibrationDeep([], "2026-12-23T12:00:00.000Z"))).toBeNull();
  });

  it("reads the LAST two rows only — older history does not blur the delta", () => {
    const r = buildCalibrationDeep(
      [
        offered("run-1", "2026-12-01T00:00:00.000Z", snap("harness", ALLWRONG, "2026-12-01T00:00:00.000Z")), // ECE 0.9
        offered("run-2", "2026-12-02T00:00:00.000Z", snap("harness", LADDER, "2026-12-02T00:00:00.000Z")), // ECE 0.25
        offered("run-3", "2026-12-03T00:00:00.000Z", snap("manual", FLAT, "2026-12-03T00:00:00.000Z")), // ECE 0
      ],
      "2026-12-23T12:00:00.000Z",
    );
    const d = latestDriftDelta(r)!;
    expect(d.fromRunId).toBe("run-2");
    expect(d.toRunId).toBe("run-3");
    expect(d.dEce).toBe(-0.25);
    expect(d.dBrier).toBe(0.165); // 0.25 − 0.085
  });

  it("4dp rounding is stated and shipped — tiny moves stay visible", () => {
    const r = buildCalibrationDeep(
      [
        offered("e1", "2026-12-01T00:00:00.000Z", snap("harness", LADDER, "2026-12-01T00:00:00.000Z")),
        offered(
          "e2",
          "2026-12-02T00:00:00.000Z",
          snap("harness", [...LADDER, P("extra", 0.35, true)], "2026-12-02T00:00:00.000Z"),
        ),
      ],
      "2026-12-23T12:00:00.000Z",
    );
    const d = latestDriftDelta(r)!;
    expect(d.dEce).not.toBeNull();
    expect(String(d.dEce).split(".")[1]?.length ?? 0).toBeLessThanOrEqual(4);
  });
});
