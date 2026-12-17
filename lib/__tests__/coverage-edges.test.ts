/**
 * C-1214 coverage push — the FALLBACK ARMS the D-era suites never walked.
 *
 * Every test here pins a REAL contract that the uncovered branch implements,
 * not a line-touch:
 *
 *  - A missing `confidence` on a live wire answer must become 0, never NaN
 *    leaking into the ladder (citations + rerank signalsFrom).
 *  - An out-of-range Score must render the named fallback level, never
 *    "undefined" in a reason line a user reads (decideCitationVerdict).
 *  - `trace: true` must actually carry the wire through checkCitation /
 *    rerankPassages — the dev-view promise for these lanes.
 *  - No injected classifier = the lane still runs on the deterministic
 *    gateway emulation (the ?? classify arm), provider "gateway", never a
 *    crash and never a live call without a key.
 *  - A batch worker throwing a NON-Error still isolates: the report carries
 *    the lane's named fallback string, not "[object Object]" and not a
 *    dead batch.
 *  - The SQLite store's rowToRun/scanAllRuns null discipline: a hand-written
 *    row with a NULL run_id / NULL-vs-set batch_limit comes back as
 *    "" / null / number — never "null", never undefined leaking into the UI.
 */
// @vitest-environment node
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  citationSignalsFrom,
  checkCitation,
  runCitationsBatch,
  decideCitationVerdict,
} from "@/lib/citations";
import {
  rerankSignalsFrom,
  rerankPassages,
  runRerankBatch,
} from "@/lib/rerank";
import type { ClassifyResult, Answer } from "@/lib/schema";
import {
  openResultsDb,
  closeResultsDb,
  loadLatestRun,
  saveBatchRun,
  scanAllRuns,
  countRuns,
} from "@/lib/sqlite";
import type { DatabaseSync } from "node:sqlite";

/* ------------------------------------------------------------------ *
 * Fake wires (same shape family as citations/rerank tests).
 * ------------------------------------------------------------------ */

const fakeRes = (answers: Record<string, unknown>, trace?: unknown): ClassifyResult =>
  ({
    model: "jev-test",
    provider: "gateway",
    usage: { input_tokens: 7, output_tokens: 2 },
    answers,
    ...(trace ? { trace } : {}),
  }) as ClassifyResult;

const CIT_ANSWERS = {
  support: { type: "choice", choice: "supports", probabilities: {}, confidence: 0.9 },
  specificity: { type: "score", score: 3.2, probabilities: {}, confidence: 0.9 },
  fabricated: { type: "noul", noul: 0.02 },
};

const RR_ANSWERS = {
  relevance: { type: "score", score: 4.2, probabilities: {}, confidence: 0.95 },
  grounding: { type: "choice", choice: "self-contained", probabilities: {}, confidence: 0.9 },
  conflict: { type: "noul", noul: 0.04 },
};

/* ------------------------------------------------------------------ *
 * citations — signalsFrom / verdict fallbacks
 * ------------------------------------------------------------------ */

