/**
 * C-1218 (12-18 row): USAGE ANALYTICS — which use-cases get clicked.
 *
 * The hub now ships 21 surfaces; until today nobody could say which
 * ones anyone USES. This lane answers that with the same laws as every
 * other lane, and with the smallest honest footprint: an ANONYMOUS
 * lane-click counter. No user ids, no cookies, no fingerprinting, no
 * third-party beacon — the events are (lane, server-clock time),
 * decided and counted IN CODE, persisted behind the never-trusts-a-
 * payload store guard, and rolled up so the /analytics page renders
 * real receipts instead of vibes.
 *
 * The laws, applied:
 *  - THE LOG NEVER TRUSTS A PAYLOAD: isAnalyticsLog RECOMPUTES the
 *    balanced intake receipt from its own rows — seen = kept + pruned +
 *    refused by construction; a log whose counters disagree with its
 *    own events cannot reload and cannot be written (the store trusts
 *    the recomputation, not the caller).
 *  - BALANCED RECEIPTS: every POST is kept, refused-lane, or
 *    refused-clock, and every kept event that ages out is PRUNED-AND-
 *    COUNTED. Junk is never silently swallowed; it rides the receipt.
 *  - VALIDATE IN CODE: the lane registry is the nav (contract-tested);
 *    unknown lanes REFUSE at the intake wall by name. Timestamps are
 *    server-generated (a client never brings its own clock) and are
 *    CANONICALIZED to UTC ISO before anything is derived from them
 *    (the 12-19 bug bash: an offset instant like
 *    2026-12-22T01:00:00+05:30 IS 2026-12-21T19:30Z — slicing its raw
 *    string for a day bucket writes a fiction into "By UTC day"). The
 *    day bucket is DERIVED from the canonical instant, never accepted;
 *    the guard requires canonical `at` on every event, so a liar's
 *    day OR a smuggled non-canonical clock fails on read.
 *  - ORDER IS A FACT: events ride in non-decreasing time order (append
 *    order); the guard checks it, so the day series cannot be shuffled
 *    into a fiction.
 *  - DETERMINISM: pure functions over the log — rollup, export, and
 *    summary replay byte-identically for identical logs.
 */

import type { ExportRow } from "@/lib/export";

export const ANALYTICS_LANES = [
  "playground",
  "emails",
  "youtube",
  "dispatch",
  "router",
  "guardrails",
  "citations",
  "rerank",
  "harness",
  "memory",
  "bs",
  "extract",
  "chat",
  "entities",
  "upload",
  "calibration",
  "cost",
  "hierarchy",
  "skills",
  "iprompter",
  "analytics",
] as const;

export type AnalyticsLane = (typeof ANALYTICS_LANES)[number];

const LANE_SET = new Set<string>(ANALYTICS_LANES);

/** Hard cap on retained events — the oldest age out PRUNED-AND-COUNTED. */
export const MAX_EVENTS = 5000;

/** Refuse client-future timestamps past this skew (clock honesty, not vibes). */
export const CLOCK_SKEW_MS = 5 * 60_000;

/* ------------------------------------------------------------------ *
 * The log shape.
 * ------------------------------------------------------------------ */

export type AnalyticsEvent = {
  /** registry lane — the nav slug, no slashes */
  lane: string;
  /** canonical UTC ISO ("...Z", ms precision), normalized at intake */
  at: string;
  /** UTC day bucket DERIVED from `at` (never accepted from a caller) */
  day: string;
};

export type AnalyticsLog = {
  kind: "analytics";
  schema: 1;
  /** appended in non-decreasing `at` order — the guard checks it */
  events: AnalyticsEvent[];
  /** total submits ever folded into this log (kept + pruned + refused) */
  seen: number;
  /** kept events that aged out of the cap — counted, never dropped silently */
  pruned: number;
  /** submits the intake wall refused (bad lane / bad clock) — counted */
  refused: number;
};

export const ANALYTICS_STORE_LANE = "analytics";

export function emptyAnalyticsLog(): AnalyticsLog {
  return { kind: "analytics", schema: 1, events: [], seen: 0, pruned: 0, refused: 0 };
}

/* ------------------------------------------------------------------ *
 * Intake — the wall, in code.
 * ------------------------------------------------------------------ */

export type IntakeStatus = "kept" | "refused-lane" | "refused-clock";

