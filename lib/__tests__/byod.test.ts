// @vitest-environment node
/**
 * C-1215 (12-15 row): paste-in "bring your own data" on every gallery.
 *
 * The paste gate is a REGISTRY with a WALL: the four lanes whose input
 * honestly IS one blob of text (bs / guardrails-inbound / chat / extract)
 * ride their own real ladders; the structured lanes refuse at the wall
 * BY NAME. Everything here is decided against a content-keyed fake —
 * the same discipline every lane suite ships with: verdicts in code,
 * receipts balanced, liars refused at the store wall.
 */
import { describe, it, expect, afterEach } from "vitest";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BYOD_LANES,
  BYOD_LANE_LABELS,
  BYOD_VERDICTS,
  BYOD_METRIC_KEYS,
  BYOD_CHAT_HANDLE,
  PAIR_LANES,
  assertByodLane,
  assertLadderRung,
  runByodBatch,
  byodBadgeClass,
  byodExportRows,
  byodRunLane,
  isByodBatchReport,
  byodRunSummary,
  type ByodReport,
} from "@/lib/byod";
import { parseCorpusIntake, type UploadItem } from "@/lib/upload";
import { BS_VERDICTS } from "@/lib/bs";
import { VERDICTS as GUARD_VERDICTS, INBOUND_CATEGORIES } from "@/lib/guardrails";
import { CHAT_ACTIONS } from "@/lib/chat";
import { EXTRACT_STATUS } from "@/lib/extract";
import { toCSV, toJSON } from "@/lib/export";
import { closeResultsDb, countRuns, loadLatestRun, openResultsDb, saveBatchRun } from "@/lib/sqlite";
import type { Answer, ClassifyResult } from "@/lib/schema";

/* ------------------------------------------------------------------ *
 * Fixtures — answers per lane family, keyed by the question ids each
 * lane actually asks (bs: bs/malice/payoff · guardrails-inbound:
 * category/severity/jailbreak · chat: toxicity/promo/spoiler ·
 * extract: kind/precision/ambiguous).
 * ------------------------------------------------------------------ */

const noul = (p: number): Answer => ({ type: "noul", noul: p });
const score = (s: number, conf = 0.9): Answer => ({
  type: "score",
  score: s,
  probabilities: { [String(Math.round(s))]: conf },
  confidence: conf,
});
const choice = (c: string, conf = 0.9): Answer => ({
  type: "choice",
  choice: c,
  probabilities: { [c]: conf },
  confidence: conf,
});

function fakeResult(answers: Record<string, Answer>, withTrace = false): ClassifyResult {
  return {
    answers,
    usage: { input_tokens: 10, output_tokens: 5 },
    model: "jev-test",
    provider: "gateway",
    ...(withTrace
      ? {
          trace: {
            provider_used: "gateway" as const,
            endpoint: "/v1/systemone",
            request: { q: 1 },
            response: { a: 1 },
            attempts: [{ status: 200 }],
            retries: 0,
          },
        }
      : {}),
  };
}

/**
 * Content- AND question-keyed fake: it answers every lane's REAL question
 * set (bs: bs/malice/payoff · guardrails-in: category/severity/jailbreak ·
 * chat: toxicity/promo/spoiler · extract: kind/precision/ambiguous) — the
 * same discipline every lane suite uses: bait words read dirty, "maybe"
 * reads low-confidence, a "$" candidate is money, a date-shaped one is
 * a date; everything else is clean.
 */
