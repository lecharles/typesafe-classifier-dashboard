import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import {
  latencyStats,
  timed,
  ClassifyCache,
  cacheable,
  withCache,
  CACHE_TTL_MS,
  CACHE_CAP,
  BUNDLE_FLOORS_KB,
  BUNDLE_SOURCE,
  type LatencySample,
} from "@/lib/perf";
import type { ClassifyResult } from "@/lib/schema";

/* ------------------------------------------------------------------ * \
 * C-1211 PERF PASS tests — latency ledger, honesty-first cache,
 * bundle floor. Every claim in docs/PERF-1211.md is executed HERE.
 * ------------------------------------------------------------------ */

const RES = (over: Partial<ClassifyResult> = {}): ClassifyResult => ({
  answers: {
    tone: {
      type: "choice",
      choice: "neutral",
      probabilities: { neutral: 0.7, hot: 0.3 },
      confidence: 0.8,
    },
  },
  usage: { input_tokens: 40, output_tokens: 8 },
  model: "fake-emulation",
  provider: "gateway",
  ...over,
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ======================= 1. THE LATENCY LEDGER ======================= */

describe("latencyStats — nearest-rank percentiles, decided in code", () => {
  it("empty ledger is all zeros, never a division by zero", () => {
    expect(latencyStats([])).toEqual({ n: 0, p50: 0, p95: 0, max: 0, mean: 0, errored: 0 });
  });

  it("single sample: every quantile collapses onto it", () => {
    const r = latencyStats([{ id: "a", ms: 42 }]);
    expect(r).toEqual({ n: 1, p50: 42, p95: 42, max: 42, mean: 42, errored: 0 });
  });

  it("nearest-rank on 1..20: p50=10, p95=19, max=20, mean=10.5", () => {
    const samples: LatencySample[] = Array.from({ length: 20 }, (_, i) => ({
      id: `s${i}`,
      ms: i + 1,
    }));
    const r = latencyStats(samples);
    expect(r.p50).toBe(10);
    expect(r.p95).toBe(19); // ceil(0.95*20)-1 = index 18 → the 19th rank
    expect(r.max).toBe(20);
    expect(r.mean).toBe(10.5);
    expect(r.n).toBe(20);
    expect(r.errored).toBe(0);
  });

  it("a slow FAILURE moves the p95 — negative sentinels fold as durations", () => {
    // the whole point of the ledger: p95 exists for the slow throw
    const r = latencyStats([
      { id: "a", ms: 10 },
      { id: "b", ms: 20 },
      { id: "c", ms: 30 },
      { id: "d", ms: 40 },
      { id: "e", ms: 50 },
      { id: "boom", ms: -100 }, // threw at t=100ms
    ]);
    expect(r.errored).toBe(1);
    expect(r.p95).toBe(100); // the failure's duration rides the fold
    expect(r.max).toBe(100);
    expect(r.n).toBe(6);
  });

  it("a negative sentinel NEVER enters a reported number", () => {
    const r = latencyStats([
      { id: "x", ms: -5 },
      { id: "y", ms: -7 },
    ]);
    expect(r.errored).toBe(2);
    expect(r.p50).toBeGreaterThanOrEqual(0);
    expect(r.max).toBe(7);
    expect(r.mean).toBe(6);
  });

  it("determinism: input order cannot move the receipt", () => {
    const a: LatencySample[] = [
      { id: "1", ms: 5 },
      { id: "2", ms: 90 },
      { id: "3", ms: 12 },
      { id: "4", ms: 70 },
    ];
    const b = [...a].reverse();
    expect(latencyStats(a)).toEqual(latencyStats(b));
  });

  it("mean rounds to 2 decimals, no floating-point noise on the wire", () => {
    const r = latencyStats([
      { id: "1", ms: 1 },
      { id: "2", ms: 2 },
      { id: "3", ms: 4 },
    ]); // mean = 2.333…
    expect(r.mean).toBe(2.33);
  });
});

describe("timed — the ledger rides an argument, the report shape does not", () => {
  it("success passthrough: value unchanged, one non-negative sample", async () => {
    const ledger: LatencySample[] = [];
    const out = await timed("i1", ledger, async () => 7);
    expect(out).toBe(7);
    expect(ledger).toHaveLength(1);
    expect(ledger[0].id).toBe("i1");
    expect(ledger[0].ms).toBeGreaterThanOrEqual(0);
  });

  it("failure rethrows the SAME error and books a negative sentinel", async () => {
    const ledger: LatencySample[] = [];
    const boom = new Error("backend down");
    await expect(timed("i2", ledger, async () => {
      throw boom;
    })).rejects.toBe(boom);
    expect(ledger).toHaveLength(1);
    expect(ledger[0].ms).toBeLessThanOrEqual(-1); // never a zero sentinel
    expect(latencyStats(ledger).errored).toBe(1);
  });

  it("instant success is still booked as >= 0, never negative", async () => {
    const ledger: LatencySample[] = [];
    await timed("i3", ledger, async () => "now");
    expect(ledger[0].ms).toBeGreaterThanOrEqual(0);
  });
});

/* ================= 2. THE CONTENT-ADDRESSED CACHE ================== */

describe("ClassifyCache.key — content address", () => {
  const cache = new ClassifyCache();
  const req = { state: "hello", questions: { tone: { type: "choice" as const, instructions: "i", criteria: { a: "A" } } } };

  it("same lane + same provider + same model → same key, byte-identical", () => {
    expect(cache.key(req, "gateway", "m1")).toBe(cache.key(req, "gateway", "m1"));
  });

  it("provider, model, state or questions changing → a different key", () => {
    const base = cache.key(req, "gateway", "m1");
    expect(cache.key(req, "jev", "m1")).not.toBe(base);
    expect(cache.key(req, "gateway", "m2")).not.toBe(base);
    expect(cache.key({ ...req, state: "HELLO" }, "gateway", "m1")).not.toBe(base);
    expect(
      cache.key({ ...req, questions: { tone: { ...req.questions.tone, instructions: "other" } } }, "gateway", "m1"),
    ).not.toBe(base);
  });

  it("the key is pure JSON — no function identity, no Date, no RNG", () => {
    expect(JSON.parse(cache.key(req, "gateway", ""))).toBeTypeOf("object");
  });
});

describe("ClassifyCache — LRU, TTL, cap, honesty plumbing", () => {
  it("pins the shipped constants: one gallery-walk era, 256 entries", () => {
    expect(CACHE_TTL_MS).toBe(10 * 60 * 1000);
    expect(CACHE_CAP).toBe(256);
  });

  it("set/get round-trips and counts exactly one hit", () => {
    const c = new ClassifyCache();
    c.set("k", RES());
    expect(c.get("k")).toBeDefined();
    expect(c.stats).toMatchObject({ hits: 1, misses: 0, evicted: 0, expired: 0 });
  });

  it("miss on an absent key is counted, returns undefined", () => {
    const c = new ClassifyCache();
    expect(c.get("nope")).toBeUndefined();
    // (miss counting lives in withCache — the cache only answers)
    expect(c.stats.misses).toBe(0);
    expect(c.stats.hits).toBe(0);
  });

  it("a returned hit is a COPY — poisoning the copy cannot poison the cache", () => {
    const c = new ClassifyCache();
    c.set("k", RES());
    const hit1 = c.get("k")!;
    (hit1.answers.tone as { choice: string }).choice = "LIED";
    hit1.usage.input_tokens = 999999;
    const hit2 = c.get("k")!;
    expect((hit2.answers.tone as { choice: string }).choice).toBe("neutral");
    expect(hit2.usage.input_tokens).toBe(40);
  });

  it("mutating the stored result AFTER set cannot poison the entry either", () => {
    const c = new ClassifyCache();
    const live = RES();
    c.set("k", live);
    live.model = "TAMPERED";
    expect(c.get("k")!.model).toBe("fake-emulation");
  });

  it("self-expires: past the TTL the entry is gone and `expired` is booked", async () => {
    const c = new ClassifyCache(8, 40); // 40ms era
    c.set("k", RES());
    await sleep(80);
    expect(c.get("k")).toBeUndefined();
    expect(c.stats.expired).toBe(1);
    expect(c.size()).toBe(0);
  });

  it("capacity is a hard wall: size can never exceed cap", () => {
    const c = new ClassifyCache(3);
    for (let i = 0; i < 10; i++) c.set(`k${i}`, RES());
    expect(c.size()).toBe(3);
    expect(c.stats.evicted).toBe(7);
  });

  it("LRU touch: a get promotes — the *untouched* old key is the one evicted", () => {
    const c = new ClassifyCache(2);
    c.set("a", RES());
    c.set("b", RES());
    c.get("a"); // promote a
    c.set("c", RES()); // must evict b, not a
    expect(c.get("a")).toBeDefined();
    expect(c.get("b")).toBeUndefined();
    expect(c.get("c")).toBeDefined();
    expect(c.stats.evicted).toBe(1);
  });

  it("clear() empties the map but keeps the stats ledger honest", () => {
    const c = new ClassifyCache();
    c.set("k", RES());
    c.get("k");
    c.clear();
    expect(c.size()).toBe(0);
    expect(c.get("k")).toBeUndefined();
    expect(c.stats.hits).toBe(1); // history is not erased
  });
});

/* ===================== THE HONESTY RULE, IN CODE ===================== */

describe("cacheable — only the deterministic emulation rides memory", () => {
  it("a gateway (emulated) result is cacheable", () => {
    expect(cacheable(RES({ provider: "gateway" }))).toBe(true);
  });

  it("a real jev result is REFUSED — it drifts between identical calls", () => {
    expect(cacheable(RES({ provider: "jev" }))).toBe(false);
  });
});

describe("withCache — composition of cache + ledger over a classify-shaped fn", () => {
  it("second identical call is served from memory: base runs ONCE, hit counted", async () => {
    let calls = 0;
    const base = async () => {
      calls += 1;
      return RES();
    };
    const c = new ClassifyCache();
    const run = withCache(base, c);
    const a = await run({ state: "s", questions: { tone: { type: "noul", instructions: "x" } } });
    const b = await run({ state: "s", questions: { tone: { type: "noul", instructions: "x" } } });
    expect(calls).toBe(1);
    expect(c.stats).toMatchObject({ hits: 1, misses: 1 });
    expect(b.answers).toEqual(a.answers);
    expect(b).not.toBe(a); // a copy, never the same object
  });

  it("a jev answer is NEVER stored — two calls, two real wire trips, refused-and-counted", async () => {
    let calls = 0;
    const base = async () => {
      calls += 1;
      return RES({ provider: "jev" });
    };
    const c = new ClassifyCache();
    const run = withCache(base, c);
    const req = { state: "s", questions: { q: { type: "noul" as const, instructions: "x" } } };
    await run(req);
    await run(req);
    expect(calls).toBe(2); // the truth is re-paid for, never cached
    expect(c.size()).toBe(0);
    expect(c.stats.refusedNonDeterministic).toBe(2);
    expect(c.stats.misses).toBe(2);
    expect(c.stats.hits).toBe(0);
  });

  it("trace BYPASSES the cache (the dev view shows THIS call) but is still timed", async () => {
    let calls = 0;
    const base = async (_req: unknown, opts?: { trace?: boolean }) => {
      calls += 1;
      const r = RES();
      if (opts?.trace) r.trace = { provider_used: "gateway", endpoint: "e", request: {}, attempts: [], retries: 0 };
      return r;
    };
    const c = new ClassifyCache();
    const ledger: LatencySample[] = [];
    const run = withCache(base, c, ledger);
    const req = { state: "s", questions: { q: { type: "noul" as const, instructions: "x" } } };
    await run(req); // warm the cache
    const traced = await run(req, { trace: true });
    expect(traced.trace).toBeDefined(); // raw payload of THIS call
    expect(calls).toBe(2); // the cache never served a dev view
    expect(c.stats.hits).toBe(0); // the trace call did not even look
    expect(ledger).toHaveLength(2); // traced calls are timed too
  });

  it("the latency ledger books one sample per call — hits and misses alike", async () => {
    const base = async () => RES();
    const c = new ClassifyCache();
    const ledger: LatencySample[] = [];
    const run = withCache(base, c, ledger);
    const req = { state: "s", questions: { q: { type: "noul" as const, instructions: "x" } } };
    await run(req);
    await run(req);
    await run(req);
    expect(ledger).toHaveLength(3);
    const stats = latencyStats(ledger);
    expect(stats.n).toBe(3);
    expect(stats.errored).toBe(0);
  });

  it("a base that THROWS poisons nothing: the error rides out, the ledger books it", async () => {
    let calls = 0;
    const base = async () => {
      calls += 1;
      if (calls === 1) throw new Error("gateway 503");
      return RES();
    };
    const c = new ClassifyCache();
    const ledger: LatencySample[] = [];
    const run = withCache(base, c, ledger);
    const req = { state: "s", questions: { q: { type: "noul" as const, instructions: "x" } } };
    await expect(run(req)).rejects.toThrow("gateway 503");
    const second = await run(req); // a throw must not negative-cache
    expect(second.provider).toBe("gateway");
    expect(c.size()).toBe(1);
    expect(latencyStats(ledger).errored).toBe(1);
  });

  it("composes with the real batch runner without touching the report shape", async () => {
    const { classifyBatch } = await import("@/lib/batch");
    let wire = 0;
    const base = async () => {
      wire += 1;
      return RES();
    };
    const c = new ClassifyCache();
    const ledger: LatencySample[] = [];
    const run = withCache(base, c, ledger);
    const items = [
      { id: "1", state: "same" },
      { id: "2", state: "same" },
      { id: "3", state: "different" },
    ];
    const questions = { q: { type: "noul" as const, instructions: "x" } };
    // concurrency 1 = the replay pattern the cache exists for (a gallery
    // walk re-asking a shipped state). A CONCURRENT cold batch legitimately
    // pays the wire per item — the memo dedupes across time, not in flight.
    const results = await classifyBatch(items, questions, {
      concurrency: 1,
      classifyFn: run as unknown as typeof import("@/lib/classify").classify,
    });
    expect(results.map((r) => r.id)).toEqual(["1", "2", "3"]);
    expect(results.every((r) => r.result && !r.error)).toBe(true);
    // batch shape is untouched: id + result only, no new fields leaked in
    expect(Object.keys(results[0]).sort()).toEqual(["id", "result"]);
    // item 1 and 2 share a state → the second rode memory; item 3 missed
    expect(wire).toBe(2);
    expect(c.stats.hits).toBe(1);
    expect(c.stats.misses).toBe(2);
    expect(ledger).toHaveLength(3);
  });
});

/* =================== 3. BUNDLE FLOOR — the receipt ==================== */

/** Parse the route table out of docs/PERF-1211.md: | route | kB | rows. */
function readBundleTable(): Record<string, number> {
  const p = join(process.cwd(), BUNDLE_SOURCE);
  expect(existsSync(p), `${BUNDLE_SOURCE} must exist — the floor contract reads its receipt there`).toBe(true);
  const md = readFileSync(p, "utf8");
  const table: Record<string, number> = {};
  for (const line of md.split("\n")) {
    const m = line.match(/^\|\s*(shared|\/[a-z0-9-]+)\s*\|\s*([\d.]+)\s*kB\s*\|/i);
    if (m) table[m[1].toLowerCase()] = Number(m[2]);
  }
  return table;
}

describe("bundle floor — the build's own numbers, pinned as a contract", () => {
  const table = readBundleTable();

  it("every pinned floor route has a receipt row in the doc", () => {
    for (const route of Object.keys(BUNDLE_FLOORS_KB)) {
      expect(table[route], `${route} must appear in ${BUNDLE_SOURCE}'s table`).toBeDefined();
    }
  });

  it("no silent growth: measured First Load JS stays at or under its floor", () => {
    for (const [route, floor] of Object.entries(BUNDLE_FLOORS_KB)) {
      expect(table[route], `${route} grew past its floor — raise the floor WITH A REASON in the doc`).toBeLessThanOrEqual(
        floor,
      );
    }
  });

  it("no silent shrink past the band: measured stays within 16 kB under its floor", () => {
    for (const [route, floor] of Object.entries(BUNDLE_FLOORS_KB)) {
      expect(table[route], `${route} collapsed — the doc drifted stale, re-measure`).toBeGreaterThan(floor - 16);
    }
  });

  it("floors are positive integers and shared is the smallest", () => {
    const shared = BUNDLE_FLOORS_KB.shared;
    for (const [route, kb] of Object.entries(BUNDLE_FLOORS_KB)) {
      expect(Number.isInteger(kb), `${route} floor must be whole kB`).toBe(true);
      expect(kb).toBeGreaterThan(0);
      if (route !== "shared") expect(kb).toBeGreaterThan(shared);
    }
  });
});

describe("shipped chunks — the iprompter page bundle is real and parseable", () => {
  const dir = join(process.cwd(), ".next", "static", "chunks", "app", "iprompter");

  it("a build exists — the floor contract measures a real npm run build", () => {
    expect(existsSync(dir), ".next/static/chunks/app/iprompter missing — run `npm run build` before the suite").toBe(
      true,
    );
  });

  it("the iprompter page chunk parses as JavaScript (node --check)", () => {
    const chunk = readdirSync(dir).find((f) => /^page-.*\.js$/.test(f));
    expect(chunk, "iprompter page chunk not found in the build").toBeDefined();
    const path = join(dir, chunk!);
    expect(() => execFileSync(process.execPath, ["--check", path], { stdio: "pipe" })).not.toThrow();
  });

  it("the shipped chunk carries the live lane string (not the SSR curl)", () => {
    const chunk = readdirSync(dir).find((f) => /^page-.*\.js$/.test(f))!;
    const src = readFileSync(join(dir, chunk), "utf8");
    expect(src).toContain("api/iprompter-batch");
    // a bundle that doubled would also blow the page chunk's byte band
    const kb = statSync(join(dir, chunk)).size / 1024;
    expect(kb).toBeLessThan(BUNDLE_FLOORS_KB["/iprompter"] * 4);
  });
});
