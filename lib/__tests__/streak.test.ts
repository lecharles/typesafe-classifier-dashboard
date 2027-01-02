import { describe, it, expect } from "vitest";
// @vitest-environment node
import { readFileSync, existsSync } from "node:fs";
import { execSync } from "node:child_process";
import {
  TRAIN_DAY_ONE,
  FIXED_2026,
  DARK_2026,
  FIXED_2026_CENSUS,
  isRealIsoDate,
  shiftDay,
  dayNumberFrom,
  calendarDays,
  deriveStreakLedger,
  isStreakLedger,
  streakLedgerMatchesLog,
  type StreakLedger,
} from "@/lib/streak";

/* ------------------------------------------------------------------ *
 * C-0102 — Light: streak ledger, day 61 (the 01-02 row).
 *
 * The row demands the daily counter be RE-DERIVED, not remembered:
 * 2027's lit/dark walks `git log origin/main` every run, and the 2026
 * twelve stay a fixed-window FACT no future push can amend. So this
 * suite (1) proves the arithmetic against the real calendar, (2) drives
 * deriveStreakLedger over synthetic windows (pending day never lights,
 * duplicates fold, dark days named, streak folds backward), (3) refuses
 * liar ledgers BY NAME at the guard (relit dark days, invented lit
 * days, tampered counts, shuffled lists, nudged streaks, and the one
 * fiction a January push could tell about 2026), and (4) re-derives the
 * LIVE ledger from origin/main at test time — day 61 arithmetic, the
 * 47/12 fixed census, the twelve exact, 2027 dark-free through every
 * CLOSED day — and diffs the printed digits of docs/STREAK-2027.md
 * against it. The C-1220 verb-window ban rides the page, the README
 * must index it (C-1224), and nothing is lit retroactively.
 * ------------------------------------------------------------------ */

const DOC = "docs/STREAK-2027.md";
const LEDGER_PATH = "docs/COMMIT-TRAIN-C.md";

const read = (p: string): string => {
  expect(existsSync(p), `${p} must exist`).toBe(true);
  return readFileSync(p, "utf8");
};

/* ---- the remote's own calendar, read fresh at test time ----------- */
const commitDates = [...new Set(
  execSync("git log origin/main --date=short --pretty=%ad", { encoding: "utf8" })
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean),
)];

// PT calendar day — the train dates in Pacific; the machine clock is PT,
// and a UTC early morning still belongs to the same PT day (house law).
const todayPT = (() => {
  const now = new Date();
  const pt = new Date(now.getTime() - 8 * 3_600_000); // PST = UTC-8 in January
  return pt.toISOString().slice(0, 10);
})();

/* ---- a full synthetic 2026 with the twelve dark, plus 01-01 ------- */
const synth2026Dates = (): string[] => {
  const out: string[] = [];
  for (let d = TRAIN_DAY_ONE; d <= "2026-12-31"; d = shiftDay(d, 1)) {
    if (!DARK_2026.includes(d)) out.push(d);
  }
  return out;
};