export type IntakeResult = {
  status: IntakeStatus;
  log: AnalyticsLog;
  /** the derived day bucket, only when kept */
  day?: string;
  /** how many events this submit pruned out of the cap */
  pruned: number;
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Fold ONE submit into a log. PURE: the input log is never mutated.
 *  - unknown lane → refused-lane (counted; the lane name is the refusal)
 *  - unparseable or client-future timestamp → refused-clock
 *  - kept → appended in order, day DERIVED, cap enforced pruned-and-counted
 */
export function intakeVisit(
  log: AnalyticsLog,
  opts: { lane: unknown; at?: string; now?: string },
): IntakeResult {
  const now = opts.now ?? new Date().toISOString();
  const seen = log.seen + 1;
  if (typeof opts.lane !== "string" || !LANE_SET.has(opts.lane)) {
    return { status: "refused-lane", pruned: 0, log: { ...log, events: [...log.events], seen, refused: log.refused + 1 } };
  }
  const at = opts.at ?? now;
  const atMs = Date.parse(at);
  const nowMs = Date.parse(now);
  if (!Number.isInteger(atMs) || !Number.isInteger(nowMs) || atMs > nowMs + CLOCK_SKEW_MS) {
    return { status: "refused-clock", pruned: 0, log: { ...log, events: [...log.events], seen, refused: log.refused + 1 } };
  }
  // CANONICALIZE FIRST (the 12-19 bug bash): the day bucket is derived
  // from the UTC INSTANT, never from a raw caller-shaped string. An
  // offset form like 2026-12-22T01:00:00+05:30 IS 2026-12-21T19:30Z —
  // slicing the raw text would book a visit into a UTC day that never
  // happened. Canonical submits round-trip byte-identical.
  const atIso = new Date(atMs).toISOString();
  const day = atIso.slice(0, 10);
  if (!DAY.test(day)) {
    return { status: "refused-clock", pruned: 0, log: { ...log, events: [...log.events], seen, refused: log.refused + 1 } };
  }
  let events = [...log.events, { lane: opts.lane, at: atIso, day }];
  // order is a fact the guard checks later: clamp an out-of-order append to
  // the tail time +1ms so the log stays non-decreasing (never reorder rows).
  // The clamp DERIVES its day from the clamped instant — a tail within 1ms of
  // UTC midnight rolls into the next day; inheriting prev.day would write an
  // event that fails the log's OWN guard (day must equal at.slice(0,10)).
  const prev = events.length > 1 ? events[events.length - 2] : null;
  if (prev && Date.parse(at) < Date.parse(prev.at)) {
    const clamped = new Date(Date.parse(prev.at) + 1).toISOString();
    events[events.length - 1] = { lane: opts.lane, at: clamped, day: clamped.slice(0, 10) };
  }
  let pruned = log.pruned;
  let overflow = 0;
  if (events.length > MAX_EVENTS) {
    overflow = events.length - MAX_EVENTS;
    events = events.slice(overflow);
    pruned += overflow;
  }
  return { status: "kept", pruned: overflow, day: events[events.length - 1].day, log: { ...log, events, seen, pruned } };
}

/* ------------------------------------------------------------------ *
 * Rollup — the answer, computed IN CODE.
 * ------------------------------------------------------------------ */

export type LaneRollup = {
  lane: AnalyticsLane | string;
  visits: number;
  /** share of KEPT events, 0..1 */
  share: number;
  firstAt: string;
  lastAt: string;
  /** distinct UTC days this lane was clicked on */
  days: number;
};

export type DayRollup = { day: string; visits: number; lanes: number };

export type AnalyticsRollup = {
  totals: { seen: number; kept: number; pruned: number; refused: number; lanesVisited: number };
  lanes: LaneRollup[];
  days: DayRollup[];
  /** top lane by the rollup's own order; null when nothing was kept */
  top: LaneRollup | null;
};

/**
 * Total order: visits DESC → lane ASC (ties named alphabetically, never
 * by insertion luck). Shares are against KEPT events, so a pruned tail
 * or refused junk can never inflate a percentage.
 */
export function analyticsRollup(log: AnalyticsLog): AnalyticsRollup {
  const per = new Map<string, { n: number; first: string; last: string; days: Set<string> }>();
  for (const e of log.events) {
    const p = per.get(e.lane) ?? { n: 0, first: e.at, last: e.at, days: new Set<string>() };
    p.n += 1;
    if (e.at < p.first) p.first = e.at;
    if (e.at > p.last) p.last = e.at;
    p.days.add(e.day);
    per.set(e.lane, p);
  }
  const kept = log.events.length;
  const lanes: LaneRollup[] = [...per.entries()]
    .map(([lane, p]) => ({
      lane,
      visits: p.n,
      share: kept === 0 ? 0 : Math.round((p.n / kept) * 1000) / 1000,
      firstAt: p.first,
      lastAt: p.last,
      days: p.days.size,
    }))
    .sort((a, b) => b.visits - a.visits || (a.lane < b.lane ? -1 : a.lane > b.lane ? 1 : 0));

  const dayMap = new Map<string, { n: number; lanes: Set<string> }>();
  for (const e of log.events) {
    const d = dayMap.get(e.day) ?? { n: 0, lanes: new Set<string>() };
    d.n += 1;
    d.lanes.add(e.lane);
    dayMap.set(e.day, d);
  }
  const days: DayRollup[] = [...dayMap.entries()]
    .map(([day, d]) => ({ day, visits: d.n, lanes: d.lanes.size }))
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));

  return {
    totals: { seen: log.seen, kept, pruned: log.pruned, refused: log.refused, lanesVisited: lanes.length },
    lanes,
    days,
    top: lanes.length ? lanes[0] : null,
  };
}

