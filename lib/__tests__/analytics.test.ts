// @vitest-environment node
/**
 * C-1218 (12-18 row): USAGE ANALYTICS — which use-cases get clicked.
 *
 * The lane ships the smallest honest footprint: anonymous (lane, server-
 * clock) clicks, counted and rolled up IN CODE. This suite holds it to
 * the house laws: the intake receipt balances BY CONSTRUCTION, the
 * ranking is a total order no insertion shuffle can move, the day
 * bucket is derived (never sent) from a CANONICAL UTC instant (the
 * 12-19 bug bash: offset-shaped clocks are normalized at the wall),
 * the store guard recomputes every
 * column from its own events — four flavors of liar refused — and the
 * beacon's payload is ONLY a lane slug (pinned at the source, because
 * a footprint promise you cannot test is a footprint promise you break).
 */
import { describe, it, expect, afterEach } from "vitest";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ANALYTICS_LANES,
  ANALYTICS_STORE_LANE,
  CLOCK_SKEW_MS,
  MAX_EVENTS,
  emptyAnalyticsLog,
  intakeVisit,
  analyticsRollup,
  analyticsExportRows,
  analyticsRunSummary,
  isAnalyticsLog,
  type AnalyticsLog,
} from "@/lib/analytics";
import { readAnalyticsLog, recordVisit } from "@/lib/analytics-store";
import { closeResultsDb, countRuns, loadLatestRun, openResultsDb, saveBatchRun } from "@/lib/sqlite";
import { toCSV, toJSON } from "@/lib/export";

const iso = (d: string, t = "09:00:00.000") => `2026-12-${d}T${t}Z`;

/** Fold a feed into a fresh log; returns the log (kept events only). */
function feed(entries: [string, string][]): AnalyticsLog {
  let log = emptyAnalyticsLog();
  for (const [lane, at] of entries) {
    log = intakeVisit(log, { lane, at, now: at }).log;
  }
  return log;
}

let tmpDirs: string[] = [];
function tmpDb() {
  const dir = mkdtempSync(join(tmpdir(), "analytics-"));
  tmpDirs.push(dir);
  return openResultsDb(join(dir, "t.db"));
}
afterEach(() => {
  for (const d of tmpDirs) rmSync(d, { recursive: true, force: true });
  tmpDirs = [];
});

/* ------------------------------------------------------------------ *
 * The lane registry IS the nav — a new lane edits one list or the
 * suite goes red (same contract landing pinned for /landing).
 * ------------------------------------------------------------------ */

describe("lane registry", () => {
  it("ANALYTICS_LANES matches the layout nav href-for-href, in order", () => {
    const src = readFileSync("app/layout.tsx", "utf8");
    const nav = [...src.matchAll(/href:\s*"\/([a-z0-9-]+)"/g)].map((m) => m[1]);
    expect(ANALYTICS_LANES.length, "registry vs nav length").toBe(nav.length);
    expect([...ANALYTICS_LANES]).toEqual(nav);
  });

  it("every registered lane is a real route directory in app/", () => {
    for (const lane of ANALYTICS_LANES) {
      expect(
        readFileSync(join("app", lane, "page.tsx"), "utf8").length,
        `/${lane} page must exist`,
      ).toBeGreaterThan(0);
    }
  });

  it("registry is unique and the store lane is registered too", () => {
    expect(new Set(ANALYTICS_LANES).size).toBe(ANALYTICS_LANES.length);
    expect(ANALYTICS_LANES).toContain(ANALYTICS_STORE_LANE);
  });
});

/* ------------------------------------------------------------------ *
 * Intake — the wall, in code.
 * ------------------------------------------------------------------ */

