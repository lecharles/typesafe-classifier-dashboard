import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  IP_VERDICTS,
  IP_RANK,
  IP_NOTE,
  IP_BADGE,
  ANSWERED_LEVELS,
  iprompterQuestions,
  IP_CHECKLIST_CAP,
  IP_CHECKLIST_LINE_MAX,
  parseChecklist,
  ipSignalsFrom,
  decideIpVerdict,
  normalizeIpGates,
  DEFAULT_IP_GATES,
  ipPrefixTurns,
  ipState,
  ipromptPair,
  ipromptSession,
  foldIpBoards,
  foldIpLedger,
  ipLedgerRows,
  buildIpCorpus,
  runIprompterBatch,
  isIpPairResult,
  isIpBatchReport,
  ipRunSummary,
  ipExportRows,
  ipBoardExportRows,
  ipLedgerExportRows,
  IP_RUN_LANE,
  IP_SESSIONS,
  type IpGates,
  type IpSignals,
  type IpBatchItem,
  type IpBatchReport,
  type IpLedger,
} from "@/lib/iprompter";
import { ipPairs } from "@/data/iprompter-corpus";
import { toCSV, toJSON } from "@/lib/export";
import { openResultsDb, saveBatchRun, loadLatestRun, countRuns } from "@/lib/sqlite";
import { makeEmulatedClassify } from "@/lib/regression";
type ClassifyFn = typeof import("@/lib/classify")["classify"];

/* ------------------------------------------------------------------ *
 * C-1209 (12-09 row) — Intelliprompter: live transcript tick-off.
 *
 * answered (Score) + contradicted (Noul) decide tick / probe / park IN
 * CODE; the contradiction floor CAPS the tick to ask-again (routes,
 * never separates); doubt moves ONLY tick→probe (uncertain never
 * ticks a line and never parks one either); the rung walks the FEED
 * itself (a box can tick at rung 10 that was silent at rung 5); the
 * cross-rung ledger counts reopens, never smooths them; the store
 * guard REPLAYS the ladder and RECOMPUTES every board — a liar cannot
 * reload. Every number the lane may print is pinned here.
 * ------------------------------------------------------------------ */

const clean = (score: number, over: Partial<IpSignals> = {}): IpSignals => ({
  score,
  contradicted: 0.05,
  confidence: 0.9,
  ...over,
});

/* ---------------- verdict constants ---------------- */

describe("verdict ladder — the constants the UI rides", () => {
  it("rank orders COMMITMENT: park < probe < tick (tick is the hardest rung to earn)", () => {
    expect(IP_VERDICTS).toEqual(["park", "probe", "tick"]);
    expect(IP_RANK.park).toBeLessThan(IP_RANK.probe);
    expect(IP_RANK.probe).toBeLessThan(IP_RANK.tick);
  });

  it("badges + notes are declared for every verdict, no exceptions", () => {
    for (const v of IP_VERDICTS) {
      expect(IP_NOTE[v], v).not.toBe("");
      expect(["good", "warn", "bad"]).toContain(IP_BADGE[v]);
    }
    expect(IP_BADGE.tick).toBe("good");
    expect(IP_BADGE.probe).toBe("warn");
    expect(IP_BADGE.park).toBe("bad");
  });

  it("the answered ladder is five declared levels, silent to verbatim", () => {
    expect(ANSWERED_LEVELS.length).toBe(5);
    expect(ANSWERED_LEVELS[0]).toContain("silent");
    expect(ANSWERED_LEVELS[4]).toContain("verbatim");
  });
});

/* ---------------- the declared questions ---------------- */

describe("iprompterQuestions — ONE classify call, two typed questions", () => {
  it("answered is a 5-level Score; contradicted is a Noul with declared true/false", () => {
    const qs = iprompterQuestions();
    expect(Object.keys(qs).sort()).toEqual(["answered", "contradicted"]);
    expect(qs.answered.type).toBe("score");
    expect(qs.answered.criteria).toEqual(ANSWERED_LEVELS);
    expect(qs.contradicted.type).toBe("noul");
    expect(Object.keys(qs.contradicted.criteria as Record<string, string>)).toEqual(["true", "false"]);
  });
  it("the answered rubric refuses promises: only what is ON the record counts", () => {
    expect(qsInstructions().answered).toContain("ON the record");
  });
  function qsInstructions() {
    const qs = iprompterQuestions();
    return { answered: (qs.answered as { instructions: string }).instructions };
  }
});

/* ---------------- the pure ladder ---------------- */

