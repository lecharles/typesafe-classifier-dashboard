import { NextResponse } from "next/server";
import { z } from "zod";
import {
  BYOD_LANES,
  assertLadderRung,
  byodRunLane,
  isByodBatchReport,
  byodRunSummary,
  runByodBatch,
  type ByodLane,
  type ByodReport,
} from "@/lib/byod";
import { MAX_ITEMS, MAX_TEXT, parseCorpusIntake, UPLOAD_FORMATS, UPLOAD_ORIGINS } from "@/lib/upload";
import { GatewayError } from "@/lib/gateway";
import { JevError } from "@/lib/jev";
import {
  sharedResultsDb,
  saveBatchRun,
  loadLatestRun,
  listRecentRuns,
  countRuns,
} from "@/lib/sqlite";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * C-1215 (12-15 row): paste-in "bring your own data" on every gallery.
 *
 * POST { lane, format, raw, limit?, dev? } parses a pasted corpus IN CODE
 * (the never-trusts-a-payload intake from 11-25), then walks it through
 * the SELECTED gallery lane's OWN ladder — bs / guardrails (inbound) /
 * chat / extract. Structured lanes (entities, citations, rerank, memory,
 * skills, iprompter, dispatch, router) REFUSE at the paste wall with
 * their names: a blob cannot honestly feed a pair lane, and the gate
 * says so instead of reshaping the request.
 *
 * Every finished report persists through the shared SQLite store under
 * lane "byod-<lane>", guarded by isByodBatchReport's self-consistency
 * recomputation — a report that lies about its own rows cannot reload.
 */
const MAX_RAW = 2_000_000;

const body = z.object({
  lane: z.enum(BYOD_LANES),
  format: z.enum(UPLOAD_FORMATS),
  raw: z.string().min(1).max(MAX_RAW),
  limit: z.number().int().min(1).nullable().optional(),
  dev: z.boolean().optional(),
});

function effectiveRung(limit: number | null | undefined, corpusLen: number): number | null {
  if (limit === null) return null;
  const l = limit ?? 5;
  return l >= corpusLen ? null : l;
}

export async function POST(req: Request) {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
  }
  const parsed = body.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.message }, { status: 400 });
  }
  const { lane, format, raw: pasted, limit, dev } = parsed.data;

  const intake = parseCorpusIntake(pasted, format, {
    origin: "paste",
    idPrefix: `byod-${lane}`,
  });
  if (intake.headerError) {
    return NextResponse.json({ error: intake.headerError, intake }, { status: 400 });
  }
  // non-rung limits are REFUSED by name — clamped into silence is not a law
  try {
    assertLadderRung(limit, intake.items.length);
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "bad limit" }, { status: 400 });
  }

  try {
    const report = await runByodBatch(lane, intake.items, { limit, trace: dev });
    const persistedVia = effectiveRung(limit, intake.items.length);

    let persisted: { runId: string; savedAt: string; limit: number | null } | null = null;
    let persistError: string | null = null;
    if (report.items.length > 0) {
      // zero kept rows never writes an empty run — the receipt says so, the
      // store stays clean, and the classifier never got called.
      try {
        const db = sharedResultsDb();
        const saved = saveBatchRun(db, {
          lane: byodRunLane(lane),
          payload: report,
          guard: isByodBatchReport,
          summarize: byodRunSummary,
          limit: persistedVia,
        });
        persisted = { runId: saved.runId, savedAt: saved.savedAt, limit: saved.limit };
      } catch (err) {
        persistError = err instanceof Error ? err.message : "results store failed";
      }
    }
    return NextResponse.json({
      ...report,
      intake: { counts: intake.counts, rejected: intake.rejected },
      persisted,
      persistError,
    });
  } catch (err) {
    const status = err instanceof GatewayError || err instanceof JevError ? 502 : 500;
    const message = err instanceof Error ? err.message : "byod batch failed";
    return NextResponse.json({ error: message }, { status });
  }
}

/**
 * GET ?lane=<paste lane>: the store's memory outlives the process — the
 * newest VALID byod run for that lane, slim history, honest
 * { total, readable } counts. A corrupt row shows up as the gap, never
 * as a quiet disappearance.
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const lane = searchParams.get("lane");
  if (!lane || !(BYOD_LANES as readonly string[]).includes(lane)) {
    return NextResponse.json(
      { error: `lane must be a paste lane (${BYOD_LANES.join(", ")})` },
      { status: 400 },
    );
  }
  const slug = byodRunLane(lane as ByodLane);
  try {
    const db = sharedResultsDb();
    const run = loadLatestRun<ByodReport>(db, slug, isByodBatchReport);
    const recent = listRecentRuns<ByodReport>(db, slug, isByodBatchReport, 5).map((r) => ({
      runId: r.runId,
      savedAt: r.savedAt,
      limit: r.limit,
      summary: r.summary,
    }));
    const counts = countRuns(db, slug, isByodBatchReport);
    return NextResponse.json({ lane, run, recent, counts });
  } catch (err) {
    const message = err instanceof Error ? err.message : "results store read failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