describe("intakeVisit — the wall", () => {
  it("a known lane is kept, with the day DERIVED from its timestamp", () => {
    const empty = emptyAnalyticsLog();
    const r = intakeVisit(empty, { lane: "bs", at: iso("15"), now: iso("15") });
    expect(r.status).toBe("kept");
    expect(r.day).toBe("2026-12-15");
    expect(r.log.events).toEqual([{ lane: "bs", at: iso("15"), day: "2026-12-15" }]);
    expect(r.log.seen).toBe(1);
  });

  it("intake is PURE — the caller's log never mutates", () => {
    const base = feed([["bs", iso("15")]]);
    const snapshot = JSON.stringify(base);
    intakeVisit(base, { lane: "cost", at: iso("16"), now: iso("16") });
    intakeVisit(base, { lane: "cryptocourier", at: iso("16"), now: iso("16") });
    expect(JSON.stringify(base)).toBe(snapshot);
  });

  it("an unknown lane REFUSES BY NAME into a count — refused-lane, events untouched", () => {
    const base = feed([["bs", iso("15")]]);
    const r = intakeVisit(base, { lane: "darklane", at: iso("16"), now: iso("16") });
    expect(r.status).toBe("refused-lane");
    expect(r.log.events.length).toBe(1);
    expect(r.log.refused).toBe(1);
    expect(r.log.seen).toBe(2);
  });

  it("non-string lanes (number, null, object) all refuse at the wall", () => {
    const base = emptyAnalyticsLog();
    for (const junk of [42, null, undefined, {}, ["bs"]]) {
      const r = intakeVisit(base, { lane: junk as unknown, at: iso("15"), now: iso("15") });
      expect(r.status, `lane=${JSON.stringify(junk)}`).toBe("refused-lane");
    }
    expect(intakeVisit(base, { lane: "" as string, at: iso("15"), now: iso("15") }).status)
      .toBe("refused-lane");
  });

  it("a client-future timestamp past the skew refuses — a client never brings its own clock", () => {
    const base = emptyAnalyticsLog();
    const tooFuture = intakeVisit(base, {
      lane: "bs",
      at: iso("18", "09:00:00.000"),
      now: iso("15", "09:00:00.000"),
    });
    expect(tooFuture.status).toBe("refused-clock");
    expect(tooFuture.log.refused).toBe(1);
  });

  it("the skew boundary is exact: at === now + CLOCK_SKEW_MS keeps; +1ms refuses", () => {
    const base = emptyAnalyticsLog();
    const nowMs = Date.parse(iso("15"));
    const edge = new Date(nowMs + CLOCK_SKEW_MS).toISOString();
    const over = new Date(nowMs + CLOCK_SKEW_MS + 1).toISOString();
    expect(intakeVisit(base, { lane: "bs", at: edge, now: iso("15") }).status).toBe("kept");
    expect(intakeVisit(base, { lane: "bs", at: over, now: iso("15") }).status).toBe("refused-clock");
  });

  it("unparseable timestamps refuse the clock; a missing `at` rides server now", () => {
    const base = emptyAnalyticsLog();
    expect(intakeVisit(base, { lane: "bs", at: "not-a-date", now: iso("15") }).status)
      .toBe("refused-clock");
    expect(intakeVisit(base, { lane: "bs", at: "2026-13-99T00:00:00.000Z", now: iso("15") }).status)
      .toBe("refused-clock");
    const r = intakeVisit(base, { lane: "bs", now: iso("15") });
    expect(r.status).toBe("kept");
    expect(r.log.events[0].at).toBe(iso("15"));
  });

  it("an out-of-order append is CLAMPED to tail+1ms — order is a fact the log keeps", () => {
    const base = feed([["bs", iso("16", "10:00:00.000")]]);
    const r = intakeVisit(base, { lane: "cost", at: iso("15", "09:00:00.000"), now: iso("16", "12:00:00.000") });
    expect(r.status).toBe("kept");
    const ev = r.log.events[r.log.events.length - 1];
    expect(Date.parse(ev.at)).toBe(Date.parse(iso("16", "10:00:00.000")) + 1);
    expect(ev.day).toBe("2026-12-16"); // the clamp DERIVES the day — never a smuggled bucket
    for (let i = 1; i < r.log.events.length; i++) {
      expect(r.log.events[i].at >= r.log.events[i - 1].at).toBe(true);
    }
  });

  it("a clamp that rolls past UTC midnight re-derives the day — the log passes its OWN guard", () => {
    // the bug this test pins: inheriting the tail's day bucket when the
    // clamped instant crosses midnight writes an event whose day disagrees
    // with its own clock — a log that cannot reload, built by the INTAKE path
    const base = feed([["bs", "2026-12-15T23:59:59.999Z"]]);
    const r = intakeVisit(base, { lane: "cost", at: "2026-12-15T09:00:00.000Z", now: "2026-12-16T00:00:00.000Z" });
    expect(r.status).toBe("kept");
    const ev = r.log.events[1];
    expect(ev.at).toBe("2026-12-16T00:00:00.000Z");
    expect(ev.day).toBe("2026-12-16"); // NOT the tail's "2026-12-15"
    expect(isAnalyticsLog(r.log)).toBe(true);
    expect(analyticsRollup(r.log).days.map((d) => d.day)).toEqual(["2026-12-15", "2026-12-16"]);
  });

  it("the cap prunes the OLDEST and counts them: kept = cap, pruned = overflow, receipt balances", () => {
    let log = emptyAnalyticsLog();
    log = { ...log, events: Array.from({ length: MAX_EVENTS }, (_, i) => ({
      lane: "bs",
      at: new Date(Date.parse(iso("15")) + i).toISOString(),
      day: "2026-12-15",
    })), seen: MAX_EVENTS };
    expect(isAnalyticsLog(log)).toBe(true); // the fixture itself passes the guard
    const r = intakeVisit(log, { lane: "cost", at: iso("16"), now: iso("16") });
    expect(r.status).toBe("kept");
    expect(r.pruned).toBe(1);
    expect(r.log.events.length).toBe(MAX_EVENTS);
    expect(r.log.pruned).toBe(1);
    expect(r.log.seen).toBe(MAX_EVENTS + 1);
    expect(r.log.seen).toBe(r.log.events.length + r.log.pruned + r.log.refused);
    expect(r.log.events[0].at).toBe(new Date(Date.parse(iso("15")) + 1).toISOString()); // oldest gone
    expect(isAnalyticsLog(r.log)).toBe(true);
  });

  it("every fold balances: seen = kept + pruned + refused, across kept AND refused traffic", () => {
    let log = emptyAnalyticsLog();
    const script: unknown[] = [
      "bs", "bs", "cost", "ghostlane", "bs", 7, "cost", "cryptocourier", "iprompter",
    ];
    script.forEach((lane, i) => {
      log = intakeVisit(log, { lane: lane as string, at: iso(String(10 + (i % 9))), now: iso("19") }).log;
      expect(log.seen).toBe(log.events.length + log.pruned + log.refused);
    });
    expect(log.seen).toBe(script.length);
    expect(log.refused).toBe(3); // two unknown lanes + one non-string
    expect(log.events.length).toBe(6);
  });
});

