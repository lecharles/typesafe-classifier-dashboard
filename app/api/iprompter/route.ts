import { NextResponse } from "next/server";
import { z } from "zod";
import {
  DEFAULT_IP_GATES,
  normalizeIpGates,
  ipromptPair,
  parseChecklist,
} from "@/lib/iprompter";
import { GatewayError } from "@/lib/gateway";
import { JevError } from "@/lib/jev";

export const runtime = "nodejs";
export const maxDuration = 180;

/**
 * C-1209 (12-09): single intelliprompter run — paste the transcript
 * SO FAR and the checklist, the hub asks the two typed questions per
 * line and answers, IN CODE, which boxes are ticked, what to ask
 * next, and which lines this feed will never answer. The transcript
 * arrives as TEXT and the checklist is parsed through lib's intake
 * wall (parseChecklist) — blanks, overlong lines, and cap drops all
 * ride the receipt; seen = kept + refused + blankSkipped + capDropped.
 */
const body = z.object({
  transcript: z.string().min(8).max(20_000),
  checklist: z.string().min(1).max(4_000),
  gates: z
    .object({
      tickAt: z.number().min(0).max(4).optional(),
      parkAt: z.number().min(0).max(4).optional(),
      contradictFloor: z.number().min(0).max(1).optional(),
      lowConfBump: z.number().min(0).max(1).optional(),
    })
    .optional(),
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
  const gates = normalizeIpGates(parsed.data.gates);
  if (gates.parkAt >= gates.tickAt) {
    return NextResponse.json(
      { error: "iprompter: the park gate must sit below the tick gate — a ladder cannot demand more than it excludes" },
      { status: 400 },
    );
  }
  const receipt = parseChecklist(parsed.data.checklist);
  if (receipt.kept.length === 0) {
    return NextResponse.json(
      {
        error: "iprompter: no checklist line survived intake",
        refused: receipt.refused,
        capDropped: receipt.capDropped,
      },
      { status: 400 },
    );
  }
  const session = {
    id: "adhoc",
    title: "Live transcript — pasted run",
    brief: "An operator pasted this transcript so the checklist can tick against it.",
    turns: [{ speaker: "transcript", text: parsed.data.transcript }],
    questions: receipt.kept,
  };
  try {
    const results = [];
    let inputTokens = 0;
    let outputTokens = 0;
    let model = "";
    let provider = "gateway";
    for (const question of receipt.kept) {
      const result = await ipromptPair(session, question, 1, { gates, trace: parsed.data.dev });
      results.push({
        question: { id: question.id, text: question.text },
        verdict: result.verdict,
        answered: result.score,
        contradicted: result.contradicted,
        confidence: result.confidence,
        reasons: result.reasons,
        ...(result.trace ? { trace: result.trace } : {}),
      });
      inputTokens += result.usage.input_tokens;
      outputTokens += result.usage.output_tokens;
      model = result.model || model;
      provider = result.provider;
    }
    // ticked first, then probes (ask-next order), then parks — CHECKLIST
    // tiebreak, a total order the human can predict
    results.sort(
      (a, b) =>
        ["park", "probe", "tick"].indexOf(b.verdict) - ["park", "probe", "tick"].indexOf(a.verdict) ||
        (a.question.id < b.question.id ? -1 : a.question.id > b.question.id ? 1 : 0),
    );
    return NextResponse.json({
      results,
      gates,
      intake: {
        seen: receipt.seen,
        kept: receipt.kept.length,
        refused: receipt.refused,
        capDropped: receipt.capDropped,
      },
      usage: { input_tokens: inputTokens, output_tokens: outputTokens },
      model,
      provider,
      defaultGates: DEFAULT_IP_GATES,
    });
  } catch (err) {
    const status = err instanceof GatewayError || err instanceof JevError ? 502 : 500;
    const message = err instanceof Error ? err.message : "iprompter run failed";
    return NextResponse.json({ error: message }, { status });
  }
}
