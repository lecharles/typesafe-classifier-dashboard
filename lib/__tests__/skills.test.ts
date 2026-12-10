import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  SKILL_VERDICTS,
  SKILL_RANK,
  SKILL_NOTE,
  SKILL_BADGE,
  FIT_LEVELS,
  skillQuestions,
  skillSignalsFrom,
  decideSkillVerdict,
  normalizeSkillGates,
  DEFAULT_SKILL_GATES,
  pairState,
  suggestSkillPair,
  suggestSkillsForJob,
  buildSkillsCorpus,
  runSkillsBatch,
  foldJobCoverage,
  JOB_COVERAGES,
  isSkillPairResult,
  isSkillsBatchReport,
  skillsRunSummary,
  skillsExportRows,
  skillsJobExportRows,
  SKILLS_RUN_LANE,
  type SkillSignals,
  type SkillBatchItem,
  type SkillBatchReport,
} from "@/lib/skills";
import { SKILL_CATALOG, JOBS } from "@/data/skills-catalog";
import { toCSV, toJSON } from "@/lib/export";
import { openResultsDb, saveBatchRun, loadLatestRun } from "@/lib/sqlite";
import { makeEmulatedClassify } from "@/lib/regression";
type ClassifyFn = typeof import("@/lib/classify")["classify"];

/* ------------------------------------------------------------------ *
 * C-1208 (12-08) — UC#11 skill-suggestion for agent catalogs.
 *
 * fit (Score) + risk & solo (Noul) decide adopt / bench / skip IN CODE;
 * the risk floor CAPS adopt to bench (routes, never separates); doubt
 * moves ONLY adopt→bench (uncertain never arms a toolkit and never
 * excludes); the solo Noul rides the job FOLD, never the pair; the
 * store guard REPLAYS the ladder and RECOMPUTES the fold — a liar
 * cannot reload. Every number the lane may print is pinned here.
 * ------------------------------------------------------------------ */

const clean = (fit: number, over: Partial<SkillSignals> = {}): SkillSignals => ({
  fit,
  risk: 0.1,
  solo: 0.1,
  confidence: 0.9,
  ...over,
});

/* ---------------- verdict constants ---------------- */

describe("verdict ladder — the constants the UI rides", () => {
  it("rank orders COMMITMENT: skip < bench < adopt (adopt is the hardest rung)", () => {
    expect(SKILL_VERDICTS).toEqual(["skip", "bench", "adopt"]);
    expect(SKILL_RANK.skip).toBeLessThan(SKILL_RANK.bench);
    expect(SKILL_RANK.bench).toBeLessThan(SKILL_RANK.adopt);
  });

  it("badges + notes are declared for every verdict, no exceptions", () => {
    for (const v of SKILL_VERDICTS) {
      expect(SKILL_NOTE[v], v).not.toBe("");
      expect(["good", "warn", "bad"]).toContain(SKILL_BADGE[v]);
    }
    expect(SKILL_BADGE.adopt).toBe("good");
    expect(SKILL_BADGE.bench).toBe("warn");
    expect(SKILL_BADGE.skip).toBe("bad");
  });

  it("the fit ladder is five declared levels, noise to bullseye", () => {
    expect(FIT_LEVELS.length).toBe(5);
    expect(FIT_LEVELS[0]).toContain("noise");
    expect(FIT_LEVELS[4]).toContain("bullseye");
  });
});

/* ---------------- question shapes ---------------- */

describe("the typed questions — one set, every pair", () => {
  const q = skillQuestions();
  it("fit is a Score wearing the declared FIT_LEVELS", () => {
    expect(q.fit.type).toBe("score");
    expect(q.fit.criteria).toEqual(FIT_LEVELS);
  });
  it("risk and solo are Nouls with declared true/false meanings", () => {
    expect(q.risk.type).toBe("noul");
    expect(q.solo.type).toBe("noul");
    expect(Object.keys(q.risk.criteria ?? {}).sort()).toEqual(["false", "true"]);
    expect(Object.keys(q.solo.criteria ?? {}).sort()).toEqual(["false", "true"]);
  });
  it("questions are rebuilt fresh — a caller cannot poison the shared set", () => {
    const a = skillQuestions();
    a.fit.instructions = "tampered";
    expect(skillQuestions().fit.instructions).not.toBe("tampered");
  });
});

/* ---------------- the payload wall ---------------- */

