import { NextResponse } from "next/server";
import { z } from "zod";
import {
  DEFAULT_SKILL_GATES,
  SKILL_CATALOG,
  normalizeSkillGates,
  suggestSkillPair,
} from "@/lib/skills";
import { GatewayError } from "@/lib/gateway";
import { JevError } from "@/lib/jev";

export const runtime = "nodejs";
export const maxDuration = 180;

/**
 * UC#11 (12-08): single skill suggestion — paste the job brief, the hub
 * walks the SHIPPED catalog (one classify call per skill) and answers,
 * IN CODE, which skills earn the toolkit, which queue for a human, and
 * which stay out. Gates arrive as sliders; junk is refused by zod.
 */
const body = z.object({
  job: z.string().min(8).max(20_000),
  title: z.string().min(1).max(80).optional(),
  adoptAt: z.number().min(0).max(4).optional(),
  skipAt: z.number().min(0).max(4).optional(),
  riskFloor: z.number().min(0).max(1).optional(),
  lowConfBump: z.number().min(0).max(1).optional(),
  soloGate: z.number().min(0).max(1).optional(),
  dev: z.boolean().optional(),
});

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
  // the ad-hoc job rides a synthetic id so state composition + exports
  // stay uniform; the catalog is exactly the shipped one
  const job = {
    id: "adhoc",
    title: parsed.data.title ?? parsed.data.job.slice(0, 48),
    brief: parsed.data.job,
  };
  try {
    const suggestions = [];
    let inputTokens = 0;
    let outputTokens = 0;
    let model = "";
    let provider = "gateway";
    for (const skill of SKILL_CATALOG) {
      const result = await suggestSkillPair(job, skill, { gates, trace: parsed.data.dev });
      suggestions.push({
        skill: { id: skill.id, name: skill.name, description: skill.description, effect: skill.effect },
        verdict: result.verdict,
        fit: result.fit,
        risk: result.risk,
        solo: result.solo,
        confidence: result.confidence,
        reasons: result.reasons,
        ...(result.trace ? { trace: result.trace } : {}),
      });
      inputTokens += result.usage.input_tokens;
      outputTokens += result.usage.output_tokens;
      model = result.model || model;
      provider = result.provider;
    }
    // rank IN CODE: adopt first, then fit desc, then id — total order
    suggestions.sort(
      (a, b) =>
        (["skip", "bench", "adopt"].indexOf(b.verdict) - ["skip", "bench", "adopt"].indexOf(a.verdict)) ||
        b.fit - a.fit ||
        (a.skill.id < b.skill.id ? -1 : a.skill.id > b.skill.id ? 1 : 0),
    );
    return NextResponse.json({
      job: { id: job.id, title: job.title, brief: job.brief },
      suggestions,
      gates,
      usage: { input_tokens: inputTokens, output_tokens: outputTokens },
      model,
      provider,
      catalogSize: SKILL_CATALOG.length,
      defaultGates: DEFAULT_SKILL_GATES,
    });
  } catch (err) {
    const status = err instanceof GatewayError || err instanceof JevError ? 502 : 500;
    const message = err instanceof Error ? err.message : "skill suggestion failed";
    return NextResponse.json({ error: message }, { status });
  }
}
