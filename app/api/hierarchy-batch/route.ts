import { NextResponse } from "next/server";
import { z } from "zod";
import {
  buildHierarchyCorpus,
  runHierarchyBatch,
  normalizeHierarchyGates,
  isHierarchyBatchReport,
  hierarchyRunSummary,
  HIERARCHY_RUN_LANE,
  type HierarchyBatchReport,
} from "@/lib/hierarchy";
import { BATCH_LADDER } from "@/lib/dispatch";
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
 * C-1207 (12-07): batched hierarchical beam experiment over the email
 * corpus, walking the lane's 5 → 10 → All ladder. Non-rung limits are
 * refused server-side; an error on one email is ISOLATED to its row.
 * Every finished report persists through the shared SQLite store
 * behind the never-trusts-a-payload guard — the experiment survives a
 * restart, and GET serves the newest valid run back.
 */
const body = z
  .object({
    items: z
      .array(
        z.object({
          id: z.string().min(1).max(32),
          state: z.string().min(1).max(4_000),
        }),
      )
      .min(1)
      .max(40)
      .optional(),
    limit: z.number().int().min(1).nullable().optional(),
    width: z.number().int().min(1).max(6).optional(),
    ambiguityGate: z.number().min(0).max(1).optional(),
  })
  .refine(
    (b) =>
      b.limit === undefined ||
      b.limit === null ||
      (BATCH_LADDER as readonly number[]).includes(b.limit) ||
      (b.items !== undefined && b.limit >= b.items.length),
    { message: "limit must be a batch ladder rung (5, 10) or All" },
  );

/** The ladder rung a run actually walked: null once it covers the whole corpus. */
function effectiveRung(limit: number | null | undefined, corpusLen: number): number | null {
  if (limit === null) return null;
  const l = limit ?? BATCH_LADDER[0];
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
  try {
    const corpus = parsed.data.items ?? buildHierarchyCorpus();
    const report = await runHierarchyBatch(corpus, {
      limit: parsed.data.limit,
      gates: normalizeHierarchyGates({
        width: parsed.data.width,
        ambiguityGate: parsed.data.ambiguityGate,
      }),
    });
    const persistedVia = effectiveRung(parsed.data.limit, corpus.length);

    let persisted: { runId: string; savedAt: string; limit: number | null } | null = null;
    let persistError: string | null = null;
    try {
      const db = sharedResultsDb();
      const saved = saveBatchRun(db, {
        lane: HIERARCHY_RUN_LANE,
        payload: report,
        guard: isHierarchyBatchReport,
        summarize: hierarchyRunSummary,
        limit: persistedVia,
      });
      persisted = { runId: saved.runId, savedAt: saved.savedAt, limit: saved.limit };
    } catch (err) {
      // the run happened; the persistence miss rides the response visibly
      persistError = err instanceof Error ? err.message : "results store failed";
    }
    return NextResponse.json({ ...report, persisted, persistError });
  } catch (err) {
    const status =
      err instanceof GatewayError || err instanceof JevError ? 502 : 500;
    const message = err instanceof Error ? err.message : "hierarchy batch failed";
    return NextResponse.json({ error: message }, { status });
  }
}

/** Newest persisted run + slim history + honest { total, readable } counts. */
export async function GET() {
  try {
    const db = sharedResultsDb();
    const run = loadLatestRun<HierarchyBatchReport>(db, HIERARCHY_RUN_LANE, isHierarchyBatchReport);
    const recent = listRecentRuns<HierarchyBatchReport>(db, HIERARCHY_RUN_LANE, isHierarchyBatchReport, 5).map(
      (r) => ({
        runId: r.runId,
        savedAt: r.savedAt,
        limit: r.limit,
        summary: r.summary,
      }),
    );
    const counts = countRuns(db, HIERARCHY_RUN_LANE, isHierarchyBatchReport);
    return NextResponse.json({ run, recent, counts });
  } catch (err) {
    const message = err instanceof Error ? err.message : "results store read failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