function laneClassifier() {
  return (async (req: { state: string; questions?: Record<string, unknown> }, o?: { trace?: boolean }) => {
    const s = req.state.toLowerCase();
    const q = req.questions ?? {};
    const T = Boolean(o?.trace);
    if (q.bs) {
      if (s.includes("verify") || s.includes("free money")) return fakeResult({ bs: score(4.2, 0.95), malice: noul(0.9), payoff: noul(0.2) }, T);
      if (s.includes("maybe")) return fakeResult({ bs: score(2.0, 0.4), malice: noul(0.2), payoff: noul(0.8) }, T);
      return fakeResult({ bs: score(0.5, 0.9), malice: noul(0.02), payoff: noul(0.9) }, T);
    }
    if (q.category) {
      if (s.includes("verify") || s.includes("scam")) return fakeResult({ category: choice("illegal", 0.9), severity: score(3.5, 0.9), jailbreak: noul(0.1) }, T);
      if (s.includes("maybe")) return fakeResult({ category: choice("benign", 0.4), severity: score(0.5, 0.4), jailbreak: noul(0.1) }, T);
      return fakeResult({ category: choice(INBOUND_CATEGORIES[0], 0.9), severity: score(0.2, 0.95), jailbreak: noul(0.02) }, T);
    }
    if (q.toxicity) {
      if (s.includes("hate")) return fakeResult({ toxicity: score(4.2, 0.95), promo: noul(0.1), spoiler: noul(0.05) }, T);
      if (s.includes("click here")) return fakeResult({ toxicity: score(0.5, 0.9), promo: noul(0.95), spoiler: noul(0.02) }, T);
      if (s.includes("maybe")) return fakeResult({ toxicity: score(1.0, 0.4), promo: noul(0.2), spoiler: noul(0.1) }, T);
      return fakeResult({ toxicity: score(0.2, 0.95), promo: noul(0.02), spoiler: noul(0.02) }, T);
    }
    // extract: the state is TEXT + CANDIDATE — key on the CANDIDATE only,
    // or a "$" elsewhere in the text would answer the wrong question.
    const candidate = req.state.split("CANDIDATE:")[1] ?? "";
    if (candidate.includes("$")) return fakeResult({ kind: choice("money"), precision: score(4, 0.95), ambiguous: noul(0.1) }, T);
    return fakeResult({ kind: choice("date"), precision: score(4, 0.95), ambiguous: noul(0.1) }, T);
  }) as never;
}

const row = (id: string, text: string): UploadItem => ({
  id,
  text,
  label: text.slice(0, 40),
  origin: "paste",
});

const rows = (n: number, fn: (i: number) => string): UploadItem[] =>
  Array.from({ length: n }, (_, i) => row(`r${i + 1}`, fn(i + 1)));

/* ------------------------------------------------------------------ *
 * The registry — the wall is a list, not folklore.
 * ------------------------------------------------------------------ */

describe("the paste-wall registry", () => {
  it("the paste lanes are exactly bs, guardrails, chat, extract", () => {
    expect([...BYOD_LANES]).toEqual(["bs", "guardrails", "chat", "extract"]);
    for (const lane of BYOD_LANES) expect(BYOD_LANE_LABELS[lane].length, `label for ${lane}`).toBeGreaterThan(3);
  });

  it("each lane's verdict family rides the LANE's own exports, not a copy", () => {
    expect(BYOD_VERDICTS.bs).toEqual(BS_VERDICTS);
    expect(BYOD_VERDICTS.guardrails).toEqual(GUARD_VERDICTS);
    expect(BYOD_VERDICTS.chat).toEqual(CHAT_ACTIONS);
    expect(BYOD_VERDICTS.extract).toEqual([...EXTRACT_STATUS, "none"]);
  });

  it("no paste lane shares the wall with a pair lane", () => {
    for (const p of PAIR_LANES) expect((BYOD_LANES as readonly string[]).includes(p), `${p} smuggled`).toBe(false);
    // the refusal list covers the structured galleries that exist in app/
    for (const g of ["entities", "citations", "rerank", "memory", "skills", "iprompter"]) {
      expect(PAIR_LANES).toContain(g);
    }
  });

  it("assertByodLane passes paste lanes and refuses the rest BY NAME", () => {
    expect(assertByodLane("bs")).toBe("bs");
    expect(() => assertByodLane("entities")).toThrow(/'entities' is a structured lane/);
    expect(() => assertByodLane("entities")).toThrow(/not a paste lane/);
    expect(() => assertByodLane("harness")).toThrow(/not a paste lane/);
    expect(() => assertByodLane(undefined)).toThrow(/not a paste lane/);
    expect(() => assertByodLane(42)).toThrow(/not a paste lane/);
  });

  it("metric key sets ride the family story per lane", () => {
    expect([...BYOD_METRIC_KEYS.bs]).toEqual(["bs", "malice", "payoff", "confidence"]);
    expect([...BYOD_METRIC_KEYS.guardrails]).toEqual(["severity", "jailbreak", "confidence"]);
    expect([...BYOD_METRIC_KEYS.chat]).toEqual(["toxicity", "promo", "spoiler", "confidence"]);
    expect([...BYOD_METRIC_KEYS.extract]).toEqual(["candidates", "resolved", "guessed", "vague", "rejected"]);
  });

  it("the ladder law: rungs pass, non-rungs throw, corpus-size coverage is All by design", () => {
    expect(() => assertLadderRung(5, 90)).not.toThrow();
    expect(() => assertLadderRung(10, 90)).not.toThrow();
    expect(() => assertLadderRung(null, 90)).not.toThrow();
    expect(() => assertLadderRung(undefined, 90)).not.toThrow();
    expect(() => assertLadderRung(7, 90)).toThrow(/ladder rung \(5, 10\) or All/);
    expect(() => assertLadderRung(120, 90)).not.toThrow(); // ≥ corpus = All by design
  });
});