describe("decideIpVerdict — the tick ladder, IN CODE", () => {
  it("a solid answer past the tick gate TICKS", () => {
    const d = decideIpVerdict(clean(3.5));
    expect(d.verdict).toBe("tick");
    expect(d.reasons.join(" ")).toContain("closes this box");
  });
  it("silence at or below the park gate PARKS — exact boundary counts", () => {
    expect(decideIpVerdict(clean(0.5)).verdict).toBe("park");
    expect(decideIpVerdict(clean(1.0)).verdict).toBe("park"); // ≤ parkAt
    expect(decideIpVerdict(clean(1.1)).verdict).toBe("probe");
  });
  it("the middle band stays open as probe", () => {
    expect(decideIpVerdict(clean(2)).verdict).toBe("probe");
  });
  it("the exact tick boundary ticks: score === tickAt is EARNED", () => {
    expect(decideIpVerdict(clean(3.0)).verdict).toBe("tick");
  });
  it("the contradiction floor CAPS a clean tick to probe — ask-again, not excluded", () => {
    const d = decideIpVerdict(clean(4, { contradicted: 0.9 }));
    expect(d.verdict).toBe("probe");
    expect(d.reasons.join(" ")).toContain("≥ floor");
    expect(d.reasons.join(" ")).toContain("routes, never separates");
  });
  it("the floor at its exact value fires (contradicted === contradictFloor)", () => {
    expect(decideIpVerdict(clean(4, { contradicted: 0.6 })).verdict).toBe("probe");
    expect(decideIpVerdict(clean(4, { contradicted: 0.59 })).verdict).toBe("tick");
  });
  it("the floor ROUTES, never separates: a contradicted park stays parked, a contradicted probe stays probed", () => {
    expect(decideIpVerdict(clean(0.5, { contradicted: 0.99 })).verdict).toBe("park");
    const d = decideIpVerdict(clean(2, { contradicted: 0.99 }));
    expect(d.verdict).toBe("probe");
    // no floor line is added when the base was never a tick
    expect(d.reasons.join(" ")).not.toContain("caps the tick");
  });
  it("uncertain NEVER ticks a line: doubt moves tick→probe and nothing else", () => {
    const d = decideIpVerdict(clean(4, { confidence: 0.2 }));
    expect(d.verdict).toBe("probe");
    expect(d.reasons.join(" ")).toContain("uncertain never ticks");
  });
  it("the confidence bump is strictly below: conf === lowConfBump keeps the tick", () => {
    expect(decideIpVerdict(clean(4, { confidence: 0.6 })).verdict).toBe("tick");
    expect(decideIpVerdict(clean(4, { confidence: 0.59 })).verdict).toBe("probe");
  });
  it("doubt can never PARK a question either: a park and a probe base ride untouched", () => {
    expect(decideIpVerdict(clean(0.5, { confidence: 0 })).verdict).toBe("park");
    expect(decideIpVerdict(clean(2, { confidence: 0 })).verdict).toBe("probe");
  });
  it("floor + doubt stacked on one tick: one demotion, ONE probe, no double-counted lines", () => {
    const d = decideIpVerdict(clean(4, { contradicted: 0.9, confidence: 0.1 }));
    expect(d.verdict).toBe("probe");
    expect(d.reasons.filter((r) => r.includes("≥ floor")).length).toBe(1);
    // the doubt line never fires once the floor already moved it out of tick
    expect(d.reasons.filter((r) => r.includes("uncertain never ticks")).length).toBe(0);
  });
  it("every verdict line names itself last — the receipt always ends with the call", () => {
    for (const s of [clean(0.2), clean(2), clean(4)]) {
      const d = decideIpVerdict(s);
      expect(d.reasons[d.reasons.length - 1]).toBe(`tick-off verdict: ${d.verdict} (${IP_NOTE[d.verdict]})`);
    }
  });
  it("sliders are honored: a stricter tick gate un-ticks, a disarmed floor lets the tick stand", () => {
    expect(decideIpVerdict(clean(3.5), { ...DEFAULT_IP_GATES, tickAt: 4 }).verdict).toBe("probe");
    expect(
      decideIpVerdict(clean(4, { contradicted: 0.9 }), { ...DEFAULT_IP_GATES, contradictFloor: 1 }).verdict,
    ).toBe("tick");
    expect(decideIpVerdict(clean(0.9), { ...DEFAULT_IP_GATES, parkAt: 0.5 }).verdict).toBe("probe");
  });
  it("the gate object is NEVER mutated (frozen inputs ride too)", () => {
    const g = { ...DEFAULT_IP_GATES };
    decideIpVerdict(Object.freeze(clean(4, { contradicted: 0.9 })), Object.freeze(g) as never);
    expect(g).toEqual(DEFAULT_IP_GATES);
  });
});

describe("normalizeIpGates — partial merges keep the shipped defaults", () => {
  it("no argument = the shipped gates", () => {
    expect(normalizeIpGates()).toEqual(DEFAULT_IP_GATES);
  });
  it("PRESENT-BUT-UNDEFINED keys never clobber a default (the route sends all four)", () => {
    const g = normalizeIpGates({ tickAt: undefined, parkAt: undefined, contradictFloor: 0.9, lowConfBump: undefined });
    expect(g).toEqual({ ...DEFAULT_IP_GATES, contradictFloor: 0.9 });
    const d = decideIpVerdict(clean(2), g);
    expect(d.reasons.join(" ")).not.toContain("undefined");
  });
});

/* ---------------- the payload wall ---------------- */

describe("ipSignalsFrom — nothing untyped survives the wall", () => {
  const ok = {
    answered: { type: "score", score: 3.5, confidence: 0.8 },
    contradicted: { type: "noul", noul: 0.2 },
  };
  it("a valid payload passes, fractional score included", () => {
    const s = ipSignalsFrom({ ...ok, answered: { type: "score", score: 4.99, confidence: 0.8 } });
    expect(s.score).toBe(4.99);
    expect(s.contradicted).toBe(0.2);
    expect(s.confidence).toBe(0.8);
  });
  it("score outside the declared levels throws BY NAME (5, -1, NaN, string, missing)", () => {
    for (const bad of [5, -1, NaN, Infinity, "3", undefined]) {
      expect(() =>
        ipSignalsFrom({ answered: { type: "score", score: bad, confidence: 0.9 }, contradicted: ok.contradicted }),
      ).toThrow(/answered score is outside the declared levels/);
    }
  });
  it("wrong question TYPE keys are refused too (a choice where a score was declared)", () => {
    expect(() =>
      ipSignalsFrom({ answered: { type: "choice", score: 3 } as never, contradicted: ok.contradicted }),
    ).toThrow(/answered score/);
  });
  it("contradicted outside [0,1], non-finite, or missing throws BY NAME", () => {
    for (const bad of [1.5, -0.1, NaN, "yes", undefined]) {
      expect(() =>
        ipSignalsFrom({ answered: ok.answered, contradicted: { type: "noul", noul: bad } }),
      ).toThrow(/contradicted answer missing or not a probability/);
    }
    expect(() => ipSignalsFrom({ answered: ok.answered, contradicted: { type: "choice", noul: 0.5 } as never })).toThrow(
      /contradicted/,
    );
  });
  it("missing confidence becomes ZERO — never silently trusted: the ladder then keeps the box open", () => {
    const s = ipSignalsFrom({ answered: { type: "score", score: 4 }, contradicted: ok.contradicted });
    expect(s.confidence).toBe(0);
    expect(decideIpVerdict(s).verdict).toBe("probe"); // uncertain never ticks
  });
});

/* ---------------- feed prefix + state ---------------- */

describe("ipPrefixTurns — the rung IS the feed length", () => {
  it("null walks the whole transcript; a rung clamps to it", () => {
    expect(ipPrefixTurns(null, 13)).toBe(13);
    expect(ipPrefixTurns(5, 13)).toBe(5);
    expect(ipPrefixTurns(10, 11)).toBe(10);
    expect(ipPrefixTurns(99, 11)).toBe(11);
    expect(ipPrefixTurns(0, 11)).toBe(0);
    expect(ipPrefixTurns(-3, 11)).toBe(0);
  });
});

describe("ipState — the classifier sees the transcript SO FAR", () => {
  const s = IP_SESSIONS[0];
  const q = s.questions[1];
  it("carries the session ids, the checklist line, and the honest turn tally", () => {
    const st = ipState(s, q, 5);
    expect(st).toContain(`SESSION ${s.id}`);
    expect(st).toContain(s.title);
    expect(st).toContain(s.brief);
    expect(st).toContain(`CHECKLIST QUESTION ${q.id} — ${q.text}`);
    expect(st).toContain(`TRANSCRIPT SO FAR (5 of ${s.turns.length} turns)`);
  });
  it("prefix 5 shows turn 5 and NOT turn 6 — no future leaks into the state", () => {
    const st = ipState(s, q, 5);
    expect(st).toContain(s.turns[4].text);
    expect(st).not.toContain(s.turns[5].text);
  });
  it("an empty prefix says so out loud — never an empty lie", () => {
    expect(ipState(s, q, 0)).toContain("(no turns yet)");
  });
  it("deterministic: the same (session, question, prefix) is byte-identical twice", () => {
    expect(ipState(s, q, 7)).toBe(ipState(s, q, 7));
  });
});