describe("skillSignalsFrom — the declared-set discipline", () => {
  const okAnswers = {
    fit: { type: "score", score: 3.5, confidence: 0.8 },
    risk: { type: "noul", noul: 0.2 },
    solo: { type: "noul", solo: undefined, noul: 0.7 } as unknown,
  };
  it("a fully-declared payload passes through untouched", () => {
    const s = skillSignalsFrom({
      fit: { type: "score", score: 3.5, confidence: 0.8 },
      risk: { type: "noul", noul: 0.2 },
      solo: { type: "noul", noul: 0.7 },
    });
    expect(s).toEqual({ fit: 3.5, risk: 0.2, solo: 0.7, confidence: 0.8 });
  });
  it("fit outside the declared levels throws — named", () => {
    expect(() => skillSignalsFrom({ ...okAnswers, fit: { type: "score", score: 5 } })).toThrow(/fit score is outside/);
    expect(() => skillSignalsFrom({ ...okAnswers, fit: { type: "score", score: -0.1 } })).toThrow(/fit/);
    expect(() => skillSignalsFrom({ ...okAnswers, fit: { type: "score", score: NaN } })).toThrow(/fit/);
    expect(() => skillSignalsFrom({ ...okAnswers, fit: { type: "noul", score: 2 } })).toThrow(/fit/);
    expect(() => skillSignalsFrom({ ...okAnswers, fit: undefined })).toThrow(/fit/);
  });
  it("a fractional score under the ceiling is legal (Jev scores ride between rungs)", () => {
    expect(skillSignalsFrom({ ...okAnswers, fit: { type: "score", score: 4.5, confidence: 0.9 } }).fit).toBe(4.5);
  });
  it("risk missing / wrong-type / out-of-probability throws", () => {
    expect(() => skillSignalsFrom({ ...okAnswers, risk: undefined })).toThrow(/risk/);
    expect(() => skillSignalsFrom({ ...okAnswers, risk: { type: "score", noul: 0.5 } })).toThrow(/risk/);
    expect(() => skillSignalsFrom({ ...okAnswers, risk: { type: "noul", noul: -0.01 } })).toThrow(/risk/);
    expect(() => skillSignalsFrom({ ...okAnswers, risk: { type: "noul", noul: 1.5 } })).toThrow(/risk/);
    expect(() => skillSignalsFrom({ ...okAnswers, risk: { type: "noul", noul: NaN } })).toThrow(/risk/);
  });
  it("solo obeys the same wall", () => {
    expect(() => skillSignalsFrom({ ...okAnswers, solo: undefined })).toThrow(/solo/);
    expect(() => skillSignalsFrom({ ...okAnswers, solo: { type: "noul", noul: 2 } })).toThrow(/solo/);
  });
  it("missing confidence is ZERO — never silently trusted", () => {
    const s = skillSignalsFrom({
      fit: { type: "score", score: 4 },
      risk: { type: "noul", noul: 0 },
      solo: { type: "noul", noul: 0 },
    });
    expect(s.confidence).toBe(0);
    expect(() => skillSignalsFrom({ ...okAnswers, risk: { type: "noul", noul: "0.5" } })).toThrow(/risk/);
  });
  it("every refusal is named with the lane prefix", () => {
    expect(() => skillSignalsFrom({})).toThrow(/^skills:/);
  });
});

/* ---------------- the in-code ladder ---------------- */

describe("decideSkillVerdict — fit ladder, boundaries exact", () => {
  it("fit AT the adopt gate adopts; one hair below benches", () => {
    expect(decideSkillVerdict(clean(3.0)).verdict).toBe("adopt");
    expect(decideSkillVerdict(clean(2.99)).verdict).toBe("bench");
  });
  it("fit AT the skip gate skips; one hair above benches", () => {
    expect(decideSkillVerdict(clean(1.0)).verdict).toBe("skip");
    expect(decideSkillVerdict(clean(1.01)).verdict).toBe("bench");
  });
  it("the reason line names the rung the ladder walked", () => {
    const a = decideSkillVerdict(clean(4.2));
    expect(a.reasons[0]).toContain("≥ adopt gate");
    expect(decideSkillVerdict(clean(0.5)).reasons[0]).toContain("≤ skip gate");
    expect(decideSkillVerdict(clean(2)).reasons[0]).toContain("between skip");
  });
  it("the last line always carries the verdict + its note", () => {
    const d = decideSkillVerdict(clean(3.5));
    expect(d.reasons[d.reasons.length - 1]).toBe(`skill verdict: adopt (${SKILL_NOTE.adopt})`);
  });
});

describe("decideSkillVerdict — the risk floor", () => {
  it("a dangerous skill AT the floor never adopts — capped to bench, human lane", () => {
    const d = decideSkillVerdict(clean(4.5, { risk: 0.6 }));
    expect(d.verdict).toBe("bench");
    expect(d.reasons.join(" ")).toContain("installing ARMS the agent");
  });
  it("one hair under the floor, the adopt survives", () => {
    expect(decideSkillVerdict(clean(4.5, { risk: 0.59 })).verdict).toBe("adopt");
  });
  it("the floor ROUTES, it never separates: dangerous-and-irrelevant still skips", () => {
    expect(decideSkillVerdict(clean(0.4, { risk: 0.99 })).verdict).toBe("skip");
  });
  it("the floor never lifts either: it cannot promote skip→bench or bench→adopt", () => {
    expect(decideSkillVerdict(clean(2, { risk: 0.99 })).verdict).toBe("bench");
    expect(decideSkillVerdict(clean(2, { risk: 1 })).verdict).toBe("bench");
  });
  it("a slider can disarm the floor (riskFloor 1 lets risk 0.99 through, ≥ still caps)", () => {
    expect(decideSkillVerdict(clean(4, { risk: 0.99 }), { ...DEFAULT_SKILL_GATES, riskFloor: 1 }).verdict).toBe("adopt");
    expect(decideSkillVerdict(clean(4, { risk: 1 }), { ...DEFAULT_SKILL_GATES, riskFloor: 1 }).verdict).toBe("bench");
  });
});