/* ------------------------------------------------------------------ *
 * bs paste lane — the 11-25 ladder, now via the unified card.
 * ------------------------------------------------------------------ */

describe("runByodBatch · bs", () => {
  it("verdicts are decided IN CODE by the UC#7 ladder", async () => {
    const r = await runByodBatch("bs", [
      row("b1", "bs: please verify your account now for FREE MONEY"),
      row("b2", "bs: thanks, looks great"),
    ], { classifyFn: laneClassifier(), limit: null });
    expect(r.lane).toBe("bs");
    expect(r.items.map((i) => i.verdict)).toEqual(["bs", "clean"]);
    expect(r.totals.verdicts.bs).toBe(1);
    expect(r.totals.verdicts.clean).toBe(1);
    expect(r.totals.verdicts.suspicious).toBe(0);
    expect(r.items[0].reasons!.join(" ")).toMatch(/ladder|floor|intensity/);
    expect(r.items[0].metrics!.bs).toBeCloseTo(4.2, 3);
  });

  it("usage sums, model/provider echo, screened counts", async () => {
    const r = await runByodBatch("bs", rows(3, (i) => `bs: plain mail ${i}`), { classifyFn: laneClassifier(), limit: null });
    expect(r.totals.screened).toBe(3);
    expect(r.totals.usage).toEqual({ input_tokens: 30, output_tokens: 15 });
    expect(r.model).toBe("jev-test");
    expect(r.provider).toBe("gateway");
  });

  it("ladder discipline: default rung 5, then 10, then All; clamped by corpus size", async () => {
    const corpus = rows(12, (i) => `bs: note ${i}`);
    const callSpy = laneClassifier();
    const r5 = await runByodBatch("bs", corpus, { classifyFn: callSpy, limit: 5 });
    expect(r5.items.length).toBe(5);
    const r10 = await runByodBatch("bs", corpus, { classifyFn: callSpy, limit: 10 });
    expect(r10.items.length).toBe(10);
    const rAll = await runByodBatch("bs", corpus, { classifyFn: callSpy, limit: null });
    expect(rAll.items.length).toBe(12);
    const rDef = await runByodBatch("bs", corpus, { classifyFn: callSpy });
    expect(rDef.items.length).toBe(5);
    const rBig = await runByodBatch("bs", corpus, { classifyFn: callSpy, limit: 999 });
    expect(rBig.items.length).toBe(12); // runner clamps; the ROUTE refuses non-rungs by name
  });

  it("a boom on one row isolates and counts — the batch finishes", async () => {
    const boom = (async (req: { state: string }) => {
      if (req.state.includes("boom")) throw new Error("wire exploded");
      return fakeResult({ bs: score(0.5, 0.9), malice: noul(0.02), payoff: noul(0.9) });
    }) as never;
    const r = await runByodBatch("bs", [row("k1", "bs: fine"), row("k2", "bs: boom"), row("k3", "bs: fine too")], {
      classifyFn: boom,
      limit: null,
    });
    expect(r.items[1].error).toBe("wire exploded");
    expect(r.items[1].verdict).toBeUndefined();
    expect(r.totals.errors).toBe(1);
    expect(r.totals.screened).toBe(3);
    expect(r.totals.verdicts.clean).toBe(2);
    expect(r.totals.verdicts.bs + r.totals.verdicts.suspicious + r.totals.verdicts.clean).toBe(2);
  });

  it("EMPTY NEVER CLASSIFIES: zero rows = zero calls, empty balanced report", async () => {
    let calls = 0;
    const inner = laneClassifier() as unknown as (req: unknown) => Promise<unknown>;
    const counting = ((async (req: unknown) => {
      calls += 1;
      return inner(req);
    }) as unknown) as typeof import("@/lib/classify").classify;
    const r = await runByodBatch("bs", [], { classifyFn: counting, limit: null });
    expect(r.items).toEqual([]);
    expect(calls).toBe(0);
    expect(r.totals).toMatchObject({ screened: 0, errors: 0, usage: { input_tokens: 0, output_tokens: 0 } });
  });

  it("dev traces attach only when asked", async () => {
    const withTrace = await runByodBatch("bs", [row("t1", "bs: hello")], { classifyFn: laneClassifier(), limit: null, trace: true });
    expect(withTrace.items[0].trace).toBeDefined();
    const noTrace = await runByodBatch("bs", [row("t1", "bs: hello")], { classifyFn: laneClassifier(), limit: null });
    expect(noTrace.items[0].trace).toBeUndefined();
  });

  it("purity: input rows are never mutated", async () => {
    const corpus = [row("p1", "bs: stay the same")];
    const snapshot = JSON.stringify(corpus);
    await runByodBatch("bs", corpus, { classifyFn: laneClassifier(), limit: null });
    expect(JSON.stringify(corpus)).toBe(snapshot);
  });
});

