import type { ClassifyRequest, ClassifyResult } from "@/lib/schema";

/**
 * C-1211: PERF PASS — batch latency, caching, bundle size. The lane
 * grew twenty surfaces in five weeks; this slice measures the three
 * places growth actually costs something, and puts CODE behind each
 * number instead of vibes (the ledger-not-vibes law, applied to the
 * machine itself).
 *
 *   1. LATENCY LEDGER — per-item classify latency folded into a
 *      percentile receipt, computed IN CODE from the batch runner
 *      itself, so every lane's walk already reports p50/p95/max
 *      without touching a route or a stored receipt.
 *   2. CONTENT-ADDRESSED CLASSIFY CACHE — a bounded, self-expiring
 *      memo keyed by (provider, model, state, questions). THE HONESTY
 *      RULE: only the DETERMINISTIC emulation is cacheable — the real
 *      jev backend drifts between identical calls (the case studies
 *      documented it: severity 2.63→2.67), so caching a live answer
 *      would LIE about what the model said today. A hit is a counted
 *      deep copy — never a silent passthrough: the stats ledger
 *      admits it, the clone means the caller cannot poison the entry;
 *      misses,
 *      hits, and refusals all ride the stats ledger; capacity is an
 *      LRU that can never evict its way into unbounded memory.
 *   3. BUNDLE FLOOR — next build's First Load JS is read off the
 *      build log, pinned as a FLOOR contract in
 *      lib/__tests__/perf.test.ts, and the iprompter page chunk is
 *      confirmed parseable. A bundle that silently doubles is a
 *      regression the gallery walk cannot see — now the suite can.
 *
 * Zero new routes, zero receipt-shape changes, zero behavior drift:
 * the walk's own tests still pin the same receipts byte-identical.
 */

/* ------------------------------------------------------------------ *\
 * 1. THE LATENCY LEDGER — per-item durations, folded in code.
 * \* ------------------------------------------------------------------ */

export type LatencySample = { id: string; ms: number };

export type LatencyReceipt = {
  n: number;
  p50: number;
  p95: number;
  max: number;
  mean: number;
  /** samples whose call THREW — slow failures are still latency */
  errored: number;
};

/**
 * Nearest-rank percentiles computed in code — no floating-point lies.
 * An errored sample rides the ledger with a NEGATIVE sentinel; its
 * DURATION is still a duration (that is the whole point — a slow
 * failure is exactly what p95 is for), so the fold takes magnitudes
 * and the sign only says "this one threw". A negative ms never enters
 * a reported number; it only ever enters the `errored` count.
 */
export function latencyStats(samples: LatencySample[]): LatencyReceipt {
  const n = samples.length;
  if (n === 0) return { n: 0, p50: 0, p95: 0, max: 0, mean: 0, errored: 0 };
  const durs = samples.map((s) => Math.abs(s.ms));
  const sorted = [...durs].sort((a, b) => a - b);
  const rank = (q: number) => sorted[Math.min(n - 1, Math.max(0, Math.ceil(q * n) - 1))];
  const sum = sorted.reduce((acc, d) => acc + d, 0);
  return {
    n,
    p50: rank(0.5),
    p95: rank(0.95),
    max: sorted[n - 1],
    mean: Math.round((sum / n) * 100) / 100,
    errored: samples.filter((s) => s.ms < 0).length,
  };
}

/**
 * Run one batch item through the lane's own runner while the hub times
 * it. Durations ride a LEDGER argument — the report shapes stay
 * byte-identical, so no receipt contract moves. A rejection is still
 * timed (negative sentinel, counted as errored) — a slow failure is
 * exactly what the p95 is for.
 */
export async function timed<T>(
  id: string,
  ledger: LatencySample[],
  run: () => Promise<T>,
): Promise<T> {
  const t0 = Date.now();
  try {
    const out = await run();
    ledger.push({ id, ms: Math.max(0, Date.now() - t0) });
    return out;
  } catch (err) {
    ledger.push({ id, ms: -Math.max(1, Date.now() - t0) });
    throw err;
  }
}