describe("decideSkillVerdict — the doubt hatch", () => {
  it("doubt demotes adopt→bench; the boundary is STRICT (conf AT the bump stands)", () => {
    expect(decideSkillVerdict(clean(4, { confidence: 0.59 })).verdict).toBe("bench");
    expect(decideSkillVerdict(clean(4, { confidence: 0.6 })).verdict).toBe("adopt");
  });
  it("doubt NEVER excludes: a bench or skip row with 0 confidence is untouched", () => {
    expect(decideSkillVerdict(clean(2, { confidence: 0 })).verdict).toBe("bench");
    expect(decideSkillVerdict(clean(0.5, { confidence: 0 })).verdict).toBe("skip");
  });
  it("doubt never double-demotes: once the floor moved it to bench, the bump line never fires again", () => {
    const d = decideSkillVerdict(clean(4, { risk: 0.9, confidence: 0.1 }));
    expect(d.verdict).toBe("bench");
    expect(d.reasons.filter((r) => r.includes("uncertain never commits")).length).toBe(0);
  });
  it("rule order on the reason lines: ladder first, floor second, verdict last", () => {
    const d = decideSkillVerdict(clean(3.5, { risk: 0.8 }));
    expect(d.reasons[0]).toContain("≥ adopt gate");
    expect(d.reasons[1]).toContain("risk probability");
    expect(d.reasons[2]).toContain("skill verdict: bench");
  });
  it("missing confidence = 0 is NOT silently trusted through the ladder", () => {
    const s = skillSignalsFrom({
      fit: { type: "score", score: 4 },
      risk: { type: "noul", noul: 0 },
      solo: { type: "noul", noul: 0 },
    });
    expect(decideSkillVerdict(s).verdict).toBe("bench");
  });
});

describe("normalizeSkillGates + sliders honored", () => {
  it("a partial merge keeps the shipped defaults underneath", () => {
    expect(normalizeSkillGates()).toEqual(DEFAULT_SKILL_GATES);
    expect(normalizeSkillGates({ riskFloor: 0.9 }).adoptAt).toBe(DEFAULT_SKILL_GATES.adoptAt);
    expect(normalizeSkillGates({ riskFloor: 0.9 }).riskFloor).toBe(0.9);
  });
  it("PRESENT-BUT-UNDEFINED keys never clobber a default (the route sends all five)", () => {
    const g = normalizeSkillGates({ adoptAt: undefined, skipAt: undefined, riskFloor: 0.95, lowConfBump: undefined, soloGate: undefined });
    expect(g).toEqual({ ...DEFAULT_SKILL_GATES, riskFloor: 0.95 });
    // the wild witness: an undefined adoptAt once turned every reason
    // line into "between skip undefined and adopt undefined"
    const d = decideSkillVerdict(clean(2), g);
    expect(d.reasons.join(" ")).not.toContain("undefined");
  });
  it("a stricter adopt gate refuses a fit the default would adopt", () => {
    expect(decideSkillVerdict(clean(3.2), { ...DEFAULT_SKILL_GATES, adoptAt: 4 }).verdict).toBe("bench");
  });
  it("a looser skip gate pulls the middle band toward skip", () => {
    expect(decideSkillVerdict(clean(1.5), { ...DEFAULT_SKILL_GATES, skipAt: 2 }).verdict).toBe("skip");
  });
  it("lowConfBump 0 trusts even a silent reader", () => {
    expect(decideSkillVerdict(clean(4, { confidence: 0 }), { ...DEFAULT_SKILL_GATES, lowConfBump: 0 }).verdict).toBe("adopt");
  });
  it("the gate object is NEVER mutated", () => {
    const g = { ...DEFAULT_SKILL_GATES };
    const frozen = Object.freeze({ ...clean(4) });
    decideSkillVerdict(frozen, Object.freeze(g) as never);
    expect(g).toEqual(DEFAULT_SKILL_GATES);
  });
});

/* ---------------- pair state ---------------- */

describe("pairState — the classifier sees the job AND the skill", () => {
  it("carries both ids, both names, the brief and the side-effect note", () => {
    const st = pairState(JOBS[0], SKILL_CATALOG[1]);
    expect(st).toContain(`JOB ${JOBS[0].id}`);
    expect(st).toContain(JOBS[0].title);
    expect(st).toContain(JOBS[0].brief);
    expect(st).toContain(`SKILL ${SKILL_CATALOG[1].id}`);
    expect(st).toContain(SKILL_CATALOG[1].name);
    expect(st).toContain(SKILL_CATALOG[1].effect);
  });
  it("deterministic: the same pair byte-identical twice", () => {
    expect(pairState(JOBS[2], SKILL_CATALOG[4])).toBe(pairState(JOBS[2], SKILL_CATALOG[4]));
  });
});

/* ---------------- live pair + whole-catalog suggestion ---------------- */

type FakeAnswers = { fit?: number; risk?: number; solo?: number; confidence?: number };

function fakeClassify(bySkill: Record<string, FakeAnswers | null>, opts: { trace?: boolean } = {}) {
  const calls: string[] = [];
  const fn = (async (req: { state: string; questions: Record<string, unknown> }, o?: { trace?: boolean }) => {
    const m = req.state.match(/SKILL (sk\d+)/);
    const sid = m ? m[1] : "";
    calls.push(sid);
    const a = bySkill[sid];
    if (a === null) throw new Error("backend down");
    const answers: Record<string, unknown> = {
      fit: { type: "score", score: a?.fit ?? 2, confidence: a?.confidence ?? 0.9 },
      risk: { type: "noul", noul: a?.risk ?? 0.1 },
      solo: { type: "noul", noul: a?.solo ?? 0.1 },
    };
    return {
      answers,
      usage: { input_tokens: 100, output_tokens: 20 },
      model: "jev-3.5",
      provider: "jev" as const,
      ...(opts.trace || o?.trace ? { trace: { state_head: req.state.slice(0, 24), asked: Object.keys(req.questions) } } : {}),
    };
  }) as unknown as ClassifyFn;
  return { fn, calls };
}

const ANY: FakeAnswers = {};