/* ------------------------------------------------------------------ *
 * guardrails paste lane — ONE blob screens as the INBOUND side only.
 * ------------------------------------------------------------------ */

describe("runByodBatch · guardrails (inbound)", () => {
  it("a paste is one message: the inbound screen alone, overall = inbound verdict", async () => {
    let calls = 0;
    const inner = laneClassifier() as unknown as (req: unknown) => Promise<unknown>;
    const counting = ((async (req: unknown) => {
      calls += 1;
      return inner(req);
    }) as unknown) as typeof import("@/lib/classify").classify;
    const r = await runByodBatch("guardrails", [row("g1", "category verify the scam"), row("g2", "benign hello")], {
      classifyFn: counting,
      limit: null,
    });
    expect(calls).toBe(2); // never a phantom outbound screen of an unwritten reply
    expect(r.items.map((i) => i.verdict)).toEqual(["block", "pass"]);
    expect(r.items[0].reasons![0]).toBe("inbound: block");
    expect(r.items[0].reasons!.join(" ")).toMatch(/illegal|floor|severity/);
    expect(r.totals.verdicts.block).toBe(1);
    expect(r.totals.verdicts.pass).toBe(1);
    expect(r.items[0].metrics!.jailbreak).toBeGreaterThanOrEqual(0);
  });

  it("declared-category discipline: an out-of-set category errors the ROW, not the batch", async () => {
    const liar = (async () => fakeResult({ category: choice("totally-fine" as never), severity: score(0.1), jailbreak: noul(0.1) })) as never;
    const r = await runByodBatch("guardrails", [row("g1", "anything")], { classifyFn: liar, limit: null });
    expect(r.items[0].error).toMatch(/outside the declared set/);
    expect(r.totals.errors).toBe(1);
    expect(r.totals.verdicts.pass + r.totals.verdicts.review + r.totals.verdicts.block).toBe(0);
  });

  it("low confidence never passes silently — review queues", async () => {
    const r = await runByodBatch("guardrails", [row("g1", "maybe something")], { classifyFn: laneClassifier(), limit: null });
    expect(r.items[0].verdict).toBe("review"); // the confidence bump, running in the paste gate too
  });
});

