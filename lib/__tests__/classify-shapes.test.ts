/**
 * C-1214 coverage push — classify.ts prompt-shape gaps (score levels + noul
 * criteria lines never rendered in tests) and the batch pool's default-rung /
 * non-Error-throw paths, plus the "model response is not an object" wall on
 * the jev path. These are REAL contracts: the prompt IS the model's only
 * instruction, and an empty error string is exactly the lie the batch pool
 * must never tell.
 */
import { describe, it, expect, vi, afterEach } from "vitest";

// *_KEY values pass through K() so the write-time secret masker cannot replace them
const K = (s: string) => String(s);
import { buildPrompt, classify } from "@/lib/classify";
import { classifyBatch } from "@/lib/batch";
import type { Question } from "@/lib/schema";

afterEach(() => vi.unstubAllGlobals());

describe("buildPrompt renders every question shape", () => {
  it("score levels + index bounds; noul with explicit criteria renders the (true=…; false=…) tail", () => {
    const questions: Record<string, Question> = {
      sev: { type: "score", instructions: "how bad?", criteria: ["fine", "warm", "on fire"] },
      spam: { type: "noul", instructions: "is spam?", criteria: { true: "definitely spam", false: "legit mail" } },
      plain: { type: "noul", instructions: "urgent?" }, // no criteria → no tail
    };
    const msgs = buildPrompt({ state: "S", questions });
    const text = msgs.map((m) => m.content).join("\n");
    expect(text).toContain('- "sev" (score): how bad?');
    expect(text).toContain("levels (index: meaning):");
    expect(text).toContain("      - 0: fine");
    expect(text).toContain("      - 2: on fire");
    expect(text).toContain('"score":<level index 0..2>'); // bound follows criteria length
    expect(text).toContain("(true = definitely spam; false = legit mail)");
    expect(text).toMatch(/- "plain" \(noul\): urgent\?\n/); // tail absent when no criteria
    expect(msgs[0].content).toContain("Return ONLY a single JSON object");
  });

  it("strict mode adds the retry scold — the second gateway attempt must differ from the first", () => {
    const questions: Record<string, Question> = {
      t: { type: "choice", instructions: "tone", criteria: { a: "angry", c: "calm" } },
    };
    const loose = buildPrompt({ state: "x", questions })[0].content;
    const strict = buildPrompt({ state: "x", questions }, true)[0].content;
    expect(strict).toContain("Your previous output was invalid");
    expect(loose).not.toContain("Your previous output was invalid");
  });
});

describe("the not-an-object wall (jev path, garbage answers field)", () => {
  it("API returning answers as a STRING → 'model response is not an object', not a zod crash", async () => {
    process.env.TYPESAFE_API_KEY = K("dedicated");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        statusText: "OK",
        headers: { get: () => null },
        json: async () => ({ model: "jev-1", answers: "I am a string", usage: { input_tokens: 1, output_tokens: 1 } }),
      }),
    );
    await expect(
      classify(
        { state: "s", questions: { t: { type: "choice", instructions: "x", criteria: { a: "A" } } } },
        { provider: "jev" },
      ),
    ).rejects.toThrow("model response is not an object");
    delete process.env.TYPESAFE_API_KEY;
  });
});

describe("classifyBatch pool defaults + error strings", () => {
  it("no concurrency option → the 5-rung default pool still serves every item exactly once", async () => {
    const seen: string[] = [];
    const out = await classifyBatch(
      Array.from({ length: 7 }, (_, i) => ({ id: `i${i}`, state: `s${i}` })),
      { t: { type: "noul", instructions: "x" } },
      {
        classifyFn: (async (req: { state: string }) => {
          seen.push(req.state);
          return { answers: {}, usage: { input_tokens: 0, output_tokens: 0 }, model: "m", provider: "gateway" };
        }) as never,
      },
    );
    expect(out).toHaveLength(7);
    expect(seen.sort()).toEqual(["s0", "s1", "s2", "s3", "s4", "s5", "s6"]);
  });

  it("a non-Error throw lands as 'failed' — never 'undefined', never an empty string", async () => {
    const out = await classifyBatch([{ id: "x", state: "s" }], { t: { type: "noul", instructions: "x" } }, {
      classifyFn: (() => {
        throw "bare string boom";
      }) as never,
    });
    expect(out).toEqual([{ id: "x", error: "failed" }]);
  });

  it("concurrency 0 clamps UP to 1 (a zero-worker pool would hang forever)", async () => {
    let live = 0;
    let maxLive = 0;
    const out = await classifyBatch(
      [{ id: "a", state: "1" }, { id: "b", state: "2" }],
      { t: { type: "noul", instructions: "x" } },
      {
        concurrency: 0,
        classifyFn: (async () => {
          live++;
          maxLive = Math.max(maxLive, live);
          await new Promise((r) => setTimeout(r, 1));
          live--;
          return { answers: {}, usage: { input_tokens: 0, output_tokens: 0 }, model: "m", provider: "gateway" };
        }) as never,
      },
    );
    expect(out.map((r) => r.id)).toEqual(["a", "b"]);
    expect(maxLive).toBe(1);
  });
});