/* ------------------------------------------------------------------ *
 * Rollup — the answer, computed IN CODE.
 * ------------------------------------------------------------------ */

describe("analyticsRollup — the answer in code", () => {
  it("an empty store answers ZERO — no invented traffic, top is null", () => {
    const roll = analyticsRollup(emptyAnalyticsLog());
    expect(roll.totals).toEqual({ seen: 0, kept: 0, pruned: 0, refused: 0, lanesVisited: 0 });
    expect(roll.lanes).toEqual([]);
    expect(roll.days).toEqual([]);
    expect(roll.top).toBeNull();
  });

  it("ranking is visits DESC → lane ASC — ties named, never decided by insertion luck", () => {
    const log = feed([
      ["bs", iso("15")], ["bs", iso("16")],
      ["cost", iso("15")], ["chat", iso("15")], ["entities", iso("16")],
    ]);
    const roll = analyticsRollup(log);
    expect(roll.lanes.map((l) => l.lane)).toEqual(["bs", "chat", "cost", "entities"]);
    expect(roll.top!.lane).toBe("bs");
    expect(roll.top!.visits).toBe(2);
  });

  it("the rank is insertion-luck proof: the same events in different append order roll up byte-identically", () => {
    // same clock for every fold — the events differ ONLY in array order, and
    // the ranked answer must not care which lane happened to be written first
    const at = iso("16");
    const a = feed([["chat", at], ["cost", at], ["bs", at], ["bs", at]]);
    const b = feed([["bs", at], ["chat", at], ["bs", at], ["cost", at]]);
    expect(a.events.length).toBe(4);
    expect(b.events.length).toBe(4);
    expect(JSON.stringify(analyticsRollup(a))).toBe(JSON.stringify(analyticsRollup(b)));
    const roll = analyticsRollup(a);
    expect(roll.lanes.map((l) => l.lane)).toEqual(["bs", "chat", "cost"]);
  });

  it("shares ride KEPT events only and sum to 1 — refusals never inflate a percentage", () => {
    let log = feed([["bs", iso("15")], ["bs", iso("16")], ["cost", iso("15")]]);
    for (const junk of ["ghost", "phantom"]) {
      log = intakeVisit(log, { lane: junk, at: iso("17"), now: iso("17") }).log;
    }
    const roll = analyticsRollup(log);
    expect(roll.totals.refused).toBe(2);
    expect(roll.lanes.reduce((s, l) => s + l.share, 0)).toBeCloseTo(1, 2);
    const bs = roll.lanes.find((l) => l.lane === "bs")!;
    expect(bs.share).toBeCloseTo(2 / 3, 3);
  });

  it("per-lane first/last ride the real event clock and days count DISTINCT buckets", () => {
    const log = feed([
      ["bs", iso("15")], ["bs", iso("15", "23:00:00.000")], ["bs", iso("17")],
    ]);
    const roll = analyticsRollup(log);
    const bs = roll.lanes[0];
    expect(bs.days).toBe(2);
    expect(bs.firstAt).toBe(iso("15"));
    expect(bs.lastAt).toBe(iso("17"));
  });

  it("the day series is ascending with distinct-lane counts — buckets derived, never sent", () => {
    const log = feed([
      ["bs", iso("15")], ["cost", iso("16")], ["bs", iso("16")], ["chat", iso("16")],
    ]);
    const roll = analyticsRollup(log);
    expect(roll.days).toEqual([
      { day: "2026-12-15", visits: 1, lanes: 1 },
      { day: "2026-12-16", visits: 3, lanes: 3 },
    ]);
  });

  it("rollup is deterministic: the same log replays byte-identically", () => {
    const log = feed([["bs", iso("15")], ["cost", iso("16")], ["bs", iso("16")]]);
    expect(JSON.stringify(analyticsRollup(log))).toBe(JSON.stringify(analyticsRollup(log)));
  });
});