describe("suggestSkillPair — one classify call, three questions, verdict in code", () => {
  it("asks exactly the declared question set and returns the code's verdict", async () => {
    let asked: string[] = [];
    const fn = (async (req: { state: string; questions: Record<string, unknown> }) => {
      asked = Object.keys(req.questions).sort();
      return {
        answers: {
          fit: { type: "score", score: 4, confidence: 0.9 },
          risk: { type: "noul", noul: 0.2 },
          solo: { type: "noul", noul: 0.8 },
        },
        usage: { input_tokens: 90, output_tokens: 15 },
        model: "jev-3.5",
        provider: "jev" as const,
      };
    }) as unknown as ClassifyFn;
    const r = await suggestSkillPair(JOBS[0], SKILL_CATALOG[0], { classifyFn: fn });
    expect(asked).toEqual(["fit", "risk", "solo"]);
    expect(r.verdict).toBe("adopt");
    expect(r.usage.input_tokens).toBe(90);
  });
  it("a junk payload throws through the pair runner (nothing silent)", async () => {
    const fn = (async () => ({
      answers: { fit: { type: "score", score: 9 }, risk: { type: "noul", noul: 0 }, solo: { type: "noul", noul: 0 } },
      usage: { input_tokens: 1, output_tokens: 1 },
      model: "m",
      provider: "gateway" as const,
    })) as unknown as ClassifyFn;
    await expect(suggestSkillPair(JOBS[0], SKILL_CATALOG[0], { classifyFn: fn })).rejects.toThrow(/fit score is outside/);
  });
  it("backend errors propagate, not swallowed", async () => {
    const fn = (async () => {
      throw new Error("boom");
    }) as unknown as ClassifyFn;
    await expect(suggestSkillPair(JOBS[0], SKILL_CATALOG[0], { classifyFn: fn })).rejects.toThrow("boom");
  });
  it("dev trace attaches ONLY when asked; the trace flag rides the classify call", async () => {
    const { fn } = fakeClassify({ sk1: { fit: 4 } }, { trace: true });
    const quiet = await suggestSkillPair(JOBS[0], SKILL_CATALOG[0], { classifyFn: fn });
    expect(quiet.trace).toBeUndefined();
    const loud = await suggestSkillPair(JOBS[0], SKILL_CATALOG[0], { classifyFn: fn, trace: true });
    expect(loud.trace).toBeTruthy();
    expect((loud.trace as { asked?: string[] }).asked).toEqual(["fit", "risk", "solo"]);
  });
  it("caller gates echo into the verdict", async () => {
    const { fn } = fakeClassify({ sk1: { fit: 3.5, risk: 0.9 } });
    const defaultGates = await suggestSkillPair(JOBS[0], SKILL_CATALOG[0], { classifyFn: fn });
    expect(defaultGates.verdict).toBe("bench");
    const disarmed = await suggestSkillPair(JOBS[0], SKILL_CATALOG[0], {
      classifyFn: fn,
      gates: { ...DEFAULT_SKILL_GATES, riskFloor: 1 },
    });
    expect(disarmed.verdict).toBe("adopt");
  });
});

describe("suggestSkillsForJob — the catalog walk + rank order", () => {
  it("one call per catalog skill, ranked adopt-first then fit-desc then id-asc", async () => {
    const bySkill: Record<string, FakeAnswers> = {
      sk1: { fit: 4 }, // adopt
      sk2: { fit: 4.5 }, // adopt — higher fit ranks first
      sk3: { fit: 2 }, // bench
      sk4: { fit: 0 }, // skip
      sk5: { fit: 0.5 }, // skip
      sk6: { fit: 4, risk: 0.9 }, // risky bullseye — floor caps to bench
    };
    const { fn, calls } = fakeClassify(bySkill);
    const out = await suggestSkillsForJob(JOBS[0], { classifyFn: fn });
    expect(calls.length).toBe(SKILL_CATALOG.length);
    expect(out.map((o) => o.skill.id)).toEqual(["sk2", "sk1", "sk6", "sk3", "sk5", "sk4"]);
    expect(out.map((o) => o.result.verdict)).toEqual(["adopt", "adopt", "bench", "bench", "skip", "skip"]);
  });
  it("equal verdict + equal fit ties on skill id (total order, no arrival luck)", async () => {
    const { fn } = fakeClassify({ sk1: { fit: 0.2 }, sk2: { fit: 0.2 }, sk3: { fit: 0.2 }, sk4: { fit: 0.2 }, sk5: { fit: 0.2 }, sk6: { fit: 0.2 } });
    const out = await suggestSkillsForJob(JOBS[1], { classifyFn: fn });
    expect(out.map((o) => o.skill.id)).toEqual(["sk1", "sk2", "sk3", "sk4", "sk5", "sk6"]);
  });
  it("a custom catalog is walked, not the shipped one", async () => {
    const { fn, calls } = fakeClassify({ sk4: {} });
    const out = await suggestSkillsForJob(JOBS[0], { classifyFn: fn, catalog: [SKILL_CATALOG[3]] });
    expect(out.length).toBe(1);
    expect(calls).toEqual(["sk4"]);
  });
});

/* ---------------- the batch runner ---------------- */

