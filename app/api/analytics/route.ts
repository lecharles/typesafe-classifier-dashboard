import { NextResponse } from "next/server";
import { z } from "zod";
import {
  ANALYTICS_STORE_LANE,
  analyticsRollup,
  isAnalyticsLog,
} from "@/lib/analytics";
import { recordVisit, readAnalyticsLog } from "@/lib/analytics-store";
import { sharedResultsDb, countRuns } from "@/lib/sqlite";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * C-1218 (12-18 row): usage analytics — which use-cases get clicked.
 *
 * POST { lane } records ONE anonymous lane click. The clock is the
 * SERVER'S — a client never brings its own timestamp to its own
 * attendance sheet. Unknown lanes are REFUSED at the wall BY NAME, but
 * the refusal is still COUNTED in the persisted receipt: junk changes
 * the numbers, it never hides.
 *
 * GET returns the rollup, RECOMPUTED from the newest valid stored log
 * (the same never-trusts-a-payload guard the store enforces at write).
 * With nothing persisted yet, it answers honestly: zero lanes, no
 * fabricated traffic.
 */

const body = z.object({ lane: z.string().min(1).max(64) });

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
  const db = sharedResultsDb();
  const out = recordVisit(db, parsed.data.lane);
  if (out.status === "refused-lane") {
    return NextResponse.json(
      { error: `lane refused: '${parsed.data.lane}' is not a hub lane`, counted: true },
      { status: 400 },
    );
  }
  if (out.status === "refused-clock") {
    return NextResponse.json({ error: "clock refused", counted: true }, { status: 400 });
  }
  return NextResponse.json(
    { ok: true, recorded: out.day, day: out.day, pruned: out.pruned },
    { status: 202 },
  );
}

export async function GET() {
  const db = sharedResultsDb();
  const { log, restored } = readAnalyticsLog(db);
  const rollup = analyticsRollup(log);
  return NextResponse.json({
    ok: true,
    ...rollup,
    persisted: restored ? { runId: restored.runId, savedAt: restored.savedAt } : null,
    store: countRuns(db, ANALYTICS_STORE_LANE, isAnalyticsLog),
  });
}