describe("day arithmetic — the real calendar, or nothing", () => {
  it("11-03 = day 1 through 01-31 = day 90, the pinned stations", () => {
    expect(dayNumberFrom("2026-11-03")).toBe(1);
    expect(dayNumberFrom("2026-11-04")).toBe(2);
    expect(dayNumberFrom("2026-12-01")).toBe(29);
    expect(dayNumberFrom(FIXED_2026.to)).toBe(59);
    expect(dayNumberFrom("2027-01-01")).toBe(60);
    expect(dayNumberFrom("2027-01-02")).toBe(61);
    expect(dayNumberFrom("2027-01-31")).toBe(90);
  });

  it("malformed and pre-train dates throw — never floor to a day", () => {
    for (const bad of ["2027-1-2", "2027-02-30", "2026-02-29", "2026-11-31", "yesterday", ""]) {
      expect(() => dayNumberFrom(bad), bad).toThrow(RangeError);
    }
    expect(() => dayNumberFrom("2026-11-02")).toThrow(RangeError); // the pre-train seed
  });

  it("isRealIsoDate is the calendar wall: 2028-02-29 lives, 2026-02-29 does not", () => {
    expect(isRealIsoDate("2028-02-29")).toBe(true);
    expect(isRealIsoDate("2026-02-29")).toBe(false);
    expect(isRealIsoDate("2026-12-32")).toBe(false);
    expect(isRealIsoDate("2026-12-31")).toBe(true);
  });

  it("shiftDay crosses months, years and leap days exactly", () => {
    expect(shiftDay("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDay("2027-01-01", -1)).toBe("2026-12-31");
    expect(shiftDay("2028-02-28", 1)).toBe("2028-02-29");
    expect(shiftDay("2026-02-28", 1)).toBe("2026-03-01");
  });

  it("calendarDays: 59 in the fixed window, 61 to today, leap-safe, empty on lies", () => {
    expect(calendarDays(TRAIN_DAY_ONE, FIXED_2026.to).length).toBe(FIXED_2026_CENSUS.days);
    expect(calendarDays(TRAIN_DAY_ONE, "2027-01-02").length).toBe(61);
    expect(calendarDays("2028-02-28", "2028-03-01")).toEqual(["2028-02-28", "2028-02-29", "2028-03-01"]);
    expect(calendarDays("2027-01-02", "2027-01-01")).toEqual([]);
    expect(calendarDays("junk", "2027-01-02")).toEqual([]);
  });
});

describe("deriveStreakLedger — the daily walk, decided in code", () => {
  it("all-lit window: nothing dark, streak spans the closed days, asOf stays pending", () => {
    const l = deriveStreakLedger(["2026-11-03", "2026-11-04", "2026-11-05"], "2026-11-06");
    expect(l.day).toBe(4);
    expect(l.dark).toEqual([]);
    expect(l.lit).toEqual(["2026-11-03", "2026-11-04", "2026-11-05"]);
    expect(l.streakThrough).toBe(3);
    expect(l.year2027.pending).toBeNull();
  });

  it("a skipped day goes DARK by name and breaks the fold", () => {
    const l = deriveStreakLedger(["2026-11-03", "2026-11-05"], "2026-11-06");
    expect(l.dark).toEqual(["2026-11-04"]);
    expect(l.streakThrough).toBe(1); // 11-05 lit, 11-04 dark — the run stops there
  });

  it("the pending day belongs to origin/main's tomorrow: asOf never lights, not even in its own dates", () => {
    const l = deriveStreakLedger(["2026-11-03", "2026-11-04", "2026-11-05"], "2026-11-05");
    expect(l.lit).toEqual(["2026-11-03", "2026-11-04"]);
    expect([...l.lit, ...l.dark]).not.toContain("2026-11-05");
  });

  it("junk in the raw log folds out: duplicates merge, pre-train seeds and future dates are ignored", () => {
    const dates = [
      "2026-11-03", "2026-11-03", // two commits, one lit day (the January pairs are real)
      "2026-11-02", // the pre-train seed day — can light nothing
      "not-a-date",
      "2027-06-01", // a date past asOf — a day not yet happened
    ];
    const l = deriveStreakLedger(dates, "2026-11-06");
    expect(l.lit).toEqual(["2026-11-03"]);
    expect(l.dark).toEqual(["2026-11-04", "2026-11-05"]);
  });

  it("the fixed-window view: with 2026 whole and 01-01 lit, the census is 47/12 and the twelve are exact", () => {
    const l = deriveStreakLedger([...synth2026Dates(), "2027-01-01", "2027-01-01"], "2027-01-02");
    expect(l.day).toBe(61);
    expect(l.fixed2026.litCount).toBe(47);
    expect(l.fixed2026.darkCount).toBe(12);
    expect(l.fixed2026.dark).toEqual([...DARK_2026]);
    expect(l.year2027.lit).toEqual(["2027-01-01"]);
    expect(l.year2027.dark).toEqual([]);
    expect(l.year2027.pending).toBe("2027-01-02");
    expect(l.streakThrough).toBe(9); // 12-23 dark; 12-24 → 01-01 is nine
  });

  it("a 2027 dark day is NAMED in the open ledger, not curated away", () => {
    const l = deriveStreakLedger([...synth2026Dates(), "2027-01-01", "2027-01-03"], "2027-01-04");
    expect(l.year2027.dark).toEqual(["2027-01-02"]);
    expect(l.year2027.lit).toEqual(["2027-01-01", "2027-01-03"]);
    expect(l.streakThrough).toBe(1);
  });

  it("day-1 asOf: the closed range is empty, the fixed window has no closed day, nothing is invented", () => {
    const l = deriveStreakLedger(["2026-11-03"], TRAIN_DAY_ONE);
    expect(l.lit).toEqual([]);
    expect(l.dark).toEqual([]);
    expect(l.fixed2026.litCount).toBe(0);
    expect(l.streakThrough).toBe(0);
    expect(isStreakLedger(l)).toBe(true); // the empty census is principled, not a lie
  });
});

describe("isStreakLedger — the guard trusts NOTHING it is handed", () => {
  const honest = (): StreakLedger =>
    deriveStreakLedger([...synth2026Dates(), "2027-01-01"], "2027-01-02");

  it("the honest ledger passes and round-trips through JSON", () => {
    const l = honest();
    expect(isStreakLedger(JSON.parse(JSON.stringify(l)))).toBe(true);
  });

  it("a relit dark day dies: 11-24 moves from dark to lit, and the partitions stop covering the window", () => {
    const l = honest();
    l.dark = l.dark.filter((d) => d !== "2026-11-24");
    l.lit = [...l.lit, "2026-11-24"].sort();
    // the whole-train partition still closes, so the FIXED census must catch it too
    l.fixed2026.dark = l.fixed2026.dark.filter((d) => d !== "2026-11-24");
    l.fixed2026.lit = [...l.fixed2026.lit, "2026-11-24"].sort();
    l.fixed2026.darkCount = l.fixed2026.dark.length;
    l.fixed2026.litCount = l.fixed2026.lit.length;
    expect(isStreakLedger(l)).toBe(false); // twelve named or refused — relighting 2026 dies at the wall
  });

  it("an invented lit day (never in dark either) breaks the partition", () => {
    const l = honest();
    l.lit = [...l.lit, "2026-11-01"].sort(); // pre-train day smuggled in
    expect(isStreakLedger(l)).toBe(false);
  });

  it("a day dropped from both lists leaves a hole in the window", () => {
    const l = honest();
    l.dark = l.dark.filter((d) => d !== "2026-12-20");
    expect(isStreakLedger(l)).toBe(false); // 58 days claimed over a 61-day span
  });

  it("a tampered day number is refused", () => {
    const l = honest();
    (l as { day: number }).day = 60;
    expect(isStreakLedger(l)).toBe(false);
  });

  it("tampered census counts are recounted from their own lists", () => {
    const l = honest();
    l.fixed2026.litCount = 48;
    expect(isStreakLedger(l)).toBe(false);
    const l2 = honest();
    l2.year2027.darkCount = 3;
    expect(isStreakLedger(l2)).toBe(false);
  });

  it("unsorted or doubled day-lists fail the ascending law", () => {
    const l = honest();
    l.lit = [...l.lit].reverse();
    expect(isStreakLedger(l)).toBe(false);
    const l2 = honest();
    l2.dark = [...l2.dark, l2.dark[0]];
    expect(isStreakLedger(l2)).toBe(false);
  });

  it("the pending rule holds: asOf may not appear in any closed list, and year2027.pending must equal asOf", () => {
    const l = honest();
    l.year2027.pending = "2027-01-01";
    expect(isStreakLedger(l)).toBe(false);
    const l2 = honest();
    l2.year2027.lit = [...l2.year2027.lit, "2027-01-02"];
    l2.year2027.litCount = 2;
    expect(isStreakLedger(l2)).toBe(false); // a ledger cannot light its own pending day
  });

  it("a nudged streak is recomputed: 9 stays 9, a hopeful 61 dies", () => {
    const l = honest();
    (l as { streakThrough: number }).streakThrough = 61;
    expect(isStreakLedger(l)).toBe(false);
  });

  it("garbage shapes die: null, arrays, wrong types, pre-train asOf", () => {
    for (const junk of [null, undefined, [], 42, "ledger", {}]) {
      expect(isStreakLedger(junk)).toBe(false);
    }
    expect(() => deriveStreakLedger(["2026-11-03"], "2026-11-02")).toThrow(RangeError);
  });

  it("the fixed 2026 fact survives every 2027 addition: extending January cannot move the twelve", () => {
    const base = honest();
    const grown = deriveStreakLedger(
      [...synth2026Dates(), "2027-01-01", "2027-01-02", "2027-01-03"],
      "2027-01-04",
    );
    expect(grown.fixed2026).toEqual(base.fixed2026);
    expect(grown.fixed2026.dark).toEqual([...DARK_2026]);
  });
});

describe("origin/main speaks — day 61 re-derived at test time, never remembered", () => {
  it("the live ledger is valid, matches a fresh log read, and today is day 61", () => {
    const l = deriveStreakLedger(commitDates, todayPT);
    expect(isStreakLedger(l)).toBe(true);
    expect(streakLedgerMatchesLog(l, commitDates)).toBe(true);
    expect(l.day).toBe(61); // 2027-01-02 on the calendar
    expect(todayPT).toBe("2027-01-02");
  });

  it("the 2026 twelve RE-DERIVE from the remote's log: 47 lit / 12 dark, named cell-for-cell", () => {
    const l = deriveStreakLedger(commitDates, todayPT);
    expect(l.fixed2026.litCount).toBe(47);
    expect(l.fixed2026.darkCount).toBe(12);
    expect(l.fixed2026.dark).toEqual([...DARK_2026]);
    // and the frozen registry agrees with git both ways
    for (const d of DARK_2026) expect(l.fixed2026.lit).not.toContain(d);
  });

  it("2027 is dark-free through every CLOSED day — a missed push fails red on EVERY later run", () => {
    const l = deriveStreakLedger(commitDates, todayPT);
    expect(l.year2027.dark).toEqual([]);
    expect(l.year2027.lit.length).toBe(
      calendarDays("2027-01-01", shiftDay(todayPT, -1)).length,
    );
  });

  it("day 60 is LIT-PROVEN: 03b17da resolves and 2027-01-01 is a day the remote saw", () => {
    expect(commitDates).toContain("2027-01-01");
    let ok = true;
    try {
      execSync("git cat-file -e 03b17da^{commit}", { stdio: "ignore" });
    } catch {
      ok = false;
    }
    expect(ok, "03b17da (C-0101's slice) must resolve in git").toBe(true);
    // and the ledger extension carries its SHIPPED row for that date
    const ledger = read(LEDGER_PATH);
    expect(ledger).toMatch(/\|\s*C-0101\s*\|.*SHIPPED\s*\|\s*03b17da\s*\|\s*2027-01-01\s*\|/);
  });

  it("day 61 stays PENDING until origin/main says so — nothing lit retroactively (then, once pushed, never dark)", () => {
    const l = deriveStreakLedger(commitDates, todayPT);
    expect(l.year2027.pending).toBe(todayPT);
    expect([...l.lit, ...l.dark]).not.toContain(todayPT);
    // the backdating sweep of the PAGE: its asOf is day 61; if the run is later
    // than the page, that day MUST now be a day the remote saw — a dark C-0102
    // would mean the ledger lied about its own push.
    if (todayPT > "2027-01-02") {
      expect(commitDates, "docs/STREAK-2027.md's day is dark on the remote").toContain("2027-01-02");
    }
    expect(l.fixed2026.dark).toEqual([...DARK_2026]);
  });

  it("the streak folds back to a real dark day: nine closed days, 12-23 breaks it, git itself proves it", () => {
    const l = deriveStreakLedger(commitDates, todayPT);
    expect(l.streakThrough).toBe(9);
    expect(l.lit).toContain("2026-12-24");
    expect(l.dark).toContain("2026-12-23");
  });
});

describe("docs/STREAK-2027.md — printed digits diffed against the re-derivation", () => {
  const doc = read(DOC);
  const page = deriveStreakLedger(commitDates, "2027-01-02"); // the page's own asOf

  it("the page is the day-61 ledger: title, provenance, and the push-not-claim law", () => {
    expect(doc).toContain("day 61 (2027-01-02)");
    expect(doc).toContain("C-0102");
    expect(doc).toContain("committed daily = PUSHED to GitHub");
    expect(doc).toContain("git ls-remote origin main");
  });

  it("the fixed census is the re-derived census: 47 lit / 12 dark and the twelve named exactly", () => {
    expect(doc).toContain(`**${page.fixed2026.litCount} lit / ${page.fixed2026.darkCount} dark**`);
    const nov = DARK_2026.filter((d) => d.startsWith("2026-11")).map((d) => d.slice(5));
    const dec = DARK_2026.filter((d) => d.startsWith("2026-12")).map((d) => d.slice(5));
    expect(doc).toContain(`November's five: ${nov.join(", ")}.`);
    expect(doc).toContain(`December's seven: ${dec.join(", ")}.`);
  });

  it("2027's open ledger on the page equals the derived closed days: 1 lit / 0 dark, today pending", () => {
    expect(doc).toContain(`**${page.year2027.litCount} lit / ${page.year2027.darkCount} dark**`);
    expect(doc).toContain("PENDING");
    expect(doc).toContain("never before"); // lighting is proven after the push, never before
  });

  it("the day table is pure re-derived arithmetic: 1/59/60/61/90 and the streak fold of 9", () => {
    expect(page.day).toBe(61);
    expect(doc).toContain("2027-01-02 | 61");
    expect(doc).toContain("2027-01-01 | 60");
    expect(doc).toContain("2026-12-31 | 59");
    expect(doc).toContain("2026-11-03 | 1");
    expect(doc).toContain("2027-01-31 | 90");
    expect(doc).toContain(`is **${page.streakThrough}**`);
  });

  it("the page's pushed+lit claims resolve against git: 9753ab1 on 12-31, 03b17da on 01-01", () => {
    expect(doc).toContain("pushed+lit at 9753ab1");
    expect(doc).toContain("pushed+lit at 03b17da");
    expect(commitDates).toContain("2026-12-31");
    expect(commitDates).toContain("2027-01-01");
  });

  it("the 402 wall rides the page quoted from its receipt — C-1226 stays BLOCKED", () => {
    const wall = "API key budget exceeded. Current spend: $20.03, limit: $20.00.";
    expect(doc.replace(/\s+/g, " ")).toContain(wall);
    expect(read("docs/OPS/receipts/uptime-2026-12-28.json")).toContain("20.03");
    expect(doc).toContain("C-1226 stays BLOCKED");
    expect(doc).toContain("ninth consecutive named day");
  });

  it("the C-1220 verb-window ban: no ship/land/push/visible/lit claim names a dark day", () => {
    const darkSet = new Set(page.dark.map((d) => d.slice(5))); // 2027 has none but could
    if (todayPT <= "2027-01-02") darkSet.delete("01-02"); // the page's pending day: lit BY this push
    const pat = /(?:ship|land|push|visib|lit)(?:ped|s|ing|ed)?[^\n.]{0,40}\b(01-\d{2}|1[12]-\d{2})\b/gi;
    let m: RegExpExecArray | null;
    let hits = 0;
    while ((m = pat.exec(doc))) {
      hits += 1;
      expect(darkSet.has(m[1]), `page lights ${m[1]}, a day the remote never saw`).toBe(false);
    }
    expect(hits, "the ban must actually fire on the day-61 prose").toBeGreaterThan(0);
  });

  it("every backticked repo path on the page resolves on disk", () => {
    const paths = [...doc.matchAll(/`([A-Za-z0-9_.\-/]+\/[A-Za-z0-9_.\-/]+)`/g)]
      .map((x) => x[1])
      .filter((p) => !p.startsWith("http"));
    expect(paths.length).toBeGreaterThanOrEqual(4);
    for (const p of paths) expect(existsSync(p), `missing: ${p}`).toBe(true);
  });

  it("the README indexes the page (C-1224 no-orphan-docs law) and the lib/test are named", () => {
    const readme = read("README.md");
    expect(readme).toContain("docs/STREAK-2027.md");
    expect(readme).toContain("lib/streak.ts");
  });
});