/* ------------------------------------------------------------------ *
 * The guard — THE LOG NEVER TRUSTS A PAYLOAD.
 * ------------------------------------------------------------------ */

describe("isAnalyticsLog — liars refused", () => {
  const honest = () => feed([["bs", iso("15")], ["cost", iso("16")], ["bs", iso("17")]]);

  it("a log built by the real intake path passes its own guard", () => {
    expect(isAnalyticsLog(honest())).toBe(true);
  });

  it("a padded receipt (seen + 1) is refused", () => {
    const lie = honest(); lie.seen += 1;
    expect(isAnalyticsLog(lie)).toBe(false);
  });

  it("a smuggled day bucket (event day ≠ derived day) is refused", () => {
    const lie = honest(); lie.events[0] = { ...lie.events[0], day: "1999-01-01" };
    expect(isAnalyticsLog(lie)).toBe(false);
  });

  it("an unsorted event tail is refused — order is a fact, not a vibe", () => {
    const lie = honest();
    [lie.events[0], lie.events[2]] = [lie.events[2], lie.events[0]];
    expect(isAnalyticsLog(lie)).toBe(false);
  });

  it("an unknown lane smuggled into events is refused", () => {
    const lie = honest(); lie.events[1] = { ...lie.events[1], lane: "darklane" };
    expect(isAnalyticsLog(lie)).toBe(false);
  });

  it("count lies refuse: negative, fractional, and pruned-pretending-to-be-kept", () => {
    const neg = honest(); neg.refused = -1;
    expect(isAnalyticsLog(neg)).toBe(false);
    const frac = honest(); frac.seen = 3.5;
    expect(isAnalyticsLog(frac)).toBe(false);
    const swap = honest(); swap.seen = 3; swap.refused = 3; // kept can't also be refused
    expect(isAnalyticsLog(swap)).toBe(false);
  });

  it("shape junk refuses outright: null, array, wrong kind, wrong schema, unparseable at", () => {
    expect(isAnalyticsLog(null)).toBe(false);
    expect(isAnalyticsLog([])).toBe(false);
    expect(isAnalyticsLog("analytics")).toBe(false);
    const badKind = honest(); (badKind as { kind: string }).kind = "traffic";
    expect(isAnalyticsLog(badKind)).toBe(false);
    const badSchema = honest(); (badSchema as { schema: number }).schema = 2;
    expect(isAnalyticsLog(badSchema)).toBe(false);
    const badAt = honest(); badAt.events[0] = { ...badAt.events[0], at: "yesterday", day: "yester" };
    expect(isAnalyticsLog(badAt)).toBe(false);
  });

  it("an oversized event array (past the cap) refuses at the wall", () => {
    const lie = honest();
    lie.events = Array.from({ length: MAX_EVENTS + 1 }, () => ({ lane: "bs", at: iso("15"), day: "2026-12-15" }));
    expect(isAnalyticsLog(lie)).toBe(false);
  });
});