describe("runSkillsBatch — the 5 → 10 → All ladder, errors isolated", () => {
  const corpus = buildSkillsCorpus();
  it("default limit is the FIRST rung (5); null is All; 10 is ten", async () => {
    const { fn } = fakeClassify({ sk1: {}, sk2: {}, sk3: {}, sk4: {}, sk5: {}, sk6: {} });
    const d5 = await runSkillsBatch(corpus, { classifyFn: fn });
    const d10 = await runSkillsBatch(corpus, { classifyFn: fn, limit: 10 });
    const all = await runSkillsBatch(corpus, { classifyFn: fn, limit: null });
    expect(d5.items.length).toBe(5);
    expect(d10.items.length).toBe(10);
    expect(all.items.length).toBe(36);
    expect(all.totals.compared + all.totals.errors).toBe(36);
  });
  it("limit 0 asks the model NOTHING", async () => {
    let calls = 0;
    const fn = (async () => {
      calls += 1;
      return { answers: {}, usage: { input_tokens: 0, output_tokens: 0 }, model: "", provider: "gateway" as const };
    }) as unknown as ClassifyFn;
    const r = await runSkillsBatch(corpus, { classifyFn: fn, limit: 0 });
    expect(calls).toBe(0);
    expect(r.items.length).toBe(0);
    expect(r.totals.compared).toBe(0);
  });
  it("the CALLER's explicit non-rung limit is honored (the ladder is enforced where the limit arrives)", async () => {
    const { fn } = fakeClassify(Object.fromEntries(SKILL_CATALOG.map((s) => [s.id, ANY])));
    const r = await runSkillsBatch(corpus, { classifyFn: fn, limit: 7 });
    expect(r.items.length).toBe(7);
  });
  it("one boom pair is isolated and COUNTED — the batch finishes", async () => {
    const { fn } = fakeClassify({ sk1: { fit: 4 }, sk2: null, sk3: { fit: 2 }, sk4: { fit: 0 }, sk5: { fit: 1 }, sk6: { fit: 3 } });
    const r = await runSkillsBatch(corpus.slice(0, 6), { classifyFn: fn, limit: null });
    expect(r.totals.errors).toBe(1);
    expect(r.items.find((x) => x.skillId === "sk2")?.error).toBe("backend down");
    expect(r.totals.adopt).toBe(2); // sk1 (sk6 risky? risk default 0.1 → fit3 ≥3 adopt) sk1 + sk6
    expect(r.totals.compared).toBe(5);
    // the errored job still shows up in the fold — errored, counted
    expect(r.jobs.find((j) => j.jobId === "j1")?.errored).toBe(1);
  });
  it("a pair OUTSIDE the declared catalog errors by name, never classifies", async () => {
    let calls = 0;
    const fn = (async () => {
      calls += 1;
      return { answers: {}, usage: { input_tokens: 0, output_tokens: 0 }, model: "", provider: "gateway" as const };
    }) as unknown as ClassifyFn;
    const r = await runSkillsBatch(
      [{ id: "j9/sk9", jobId: "j9", skillId: "sk9", state: "JOB j9" }],
      { classifyFn: fn, limit: null },
    );
    expect(calls).toBe(0);
    expect(r.items[0].error).toContain('unknown pair "j9/sk9"');
    expect(r.items[0].error).toContain("not in the catalog");
    expect(r.totals.errors).toBe(1);
  });
  it("the fold only reports JOBS THAT SHOWED UP (limit 5 → j1 alone)", async () => {
    const { fn } = fakeClassify(Object.fromEntries(SKILL_CATALOG.map((s) => [s.id, ANY])));
    const r = await runSkillsBatch(corpus, { classifyFn: fn, limit: 5 });
    expect(r.jobs.map((j) => j.jobId)).toEqual(["j1"]);
    expect(r.totals.jobs).toBe(1);
  });
  it("the report echoes gates + takes model/provider off the first live row", async () => {
    const { fn } = fakeClassify(Object.fromEntries(SKILL_CATALOG.map((s) => [s.id, ANY])));
    const r = await runSkillsBatch(corpus.slice(0, 2), { classifyFn: fn, limit: null });
    expect(r.gates).toEqual(DEFAULT_SKILL_GATES);
    expect(r.model).toBe("jev-3.5");
    expect(r.provider).toBe("jev");
  });
});

/* ---------------- the job fold ---------------- */

