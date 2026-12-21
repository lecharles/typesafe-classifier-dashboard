/**
 * C-1218: the analytics ride on the shared SQLite store — SERVER side
 * only. lib/analytics.ts is pure and client-safe (VisitTracker and the
 * /analytics page import it); anything that touches node:sqlite lives
 * HERE, out of every client bundle.
 */

import type { DatabaseSync } from "node:sqlite";
import { saveBatchRun, loadLatestRun, type StoredRun } from "@/lib/sqlite";
import {
  ANALYTICS_STORE_LANE,
  emptyAnalyticsLog,
  intakeVisit,
  isAnalyticsLog,
  analyticsRunSummary,
  type AnalyticsLog,
  type IntakeResult,
} from "@/lib/analytics";

/** Newest VALID log for the analytics lane, or a fresh empty one. */
export function readAnalyticsLog(db: DatabaseSync): {
  log: AnalyticsLog;
  restored: StoredRun<AnalyticsLog> | null;
} {
  const run = loadLatestRun<AnalyticsLog>(db, ANALYTICS_STORE_LANE, isAnalyticsLog);
  if (run) return { log: run.payload, restored: run };
  return { log: emptyAnalyticsLog(), restored: null };
}

/**
 * Read-modify-write ONE visit through the store: fold into the newest
 * VALID log, persist as a new run behind the never-trusts-a-payload
 * guard. Refusals count too — a junk flood rides the persisted
 * receipt, it never vanishes at the wall.
 */
export function recordVisit(
  db: DatabaseSync,
  lane: unknown,
  opts: { at?: string; now?: string } = {},
): IntakeResult {
  const { log } = readAnalyticsLog(db);
  const out = intakeVisit(log, { lane, at: opts.at, now: opts.now });
  saveBatchRun(db, {
    lane: ANALYTICS_STORE_LANE,
    payload: out.log,
    guard: isAnalyticsLog,
    summarize: analyticsRunSummary,
    limit: null,
    ...(opts.now ? { savedAt: opts.now } : {}),
  });
  return out;
}