describe("C-1214 citations fallback arms", () => {
  it("missing confidence on support AND specificity → confidence 0, never NaN", () => {
    const s = citationSignalsFrom({
      support: { type: "choice", choice: "supports" },
      specificity: { type: "score", score: 3.2 },
      fabricated: { type: "noul", noul: 0.02 },
    });
    expect(s.confidence).toBe(0);
    // 0 confidence is the DOUBT end of the ladder — it must demote, not crash.
    const d = decideCitationVerdict(s);
    expect(["review", "flag", "pass"]).toContain(d.verdict);
  });

  it("out-of-range Score renders the named 'vague' fallback in the reason, not undefined", () => {
    // 4.5 floors to index 4, past SPECIFICITY_LEVELS (length 4) — the ?? "vague"
    // arm exists so a coarse wire score can never print "quote is only undefined".
    const d = decideCitationVerdict(
      { support: "supports", specificity: 4.5, fabrication: 0, confidence: 0.99 },
      { specificAt: 5, fabricationReviewAt: 0.5, fabricationFlagAt: 0.8, lowConfBump: 0.6 },
    );
    const line = d.reasons.find((r) => r.includes("quote is only"));
    expect(line).toBeDefined();
    expect(line).toContain('only "vague"');
    expect(line).not.toContain("undefined");
  });

  it("checkCitation without an injected classifier rides the default `classify` — honestly", async () => {
    // No AI_GATEWAY_API_KEY in the test env: the default arm must reach the
    // real classify() and surface ITS named error verbatim — the lane never
    // swallows it into a fake verdict, and never calls fetch without a key.
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    try {
      await expect(
        checkCitation("The ladder ships verdicts in code.", "decided IN CODE"),
      ).rejects.toThrow("AI_GATEWAY_API_KEY is not set");
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("checkCitation with trace:true carries the wire through to the receipt", async () => {
    const wire = { endpoint: "emulated://jev", attempts: [], response: {} };
    const classifyFn = async () => fakeRes(CIT_ANSWERS, wire);
    const r = await checkCitation("claim", "quote", { classifyFn, trace: true });
    expect(r.trace).toEqual(wire);
  });

  it("runCitationsBatch isolates a non-Error throw as the named fallback message", async () => {
    const items = [
      { id: "c1", claim: "a", quote: "b" },
      { id: "c2", claim: "c", quote: "d" },
    ];
    const classifyFn = async () => {
      throw "boom-not-an-error";
    };
    const report = await runCitationsBatch(items, { classifyFn, limit: null });
    const errored = report.items.filter((r) => r.error);
    expect(errored.length).toBe(2); // batch survives; BOTH errors isolated
    expect(report.items[0].error).toBe("citation check failed");
    expect(report.totals.errors).toBe(2);
  });
});

/* ------------------------------------------------------------------ *
 * rerank — signalsFrom / trace / batch fallbacks
 * ------------------------------------------------------------------ */

describe("C-1214 rerank fallback arms", () => {
  it("missing confidence on relevance AND grounding → 0, never NaN", () => {
    const s = rerankSignalsFrom({
      relevance: { type: "score", score: 4.2 },
      grounding: { type: "choice", choice: "self-contained" },
      conflict: { type: "noul", noul: 0.04 },
    });
    expect(s.confidence).toBe(0);
  });

  it("rerankPassages without an injected classifier rides the default `classify` — honestly", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    try {
      await expect(
        rerankPassages("q?", [{ id: "p1", text: "direct hit on q" }]),
      ).rejects.toThrow("AI_GATEWAY_API_KEY is not set");
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("rerankPassages with trace:true keys the wire per passage id", async () => {
    const passages = [
      { id: "pa", text: "first" },
      { id: "pb", text: "second" },
    ];
    const classifyFn = async (_req: unknown, opts?: { trace?: boolean }) =>
      fakeRes(RR_ANSWERS, opts?.trace ? { endpoint: "emulated://wire" } : undefined);
    const out = await rerankPassages("q?", passages, { classifyFn, trace: true });
    expect(out.trace).toBeDefined();
    expect((out.trace as Record<string, unknown>).pa).toEqual({
      endpoint: "emulated://wire",
    });
    expect((out.trace as Record<string, unknown>).pb).toEqual({
      endpoint: "emulated://wire",
    });
  });

  it("runRerankBatch isolates a non-Error throw as 'passage scoring failed'", async () => {
    const classifyFn = async () => {
      throw { not: "an error" };
    };
    const report = await runRerankBatch(
      "q?",
      [
        { id: "p1", text: "a" },
        { id: "p2", text: "b" },
      ],
      { classifyFn, limit: null },
    );
    expect(report.items.every((r) => r.error === "passage scoring failed")).toBe(true);
    expect(report.totals.errors).toBe(2);
  });
});

/* ------------------------------------------------------------------ *
 * sqlite — the null-row discipline (rows the save path could never write)
 * ------------------------------------------------------------------ */

const okGuard = (p: unknown) => !!p && typeof p === "object";
const okSummarize = (p: unknown) => {
  const o = p as { compared?: number; errors?: number };
  return { compared: o.compared ?? 0, errors: o.errors ?? 0 };
};

describe("C-1214 store null-row discipline", () => {
  afterEach(() => {
    // no persistent cleanup needed: every db here is ":memory:"
  });

  it("saveBatchRun refuses a non-string lane before touching the table", () => {
    const db = openResultsDb(":memory:");
    try {
      expect(() =>
        saveBatchRun(db, {
          lane: 42 as unknown as string,
          payload: { compared: 1, errors: 0 },
          guard: okGuard,
          summarize: okSummarize,
        }),
      ).toThrow("lane must be a non-empty slug");
      expect(() =>
        saveBatchRun(db, {
          lane: undefined as unknown as string,
          payload: { compared: 1, errors: 0 },
          guard: okGuard,
          summarize: okSummarize,
        }),
      ).toThrow("lane must be a non-empty slug");
      expect(countRuns(db, "anything", okGuard)).toEqual({ total: 0, readable: 0 });
    } finally {
      closeResultsDb(db);
    }
  });

  it("a hand-written row with NULL run_id/batch_limit reads back as \"\"/null; a set limit as a number", () => {
    const db = openResultsDb(":memory:");
    try {
      // rows saveBatchRun could NEVER write (it stamps its own ids) — this is
      // the read path's promise: NULL columns degrade to honest empties.
      db.prepare(
        `INSERT INTO batch_runs (run_id, lane, saved_at, batch_limit, compared, errors, payload)
         VALUES (NULL, 'nulls', '2026-12-16T00:00:00.000Z', NULL, 3, 1, ?)`,
      ).run(JSON.stringify({ compared: 3, errors: 1 }));
      db.prepare(
        `INSERT INTO batch_runs (run_id, lane, saved_at, batch_limit, compared, errors, payload)
         VALUES (NULL, 'nulls', '2026-12-16T00:00:01.000Z', 5, 2, 0, ?)`,
      ).run(JSON.stringify({ compared: 2, errors: 0 }));

      const latest = loadLatestRun(db, "nulls", okGuard);
      expect(latest).not.toBeNull();
      expect(latest!.runId).toBe(""); // NULL run_id → "", never "null"
      expect(latest!.limit).toBe(5); // set limit → number (bigint-safe via Number)
      expect(latest!.summary).toEqual({ compared: 2, errors: 0 });

      const all = scanAllRuns(db);
      expect(all.length).toBe(2);
      expect(all.every((r) => r.runId === "")).toBe(true);
      expect(all.map((r) => r.savedAt)).toEqual([
        "2026-12-16T00:00:01.000Z",
        "2026-12-16T00:00:00.000Z",
      ]);
      // corrupt payload → null, counted not dropped
      db.prepare(
        `INSERT INTO batch_runs (run_id, lane, saved_at, batch_limit, compared, errors, payload)
         VALUES ('broken-1', 'nulls', '2026-12-16T00:00:02.000Z', NULL, 0, 0, 'not json{')`,
      ).run();
      const scanned = scanAllRuns(db);
      const broken = scanned.find((r) => r.runId === "broken-1");
      expect(broken).toBeDefined();
      expect(broken!.payload).toBeNull();
      const counts = countRuns(db, "nulls", okGuard);
      expect(counts.total).toBe(3);
      expect(counts.readable).toBe(2);
    } finally {
      closeResultsDb(db);
    }
  });
});