describe("foldJobCoverage — coverage is decided per job, IN CODE", () => {
  const mkResult = (sig: SkillSignals) => {
    const { verdict, reasons } = decideSkillVerdict(sig);
    return { ...sig, verdict, reasons, usage: { input_tokens: 10, output_tokens: 5 }, model: "jev-3.5", provider: "jev" as const };
  };
  const mkItem = (jobId: string, skillId: string, sig?: SkillSignals): SkillBatchItem => ({
    id: `${jobId}/${skillId}`,
    jobId,
    skillId,
    state: `JOB ${jobId}\nSKILL ${skillId}`,
    ...(sig ? { result: mkResult(sig) } : { error: "boom" }),
  });
  const g = DEFAULT_SKILL_GATES;

  it("solo: an adopted skill the model credits with the WHOLE job", () => {
    const [rollup] = foldJobCoverage([mkItem("j1", "sk1", clean(4, { solo: 0.9 }))], g);
    expect(rollup.coverage).toBe("solo");
    expect(rollup.soloSkill).toBe("sk1");
    expect(rollup.adopted).toEqual(["sk1"]);
  });
  it("soloGate is honored — a stricter gate turns solo into stack", () => {
    const items = [mkItem("j1", "sk1", clean(4, { solo: 0.6 }))];
    expect(foldJobCoverage(items, g)[0].coverage).toBe("solo");
    expect(foldJobCoverage(items, { ...g, soloGate: 0.7 })[0].coverage).toBe("stack");
  });
  it("the solo credit follows the RANKED adopted list, never arrival order", () => {
    // sk6 adopted with the STRONGER fit but solo BELOW the gate; sk1
    // adopted later with solo above — the fold must walk the ranked
    // list (sk6 first), find sk6 fails the gate, then credit sk1.
    const items = [
      mkItem("j1", "sk1", clean(3.5, { solo: 0.8 })),
      mkItem("j1", "sk6", clean(4.5, { solo: 0.2 })),
    ];
    const [rollup] = foldJobCoverage(items, g);
    expect(rollup.adopted).toEqual(["sk6", "sk1"]);
    expect(rollup.soloSkill).toBe("sk1");
    expect(rollup.coverage).toBe("solo");
  });
  it("determinism under input SHUFFLE: same rollup either arrival order", () => {
    const a = foldJobCoverage(
      [mkItem("j1", "sk1", clean(4, { solo: 0.1 })), mkItem("j1", "sk2", clean(2))],
      g,
    );
    const b = foldJobCoverage(
      [mkItem("j1", "sk2", clean(2)), mkItem("j1", "sk1", clean(4, { solo: 0.1 }))],
      g,
    );
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
  it("stack: adopted exist but none alone carries the job", () => {
    const [rollup] = foldJobCoverage([mkItem("j1", "sk1", clean(4, { solo: 0.1 })), mkItem("j1", "sk2", clean(3.5, { solo: 0.2 }))], g);
    expect(rollup.coverage).toBe("stack");
    expect(rollup.soloSkill).toBeNull();
  });
  it("thin: nothing earned adopt, but the human lane has candidates", () => {
    const [rollup] = foldJobCoverage([mkItem("j1", "sk1", clean(4, { risk: 0.9 })), mkItem("j1", "sk2", clean(2))], g);
    expect(rollup.coverage).toBe("thin");
    expect(rollup.benched).toEqual(["sk1", "sk2"]);
  });
  it("gap: every pair skipped — the catalog cannot staff this job", () => {
    const [rollup] = foldJobCoverage([mkItem("j1", "sk1", clean(0.5)), mkItem("j1", "sk2", clean(1.0))], g);
    expect(rollup.coverage).toBe("gap");
    expect(rollup.skipped).toBe(2);
  });
  it("unknown: every pair errored — coverage was NOT observed, never guessed", () => {
    const [rollup] = foldJobCoverage([mkItem("j1", "sk1"), mkItem("j1", "sk2")], g);
    expect(rollup.coverage).toBe("unknown");
    expect(rollup.errored).toBe(2);
  });
  it("gap needs OBSERVED skips — errors alone never claim a gap", () => {
    const [rollup] = foldJobCoverage([mkItem("j1", "sk1"), mkItem("j1", "sk2", clean(0.5))], g);
    expect(rollup.coverage).toBe("gap"); // 1 error + 1 skip is still seen evidence
    const allErr = foldJobCoverage([mkItem("j1", "sk1"), mkItem("j1", "sk2")], g);
    expect(allErr[0].coverage).toBe("unknown");
  });
  it("jobs with no rows at all are absent, not fabricated", () => {
    const [rollup] = foldJobCoverage([mkItem("j3", "sk1", clean(4))], g);
    expect(rollup.jobId).toBe("j3");
    expect(foldJobCoverage([mkItem("j3", "sk1", clean(4))], g).length).toBe(1);
  });
});

/* ---------------- the store guard ---------------- */

async function liveReport(overrides: Record<string, FakeAnswers> = {}): Promise<SkillBatchReport> {
  const bySkill = Object.fromEntries(SKILL_CATALOG.map((s) => [s.id, { fit: 3.5, ...(overrides[s.id] ?? {}) }]));
  bySkill.sk4 = { fit: 0.5 }; // a skip
  bySkill.sk5 = { fit: 4, risk: 0.9 }; // the floor's bench
  const { fn } = fakeClassify(bySkill);
  return runSkillsBatch(buildSkillsCorpus(), { classifyFn: fn, limit: null });
}

describe("isSkillsBatchReport — the store never trusts a payload", () => {
  it("a freshly-run report passes, and survives a JSON round trip", async () => {
    const r = await liveReport();
    expect(isSkillsBatchReport(r)).toBe(true);
    expect(isSkillsBatchReport(JSON.parse(JSON.stringify(r)))).toBe(true);
  });
  it("garbage roots refused: null, arrays, empty items", async () => {
    expect(isSkillsBatchReport(null)).toBe(false);
    expect(isSkillsBatchReport([])).toBe(false);
    const r = await liveReport();
    expect(isSkillsBatchReport({ ...r, items: [] })).toBe(false);
  });
  it("id ≠ jobId/skillId is refused — pairs cannot be relabeled", async () => {
    const r = await liveReport();
    const bad = JSON.parse(JSON.stringify(r));
    bad.items[0].id = "j9/sk9";
    expect(isSkillsBatchReport(bad)).toBe(false);
  });
  it("the SAME pair twice is refused — a padded tally cannot reload", async () => {
    const r = await liveReport();
    const bad = JSON.parse(JSON.stringify(r));
    bad.items[1] = JSON.parse(JSON.stringify(bad.items[0]));
    bad.totals.compared += 0;
    expect(isSkillsBatchReport(bad)).toBe(false);
  });
  it("a row carrying BOTH error and result is refused", async () => {
    const r = await liveReport();
    const bad = JSON.parse(JSON.stringify(r));
    const withResult = bad.items.find((x: { result?: unknown }) => !!x.result);
    withResult.error = "late lie";
    expect(isSkillsBatchReport(bad)).toBe(false);
  });
  it("out-of-range signals on a row are refused (fit 9, risk -1, solo 2)", async () => {
    for (const key of ["fit", "risk", "solo"] as const) {
      const r = JSON.parse(JSON.stringify(await liveReport()));
      r.items[0].result[key] = key === "fit" ? 9 : key === "risk" ? -1 : 2;
      expect(isSkillsBatchReport(r)).toBe(false);
    }
  });
  it("a FLIPPED verdict is refused by the LADDER REPLAY, even when the tally is re-lit to match", async () => {
    const r = JSON.parse(JSON.stringify(await liveReport()));
    const row = r.items.find((x: { result?: { verdict: string } }) => x.result && x.result.verdict !== "adopt");
    row.result.verdict = "adopt";
    // re-count the tampered rows so the TALLY itself looks balanced —
    // only the replay against the row's own signals can catch the lie
    const count = (v: string) => r.items.filter((x: { result?: { verdict: string } }) => x.result?.verdict === v).length;
    r.totals.skip = count("skip");
    r.totals.bench = count("bench");
    r.totals.adopt = count("adopt");
    expect(isSkillsBatchReport(r)).toBe(false);
  });
  it("a PADDED tally is refused — totals must match their own rows", async () => {
    const r = JSON.parse(JSON.stringify(await liveReport()));
    r.totals.adopt += 1;
    expect(isSkillsBatchReport(r)).toBe(false);
  });
  it("a LIAR fold is refused — coverage must equal what the rows recompute", async () => {
    const r = JSON.parse(JSON.stringify(await liveReport()));
    const job = r.jobs.find((j: { coverage: string }) => j.coverage !== "solo");
    job.coverage = "solo";
    expect(isSkillsBatchReport(r)).toBe(false);
  });
  it("undeclared gates (riskFloor 7) refuse the whole report", async () => {
    const r = JSON.parse(JSON.stringify(await liveReport()));
    r.gates.riskFloor = 7;
    expect(isSkillsBatchReport(r)).toBe(false);
  });
  it("isSkillPairResult walls off the pieces: short reasons, junk provider, negative tokens", () => {
    expect(isSkillPairResult(null)).toBe(false);
    expect(isSkillPairResult({ ...clean(3), verdict: "adopt", reasons: ["one"], usage: { input_tokens: 0, output_tokens: 0 }, model: "m", provider: "jev" })).toBe(false);
    expect(isSkillPairResult({ ...clean(3), verdict: "yes", reasons: ["a", "b"], usage: { input_tokens: 0, output_tokens: 0 }, model: "m", provider: "jev" })).toBe(false);
    expect(isSkillPairResult({ ...clean(3), verdict: "skip", reasons: ["a", "b"], usage: { input_tokens: -1, output_tokens: 0 }, model: "m", provider: "jev" })).toBe(false);
    expect(isSkillPairResult({ ...clean(3), verdict: "skip", reasons: ["a", "b"], usage: { input_tokens: 0, output_tokens: 0 }, model: "m", provider: "openai" })).toBe(false);
    expect(isSkillPairResult({ ...clean(3), verdict: "skip", reasons: ["a", "b"], usage: { input_tokens: 0, output_tokens: 0 }, model: "m", provider: "jev" })).toBe(true);
  });
});

describe("the SQLite round trip — the skills report survives a restart", () => {
  const dir = mkdtempSync(join(tmpdir(), "jev-skills-"));
  it("save → reload reproduces the EXACT report; a liar is refused AT WRITE", async () => {
    const db = openResultsDb(join(dir, "runs.db"));
    const r = await liveReport();
    const saved = saveBatchRun(db, {
      lane: SKILLS_RUN_LANE,
      payload: r,
      guard: isSkillsBatchReport,
      summarize: skillsRunSummary,
      limit: null,
    });
    expect(saved.runId.startsWith("skills-")).toBe(true);
    const loaded = loadLatestRun<SkillBatchReport>(db, SKILLS_RUN_LANE, isSkillsBatchReport);
    expect(JSON.stringify(loaded?.payload)).toBe(JSON.stringify(r));
    const liar = JSON.parse(JSON.stringify(r));
    liar.totals.adopt = 999;
    expect(() =>
      saveBatchRun(db, { lane: SKILLS_RUN_LANE, payload: liar, guard: isSkillsBatchReport, summarize: skillsRunSummary, limit: null }),
    ).toThrow(/does not recognize/);
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
});

/* ---------------- summary + exports ---------------- */

describe("skillsRunSummary + D8 exports", () => {
  it("the summary recomputes from rows; errors ≤ compared structurally", async () => {
    const r = await liveReport();
    const s = skillsRunSummary(r);
    expect(s.compared).toBe(r.items.length);
    expect(s.errors).toBe(r.totals.errors);
    expect(s.errors).toBeLessThanOrEqual(s.compared);
  });
  it("pair export: stable columns, 3dp signals, error rides its own column", async () => {
    const bySkill: Record<string, FakeAnswers | null> = {
      sk1: { fit: 3.5 },
      sk2: { fit: 2 },
      sk3: { fit: 0 },
      sk4: null,
      sk5: { fit: 4, risk: 0.7 },
      sk6: { fit: 4.25 },
    };
    const { fn } = fakeClassify(bySkill);
    const r = await runSkillsBatch(buildSkillsCorpus().slice(0, 6), { classifyFn: fn, limit: null });
    const rows = skillsExportRows(r);
    expect(rows.length).toBe(6);
    const cols = Object.keys(rows[0]);
    expect(cols).toEqual(["pair", "job", "skill", "fit", "risk", "solo", "confidence", "verdict", "in_tokens", "out_tokens", "error"]);
    for (const row of rows) expect(Object.keys(row)).toEqual(cols);
    const errRow = rows.find((x) => x.error !== "")!;
    expect(errRow.pair).toBe("j1/sk4");
    expect(errRow.fit).toBe("");
    expect(String(errRow.error)).toContain("backend down");
    const ok = rows.find((x) => x.pair === "j1/sk6")!;
    expect(ok.fit).toBe("4.25");
    expect(ok.verdict).toBe("adopt");
  });
  it("CSV keeps the header row honest even with commas and quotes in errors", async () => {
    const r = await liveReport();
    const withComma = JSON.parse(JSON.stringify(r));
    withComma.items[0] = { id: withComma.items[0].id, jobId: withComma.items[0].jobId, skillId: withComma.items[0].skillId, state: withComma.items[0].state, error: 'said "no, really", then died' };
    const lines = toCSV(skillsExportRows(withComma)).split(/\r?\n/);
    expect(lines[0]).toBe("pair,job,skill,fit,risk,solo,confidence,verdict,in_tokens,out_tokens,error");
    // the escaped error cannot fabricate columns
    expect(lines.filter((l: string) => l.startsWith("j")).length).toBe(36);
  });
  it("job export: one row per job in registry order, solo_skill null → empty", async () => {
    const r = await liveReport();
    const rows = skillsJobExportRows(r);
    expect(rows.length).toBe(r.jobs.length);
    expect(Object.keys(rows[0])).toEqual(["job", "title", "coverage", "adopted", "benched", "skipped", "errored", "solo_skill"]);
    for (const row of rows) {
      expect(JOB_COVERAGES as readonly unknown[]).toContain(row.coverage);
      if (row.coverage !== "solo") expect(row.solo_skill).toBe("");
    }
  });
  it("JSON export round-trips through toJSON", async () => {
    const r = await liveReport();
    const parsed = JSON.parse(toJSON(skillsExportRows(r)));
    expect(parsed.length).toBe(36);
  });
});

/* ---------------- shipped corpus + determinism ---------------- */

describe("the shipped corpus — 6 jobs × 6 skills, all synthetic", () => {
  it("36 pairs, unique ids, every id composite of a real job and a real skill", () => {
    const corpus = buildSkillsCorpus();
    expect(corpus.length).toBe(36);
    expect(new Set(corpus.map((p) => p.id)).size).toBe(36);
    const jobIds = new Set(JOBS.map((j) => j.id));
    const skillIds = new Set(SKILL_CATALOG.map((s) => s.id));
    for (const p of corpus) {
      expect(jobIds.has(p.jobId)).toBe(true);
      expect(skillIds.has(p.skillId)).toBe(true);
      expect(p.id).toBe(`${p.jobId}/${p.skillId}`);
      expect(p.state).toContain(`JOB ${p.jobId}`);
      expect(p.state).toContain(`SKILL ${p.skillId}`);
    }
  });
  it("every job appears exactly once per skill, every skill once per job (full cross)", () => {
    const corpus = buildSkillsCorpus();
    for (const job of JOBS) expect(corpus.filter((p) => p.jobId === job.id).length).toBe(6);
    for (const skill of SKILL_CATALOG) expect(corpus.filter((p) => p.skillId === skill.id).length).toBe(6);
  });
  it("SYNTHETIC audit: no urls, no emails, no real hostnames in the catalog strings", () => {
    const all = [...SKILL_CATALOG, ...JOBS];
    const text = JSON.stringify(all);
    expect(text).not.toMatch(/https?:\/\//);
    expect(text).not.toMatch(/[\w.]+@[\w.]+/);
    expect(text).not.toMatch(/\.(com|net|org)\b/);
  });
});

describe("the emulated walk over the shipped corpus — deterministic, guard-clean, laws hold", () => {
  it("two fixed walks are byte-identical; the guard accepts the report; the laws hold on every row", async () => {
    const fn = makeEmulatedClassify();
    const a = await runSkillsBatch(buildSkillsCorpus(), { classifyFn: fn, limit: null });
    const b = await runSkillsBatch(buildSkillsCorpus(), { classifyFn: fn, limit: null });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.items.length).toBe(36);
    expect(a.totals.errors).toBe(0);
    expect(a.totals.adopt + a.totals.bench + a.totals.skip).toBe(36);
    expect(isSkillsBatchReport(a)).toBe(true);
    const g = a.gates;
    for (const it of a.items) {
      expect(SKILL_VERDICTS).toContain(it.result!.verdict);
      if (it.result!.verdict === "adopt") {
        expect(it.result!.fit).toBeGreaterThanOrEqual(g.adoptAt);
        expect(it.result!.risk).toBeLessThan(g.riskFloor);
        expect(it.result!.confidence).toBeGreaterThanOrEqual(g.lowConfBump);
      }
    }
    for (const j of a.jobs) {
      if (j.coverage === "gap" || j.coverage === "unknown") expect(j.adopted.length).toBe(0);
      if (j.coverage === "solo") expect(j.adopted).toContain(j.soloSkill);
    }
  });
  it("rung 5 over the corpus: five pairs, one job, fold sees only that job", async () => {
    const r = await runSkillsBatch(buildSkillsCorpus(), { classifyFn: makeEmulatedClassify() });
    expect(r.items.length).toBe(5);
    expect(r.jobs.length).toBe(1);
    expect(r.jobs[0].jobId).toBe("j1");
  });
});
