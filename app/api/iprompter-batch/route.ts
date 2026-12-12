import { NextResponse } from "next/server";
import { z } from "zod";
import {
  buildIpCorpus,
  runIprompterBatch,
  normalizeIpGates,
  isIpBatchReport,
  ipRunSummary,
  IP_RUN_LANE,
  IP_SESSIONS,
  type IpBatchReport,
} from "@/lib/iprompter";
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
 * C-1209 (12-09): batched tick-off over the shipped session corpus
 * (4 sessions × 3 checklist questions = 12 pairs), walking the lane's
 * 5 → 10 → All ladder. The rung is the LIVE feed: rung 5 asks every
 * walked pair against the first 5 turns of its session, rung 10
 * against 10, All against the whole feed — so a question can move
 * silent → probe → TICK as the transcript arrives. Non-rung limits are
 * refused server-side; an error on one pair is ISOLATED to its row.
 * Finished reports persist through the shared SQLite store behind the
 * never-trusts-a-payload guard — the guard REPLAYS the ladder and
 * RECOMPUTES every board, so a liar cannot reload.
 */
const sessionIds = new Set(IP_SESSIONS.map((s) => s.id));

const body = z
  .object({
    items: z
      .array(
        z.object({
          key: z.string().min(3).max(24),
          sessionId: z.string().min(1).max(8),
          questionId: z.string().min(1).max(8),
        }),
      )
      .min(1)
      .max(40)
      .optional(),
    limit: z.number().int().min(1).nullable().optional(),
    tickAt: z.number().min(0).max(4).optional(),
    parkAt: z.number().min(0).max(4).optional(),
    contradictFloor: z.number().min(0).max(1).optional(),
    lowConfBump: z.number().min(0).max(1).optional(),
  })
  .refine(
    (b) =>
      b.limit === undefined ||
      b.limit === null ||
      (BATCH_LADDER as readonly number[]).includes(b.limit) ||
      (b.items !== undefined && b.limit >= b.items.length),
    { message: "limit must be a batch ladder rung (5, 10) or All" },
  );

/** The ladder rung a run actually walked: null once it covers the corpus. */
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
  if (parsed.data.items) {
    for (const it of parsed.data.items) {
      const session = IP_SESSIONS.find((s) => s.id === it.sessionId);
      if (
        !session ||
        !sessionIds.has(it.sessionId) ||
        !session.questions.some((q) => q.id === it.questionId) ||
        it.key !== `${it.sessionId}/${it.questionId}`
      ) {
        return NextResponse.json(
          { error: `iprompter: pair "${it.key}" is not in the shipped corpus — the lane ticks against the declared sessions, never an invented one` },
          { status: 400 },
        );
      }
    }
  }
  const gates = normalizeIpGates({
    tickAt: parsed.data.tickAt,
    parkAt: parsed.data.parkAt,
    contradictFloor: parsed.data.contradictFloor,
    lowConfBump: parsed.data.lowConfBump,
  });
  if (gates.parkAt >= gates.tickAt) {
    return NextResponse.json(
      { error: "iprompter: the park gate must sit below the tick gate — a ladder cannot demand more than it excludes" },
      { status: 400 },
    );
  }
  try {
    const corpus = parsed.data.items
      ? parsed.data.items.map((it) => ({ key: it.key, sessionId: it.sessionId, questionId: it.questionId }))
      : buildIpCorpus();
    const report = await runIprompterBatch(corpus, {
      limit: parsed.data.limit,
      gates,
    });
    const persistedVia = effectiveRung(parsed.data.limit, corpus.length);

    let persisted: { runId: string; savedAt: string; limit: number | null } | null = null;
    let persistError: string | null = null;
    try {
      const db = sharedResultsDb();
      const saved = saveBatchRun(db, {
        lane: IP_RUN_LANE,
        payload: report,
        guard: isIpBatchReport,
        summarize: ipRunSummary,
        limit: persistedVia,
      });
      persisted = { runId: saved.runId, savedAt: saved.savedAt, limit: saved.limit };
    } catch (err) {
      // the run happened; the persistence miss rides the response visibly
      persistError = err instanceof Error ? err.message : "results store failed";
    }
    return NextResponse.json({ ...report, persisted, persistError });
  } catch (err) {
    const status = err instanceof GatewayError || err instanceof JevError ? 502 : 500;
    const message = err instanceof Error ? err.message : "iprompter batch failed";
    return NextResponse.json({ error: message }, { status });
  }
}

/** Newest persisted run + slim history + honest { total, readable } counts. */
export async function GET() {
  try {
    const db = sharedResultsDb();
    const run = loadLatestRun<IpBatchReport>(db, IP_RUN_LANE, isIpBatchReport);
    const recent = listRecentRuns<IpBatchReport>(db, IP_RUN_LANE, isIpBatchReport, 5).map(
      (r) => ({
        runId: r.runId,
        savedAt: r.savedAt,
        limit: r.limit,
        summary: r.summary,
      }),
    );
    const counts = countRuns(db, IP_RUN_LANE, isIpBatchReport);
    return NextResponse.json({ run, recent, counts });
  } catch (err) {
    const message = err instanceof Error ? err.message : "results store read failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