/* ---------------- live pair + session walk ---------------- */

type FakeAnswers = { answered?: number; contradicted?: number; confidence?: number } | null;

function fakeClassify(byKey: Record<string, FakeAnswers>, opts: { trace?: boolean } = {}) {
  const calls: string[] = [];
  const fn = (async (req: { state: string; questions: Record<string, unknown> }, o?: { trace?: boolean }) => {
    const sm = req.state.match(/SESSION (\w+) —/);
    const qm = req.state.match(/CHECKLIST QUESTION (\w+) —/);
    const key = sm && qm ? `${sm[1]}/${qm[1]}` : "";
    calls.push(key);
    const a = byKey[key];
    if (a === null) throw new Error("backend down");
    const answers: Record<string, unknown> = {
      answered: { type: "score", score: a?.answered ?? 2, confidence: a?.confidence ?? 0.9 },
      contradicted: { type: "noul", noul: a?.contradicted ?? 0.05 },
    };
    return {
      answers,
      usage: { input_tokens: 120, output_tokens: 25 },
      model: "jev-3.5",
      provider: "jev" as const,
      ...(opts.trace || o?.trace ? { trace: { state_head: req.state.slice(0, 24), asked: Object.keys(req.questions) } } : {}),
    };
  }) as unknown as ClassifyFn;
  return { fn, calls };
}

const ANY: FakeAnswers = {};

describe("ipromptPair — one classify call, two questions, verdict in code", () => {
  it("asks exactly the declared question set and returns the code's verdict", async () => {
    let asked: string[] = [];
    const fn = (async (req: { state: string; questions: Record<string, unknown> }) => {
      asked = Object.keys(req.questions).sort();
      return {
        answers: {
          answered: { type: "score", score: 4, confidence: 0.9 },
          contradicted: { type: "noul", noul: 0.9 },
        },
        usage: { input_tokens: 90, output_tokens: 15 },
        model: "jev-3.5",
        provider: "jev" as const,
      };
    }) as unknown as ClassifyFn;
    const s = IP_SESSIONS[0];
    const r = await ipromptPair(s, s.questions[0], 5, { classifyFn: fn });
    expect(asked).toEqual(["answered", "contradicted"]);
    expect(r.verdict).toBe("probe"); // the floor caps the 4-score tick
    expect(r.usage.input_tokens).toBe(90);
  });
  it("a junk payload throws through the pair runner (nothing silent)", async () => {
    const fn = (async () => ({
      answers: { answered: { type: "score", score: 9 }, contradicted: { type: "noul", noul: 0 } },
      usage: { input_tokens: 1, output_tokens: 1 },
      model: "m",
      provider: "gateway" as const,
    })) as unknown as ClassifyFn;
    const s = IP_SESSIONS[0];
    await expect(ipromptPair(s, s.questions[0], 5, { classifyFn: fn })).rejects.toThrow(
      /answered score is outside/,
    );
  });
  it("backend errors propagate, not swallowed", async () => {
    const fn = (async () => {
      throw new Error("boom");
    }) as unknown as ClassifyFn;
    const s = IP_SESSIONS[0];
    await expect(ipromptPair(s, s.questions[0], 5, { classifyFn: fn })).rejects.toThrow("boom");
  });
  it("dev trace attaches ONLY when asked; the trace flag rides the classify call", async () => {
    const s = IP_SESSIONS[0];
    const { fn } = fakeClassify({ "s1/q1": { answered: 4 } }, { trace: true });
    const quiet = await ipromptPair(s, s.questions[0], 5, { classifyFn: fn });
    expect(quiet.trace).toBeUndefined();
    const loud = await ipromptPair(s, s.questions[0], 5, { classifyFn: fn, trace: true });
    expect(loud.trace).toBeTruthy();
    expect((loud.trace as { asked?: string[] }).asked).toEqual(["answered", "contradicted"]);
  });
  it("caller gates echo into the verdict", async () => {
    const s = IP_SESSIONS[0];
    const { fn } = fakeClassify({ "s1/q1": { answered: 4, contradicted: 0.9 } });
    const capped = await ipromptPair(s, s.questions[0], 5, { classifyFn: fn });
    expect(capped.verdict).toBe("probe");
    const disarmed = await ipromptPair(s, s.questions[0], 5, {
      classifyFn: fn,
      gates: { ...DEFAULT_IP_GATES, contradictFloor: 1 },
    });
    expect(disarmed.verdict).toBe("tick");
  });
});

describe("ipromptSession — the whole checklist, human order", () => {
  it("one call per checklist line, returned in CHECKLIST order never arrival order", async () => {
    const s = IP_SESSIONS[0];
    const { fn, calls } = fakeClassify({ "s1/q1": { answered: 4 }, "s1/q2": { answered: 2 }, "s1/q3": { answered: 0 } });
    const out = await ipromptSession(s, 5, { classifyFn: fn });
    expect(calls).toEqual(["s1/q1", "s1/q2", "s1/q3"]);
    expect(out.map((o) => o.question.id)).toEqual(["q1", "q2", "q3"]);
    expect(out.map((o) => o.result.verdict)).toEqual(["tick", "probe", "park"]);
  });
});

/* ---------------- the batch runner ---------------- */