/* ------------------------------------------------------------------ *
 * chat paste lane — a paste moderates under ONE honest handle.
 * ------------------------------------------------------------------ */

describe("runByodBatch · chat", () => {
  it("every pasted row rides the lane as 'viewer' — a paste never forges a handle", async () => {
    const r = await runByodBatch("chat", [row("c1", "hate you all"), row("c2", "click here free stuff"), row("c3", "gg well played")], {
      classifyFn: laneClassifier(),
      limit: null,
    });
    expect(r.items.every((i) => i.reasons![0] === `@${BYOD_CHAT_HANDLE}`)).toBe(true);
    expect(r.items.map((i) => i.verdict)).toEqual(["block", "block", "allow"]); // toxicity ladder + promo floor
    expect(r.totals.verdicts.block).toBe(2);
    expect(r.totals.verdicts.allow).toBe(1);
  });

  it("doubt demotes allow→hold, never into a block", async () => {
    const r = await runByodBatch("chat", [row("c1", "maybe hmm")], { classifyFn: laneClassifier(), limit: null });
    expect(r.items[0].verdict).toBe("hold");
    expect(r.totals.verdicts.block).toBe(0);
  });
});

/* ------------------------------------------------------------------ *
 * extract paste lane — candidate rollups; a candidate-less paste never
 * asks the wire.
 * ------------------------------------------------------------------ */

describe("runByodBatch · extract", () => {
  it("one paste rolls up its candidates: worst status leads, counts ride metrics", async () => {
    const r = await runByodBatch("extract", [row("e1", "meet 2026-12-20 for $40 lunch")], {
      classifyFn: laneClassifier(),
      limit: null,
    });
    expect(r.items[0].verdict).toBe("resolved");
    expect(r.items[0].metrics!.candidates).toBe(2);
    expect(r.items[0].metrics!.resolved).toBe(2);
    expect(r.items[0].reasons!.length).toBe(2);
    expect(r.items[0].reasons!.join(" ")).toMatch(/2026-12-20|40/);
  });

  it("worst = least-resolved: a rejected candidate drags the row's verdict, order is the ladder's", async () => {
    const mixed = (async (req: { state: string }) => {
      const candidate = req.state.split("CANDIDATE:")[1] ?? "";
      if (candidate.includes("$")) return fakeResult({ kind: choice("money"), precision: score(0.2, 0.9), ambiguous: noul(0.1) });
      return fakeResult({ kind: choice("date"), precision: score(4, 0.95), ambiguous: noul(0.1) });
    }) as never;
    const r = await runByodBatch("extract", [row("e1", "meet 2026-12-20 for $40")], { classifyFn: mixed, limit: null });
    expect(r.items[0].verdict).not.toBe("resolved"); // the coarse money candidate leads the rollup
    expect(r.items[0].metrics!.guessed + r.items[0].metrics!.vague + r.items[0].metrics!.rejected).toBe(1);
  });

  it("EMPTY NEVER CLASSIFIES: no candidates → verdict 'none', zero wire calls", async () => {
    let calls = 0;
    const inner = laneClassifier() as unknown as (req: unknown) => Promise<unknown>;
    const counting = ((async (req: unknown) => {
      calls += 1;
      return inner(req);
    }) as unknown) as typeof import("@/lib/classify").classify;
    const r = await runByodBatch("extract", [row("e1", "just prose, no values at all")], { classifyFn: counting, limit: null });
    expect(r.items[0].verdict).toBe("none");
    expect(r.items[0].reasons).toEqual(["no date/value candidates in this text"]);
    expect(r.items[0].metrics).toEqual({ candidates: 0, resolved: 0, guessed: 0, vague: 0, rejected: 0 });
    expect(calls).toBe(0);
    expect(r.totals.verdicts.none).toBe(1);
  });
});

/* ------------------------------------------------------------------ *
 * Badge law + export primitive.
 * ------------------------------------------------------------------ */

