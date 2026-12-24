import { NextResponse } from "next/server";
import {
  CALIBRATION_RUN_LANE,
  isCalibrationSnapshot,
  type CalibrationSnapshot,
} from "@/lib/calibration";
import {
  CALIBRATION_DEEP_RUN_LANE,
  buildCalibrationDeep,
  calibrationDeepSummary,
  isCalibrationDeepReport,
  type CalibrationDeepReport,
} from "@/lib/calibration-deep";
import {
  sharedResultsDb,
  saveBatchRun,
  loadLatestRun,
  listRecentRuns,
  countRuns,
} from "@/lib/sqlite";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * C-1223 — Calibration deep dive, ZERO SPEND: every number on this
 * route is recomputed from calibration snapshots the store ALREADY
 * holds. No classifier call is ever made here — the deep dive dissects
 * the past, it does not buy the future.
 *
 * GET  — the fresh report: the newest ≤25 VALID calibration runs
 *        (full snapshot guard — a lying table never reaches the wall)
 *        re-walked into drift rows + the newest run dissected; plus
 *        honest {total, readable} counts for BOTH lanes (a corrupt
 *        row lives in total and not in readable — skipped garbage is
 *        VISIBLE, never quietly gone).
 * POST — build the same report and PERSIST it under lane
 *        "calibration-deep" behind isCalibrationDeepReport (the store
 *        recomputes every part from the report's own points — a
 *        tampered Brier, a doctored drift row, or a swapped focus
 *        cannot be written).
 */

const RECENT_WINDOW = 25;

function buildFromDisk(): {
  report: CalibrationDeepReport;
  calibrationCounts: { total: number; readable: number };
  deepCounts: { total: number; readable: number };
} {
  const db = sharedResultsDb();
  const valid = listRecentRuns<CalibrationSnapshot>(
    db,
    CALIBRATION_RUN_LANE,
    isCalibrationSnapshot,
    RECENT_WINDOW,
  );
  const report = buildCalibrationDeep(
    valid.map((r) => ({ runId: r.runId, savedAt: r.savedAt, payload: r.payload })),
  );
  return {
    report,
    calibrationCounts: countRuns(db, CALIBRATION_RUN_LANE, isCalibrationSnapshot),
    deepCounts: countRuns(db, CALIBRATION_DEEP_RUN_LANE, isCalibrationDeepReport),
  };
}

export async function GET() {
  try {
    const { report, calibrationCounts, deepCounts } = buildFromDisk();
    return NextResponse.json({ report, calibrationCounts, deepCounts });
  } catch (err) {
    const message = err instanceof Error ? err.message : "calibration deep read failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST() {
  try {
    const { report, calibrationCounts, deepCounts } = buildFromDisk();
    let persisted: { runId: string; savedAt: string } | null = null;
    let persistError: string | null = null;
    try {
      const db = sharedResultsDb();
      const saved = saveBatchRun(db, {
        lane: CALIBRATION_DEEP_RUN_LANE,
        payload: report,
        guard: isCalibrationDeepReport,
        summarize: calibrationDeepSummary,
        limit: null,
      });
      persisted = { runId: saved.runId, savedAt: saved.savedAt };
    } catch (err) {
      // the report was computed; the persistence miss rides the response visibly
      persistError = err instanceof Error ? err.message : "results store failed";
    }
    return NextResponse.json({ report, persisted, persistError, calibrationCounts, deepCounts });
  } catch (err) {
    const message = err instanceof Error ? err.message : "calibration deep build failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