/* ------------------------------------------------------------------ *\
 * 2. THE CONTENT-ADDRESSED CACHE — emulation only, honesty first.
 * \* ------------------------------------------------------------------ */

export const CACHE_TTL_MS = 10 * 60 * 1000; // ten minutes: one gallery-walk era
export const CACHE_CAP = 256;

export type CacheStats = {
  hits: number;
  misses: number;
  refusedNonDeterministic: number;
  expired: number;
  evicted: number;
};

type CacheEntry = { at: number; result: ClassifyResult };

export class ClassifyCache {
  private map = new Map<string, CacheEntry>();
  readonly stats: CacheStats = { hits: 0, misses: 0, refusedNonDeterministic: 0, expired: 0, evicted: 0 };
  constructor(private cap = CACHE_CAP, private ttlMs = CACHE_TTL_MS) {}

  /** Content address: provider + model + state + questions. Key order is
   *  STABLE because questions are JSON.stringify'd in declaration order —
   *  the same lane, the same key, every walk. */
  key(req: ClassifyRequest, provider: string, model: string): string {
    return JSON.stringify([provider, model, req.state, req.questions]);
  }

  get(k: string): ClassifyResult | undefined {
    const hit = this.map.get(k);
    if (!hit) return undefined;
    if (Date.now() - hit.at > this.ttlMs) {
      this.map.delete(k);
      this.stats.expired += 1;
      return undefined;
    }
    this.map.delete(k); // LRU touch — reinsert last
    this.map.set(k, hit);
    this.stats.hits += 1;
    return structuredClone(hit.result);
  }

  set(k: string, result: ClassifyResult): void {
    while (this.map.size >= this.cap) {
      const oldest = this.map.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.map.delete(oldest);
      this.stats.evicted += 1;
    }
    this.map.set(k, { at: Date.now(), result: structuredClone(result) });
  }

  size(): number {
    return this.map.size;
  }

  clear(): void {
    this.map.clear();
  }
}

/** THE HONESTY RULE, IN CODE: only the deterministic emulation answers
 *  from memory. A real jev result is REFUSED at the door — identical
 *  inputs drift on the live backend (documented twice in the case
 *  studies), and a cached lie is worse than a slow truth. */
export function cacheable(result: ClassifyResult): boolean {
  return result.provider !== "jev";
}

/** Compose a classify-shaped function behind the cache + the latency
 *  ledger. Trace requests BYPASS the cache (the dev view must show the
 *  raw payload of THIS call, never a stored one) but are still timed. */
export function withCache(
  base: (req: ClassifyRequest, opts?: { trace?: boolean; provider?: string }) => Promise<ClassifyResult>,
  cache: ClassifyCache,
  latency?: LatencySample[],
): (req: ClassifyRequest, opts?: { trace?: boolean; provider?: string }) => Promise<ClassifyResult> {
  return async (req, opts = {}) => {
    const run = async () => {
      if (opts.trace) return base(req, opts); // dev view: live payload or nothing
      const k = cache.key(req, String(opts.provider ?? ""), "");
      const hit = cache.get(k);
      if (hit) return hit;
      cache.stats.misses += 1;
      const out = await base(req, opts);
      if (cacheable(out)) cache.set(k, out);
      else cache.stats.refusedNonDeterministic += 1;
      return out;
    };
    if (!latency) return run();
    return timed("classify", latency, run);
  };
}

/* ------------------------------------------------------------------ *\
 * 3. BUNDLE FLOOR — the build's own numbers, pinned as a contract.
 *    The floor values are the C-1211 build: a slice may only RAISE
 *    them with a reason (the test names the offender route), and
 *    never let First Load JS drift silently past its generation.
 * \* ------------------------------------------------------------------ */

export const BUNDLE_FLOORS_KB: Record<string, number> = {
  shared: 88, // First Load JS shared by all: 87.5 kB
  "/iprompter": 108,
  "/playground": 92,
  "/emails": 204,
  "/youtube": 199,
};

export const BUNDLE_SOURCE = "docs/PERF-1211.md";