/* ------------------------------------------------------------------ *
 * The 12-19 bug bash — the clock is an INSTANT, not a string shape.
 * The wall caught it: a caller-shaped offset timestamp like
 * "2026-12-22T01:00:00+05:30" IS 2026-12-21T19:30Z; deriving the day
 * by slicing the raw text booked the visit into "2026-12-22", a UTC
 * day the click never landed in, and the self-consistent string sailed
 * through the old guard. Intake now CANONICALIZES before deriving,
 * and the guard refuses any non-canonical clock at read.
 * ------------------------------------------------------------------ */

describe("clock canonicalization — the day is a fact of the instant (12-19 bash)", () => {
  it("an offset instant is stored as its true UTC instant, bucketed into the UTC day it lands in", () => {
    const r = intakeVisit(emptyAnalyticsLog(), {
      lane: "bs",
      at: "2026-12-22T01:00:00+05:30",
      now: "2026-12-22T04:00:00.000Z",
    });
    expect(r.status).toBe("kept");
    expect(r.log.events[0]).toEqual({ lane: "bs", at: "2026-12-21T19:30:00.000Z", day: "2026-12-21" });
    expect(r.day).toBe("2026-12-21");
    expect(analyticsRollup(r.log).days).toEqual([{ day: "2026-12-21", visits: 1, lanes: 1 }]);
  });

  it("a date-only submit normalizes to UTC midnight of its real day", () => {
    const r = intakeVisit(emptyAnalyticsLog(), { lane: "cost", at: "2026-12-17", now: iso("18") });
    expect(r.status).toBe("kept");
    expect(r.log.events[0]).toEqual({ lane: "cost", at: "2026-12-17T00:00:00.000Z", day: "2026-12-17" });
  });

  it("canonical submits round-trip byte-identical — normalization rewrites nothing already honest", () => {
    const r = intakeVisit(emptyAnalyticsLog(), { lane: "bs", at: iso("15"), now: iso("15") });
    expect(r.log.events[0].at).toBe(iso("15"));
  });

  it("the skew wall reads the instant, not the string", () => {
    // "20:00+05:30" reads like a LATER time than the naive clock, but the
    // instant is 14:30Z — PAST now (15:00Z). Kept, and bucketed by the instant.
    const past = intakeVisit(emptyAnalyticsLog(), {
      lane: "bs", at: "2026-12-21T20:00:00+05:30", now: "2026-12-21T15:00:00.000Z",
    });
    expect(past.status).toBe("kept");
    expect(past.log.events[0].day).toBe("2026-12-21"); // 14:30Z, same day
    // Mirror trap: "09:00-05:00" reads EARLIER by text but is 14:00Z — PAST,
    // while "14:00-05:00" is 19:00Z, a full four hours past now + 5min skew.
    const kept = intakeVisit(emptyAnalyticsLog(), {
      lane: "bs", at: "2026-12-21T09:00:00-05:00", now: "2026-12-21T15:00:00.000Z",
    });
    expect(kept.status).toBe("kept"); // 14:00Z ≤ 15:00Z — a past-looking string that IS past
    const future = intakeVisit(emptyAnalyticsLog(), {
      lane: "bs", at: "2026-12-21T14:00:00-05:00", now: "2026-12-21T15:00:00.000Z",
    });
    expect(future.status).toBe("refused-clock"); // 19:00Z > 15:05Z — refused by INSTANT
    expect(future.log.refused).toBe(1);
  });

  it("an out-of-order offset fold clamps off the CANONICAL tail, never off raw text", () => {
    let log = feed([["chat", "2026-12-16T00:00:00.000Z"]]);
    const r = intakeVisit(log, {
      lane: "bs", at: "2026-12-16T02:00:00+05:30", // 12-15T20:30Z — BEFORE the tail
      now: "2026-12-16T12:00:00.000Z",
    });
    expect(r.status).toBe("kept");
    expect(r.log.events[1]).toEqual({ lane: "bs", at: "2026-12-16T00:00:00.001Z", day: "2026-12-16" });
    expect(isAnalyticsLog(r.log)).toBe(true);
  });

  it("the guard refuses a smuggled non-canonical clock even when day matches the raw text", () => {
    let log = feed([["bs", iso("15")], ["cost", iso("16")]]);
    const liar = JSON.parse(JSON.stringify(log)) as AnalyticsLog;
    liar.events[1] = { lane: "cost", at: "2026-12-16T02:00:00+07:00", day: "2026-12-16" };
    expect(isAnalyticsLog(liar)).toBe(false); // old guard: ACCEPTED (day sliced the raw string)
    const dateOnly = JSON.parse(JSON.stringify(log)) as AnalyticsLog;
    dateOnly.events[0] = { lane: "bs", at: "2026-12-15", day: "2026-12-15" };
    expect(isAnalyticsLog(dateOnly)).toBe(false);
  });

  it("a store written through the wall reloads byte-identical after normalization", () => {
    const db = tmpDb();
    recordVisit(db, "bs", { at: "2026-12-22T01:00:00+05:30", now: "2026-12-22T04:00:00.000Z" });
    const { log, restored } = readAnalyticsLog(db);
    expect(restored).not.toBeNull();
    expect(log.events[0].at).toBe("2026-12-21T19:30:00.000Z");
    expect(log.events[0].day).toBe("2026-12-21");
    closeResultsDb(db);
  });
});

