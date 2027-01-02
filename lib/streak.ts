/**
 * C-0102 (01-02 row): THE STREAK LEDGER — day 61, made standing.
 *
 * The counter that 2026 kept in prose — "day 59", "day 60, 47 lit / 12
 * dark", twelve dark days named across two run notes — is arithmetic
 * that the train re-does every single day. Prose sections were struck
 * one per row (docs/ROADMAP-2027.md's day-59, docs/COMMIT-TRAIN-
 * JANUARY.md's day-60); a new paragraph each morning is how numbers
 * drift into memory. This module is the same arithmetic decided IN
 * CODE, so every run RE-DERIVES instead of remembering:
 *
 *  - DAY NUMBERS: 2026-11-03 = day 1 (the arming run after the 11-02
 *    break), 12-31 = day 59, 2027-01-01 = day 60, …, 01-31 = day 90.
 *    Pure UTC calendar math over REAL ISO days — 2026-02-30 and a
 *    pre-train date are refused outright, never silently floored.
 *  - THE FIXED-WINDOW FACT: over 11-03 → 12-31 the remote saw 47 lit
 *    days and 12 dark ones, named. That window is CLOSED — no January
 *    push can relight 11-24, and a ledger whose fixed census disagrees
 *    with the twelve is a fiction the guard refuses BY CONSTRUCTION.
 *  - 2027, RE-DERIVED DAILY: the open census walks `git log
 *    origin/main`'s dates (the caller reads git; this file is pure)
 *    from 01-01 to yesterday. A day goes dark here ONLY if the remote
 *    never saw it — which is exactly when the run notes, the retro,
 *    and Carlos' rule all say the suite should go red.
 *  - PENDING, NOT LIT: "today" belongs to origin/main, not to this
 *    module. The asOf day is never counted lit (or dark) — lighting
 *    is what `git ls-remote origin main` proves after the push, which
 *    is why every day-61 claim in the docs rides "by this push".
 *  - THE STREAK: streakThrough is the unbroken run of lit CLOSED days
 *    ending yesterday, counted backward through git's own calendar.
 *
 * The never-trusts-a-payload law rides as always: isStreakLedger
 * recomputes the day number, the lit/dark partitions, both censuses,
 * and the streak from the ledger's own parts — a relit dark day, an
 * invented lit day, a tampered count, an unsorted or doubled list, or
 * a nudged streak cannot pass.
 */

/* ------------------------------------------------------------------ *
 * Registry + pinned constants (the suite pins these as contract).
 * ------------------------------------------------------------------ */

/** Day 1 of the train's calendar window — the 11-03 arming run. */
export const TRAIN_DAY_ONE = "2026-11-03";

/** The CLOSED 2026 window: 59 calendar days, a fixed-window fact. */
export const FIXED_2026 = { from: "2026-11-03", to: "2026-12-31" } as const;

/** The twelve days the remote never saw in 2026 — named, never relit.
 *  November's five, December's seven; re-derived at C-1230/C-1231/
 *  C-0101 and standing here so no future prose can quietly amend them. */
export const DARK_2026: readonly string[] = [
  "2026-11-04",
  "2026-11-05",
  "2026-11-07",
  "2026-11-24",
  "2026-11-27",
  "2026-12-07",
  "2026-12-09",
  "2026-12-11",
  "2026-12-16",
  "2026-12-20",
  "2026-12-22",
  "2026-12-23",
];

/** 2026's census over the fixed window — 59 days, 47 lit / 12 dark. */
export const FIXED_2026_CENSUS = { days: 59, lit: 47, dark: 12 } as const;

/* ------------------------------------------------------------------ *
 * Ledger shapes (decided in code from the remote's own dates).
 * ------------------------------------------------------------------ */

export type Census = {
  /** closed calendar range this census partitions, ISO, inclusive */
  from: string;
  through: string;
  lit: string[];
  dark: string[];
  litCount: number;
  darkCount: number;
};

export type StreakLedger = {
  /** the run's PT calendar day — PENDING here, never lit by this module */
  asOf: string;
  /** dayNumberFrom(asOf): 2027-01-02 = 61 */
  day: number;
  /** lit / dark over every CLOSED train day [day 1 .. asOf − 1] */
  lit: string[];
  dark: string[];
  /** the closed 2026 fact (truncated while 2026 was still open) */
  fixed2026: Census;
  /** 2027's open ledger — closed days only; pending names asOf if in 2027 */
  year2027: Census & { pending: string | null };
  /** consecutive lit CLOSED days ending at asOf − 1 */
  streakThrough: number;
};

/* ------------------------------------------------------------------ *
 * Calendar primitives — the real calendar or nothing.
 * ------------------------------------------------------------------ */

