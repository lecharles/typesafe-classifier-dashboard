import { NextResponse } from "next/server";
import { z } from "zod";
import { descendHierarchy, normalizeHierarchyGates, HIERARCHY_MAX_QUERY_BUDGET } from "@/lib/hierarchy";
import { GatewayError } from "@/lib/gateway";
import { JevError } from "@/lib/jev";

export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * C-1207 (12-07): single hierarchical descent — walk the taxonomy tree
 * with a BEAM over Choice probabilities and compare it against the
 * greedy step-by-step argmax, verdict decided IN CODE.
 */
const body = z.object({
  text: z.string().min(1).max(20_000),
  width: z.number().int().min(1).max(6).optional(),
  ambiguityGate: z.number().min(0).max(1).optional(),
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
  const gates = normalizeHierarchyGates({
    width: parsed.data.width,
    ambiguityGate: parsed.data.ambiguityGate,
  });
  try {
    const result = await descendHierarchy(parsed.data.text, {
      gates,
      trace: parsed.data.dev,
    });
    return NextResponse.json({ text: parsed.data.text, result, gates, budget: HIERARCHY_MAX_QUERY_BUDGET });
  } catch (err) {
    const status =
      err instanceof GatewayError || err instanceof JevError ? 502 : 500;
    const message = err instanceof Error ? err.message : "hierarchy failed";
    return NextResponse.json({ error: message }, { status });
  }
}