/* ------------------------------------------------------------------ *
 * Summary column — recomputed, never accepted.
 * ------------------------------------------------------------------ */

describe("analyticsRunSummary", () => {
  it("rides the recomputation: compared = seen, errors = refused", () => {
    let log = feed([["bs", iso("15")], ["cost", iso("16")]]);
    log = intakeVisit(log, { lane: "ghost", at: iso("17"), now: iso("17") }).log;
    expect(analyticsRunSummary(log)).toEqual({ compared: 3, errors: 1 });
  });

  it("a liar summarizes to zeros — the store gets nothing to ride", () => {
    const lie = feed([["bs", iso("15")]]); lie.seen += 1;
    expect(analyticsRunSummary(lie)).toEqual({ compared: 0, errors: 0 });
    expect(analyticsRunSummary({ kind: "analytics" })).toEqual({ compared: 0, errors: 0 });
  });
});

/* ------------------------------------------------------------------ *
 * D8 export — one primitive, stable columns.
 * ------------------------------------------------------------------ */

describe("analyticsExportRows", () => {
  it("one row per ranked lane with stable columns, shares and totals riding every row", () => {
    const log = feed([["bs", iso("15")], ["bs", iso("16")], ["cost", iso("15")]]);
    const roll = analyticsRollup(log);
    const rows = analyticsExportRows(roll);
    expect(rows.map((r) => r.lane)).toEqual(["bs", "cost"]);
    expect(Object.keys(rows[0])).toEqual([
      "lane", "visits", "share", "first_at", "last_at", "days", "seen", "pruned", "refused",
    ]);
    expect(rows[0].visits).toBe(2);
    expect(rows[0].share).toBeCloseTo(2 / 3, 3);
    expect(rows.every((r) => r.seen === 3)).toBe(true);
  });

  it("an empty rollup still exports a balanced TOTAL row — never a header-only ghost of traffic", () => {
    const rows = analyticsExportRows(analyticsRollup(emptyAnalyticsLog()));
    expect(rows.length).toBe(1);
    expect(rows[0].lane).toBe("TOTAL");
    expect(rows[0].visits).toBe(0);
    expect(rows[0].first_at).toBe("");
  });

  it("rides the D8 pipeline: CSV header order + JSON round-trip", () => {
    const rows = analyticsExportRows(analyticsRollup(feed([["bs", iso("15")]])));
    const csv = toCSV(rows);
    expect(csv.split(/\r?\n/)[0]).toBe("lane,visits,share,first_at,last_at,days,seen,pruned,refused");
    expect(JSON.parse(toJSON(rows))).toEqual(rows);
  });
});