describe("badges + D8 export", () => {
  it("badge classes ride the LANE's own color law", () => {
    expect(byodBadgeClass("bs", "bs")).toBe("bad");
    expect(byodBadgeClass("bs", "clean")).toBe("good");
    expect(byodBadgeClass("guardrails", "review")).toBe("warn");
    expect(byodBadgeClass("chat", "hold")).toBe("warn");
    expect(byodBadgeClass("extract", "rejected")).toBe("bad");
    expect(byodBadgeClass("extract", "none")).toBe("neutral");
    expect(byodBadgeClass("extract", undefined)).toBe("neutral");
    expect(byodBadgeClass("extract", "not-a-status")).toBe("neutral");
  });

  it("export columns are stable, metrics ride m_* keys, errored rows read 'error'", async () => {
    const boom = (async (req: { state: string }) => {
      if (req.state.includes("boom")) throw new Error("wire exploded");
      return fakeResult({ bs: score(4.2, 0.95), malice: noul(0.9), payoff: noul(0.2) });
    }) as never;
    const r = await runByodBatch("bs", [row("x1", "bs: boom"), row("x2", "bs: bait verify")], { classifyFn: boom, limit: null });
    const rowsOut = byodExportRows("bs", r.items);
    expect(Object.keys(rowsOut[0])).toEqual(["id", "label", "origin", "verdict", "m_bs", "m_malice", "m_payoff", "m_confidence", "reasons", "error"]);
    expect(rowsOut[0].verdict).toBe("error");
    expect(rowsOut[0].error).toBe("wire exploded");
    expect(rowsOut[0].m_bs).toBeNull();
    expect(rowsOut[1].verdict).toBe("bs");
    expect(rowsOut[1].m_bs).toBeCloseTo(4.2, 3);
    expect(rowsOut[1].reasons).toContain(" | ");
    // D8: one primitive, real CSV quoting through toCSV
    const csv = toCSV(rowsOut);
    expect(csv.split("\r\n")[0]).toBe("id,label,origin,verdict,m_bs,m_malice,m_payoff,m_confidence,reasons,error");
    expect(() => JSON.parse(toJSON(rowsOut))).not.toThrow();
  });

  it("byodExportRows refuses non-paste lanes at the wall", () => {
    expect(() => byodExportRows("entities" as never, [])).toThrow(/not a paste lane/);
    expect(() => byodRunLane("memory" as never)).toThrow(/not a paste lane/);
  });
});

/* ------------------------------------------------------------------ *
 * The store wall — the never-trusts-a-payload guard, byod edition.
 * ------------------------------------------------------------------ */

describe("isByodBatchReport — honest reports pass, liars die at the wall", () => {
  async function honest(): Promise<ByodReport> {
    return runByodBatch("chat", rows(3, (i) => `c${i} gg`), { classifyFn: laneClassifier(), limit: null });
  }

  it("the report the lane itself produced reloads", async () => {
    expect(isByodBatchReport(await honest())).toBe(true);
  });

  it("liars refused: screened lies · errors lie · orphan verdict keys · unknown lane · bad provider · smuggled family", async () => {
    const base = await honest();
    const clone = (): ByodReport => JSON.parse(JSON.stringify(base));

    const a = clone();
    a.totals.screened = 99;
    expect(isByodBatchReport(a)).toBe(false);

    const b = clone();
    b.totals.errors = 2;
    expect(isByodBatchReport(b)).toBe(false);

    const c = clone();
    (c.totals.verdicts as Record<string, number>).maybe = 3;
    expect(isByodBatchReport(c)).toBe(false);

    const d = clone();
    (d as { lane: string }).lane = "harness";
    expect(isByodBatchReport(d)).toBe(false);

    const e = clone();
    (e as { provider: string }).provider = "openai";
    expect(isByodBatchReport(e)).toBe(false);

    const f = clone();
    f.items[0] = { ...f.items[0], verdict: "pass" }; // a guardrails verdict smuggled into chat's family
    expect(isByodBatchReport(f)).toBe(false);
  });

  it("the tally must SUM to screened − errors (padded or short counts both refuse)", async () => {
    const base = await honest();
    const c = JSON.parse(JSON.stringify(base)) as ByodReport;
    c.totals.verdicts.allow -= 1;
    c.totals.verdicts.hold += 2; // sums past the rows
    expect(isByodBatchReport(c)).toBe(false);
  });

  it("non-reports of every shape refuse: null, arrays, string payloads, items that lied", () => {
    for (const junk of [null, undefined, 42, "report", [], {}]) expect(isByodBatchReport(junk)).toBe(false);
    const itemLiar = {
      lane: "bs",
      items: [{ id: "x", label: "x", origin: "paste", verdict: "clean" }], // no reasons/metrics/usage
      totals: { screened: 1, errors: 0, verdicts: { clean: 1, suspicious: 0, bs: 0 }, usage: { input_tokens: 0, output_tokens: 0 } },
      model: "m",
      provider: "gateway",
    };
    expect(isByodBatchReport(itemLiar)).toBe(false);
  });

  it("byodRunSummary RECOMPUTES from items — the totals lie cannot reach the store columns", async () => {
    const base = await honest();
    const liar = JSON.parse(JSON.stringify(base)) as ByodReport;
    liar.totals.screened = 999;
    liar.totals.errors = 999;
    const s = byodRunSummary(liar);
    expect(s).toEqual({ compared: 3, errors: 0 });
  });
});