/* ------------------------------------------------------------------ *
 * The store guard — THE LOG NEVER TRUSTS A PAYLOAD.
 * ------------------------------------------------------------------ */

function isCount(x: unknown): x is number {
  return typeof x === "number" && Number.isInteger(x) && x >= 0;
}

/** Recompute every column from the events themselves; a liar fails. */
export function isAnalyticsLog(payload: unknown): payload is AnalyticsLog {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const p = payload as Record<string, unknown>;
  if (p.kind !== "analytics" || p.schema !== 1) return false;
  if (!Array.isArray(p.events) || p.events.length > MAX_EVENTS) return false;
  if (!isCount(p.seen) || !isCount(p.pruned) || !isCount(p.refused)) return false;
  // the balanced intake receipt, recomputed from its own rows
  if (p.seen !== p.events.length + p.pruned + p.refused) return false;
  let prevAt = "";
  for (const e of p.events as unknown[]) {
    if (!e || typeof e !== "object" || Array.isArray(e)) return false;
    const ev = e as Record<string, unknown>;
    if (typeof ev.lane !== "string" || !LANE_SET.has(ev.lane)) return false;
    if (typeof ev.at !== "string" || !Number.isInteger(Date.parse(ev.at))) return false;
    // the clock must be CANONICAL UTC: a smuggled offset form could hide a
    // different instant behind a self-consistent day string (12-19 bash)
    if (ev.at !== new Date(Date.parse(ev.at)).toISOString()) return false;
    // the day bucket is DERIVED — an event that disagrees with its own clock is a liar
    if (typeof ev.day !== "string" || ev.day !== ev.at.slice(0, 10)) return false;
    if (ev.at < prevAt) return false; // append order is a fact
    prevAt = ev.at;
  }
  return true;
}

/** The store's summary column, RECOMPUTED — never accepted from the payload. */
export function analyticsRunSummary(payload: unknown): { compared: number; errors: number } {
  if (!isAnalyticsLog(payload)) return { compared: 0, errors: 0 };
  return { compared: payload.seen, errors: payload.refused };
}

/* ------------------------------------------------------------------ *
 * D8 export — one primitive, stable columns, 3dp shares.
 * ------------------------------------------------------------------ */

export function analyticsExportRows(rollup: AnalyticsRollup): ExportRow[] {
  const cols = (extra?: Record<string, string | number>) => ({
    lane: extra?.lane ?? "TOTAL",
    visits: extra?.visits ?? rollup.totals.kept,
    share: extra?.share ?? 1,
    first_at: extra?.first_at ?? (rollup.lanes[0]?.firstAt ?? ""),
    last_at: extra?.last_at ?? (rollup.lanes[rollup.lanes.length - 1]?.lastAt ?? ""),
    days: extra?.days ?? rollup.days.length,
    seen: rollup.totals.seen,
    pruned: rollup.totals.pruned,
    refused: rollup.totals.refused,
  });
  if (rollup.lanes.length === 0) return [cols()];
  return rollup.lanes.map((l) =>
    cols({
      lane: l.lane,
      visits: l.visits,
      share: l.share,
      first_at: l.firstAt,
      last_at: l.lastAt,
      days: l.days,
    }),
  );
}