const MS_DAY = 86_400_000;
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

/** YYYY-MM-DD only, and only days the real calendar has (Feb 30 dies). */
export function isRealIsoDate(s: string): boolean {
  if (!ISO_RE.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) === s;
}

/** Shift an ISO day by n calendar days (UTC math, no local-clock drift). */
export function shiftDay(iso: string, n: number): string {
  if (!isRealIsoDate(iso)) throw new RangeError(`not a real calendar day: ${iso}`);
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) + n * MS_DAY).toISOString().slice(0, 10);
}

/** 11-03 = day 1. Malformed or pre-train dates throw, never floor. */
export function dayNumberFrom(iso: string): number {
  if (!isRealIsoDate(iso)) throw new RangeError(`not a real calendar day: ${iso}`);
  if (iso < TRAIN_DAY_ONE) throw new RangeError(`${iso} precedes day 1 (${TRAIN_DAY_ONE})`);
  const [y, m, d] = iso.split("-").map(Number);
  return Math.floor((Date.UTC(y, m - 1, d) - Date.UTC(2026, 10, 3)) / MS_DAY) + 1;
}

/** Every ISO day from..to inclusive; [] for malformed or inverted input. */
export function calendarDays(from: string, to: string): string[] {
  if (!isRealIsoDate(from) || !isRealIsoDate(to) || from > to) return [];
  const out: string[] = [];
  for (let d = from; ; d = shiftDay(d, 1)) {
    out.push(d);
    if (d === to) break;
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Decide in code.
 * ------------------------------------------------------------------ */

function partition(days: string[], seen: Set<string>): { lit: string[]; dark: string[] } {
  const lit: string[] = [];
  const dark: string[] = [];
  for (const d of days) (seen.has(d) ? lit : dark).push(d);
  return { lit, dark };
}

function census(from: string, through: string, seen: Set<string>): Census {
  const days = calendarDays(from, through);
  const { lit, dark } = partition(days, seen);
  return { from, through, lit, dark, litCount: lit.length, darkCount: dark.length };
}

/**
 * The daily re-derivation. `commitDates` are the REMOTE's log dates
 * (git log origin/main --date=short --pretty=%ad), asOf the run's PT
 * day. Dates that are malformed, pre-train, or not yet closed (>= asOf)
 * never light anything — the pending day belongs to origin/main's
 * tomorrow, never to this run's hope.
 */
export function deriveStreakLedger(commitDates: readonly string[], asOf: string): StreakLedger {
  if (!isRealIsoDate(asOf)) throw new RangeError(`asOf is not a real calendar day: ${asOf}`);
  if (asOf < TRAIN_DAY_ONE) throw new RangeError(`asOf ${asOf} precedes day 1 (${TRAIN_DAY_ONE})`);
  const closedEnd = shiftDay(asOf, -1);
  const seen = new Set(
    commitDates.filter((d) => isRealIsoDate(d) && d >= TRAIN_DAY_ONE && d <= closedEnd),
  );

  const whole = census(TRAIN_DAY_ONE, closedEnd, seen);

  // the fixed 2026 window, truncated to closed days while 2026 is open;
  // before its first closed day it is the empty census (never a fake range)
  const fixedThrough = FIXED_2026.to < closedEnd ? FIXED_2026.to : closedEnd;
  const fixed2026 =
    fixedThrough >= FIXED_2026.from
      ? census(FIXED_2026.from, fixedThrough, seen)
      : { from: FIXED_2026.from, through: FIXED_2026.from, lit: [], dark: [], litCount: 0, darkCount: 0 };

  const yFrom = "2027-01-01";
  const yThrough = closedEnd < yFrom ? null : closedEnd > "2027-12-31" ? "2027-12-31" : closedEnd;
  const year2027: StreakLedger["year2027"] =
    yThrough !== null
      ? { ...census(yFrom, yThrough, seen), pending: asOf }
      : { from: yFrom, through: yFrom, lit: [], dark: [], litCount: 0, darkCount: 0, pending: null };

  let streakThrough = 0;
  for (let d = closedEnd; d >= TRAIN_DAY_ONE && seen.has(d); d = shiftDay(d, -1)) streakThrough += 1;

  return {
    asOf,
    day: dayNumberFrom(asOf),
    lit: whole.lit,
    dark: whole.dark,
    fixed2026,
    year2027,
    streakThrough,
  };
}

/* ------------------------------------------------------------------ *
 * The guard — the ledger never trusts its own bytes.
 * ------------------------------------------------------------------ */

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isDayList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((d) => isRealIsoDate(d));

/** sorted, unique */
const isAscending = (days: string[]): boolean =>
  days.every((d, i) => i === 0 || d > days[i - 1]);

function censusHolds(c: unknown, from: string, through: string, lit: Set<string>): boolean {
  if (!isObj(c)) return false;
  const cc = c as Census;
  if (cc.from !== from || cc.through !== through) return false;
  if (!isDayList(cc.lit) || !isDayList(cc.dark)) return false;
  if (!isAscending(cc.lit) || !isAscending(cc.dark)) return false;
  const days = calendarDays(from, through);
  const merged = [...cc.lit, ...cc.dark].sort();
  if (merged.length !== days.length) return false;
  for (let i = 0; i < days.length; i++) if (merged[i] !== days[i]) return false;
  if (cc.lit.some((d) => !lit.has(d))) return false; // a census cannot light what the train never saw
  return cc.litCount === cc.lit.length && cc.darkCount === cc.dark.length;
}

/**
 * Recompute the WHOLE ledger from its own parts: the day number, both
 * partitions against the real calendar, the census subsets, the twelve
 * fixed-window facts (once that window is closed), the pending rule,
 * and the streak fold. A ledger that disagrees with its own days is a
 * relit dark day, an invented lit day, or a tampered count — refused.
 */
export function isStreakLedger(v: unknown): v is StreakLedger {
  if (!isObj(v)) return false;
  const r = v as unknown as StreakLedger;
  if (!isRealIsoDate(r.asOf) || r.asOf < TRAIN_DAY_ONE) return false;
  if (r.day !== dayNumberFrom(r.asOf)) return false;
  if (!isDayList(r.lit) || !isDayList(r.dark)) return false;
  if (!isAscending(r.lit) || !isAscending(r.dark)) return false;

  // the whole-train partition: exactly the closed days, disjoint, sorted
  const closedEnd = shiftDay(r.asOf, -1);
  const days = calendarDays(TRAIN_DAY_ONE, closedEnd);
  const merged = [...r.lit, ...r.dark].sort();
  if (merged.length !== days.length) return false;
  for (let i = 0; i < days.length; i++) if (merged[i] !== days[i]) return false;
  const lit = new Set(r.lit);
  if (lit.size !== r.lit.length) return false;
  if (new Set(r.dark).size !== r.dark.length) return false;

  // the fixed 2026 window: closed part of the same partition…
  const fixedThrough = FIXED_2026.to < closedEnd ? FIXED_2026.to : closedEnd;
  if (fixedThrough >= FIXED_2026.from) {
    if (!censusHolds(r.fixed2026, FIXED_2026.from, fixedThrough, lit)) return false;
  } else {
    // day-1 asOf: the window has no closed day yet — the empty census or nothing
    if (!isObj(r.fixed2026)) return false;
    const f = r.fixed2026;
    if (f.from !== FIXED_2026.from || f.through !== FIXED_2026.from) return false;
    if (f.lit.length || f.dark.length || f.litCount || f.darkCount) return false;
  }
  // …and once 2026 closed, the twelve are a FIXED-WINDOW FACT: named or refused
  if (closedEnd >= FIXED_2026.to) {
    if (r.fixed2026.litCount !== FIXED_2026_CENSUS.lit) return false;
    if (r.fixed2026.darkCount !== FIXED_2026_CENSUS.dark) return false;
    if ([...r.fixed2026.dark].join() !== [...DARK_2026].join()) return false;
  }

  // 2027's open ledger, pending included
  const yFrom = "2027-01-01";
  const yThrough = closedEnd < yFrom ? null : (closedEnd > "2027-12-31" ? "2027-12-31" : closedEnd);
  if (!isObj(r.year2027)) return false;
  const y = r.year2027;
  if (y.pending === null) {
    if (yThrough !== null) return false;
    if (y.lit.length || y.dark.length) return false;
  } else {
    if (y.pending !== r.asOf) return false;
    if (yThrough === null) return false;
    if (!censusHolds(y, yFrom, yThrough, lit)) return false;
  }

  // the streak fold: consecutive lit closed days ending yesterday
  let streakThrough = 0;
  for (let d = closedEnd; d >= TRAIN_DAY_ONE && lit.has(d); d = shiftDay(d, -1)) streakThrough += 1;
  return r.streakThrough === streakThrough;
}

/**
 * Cross-check for callers that HAVE git's dates (the suite, the run):
 * the ledger must agree with the remote's log day-for-day, asOf for
 * asOf. The pure guard cannot read git; this keeps it honest where git
 * IS read — the same shape as uptime.ts's visibleDaysMatchLog.
 */
export function streakLedgerMatchesLog(r: StreakLedger, commitDates: readonly string[]): boolean {
  if (!isStreakLedger(r)) return false;
  return JSON.stringify(r) === JSON.stringify(deriveStreakLedger(commitDates, r.asOf));
}