/* ------------------------------------------------------------------ *
 * The store — persistence behind the never-trusts-a-payload guard.
 * ------------------------------------------------------------------ */

describe("analytics-store — the log survives the restart, liars never enter", () => {
  it("readAnalyticsLog on a virgin store answers a fresh empty log, restored = null", () => {
    const db = tmpDb();
    const { log, restored } = readAnalyticsLog(db);
    expect(log).toEqual(emptyAnalyticsLog());
    expect(restored).toBeNull();
    closeResultsDb(db);
  });

  it("recordVisit → readAnalyticsLog round-trips the newest log, runId wears the lane slug", () => {
    const db = tmpDb();
    const r1 = recordVisit(db, "bs", { now: iso("15") });
    recordVisit(db, "cost", { now: iso("16") });
    const { log, restored } = readAnalyticsLog(db);
    expect(r1.status).toBe("kept");
    expect(log.events.map((e) => e.lane)).toEqual(["bs", "cost"]);
    expect(restored!.runId.startsWith(`${ANALYTICS_STORE_LANE}-`)).toBe(true);
    closeResultsDb(db);
  });

  it("refusals PERSIST too — a junk flood rides the stored receipt, it never vanishes", () => {
    const db = tmpDb();
    recordVisit(db, "bs", { now: iso("15") });
    recordVisit(db, "darklane", { now: iso("16") });
    recordVisit(db, "phantom", { now: iso("16") });
    const { log } = readAnalyticsLog(db);
    expect(log.seen).toBe(3);
    expect(log.refused).toBe(2);
    expect(log.events.length).toBe(1);
    expect(log.seen).toBe(log.events.length + log.pruned + log.refused);
    closeResultsDb(db);
  });

  it("a hand-written liar is refused AT WRITE — the guard fires before a byte lands", () => {
    const db = tmpDb();
    const lie = feed([["bs", iso("15")]]); lie.seen += 1;
    expect(() => saveBatchRun(db, {
      lane: ANALYTICS_STORE_LANE, payload: lie, guard: isAnalyticsLog,
      summarize: analyticsRunSummary, limit: null,
    })).toThrow(/shape guard/);
    expect(countRuns(db, ANALYTICS_STORE_LANE, isAnalyticsLog)).toEqual({ total: 0, readable: 0 });
    closeResultsDb(db);
  });

  it("a corrupt tail row is walked PAST AND COUNTED — the newest VALID log still answers", () => {
    const db = tmpDb();
    recordVisit(db, "bs", { now: iso("15") });
    db.prepare(`INSERT INTO batch_runs (run_id, lane, saved_at, batch_limit, compared, errors, payload)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
      "garbage-1", ANALYTICS_STORE_LANE, new Date().toISOString(), null, 9, 9, "{not json",
    );
    const counts = countRuns(db, ANALYTICS_STORE_LANE, isAnalyticsLog);
    expect(counts).toEqual({ total: 2, readable: 1 });
    const { log, restored } = readAnalyticsLog(db);
    expect(restored!.runId.startsWith(`${ANALYTICS_STORE_LANE}-`)).toBe(true);
    expect(log.events.length).toBe(1);
    closeResultsDb(db);
  });

  it("loadLatestRun refuses to restore a tampered payload rather than trusting it", () => {
    const db = tmpDb();
    recordVisit(db, "bs", { now: iso("15") });
    // rewrite the stored payload under the guard's nose: pad the receipt in place
    const row = db.prepare(`SELECT payload FROM batch_runs WHERE lane = ?`)
      .get(ANALYTICS_STORE_LANE) as { payload: string };
    const tampered = JSON.parse(row.payload); tampered.seen += 1;
    db.prepare(`UPDATE batch_runs SET payload = ? WHERE lane = ?`)
      .run(JSON.stringify(tampered), ANALYTICS_STORE_LANE);
    expect(loadLatestRun(db, ANALYTICS_STORE_LANE, isAnalyticsLog)).toBeNull();
    const { log, restored } = readAnalyticsLog(db);
    expect(restored).toBeNull();
    expect(log).toEqual(emptyAnalyticsLog()); // honest zero, never a restored lie
    closeResultsDb(db);
  });
});

/* ------------------------------------------------------------------ *
 * Footprint law — pinned at the SOURCE, because the promise IS the
 * payload: anonymous lane clicks, nothing else, server clock only.
 * ------------------------------------------------------------------ */

describe("footprint law — the beacon's payload is ONLY a lane slug", () => {
  const tracker = () => readFileSync("components/VisitTracker.tsx", "utf8");
  const route = () => readFileSync("app/api/analytics/route.ts", "utf8");

  it("VisitTracker sends { lane } and NOTHING that identifies a person", () => {
    const s = tracker();
    expect(s).toContain("JSON.stringify({ lane })");
    for (const forbidden of ["document.cookie", "localStorage", "sessionStorage",
      "navigator.userAgent", "navigator.hardwareConcurrency", "screen.", "window.location.href, ",
    ]) {
      expect(s, `the beacon must never read ${forbidden}`).not.toContain(forbidden);
    }
    expect(s, "rendering nothing keeps it wiring, not UI").toContain("return null;");
  });

  it("the tracker is a fire-and-forget listener that cannot break navigation", () => {
    const s = tracker();
    expect(s).toContain("keepalive: true");
    expect(s).toMatch(/\.catch\(\(\) => \{\}\)/); // a dead beacon wall never throws into the click path
    expect(s).toContain('addEventListener("click"');
    expect(s).toContain('removeEventListener("click"'); // the effect cleans up
  });

  it("the route accepts ONLY { lane } — the clock is the server's by schema, not by manners", () => {
    const s = route();
    expect(s).toMatch(/z\.object\(\{\s*lane:/);
    expect(s, "no client-supplied timestamp can reach the intake").not.toMatch(/body\s*:\s*z\.object\(\{[^}]*\bat\b/);
    expect(s).not.toMatch(/parsed\.data\.at/);
    expect(s, "a refused lane still rides the receipt").toContain("counted: true");
  });

  it("the /analytics page states the privacy claim it honors", () => {
    const s = readFileSync("app/analytics/page.tsx", "utf8");
    expect(s).toContain("no user ids, no cookies, no third parties");
    expect(s).toContain("never fabricates traffic");
  });
});

/* ------------------------------------------------------------------ *
 * The Level-21 wiring — card, nav, landing, gallery all say 21.
 * ------------------------------------------------------------------ */

describe("Level-21 wiring", () => {
  it("the home card rides /analytics with its honest footprint blurb", () => {
    const s = readFileSync("app/page.tsx", "utf8");
    expect(s).toContain('href: "/analytics"');
    expect(s).toContain("Level 21");
    expect(s).toContain("C-1218");
  });

  it("the landing door carries the analytics lane (lib/landing.ts and nav stay ONE list)", () => {
    const s = readFileSync("lib/landing.ts", "utf8");
    expect(s).toContain('{ href: "analytics", title: "Usage analytics"');
  });

  it("no doc claims a 12-20 LANDING for the analytics slice (12-20 went dark — the row shipped 12-21)", () => {
    // A screenshot date is a capture fact (12-20 is true — the shot was taken then);
    // a SHIP date is a claim about GitHub, and GitHub saw nothing on 12-20.
    const flat = (s: string) => s.replace(/\s+/g, " ");
    const readme = flat(readFileSync("README.md", "utf8"));
    const demo = flat(readFileSync("docs/DEMO-WALKTHROUGH.md", "utf8"));
    expect(readme, "README names the real ship date next to the capture date").toContain(
      "`/analytics` shot 2026-12-20 with its slice SHIPPED 2026-12-21",
    );
    expect(demo, "the walkthrough names the real ship date").toContain(
      "Freshness note (C-1218, shipped 12-21)",
    );
    // the banned shape: a ship claim dated to the dark day
    for (const [name, s] of [["README.md", readme], ["DEMO-WALKTHROUGH", demo]] as const) {
      expect(s, `${name} must not date the analytics LANDING to 12-20`).not.toMatch(
        /analytics[^\n]{0,40}\b(added|landed|shipped)\b[^\n]{0,12}(2026-)?12-20\b(?!-)/i,
      );
    }
  });
});
