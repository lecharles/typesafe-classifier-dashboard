import { NextResponse } from "next/server";
import { z } from "zod";
import {
  buildSkillsCorpus,
  runSkillsBatch,
  normalizeSkillGates,
  isSkillsBatchReport,
  skillsRunSummary,
  SKILLS_RUN_LANE,
  JOBS,
  SKILL_CATALOG,
  type SkillBatchReport,
} from "@/lib/skills";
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
 * UC#11 (12-08): batched skill suggestion over the shipped job×catalog
 * pairs (6 jobs × 6 skills = 36), walking the lane's 5 → 10 → All
 * ladder. Non-rung limits are refused server-side; an error on one pair
 * is ISOLATED to its row. Every finished report persists through the
 * shared SQLite store behind the never-trusts-a-payload guard — the
 * guard REPLAYS the ladder on each row and RECOMPUTES the job fold, so
 * a liar cannot reload. Custom pairs are refused unless both ids exist
 * in the catalog — this lane suggests against ONE declared catalog,
 * never against a payload's invention.
 */
const jobIds = new Set(JOBS.map((j) => j.id));
const skillIds = new Set(SKILL_CATALOG.map((s) => s.id));

const body = z
  .object({
    items: z
      .array(
        z.object({
          id: z.string().min(3).max(32),
          jobId: z.string().min(1).max(8),
          skillId: z.string().min(1).max(8),
          state: z.string().min(1).max(4_000),
        }),
      )
      .min(1)
      .max(40)
      .optional(),
    limit: z.number().int().min(1).nullable().optional(),
    adoptAt: z.number().min(0).max(4).optional(),
    skipAt: z.number().min(0).max(4).optional(),
    riskFloor: z.number().min(0).max(1).optional(),
    lowConfBump: z.number().min(0).max(1).optional(),
    soloGate: z.number().min(0).max(1).optional(),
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
      if (!jobIds.has(it.jobId) || !skillIds.has(it.skillId) || it.id !== `${it.jobId}/${it.skillId}`) {
        return NextResponse.json(
          { error: `skills: pair "${it.id}" is not in the declared catalog — the lane suggests against the shipped catalog, never an invented one` },
          { status: 400 },
        );
      }
    }
  }
  const gates = normalizeSkillGates({
    adoptAt: parsed.data.adoptAt,
    skipAt: parsed.data.skipAt,
    riskFloor: parsed.data.riskFloor,
    lowConfBump: parsed.data.lowConfBump,
    soloGate: parsed.data.soloGate,
  });
  if (gates.skipAt >= gates.adoptAt) {
    return NextResponse.json(
      { error: "skills: skip gate must sit below the adopt gate — a ladder cannot demand more than it excludes" },
      { status: 400 },
    );
  }
  try {
    const corpus = parsed.data.items ?? buildSkillsCorpus();
    const report = await runSkillsBatch(corpus, {
      limit: parsed.data.limit,
      gates,
    });
    const persistedVia = effectiveRung(parsed.data.limit, corpus.length);

    let persisted: { runId: string; savedAt: string; limit: number | null } | null = null;
    let persistError: string | null = null;
    try {
      const db = sharedResultsDb();
      const saved = saveBatchRun(db, {
        lane: SKILLS_RUN_LANE,
        payload: report,
        guard: isSkillsBatchReport,
        summarize: skillsRunSummary,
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
    const message = err instanceof Error ? err.message : "skills batch failed";
    return NextResponse.json({ error: message }, { status });
  }
}

/** Newest persisted run + slim history + honest { total, readable } counts. */
export async function GET() {
  try {
    const db = sharedResultsDb();
    const run = loadLatestRun<SkillBatchReport>(db, SKILLS_RUN_LANE, isSkillsBatchReport);
    const recent = listRecentRuns<SkillBatchReport>(db, SKILLS_RUN_LANE, isSkillsBatchReport, 5).map(
      (r) => ({
        runId: r.runId,
        savedAt: r.savedAt,
        limit: r.limit,
        summary: r.summary,
      }),
    );
    const counts = countRuns(db, SKILLS_RUN_LANE, isSkillsBatchReport);
    return NextResponse.json({ run, recent, counts });
  } catch (err) {
    const message = err instanceof Error ? err.message : "results store read failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