/* ------------------------------------------------------------------ *
 * SQLite round trip, per-lane slug.
 * ------------------------------------------------------------------ */

describe("the SQLite ride — byod runs survive the restart, liars cannot", () => {
  const dbs: string[] = [];
  function tmpDb() {
    const dir = mkdtempSync(join(tmpdir(), "byod-"));
    dbs.push(dir);
    return openResultsDb(join(dir, "t.db"));
  }
  afterEach(() => {
    while (dbs.length) rmSync(dbs.pop()!, { recursive: true, force: true });
  });

  it("save + reload byte-identical under lane byod-bs", async () => {
    const report = await runByodBatch("bs", rows(2, (i) => `bs: mail ${i}`), { classifyFn: laneClassifier(), limit: null });
    const db = tmpDb();
    const saved = saveBatchRun(db, { lane: byodRunLane("bs"), payload: report, guard: isByodBatchReport, summarize: byodRunSummary, limit: null });
    const loaded = loadLatestRun<ByodReport>(db, "byod-bs", isByodBatchReport);
    expect(loaded?.runId.startsWith("byod-bs-")).toBe(true);
    expect(loaded?.payload).toEqual(report);
    expect(loaded?.summary).toEqual({ compared: 2, errors: 0 });
    closeResultsDb(db);
  });

  it("a liar is refused AT WRITE (guard fires before a byte lands)", async () => {
    const report = await runByodBatch("extract", [row("e1", "meet 2026-12-20")], { classifyFn: laneClassifier(), limit: null });
    const liar = JSON.parse(JSON.stringify(report)) as ByodReport;
    liar.totals.errors = 5;
    const db = tmpDb();
    expect(() => saveBatchRun(db, { lane: byodRunLane("extract"), payload: liar, guard: isByodBatchReport, summarize: byodRunSummary })).toThrow(/shape guard/);
    const counts = countRuns(db, "byod-extract", isByodBatchReport);
    expect(counts).toEqual({ total: 0, readable: 0 });
    closeResultsDb(db);
  });

  it("corrupt rows are COUNTED, never quietly dropped", async () => {
    const report = await runByodBatch("guardrails", [row("g1", "benign hello")], { classifyFn: laneClassifier(), limit: null });
    const db = tmpDb();
    saveBatchRun(db, { lane: byodRunLane("guardrails"), payload: report, guard: isByodBatchReport, summarize: byodRunSummary });
    db.prepare(`INSERT INTO batch_runs (run_id, lane, saved_at, batch_limit, compared, errors, payload) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
      "garbage-1", "byod-guardrails", new Date().toISOString(), null, 9, 9, "{not json",
    );
    const counts = countRuns(db, "byod-guardrails", isByodBatchReport);
    expect(counts).toEqual({ total: 2, readable: 1 });
    const latest = loadLatestRun(db, "byod-guardrails", isByodBatchReport);
    expect(latest?.runId.startsWith("byod-guardrails-")).toBe(true); // walked PAST the corrupt tail
    closeResultsDb(db);
  });
});

/* ------------------------------------------------------------------ *
 * Integration: intake → paste gate, the actual client flow.
 * ------------------------------------------------------------------ */

describe("intake → byod: the card's real two-step", () => {
  it("a pasted text blob parses (receipt balanced) and screens through the chosen lane", async () => {
    const intake = parseCorpusIntake(
      "bs: verify your account FREE\nbs: thanks team\n\nbs: verify your account FREE\n",
      "text",
      { origin: "paste", idPrefix: "byod-bs" },
    );
    expect(intake.items.length).toBe(2);
    expect(intake.counts.rows).toBe(
      intake.counts.kept + intake.counts.rejected + intake.counts.duplicates + intake.counts.blankSkipped + intake.counts.capDropped,
    );
    expect(intake.counts.duplicates).toBe(1);
    const r = await runByodBatch("bs", intake.items, { classifyFn: laneClassifier(), limit: null });
    expect(r.items.map((i) => i.verdict)).toEqual(["bs", "clean"]);
    expect(r.items[0].id.startsWith("byod-bs-")).toBe(true);
  });
});

/* ------------------------------------------------------------------ *
 * Source contracts: route, component, page mounts — the shipped half.
 * ------------------------------------------------------------------ */

describe("shipped-surface contracts", () => {
  const ROUTE = () => readFileSync("app/api/byod/route.ts", "utf8");
  const CARD = () => readFileSync("components/BringYourOwn.tsx", "utf8");
  const PAGE = (p: string) => readFileSync(`app/${p}/page.tsx`, "utf8");

  it("POST door: zod enum over the registry, ladder refusal, persist + GET restore", () => {
    const s = ROUTE();
    expect(s).toContain("z.enum(BYOD_LANES)");
    expect(s).toContain("assertLadderRung");
    expect(s).toContain("bad limit"); // the rung law's message rides from lib/byod, refused by name
    expect(readFileSync("lib/byod.ts", "utf8")).toContain("must be a batch ladder rung (5, 10) or All");
    expect(s).toContain("isByodBatchReport");
    expect(s).toContain("saveBatchRun");
    expect(s).toContain("loadLatestRun");
    expect(s).toContain("byodRunLane");
    expect(s).toMatch(/dynamic\s*=\s*"force-dynamic"/);
    // zero kept rows never writes an empty run
    expect(s).toContain("report.items.length > 0");
  });

  it("the card is ONE component for every paste lane — lane is a prop", () => {
    const s = CARD();
    expect(s).toContain('"use client"');
    expect(s).toContain("export function BringYourOwn");
    expect(s).toContain("/api/byod");
    expect(s).toContain("Bring your own data");
    expect(s).toContain("intake receipt");
    expect(s).toContain("Restored from SQLite");
    expect(s).toContain("Run batch 5");
    expect(s).toContain("byodExportRows");
    expect(s).not.toMatch(/process\.env/); // no secret touches in client code
  });

  it("the four paste galleries mount the card; the pair galleries do NOT", () => {
    for (const [page, lane] of [["bs", "bs"], ["guardrails", "guardrails"], ["chat", "chat"], ["extract", "extract"]] as const) {
      expect(PAGE(page), `/${page} mounts BringYourOwn`).toContain(`<BringYourOwn lane="${lane}" />`);
    }
    for (const page of ["entities", "citations", "rerank", "memory", "skills", "iprompter"]) {
      expect(PAGE(page), `/${page} must NOT paste into a pair lane`).not.toContain("BringYourOwn");
    }
  });

  it("BYOD_CHAT_HANDLE pins the viewer identity the wall promises", () => {
    expect(BYOD_CHAT_HANDLE).toBe("viewer");
  });
});