describe("runIprompterBatch — the ladder walks the FEED itself", () => {
  const corpus = buildIpCorpus();
  it("default limit is the FIRST rung (5); null is All; 10 is ten", async () => {
    const { fn } = fakeClassify(Object.fromEntries(corpus.map((p) => [p.key, ANY])));
    const d5 = await runIprompterBatch(corpus, { classifyFn: fn });
    const d10 = await runIprompterBatch(corpus, { classifyFn: fn, limit: 10 });
    const all = await runIprompterBatch(corpus, { classifyFn: fn, limit: null });
    expect(d5.items.length).toBe(5);
    expect(d10.items.length).toBe(10);
    expect(all.items.length).toBe(12);
    expect(all.totals.compared + all.totals.errors).toBe(12);
  });
  it("the rung is the transcript prefix: 5 → turns 1–5, 10 → 1–10, All → every turn", async () => {
    const { fn } = fakeClassify(Object.fromEntries(corpus.map((p) => [p.key, ANY])));
    const d5 = await runIprompterBatch(corpus, { classifyFn: fn, limit: 5 });
    expect(d5.rung).toBe(5);
    expect(d5.items.map((x) => x.prefix)).toEqual([5, 5, 5, 5, 5]);
    const d10 = await runIprompterBatch(corpus, { classifyFn: fn, limit: 10 });
    expect(d10.rung).toBe(10);
    expect(d10.items.every((x) => x.prefix === 10)).toBe(true);
    const all = await runIprompterBatch(corpus, { classifyFn: fn, limit: null });
    expect(all.rung).toBe(null);
    for (const it of all.items) {
      const session = IP_SESSIONS.find((x) => x.id === it.sessionId)!;
      expect(it.prefix).toBe(session.turns.length);
      expect(it.state).toContain(`TRANSCRIPT SO FAR (${session.turns.length} of ${session.turns.length} turns)`);
    }
  });
  it("THE LIVE STORY: the same question is silent at rung 5 and TICKED at All", async () => {
    // answers land only past turn 7 — a tick the early feed cannot earn
    const fn = (async (req: { state: string }) => {
      const m = req.state.match(/TRANSCRIPT SO FAR \((\d+) of/);
      const seen = Number(m?.[1] ?? 0);
      return {
        answers: {
          answered: { type: "score", score: seen >= 7 ? 4 : 0.5, confidence: 0.9 },
          contradicted: { type: "noul", noul: 0.05 },
        },
        usage: { input_tokens: 100, output_tokens: 20 },
        model: "jev-3.5",
        provider: "jev" as const,
      };
    }) as unknown as ClassifyFn;
    // the WHOLE 12-pair corpus at rung 5 — a limit ≥ the corpus would be
    // All by design, so the live story needs the full list scoped down
    const d5 = await runIprompterBatch(corpus, { classifyFn: fn, limit: 5 });
    const first = d5.items.find((x) => x.key === "s1/q1")!;
    expect(first.prefix).toBe(5);
    expect(first.result!.verdict).toBe("park");
    const all = await runIprompterBatch(corpus, { classifyFn: fn, limit: null });
    const same = all.items.find((x) => x.key === "s1/q1")!;
    expect(same.prefix).toBe(IP_SESSIONS[0].turns.length);
    expect(same.result!.verdict).toBe("tick");
  });
  it("limit 0 asks the model NOTHING", async () => {
    let calls = 0;
    const fn = (async () => {
      calls += 1;
      return { answers: {}, usage: { input_tokens: 0, output_tokens: 0 }, model: "", provider: "gateway" as const };
    }) as unknown as ClassifyFn;
    const r = await runIprompterBatch(corpus, { classifyFn: fn, limit: 0 });
    expect(calls).toBe(0);
    expect(r.items.length).toBe(0);
    expect(r.totals.compared).toBe(0);
  });
  it("the CALLER's explicit non-rung limit is honored, and so is its feed prefix (the ladder is enforced where the limit arrives)", async () => {
    const { fn } = fakeClassify(Object.fromEntries(corpus.map((p) => [p.key, ANY])));
    const r = await runIprompterBatch(corpus, { classifyFn: fn, limit: 7 });
    expect(r.items.length).toBe(7);
    expect(r.rung).toBe(7);
    expect(r.items.every((x) => x.prefix === 7)).toBe(true);
  });
  it("one boom pair is isolated and COUNTED — the walk finishes", async () => {
    const { fn } = fakeClassify({ "s1/q1": { answered: 4 }, "s1/q2": null, "s1/q3": { answered: 0.5 } });
    const r = await runIprompterBatch(corpus.slice(0, 3), { classifyFn: fn, limit: null });
    expect(r.totals.errors).toBe(1);
    expect(r.items.find((x) => x.key === "s1/q2")?.error).toBe("backend down");
    expect(r.items.find((x) => x.key === "s1/q2")?.result).toBeUndefined();
    expect(r.totals.tick).toBe(1);
    expect(r.totals.park).toBe(1);
    expect(r.totals.compared).toBe(2);
    // the errored line still SHOWS on its board, counted never dropped
    expect(r.boards[0].errored).toEqual(["q2"]);
    expect(r.boards[0].closed).toBe(false);
  });
  it("a pair OUTSIDE the declared sessions errors by name, never classifies", async () => {
    let calls = 0;
    const fn = (async () => {
      calls += 1;
      return { answers: {}, usage: { input_tokens: 0, output_tokens: 0 }, model: "", provider: "gateway" as const };
    }) as unknown as ClassifyFn;
    const r = await runIprompterBatch([{ key: "s9/q9", sessionId: "s9", questionId: "q9" }], {
      classifyFn: fn,
      limit: null,
    });
    expect(calls).toBe(0);
    expect(r.items[0].error).toContain('unknown pair "s9/q9"');
    expect(r.items[0].error).toContain("not in the shipped corpus");
    expect(r.totals.errors).toBe(1);
  });
  it("boards only cover sessions that SHOWED UP (limit 5 → s1 whole + s2 partial)", async () => {
    const { fn } = fakeClassify(Object.fromEntries(corpus.map((p) => [p.key, ANY])));
    const r = await runIprompterBatch(corpus, { classifyFn: fn, limit: 5 });
    // pairs are session-major: the first five walk s1 fully and s2 twice
    expect(r.boards.map((b) => b.sessionId)).toEqual(["s1", "s2"]);
    expect(r.totals.sessions).toBe(2);
    const s2 = r.boards.find((b) => b.sessionId === "s2")!;
    expect(s2.ticked.length + s2.probe.length + s2.park.length).toBe(2); // never a fabricated 3rd line
    expect(s2.closed).toBe(false);
  });
  it("the report echoes gates + takes model/provider off the first live row", async () => {
    const { fn } = fakeClassify(Object.fromEntries(corpus.map((p) => [p.key, ANY])));
    const r = await runIprompterBatch(corpus.slice(0, 2), { classifyFn: fn, limit: null });
    expect(r.gates).toEqual(DEFAULT_IP_GATES);
    expect(r.model).toBe("jev-3.5");
    expect(r.provider).toBe("jev");
  });
  it("totals balance by construction: tick + probe + park + errors = items", async () => {
    const { fn } = fakeClassify({ "s1/q1": { answered: 4 }, "s1/q2": { answered: 2 }, "s1/q3": null });
    const r = await runIprompterBatch(corpus.slice(0, 3), { classifyFn: fn, limit: null });
    expect(r.totals.tick + r.totals.probe + r.totals.park + r.totals.errors).toBe(r.items.length);
    expect(r.totals.compared).toBe(r.items.length - r.totals.errors);
    expect(r.totals.turnsWithWalked).toBe(Math.max(...r.items.map((x) => x.prefix)));
  });
});

/* ---------------- the boards ---------------- */

describe("foldIpBoards — the per-session tick-off board, in code", () => {
  const mkItem = (sessionId: string, questionId: string, sig?: IpSignals, prefix = 5): IpBatchItem => {
    const key = `${sessionId}/${questionId}`;
    const session = IP_SESSIONS.find((s) => s.id === sessionId)!;
    const question = session.questions.find((q) => q.id === questionId)!;
    if (!sig) return { key, sessionId, questionId, prefix, state: ipState(session, question, prefix), error: "boom" };
    const { verdict, reasons } = decideIpVerdict(sig);
    return {
      key,
      sessionId,
      questionId,
      prefix,
      state: ipState(session, question, prefix),
      result: { ...sig, verdict, reasons, usage: { input_tokens: 1, output_tokens: 1 }, model: "m", provider: "jev" },
    };
  };
  it("lists fold in CHECKLIST order, not arrival order", () => {
    const items = [mkItem("s1", "q3", clean(4)), mkItem("s1", "q1", clean(4)), mkItem("s1", "q2", clean(2))];
    const [b] = foldIpBoards(items);
    expect(b.ticked).toEqual(["q1", "q3"]); // h2 before h3? — checklist order pins q1 then q3
    expect(b.probe).toEqual(["q2"]);
    expect(b.askNext).toEqual(["q2"]); // ask-next is the probe lane, checklist-ordered
  });
  it("closed means EVERY line ticked and observed — never a hope, never a partial walk", () => {
    const all = ["q1", "q2", "q3"].map((id) => mkItem("s1", id, clean(4)));
    expect(foldIpBoards(all)[0].closed).toBe(true);
    const twoOfThree = ["q1", "q2"].map((id) => mkItem("s1", id, clean(4)));
    const b = foldIpBoards(twoOfThree)[0];
    expect(b.closed).toBe(false); // s1/q3 was never seen — silence is not closure
    const onePark = [...["q1", "q2"].map((id) => mkItem("s1", id, clean(4))), mkItem("s1", "q3", clean(0.5))];
    expect(foldIpBoards(onePark)[0].closed).toBe(false);
    const oneErr = [...["q1", "q2"].map((id) => mkItem("s1", id, clean(4))), mkItem("s1", "q3")];
    expect(foldIpBoards(oneErr)[0].closed).toBe(false);
  });
  it("askNext holds ONLY probes — a park is an exclusion, you do not ask the transcript", () => {
    const items = [mkItem("s1", "q1", clean(0.2)), mkItem("s1", "q2", clean(2)), mkItem("s1", "q3", clean(4))];
    const [b] = foldIpBoards(items);
    expect(b.park).toEqual(["q1"]);
    expect(b.askNext).toEqual(["q2"]);
  });
  it("no sessions fabricate boards; empty items fold to none", () => {
    expect(foldIpBoards([])).toEqual([]);
  });
  it("the prefix a board rides is the WALKED turns, per the rows", () => {
    const items = [mkItem("s1", "q1", clean(4), 5), mkItem("s1", "q2", clean(4), 5), mkItem("s1", "q3", clean(4), 5)];
    const [b] = foldIpBoards(items);
    expect(b.prefix).toBe(5);
    expect(b.totalTurns).toBe(IP_SESSIONS[0].turns.length);
  });
});

/* ---------------- the cross-rung ledger ---------------- */

describe("foldIpLedger + ipLedgerRows — WHEN each box closed, HOW OFTEN it reopened", () => {
  const s = IP_SESSIONS[0];
  const q = s.questions[0];
  const mkReport = (verdict: "tick" | "probe" | "park", prefix: number, key = "s1/q1"): IpBatchReport => {
    const sig = verdict === "tick" ? clean(4) : verdict === "probe" ? clean(2) : clean(0.5);
    const items: IpBatchItem[] = [
      {
        key,
        sessionId: key.split("/")[0],
        questionId: key.split("/")[1],
        prefix,
        state: ipState(IP_SESSIONS.find((x) => x.id === key.split("/")[0])!, s.questions.find((x) => x.id === key.split("/")[1]) ?? q, prefix),
        result: {
          ...sig,
          verdict,
          reasons: decideIpVerdict(sig).reasons,
          usage: { input_tokens: 1, output_tokens: 1 },
          model: "m",
          provider: "jev",
        },
      },
    ];
    return {
      items,
      totals: {
        park: verdict === "park" ? 1 : 0,
        probe: verdict === "probe" ? 1 : 0,
        tick: verdict === "tick" ? 1 : 0,
        errors: 0,
        sessions: 1,
        compared: 1,
        turnsWithWalked: prefix,
      },
      boards: foldIpBoards(items),
      gates: DEFAULT_IP_GATES,
      rung: null,
      model: "m",
      provider: "jev",
    };
  };

  it("a first fold records folds=1, the closing turn, zero reopens", () => {
    const l = foldIpLedger({}, mkReport("tick", 5));
    expect(l["s1/q1"]).toMatchObject({ verdict: "tick", atTurn: 5, reopened: 0, folds: 1 });
  });
  it("re-running the SAME verdict refolds — folds grows, atTurn does NOT move (the box closed when it closed)", () => {
    let l = foldIpLedger({}, mkReport("tick", 5));
    l = foldIpLedger(l, mkReport("tick", 10));
    expect(l["s1/q1"].folds).toBe(2);
    expect(l["s1/q1"].atTurn).toBe(5);
    expect(l["s1/q1"].reopened).toBe(0);
  });
  it("tick→probe is a REOPEN, counted not smoothed; atTurn rides the rung that flipped it", () => {
    let l = foldIpLedger({}, mkReport("tick", 5));
    l = foldIpLedger(l, mkReport("probe", 10));
    expect(l["s1/q1"].reopened).toBe(1);
    expect(l["s1/q1"].verdict).toBe("probe");
    expect(l["s1/q1"].atTurn).toBe(10);
  });
  it("probe→tick CHANGES the verdict but is NOT a reopen (you cannot reopen a box that was never closed)", () => {
    let l = foldIpLedger({}, mkReport("probe", 5));
    l = foldIpLedger(l, mkReport("tick", 10));
    expect(l["s1/q1"].reopened).toBe(0);
    expect(l["s1/q1"].atTurn).toBe(10);
  });
  it("tick→park also reopens; an errored row NEVER enters the ledger", () => {
    let l = foldIpLedger({}, mkReport("tick", 5));
    l = foldIpLedger(l, mkReport("park", 10));
    expect(l["s1/q1"].reopened).toBe(1);
    const errReport = JSON.parse(JSON.stringify(mkReport("tick", 10))) as IpBatchReport;
    delete (errReport.items[0] as { result?: unknown }).result;
    errReport.items[0].error = "boom";
    errReport.totals = { ...errReport.totals, tick: 0, errors: 1, compared: 0 };
    const before = JSON.stringify(l);
    const l2 = foldIpLedger(l, errReport);
    expect(JSON.stringify(l2)).toBe(before); // silence is not a verdict
  });
  it("a pair that VANISHES from a later rung keeps its last verdict — silence is not evidence", () => {
    let l = foldIpLedger({}, mkReport("tick", 5));
    l = foldIpLedger(l, mkReport("tick", 5, "s1/q2"));
    expect(l["s1/q1"].verdict).toBe("tick");
    expect(l["s1/q1"].folds).toBe(1);
  });
  it("folding is PURE — the previous ledger and its entries are never mutated", () => {
    const l = foldIpLedger({}, mkReport("tick", 5));
    const snapshot = JSON.stringify(l);
    foldIpLedger(l, mkReport("probe", 10));
    expect(JSON.stringify(l)).toBe(snapshot);
  });
  it("rows rank reopened FIRST, then tick before probe before park, then key asc — total order under shuffle", () => {
    const ledger: IpLedger = {
      "z9/q1": { key: "z9/q1", sessionId: "z9", questionId: "q1", verdict: "tick", atTurn: 1, reopened: 0, folds: 1 },
      "a1/q1": { key: "a1/q1", sessionId: "a1", questionId: "q1", verdict: "park", atTurn: 1, reopened: 2, folds: 3 },
      "b2/q1": { key: "b2/q1", sessionId: "b2", questionId: "q1", verdict: "probe", atTurn: 1, reopened: 0, folds: 1 },
      "c3/q1": { key: "c3/q1", sessionId: "c3", questionId: "q1", verdict: "tick", atTurn: 1, reopened: 0, folds: 1 },
    };
    expect(ipLedgerRows(ledger).map((e) => e.key)).toEqual(["a1/q1", "c3/q1", "z9/q1", "b2/q1"]);
  });
});

/* ---------------- the store guard ---------------- */

async function liveReport(overrides: Record<string, FakeAnswers> = {}): Promise<IpBatchReport> {
  const corpus = buildIpCorpus();
  const byKey: Record<string, FakeAnswers> = Object.fromEntries(corpus.map((p) => [p.key, { answered: 3.5, ...(overrides[p.key] ?? {}) }]));
  byKey["s1/q1"] = { answered: 4, contradicted: 0.9 }; // the floor's probe
  byKey["s1/q3"] = { answered: 0.5 }; // a park
  const { fn } = fakeClassify(byKey);
  return runIprompterBatch(corpus, { classifyFn: fn, limit: null });
}

describe("isIpBatchReport — the store never trusts a payload", () => {
  it("a freshly-run report passes, and survives a JSON round trip", async () => {
    const r = await liveReport();
    expect(isIpBatchReport(r)).toBe(true);
    expect(isIpBatchReport(JSON.parse(JSON.stringify(r)))).toBe(true);
  });
  it("garbage roots refused: null, arrays, empty items, strings", async () => {
    expect(isIpBatchReport(null)).toBe(false);
    expect(isIpBatchReport([])).toBe(false);
    expect(isIpBatchReport("tick")).toBe(false);
    const r = await liveReport();
    expect(isIpBatchReport({ ...r, items: [] })).toBe(false);
  });
  it("key ≠ sessionId/questionId is refused — pairs cannot be relabeled", async () => {
    const bad = JSON.parse(JSON.stringify(await liveReport()));
    bad.items[0].key = "s9/q9";
    expect(isIpBatchReport(bad)).toBe(false);
  });
  it("the SAME pair twice is refused — a padded tally cannot reload", async () => {
    const bad = JSON.parse(JSON.stringify(await liveReport()));
    bad.items[1] = JSON.parse(JSON.stringify(bad.items[0]));
    expect(isIpBatchReport(bad)).toBe(false);
  });
  it("a row carrying BOTH error and result is refused", async () => {
    const bad = JSON.parse(JSON.stringify(await liveReport()));
    const withResult = bad.items.find((x: { result?: unknown }) => !!x.result);
    withResult.error = "late lie";
    expect(isIpBatchReport(bad)).toBe(false);
  });
  it("out-of-range signals on a row are refused (answered 9, contradicted -1, confidence 2)", async () => {
    for (const key of ["score", "contradicted", "confidence"] as const) {
      const r = JSON.parse(JSON.stringify(await liveReport()));
      r.items[0].result[key] = key === "score" ? 9 : key === "contradicted" ? -1 : 2;
      expect(isIpBatchReport(r)).toBe(false);
    }
  });
  it("a FLIPPED verdict is refused by the LADDER REPLAY, even when the tally is re-lit to match", async () => {
    const r = JSON.parse(JSON.stringify(await liveReport()));
    const row = r.items.find((x: { result?: { verdict: string } }) => x.result && x.result.verdict !== "tick");
    row.result.verdict = "tick";
    const count = (v: string) => r.items.filter((x: { result?: { verdict: string } }) => x.result?.verdict === v).length;
    r.totals.park = count("park");
    r.totals.probe = count("probe");
    r.totals.tick = count("tick");
    r.totals.compared = r.totals.park + r.totals.probe + r.totals.tick;
    expect(isIpBatchReport(r)).toBe(false);
  });
  it("a PADDED tally is refused — totals must match their own rows", async () => {
    const r = JSON.parse(JSON.stringify(await liveReport()));
    r.totals.tick += 1;
    expect(isIpBatchReport(r)).toBe(false);
  });
  it("a LIAR board is refused — closed/flip claims the rows do not justify", async () => {
    const r = JSON.parse(JSON.stringify(await liveReport()));
    const b = r.boards.find((x: { closed: boolean }) => !x.closed);
    b.closed = true;
    expect(isIpBatchReport(r)).toBe(false);
  });
  it("a board with one question on TWO lists is refused", async () => {
    const r = JSON.parse(JSON.stringify(await liveReport()));
    const b = r.boards[0];
    if (!b.park.length) b.park.push(b.ticked[0]);
    else b.probe.push(b.park[0]);
    // recompute the recomputed boards won't match: the lie is in the lists
    expect(isIpBatchReport(r)).toBe(false);
  });
  it("an askNext naming a non-probe is refused — the ask list cannot smuggle parks", async () => {
    const r = JSON.parse(JSON.stringify(await liveReport()));
    const b = r.boards.find((x: { probe: string[] }) => x.probe.length > 0);
    b.askNext = [...new Set([...b.askNext, "q3"])];
    expect(isIpBatchReport(r)).toBe(false);
  });
  it("a row CLAIMING a transcript it never saw is refused — state must equal the recomposition", async () => {
    const r = JSON.parse(JSON.stringify(await liveReport()));
    r.items[0].state = r.items[0].state.replace("TRANSCRIPT SO FAR", "TRANSCRIPT SO FAR (lies)");
    expect(isIpBatchReport(r)).toBe(false);
  });
  it("a prefix BEYOND the session's turns is refused", async () => {
    const r = JSON.parse(JSON.stringify(await liveReport()));
    r.items[0].prefix = IP_SESSIONS[0].turns.length + 1;
    expect(isIpBatchReport(r)).toBe(false);
  });
  it("undeclared gates refuse the whole report (parkAt ≥ tickAt, floor 2, bad provider)", async () => {
    const r = JSON.parse(JSON.stringify(await liveReport()));
    r.gates.parkAt = r.gates.tickAt;
    expect(isIpBatchReport(r)).toBe(false);
    const r2 = JSON.parse(JSON.stringify(await liveReport()));
    r2.gates.contradictFloor = 2;
    expect(isIpBatchReport(r2)).toBe(false);
    const r3 = JSON.parse(JSON.stringify(await liveReport()));
    r3.provider = "openai";
    expect(isIpBatchReport(r3)).toBe(false);
  });
  it("sessions/compared/turnsWithWalked must each recompute from the rows", async () => {
    for (const key of ["sessions", "compared", "turnsWithWalked"] as const) {
      const r = JSON.parse(JSON.stringify(await liveReport()));
      r.totals[key] += 1;
      expect(isIpBatchReport(r)).toBe(false);
    }
  });
  it("isIpPairResult walls off the pieces: short reasons, junk provider, negative tokens", () => {
    const base = {
      ...clean(3),
      verdict: "probe",
      reasons: ["a", "b"],
      usage: { input_tokens: 0, output_tokens: 0 },
      model: "m",
      provider: "jev",
    };
    expect(isIpPairResult(null)).toBe(false);
    expect(isIpPairResult({ ...base, reasons: ["one"] })).toBe(false);
    expect(isIpPairResult({ ...base, verdict: "yes" })).toBe(false);
    expect(isIpPairResult({ ...base, usage: { input_tokens: -1, output_tokens: 0 } })).toBe(false);
    expect(isIpPairResult({ ...base, provider: "openai" })).toBe(false);
    expect(isIpPairResult(base)).toBe(true);
  });
});

/* ---------------- checklist intake ---------------- */

describe("parseChecklist — the paste-in wall (seen = kept + refused + blank + cap, by construction)", () => {
  it("clean lines become a1..aN in order", () => {
    const r = parseChecklist("Who signs?\nWhat is the price?\nWhen does it start?");
    expect(r.kept.map((q) => q.id)).toEqual(["a1", "a2", "a3"]);
    expect(r.seen).toBe(3);
    expect(r.kept.length + r.refused.length + r.blankSkipped + r.capDropped).toBe(r.seen);
  });
  it("blanks are COUNTED, never invisible; CRLF splits clean", () => {
    const r = parseChecklist("a\r\n\r\nb\r\n   \r\n");
    expect(r.kept.map((q) => q.text)).toEqual(["a", "b"]);
    expect(r.blankSkipped).toBe(3); // two blanks + the trailing empty split
    expect(r.seen).toBe(5);
    expect(r.kept.length + r.blankSkipped).toBe(r.seen);
  });
  it("an overlong line is REFUSED with its 1-based number", () => {
    const r = parseChecklist("fine\n" + "x".repeat(IP_CHECKLIST_LINE_MAX + 1) + "\nalso fine");
    expect(r.refused.length).toBe(1);
    expect(r.refused[0].line).toBe(2);
    expect(r.refused[0].why).toContain("not a paragraph");
    expect(r.kept.length + r.refused.length).toBe(r.seen);
  });
  it("the cap is VISIBLE: line 9+ drop AND count", () => {
    const r = parseChecklist(Array.from({ length: 12 }, (_, i) => `q${i + 1}`).join("\n"));
    expect(r.kept.length).toBe(IP_CHECKLIST_CAP);
    expect(r.capDropped).toBe(4);
    expect(r.seen).toBe(12);
  });
  it("an empty paste survives the parse (the ROUTE refuses zero-kept runs)", () => {
    const r = parseChecklist("  \n\n ");
    expect(r.kept.length).toBe(0);
    expect(r.blankSkipped).toBe(3);
  });
});

/* ---------------- the SQLite round trip ---------------- */

describe("the SQLite round trip — the tick-off report survives a restart", () => {
  const dir = mkdtempSync(join(tmpdir(), "jev-iprompter-"));
  it("save → reload reproduces the EXACT report; a liar is refused AT WRITE", async () => {
    const db = openResultsDb(join(dir, "runs.db"));
    const r = await liveReport();
    const saved = saveBatchRun(db, {
      lane: IP_RUN_LANE,
      payload: r,
      guard: isIpBatchReport,
      summarize: ipRunSummary,
      limit: null,
    });
    expect(saved.runId.startsWith("iprompter-")).toBe(true);
    const loaded = loadLatestRun<IpBatchReport>(db, IP_RUN_LANE, isIpBatchReport);
    expect(JSON.stringify(loaded?.payload)).toBe(JSON.stringify(r));
    const liar = JSON.parse(JSON.stringify(r));
    liar.totals.tick = 999;
    expect(() =>
      saveBatchRun(db, { lane: IP_RUN_LANE, payload: liar, guard: isIpBatchReport, summarize: ipRunSummary, limit: null }),
    ).toThrow(/does not recognize/);
    expect(countRuns(db, IP_RUN_LANE, isIpBatchReport)).toEqual({ total: 1, readable: 1 });
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
});

/* ---------------- summary + exports ---------------- */

describe("ipRunSummary + D8 exports", () => {
  it("the summary recomputes from rows; errors ≤ compared structurally", async () => {
    const r = await liveReport();
    const s = ipRunSummary(r);
    expect(s.compared).toBe(r.items.length);
    expect(s.errors).toBe(r.totals.errors);
    expect(s.errors).toBeLessThanOrEqual(s.compared);
  });
  it("pair export: stable columns, 2dp signals, error rides its own column", async () => {
    const byKey: Record<string, FakeAnswers> = {
      "s1/q1": { answered: 4 },
      "s1/q2": null,
      "s1/q3": { answered: 2.5 },
    };
    const { fn } = fakeClassify(byKey);
    const r = await runIprompterBatch(buildIpCorpus().slice(0, 3), { classifyFn: fn, limit: null });
    const rows = ipExportRows(r);
    expect(rows.length).toBe(3);
    const cols = Object.keys(rows[0]);
    expect(cols).toEqual([
      "pair", "session", "question", "turns_seen", "answered", "contradicted", "confidence", "verdict", "in_tokens", "out_tokens", "error",
    ]);
    for (const row of rows) expect(Object.keys(row)).toEqual(cols);
    const errRow = rows.find((x) => x.error !== "")!;
    expect(errRow.pair).toBe("s1/q2");
    expect(errRow.answered).toBe("");
    expect(String(errRow.error)).toContain("backend down");
    const ok = rows.find((x) => x.pair === "s1/q3")!;
    expect(ok.answered).toBe("2.50");
    expect(ok.verdict).toBe("probe");
  });
  it("CSV keeps the header honest even with commas and quotes in errors", async () => {
    const r = await liveReport();
    const withComma = JSON.parse(JSON.stringify(r));
    withComma.items[0] = {
      key: "s1/q1", sessionId: "s1", questionId: "q1", prefix: withComma.items[0].prefix, state: withComma.items[0].state,
      error: 'said "no, really", then died',
    };
    const lines = toCSV(ipExportRows(withComma)).split(/\r?\n/);
    expect(lines[0]).toBe("pair,session,question,turns_seen,answered,contradicted,confidence,verdict,in_tokens,out_tokens,error");
    expect(lines.filter((l: string) => l.startsWith("s")).length).toBe(12);
  });
  it("board export: one row per board, stable columns, closed rides true/false", async () => {
    const r = await liveReport();
    const rows = ipBoardExportRows(r);
    expect(rows.length).toBe(r.boards.length);
    expect(Object.keys(rows[0])).toEqual([
      "session", "title", "prefix", "total_turns", "ticked", "probe", "park", "errored", "ask_next", "closed",
    ]);
    for (const row of rows) expect(typeof row.closed).toBe("boolean");
  });
  it("ledger export: one row per folded pair, reopened FIRST in order", () => {
    let l: IpLedger = {};
    l = foldIpLedger(l, {
      items: [{ key: "s1/q1", sessionId: "s1", questionId: "q1", prefix: 5, state: "x", result: { ...clean(4), verdict: "tick", reasons: ["a", "b"], usage: { input_tokens: 1, output_tokens: 1 }, model: "m", provider: "jev" } }],
    } as unknown as IpBatchReport);
    l = foldIpLedger(l, {
      items: [{ key: "s1/q1", sessionId: "s1", questionId: "q1", prefix: 10, state: "x", result: { ...clean(2), verdict: "probe", reasons: ["a", "b"], usage: { input_tokens: 1, output_tokens: 1 }, model: "m", provider: "jev" } }],
    } as unknown as IpBatchReport);
    const rows = ipLedgerExportRows(l);
    expect(Object.keys(rows[0])).toEqual(["pair", "verdict", "at_turn", "reopened", "folds"]);
    expect(rows[0].pair).toBe("s1/q1");
    expect(rows[0].reopened).toBe(1);
    expect(rows[0].folds).toBe(2);
  });
  it("JSON export round-trips through toJSON", async () => {
    const r = await liveReport();
    const parsed = JSON.parse(toJSON(ipExportRows(r)));
    expect(parsed.length).toBe(12);
  });
});

/* ---------------- shipped corpus + determinism ---------------- */

describe("the shipped corpus — 4 sessions × 3 checklist lines, all synthetic", () => {
  it("12 pairs, unique keys, key = sessionId/questionId, declared ids only", () => {
    const corpus = buildIpCorpus();
    expect(corpus.length).toBe(12);
    expect(new Set(corpus.map((p) => p.key)).size).toBe(12);
    const sessionIds = new Set(IP_SESSIONS.map((s) => s.id));
    for (const p of corpus) {
      expect(sessionIds.has(p.sessionId)).toBe(true);
      expect(p.key).toBe(`${p.sessionId}/${p.questionId}`);
    }
  });
  it("4 sessions of 3 questions each; every feed is longer than rung 10 so the ladder bites", () => {
    expect(IP_SESSIONS.length).toBe(4);
    for (const s of IP_SESSIONS) {
      expect(s.questions.length).toBe(3);
      expect(s.questions.map((q) => q.id)).toEqual(["q1", "q2", "q3"]);
      expect(s.turns.length).toBeGreaterThanOrEqual(11);
      expect(ipPairs().filter((p) => p.session.id === s.id).length).toBe(3);
    }
  });
  it("the REOPEN story ships in the data: s4 answers q1 early, then the record walks it back LATER", () => {
    const s4 = IP_SESSIONS.find((s) => s.id === "s4")!;
    const approved = s4.turns.findIndex((t) => t.text.includes("forty thousand approved"));
    const walkedBack = s4.turns.findIndex((t) => t.text.includes("walked that forty thousand back"));
    expect(approved).toBeGreaterThanOrEqual(0);
    expect(walkedBack).toBeGreaterThan(approved); // the contradiction arrives AFTER the tick
  });
  it("the PROBE story ships: s3's postmortem owner is openly unclaimed at the transcript's end", () => {
    const s3 = IP_SESSIONS.find((s) => s.id === "s3")!;
    expect(s3.turns.some((t) => t.text.includes("Nobody has claimed the postmortem"))).toBe(true);
  });
  it("SYNTHETIC audit: no urls, no emails, no real hostnames in the corpus", () => {
    const text = JSON.stringify(IP_SESSIONS);
    expect(text).not.toMatch(/https?:\/\//);
    expect(text).not.toMatch(/[\w.]+@[\w.]+/);
    expect(text).not.toMatch(/\.(com|net|org)\b/);
  });
});

describe("the emulated walk over the shipped corpus — deterministic, guard-clean, laws hold", () => {
  it("two fixed walks are byte-identical; the guard accepts; every tick is EARNED", async () => {
    const fn = makeEmulatedClassify();
    const a = await runIprompterBatch(buildIpCorpus(), { classifyFn: fn, limit: null });
    const b = await runIprompterBatch(buildIpCorpus(), { classifyFn: fn, limit: null });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.items.length).toBe(12);
    expect(a.totals.errors).toBe(0);
    expect(a.totals.tick + a.totals.probe + a.totals.park).toBe(12);
    expect(isIpBatchReport(a)).toBe(true);
    const g = a.gates;
    for (const it of a.items) {
      expect(IP_VERDICTS).toContain(it.result!.verdict);
      if (it.result!.verdict === "tick") {
        expect(it.result!.score).toBeGreaterThanOrEqual(g.tickAt);
        expect(it.result!.contradicted).toBeLessThan(g.contradictFloor);
        expect(it.result!.confidence).toBeGreaterThanOrEqual(g.lowConfBump);
      }
    }
    for (const b2 of a.boards) {
      expect(b2.askNext.every((id) => b2.probe.includes(id))).toBe(true);
      if (b2.closed) expect(b2.park.length + b2.probe.length + b2.errored.length).toBe(0);
    }
  });
  it("rung 5 over the corpus: five pairs, two touched sessions, prefix 5 on every row", async () => {
    const r = await runIprompterBatch(buildIpCorpus(), { classifyFn: makeEmulatedClassify() });
    expect(r.items.length).toBe(5);
    expect(r.totals.sessions).toBe(2);
    expect(r.boards.map((b) => b.sessionId)).toEqual(["s1", "s2"]);
    expect(r.items.every((x) => x.prefix === 5)).toBe(true);
    // a rung-5 board cannot CLAIM closure it never observed
    for (const b of r.boards) if (b.sessionId === "s2") expect(b.closed).toBe(false);
  });
});
