import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { execSync } from "node:child_process";

/* ------------------------------------------------------------------ *
 * C-0101 — Arm the January train (the 01-01 row, day 60).
 *
 * The December arming set the standard (train-close.test.ts): an arming
 * doc is a CONTRACT with its calendar, not a summary of it. So this
 * suite re-reads docs/COMMIT-TRAIN-JANUARY.md against docs/ROADMAP-2027.md
 * at test time — row-for-row, VERBATIM (whitespace-insensitive) on the
 * slice titles, dense ids, real 2027 weekday labels, weekend scoping,
 * and nothing lit that origin/main has not seen. The day-60 arithmetic
 * and the 47/12 lit/dark census are RE-DERIVED from `git log origin/main`
 * over the FIXED 11-03→12-31 window (stable as January lights), never
 * remembered; the December ledger's closure (30 SHIPPED + 1 honest
 * BLOCKED through 12-31) is recounted against the map's claim; the
 * January extension of the ledger is held to the same integrity as the
 * December one: unique ascending ids that exist in the arming doc,
 * SHIPPED ⇒ 7-hex hash that resolves in git + a 2027-01 PT date, and no
 * row dated to a day the remote never saw (today's own row excepted —
 * it cannot be on the remote before this run pushes it). The C-1220
 * verb-window ban rides, the 402 wall must ride quoted from its receipt,
 * and the README must index the page (C-1224 no-orphan-docs law).
 * ------------------------------------------------------------------ */

const ARM_PATH = "docs/COMMIT-TRAIN-JANUARY.md";
const MAP_PATH = "docs/ROADMAP-2027.md";
const LEDGER_PATH = "docs/COMMIT-TRAIN-C.md";

const read = (p: string): string => {
  expect(existsSync(p), `${p} must exist`).toBe(true);
  return readFileSync(p, "utf8");
};
const flat = (s: string) => s.replace(/\s+/g, " ").trim();
const arm = read(ARM_PATH);
const Farm = flat(arm);
const map = read(MAP_PATH);

/* ---- parse the armed table ---------------------------------------- */
type Armed = { date: string; dow: string; id: string; slice: string; status: string };
const armed: Armed[] = [];
for (const line of arm.split("\n")) {
  const m = line.match(
    /^\|\s*(01-(\d{2}))\s*\((\w{3})\)\s*\|\s*(C-01\d{2})\s*\|\s*([^|]+?)\s*\|\s*(\w+)\s*\|$/
  );
  if (m) armed.push({ date: m[1], dow: m[3], id: m[4], slice: m[5], status: m[6] });
}

/* ---- parse the map's January table -------------------------------- */
type MapRow = { date: string; dow: string; id: string; slice: string };
const mapped: MapRow[] = [];
for (const line of map.split("\n")) {
  const m = line.match(
    /^\|\s*(2027-01-\d{2})\s*\((\w{3})\)\s*\|\s*(C-01\d{2})\s*\|\s*([^|]+?)\s*\|\s*[^|]+?\s*\|\s*(\w+)\s*\|$/
  );
  if (m) mapped.push({ date: m[1].slice(5), dow: m[2], id: m[3], slice: m[4] });
}

/* ---- the remote's own calendar, fixed window 11-03 → 12-31 -------- */
const commitDates = new Set(
  execSync("git log origin/main --date=short --pretty=%ad", { encoding: "utf8" })
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean)
);
const windowDays: string[] = [];
{
  const d = new Date(Date.UTC(2026, 10, 3)); // 2026-11-03
  const end = new Date(Date.UTC(2026, 11, 31)); // 2026-12-31
  while (d <= end) {
    windowDays.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
}
const short = (iso: string) => iso.slice(5);
const litDays = windowDays.filter((d) => commitDates.has(d));
const darkDays = windowDays.filter((d) => !commitDates.has(d));
const DARK = new Set(darkDays.map(short));

const TRAIN_START = Date.UTC(2026, 10, 3); // 11-03 = day 1
const dayNumber = (y: number, m: number, dd: number) =>
  Math.floor((Date.UTC(y, m, dd) - TRAIN_START) / 86_400_000) + 1;

describe("the armed January table — row-for-row, nothing invented", () => {
  it("31 rows, C-0101…C-0131 dense, one per calendar day of 2027-01", () => {
    expect(armed.length).toBe(31);
    armed.forEach((r, i) => {
      expect(r.id, `row ${i}`).toBe(`C-01${String(i + 1).padStart(2, "0")}`);
      expect(r.date, `row ${r.id}`).toBe(`01-${String(i + 1).padStart(2, "0")}`);
    });
  });

  it("every slice rides the map VERBATIM — drift, invention, reordering all go red", () => {
    expect(mapped.length).toBe(31);
    expect(armed.length).toBe(mapped.length);
    for (let i = 0; i < mapped.length; i++) {
      expect(armed[i].id, `row ${i} id`).toBe(mapped[i].id);
      expect(armed[i].date, `${armed[i].id} date`).toBe(mapped[i].date);
      expect(armed[i].dow, `${armed[i].id} dow`).toBe(mapped[i].dow);
      expect(
        flat(armed[i].slice),
        `${armed[i].id} drifted from docs/ROADMAP-2027.md`
      ).toBe(flat(mapped[i].slice));
    }
  });

  it("the whole train starts TODO — statuses live in the ledger, not the snapshot", () => {
    for (const r of armed) {
      expect(r.status, `${r.id} pre-lit status ${r.status}`).toBe("TODO");
    }
  });

  it("the weekday labels are the real 2027 calendar", () => {
    const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    for (const r of armed) {
      const dd = Number(r.date.slice(3));
      expect(r.dow, `${r.id} dow`).toBe(names[new Date(Date.UTC(2027, 0, dd)).getUTCDay()]);
    }
  });

  it("weekend rows are Light or the docs-only month close — the streak rule rides", () => {
    for (const r of armed) {
      if (r.dow === "Sat" || r.dow === "Sun") {
        const scoped = /^Light:/.test(r.slice) || /^Month close \(docs\)/.test(r.slice);
        expect(scoped, `${r.id} (${r.dow}) is not a Light/close row: ${r.slice}`).toBe(true);
      }
    }
  });
});

describe("the day-60 streak — arithmetic and census re-derived, never remembered", () => {
  it("11-03 = day 1, 12-31 = day 59 (lit on the remote), 01-01 = day 60, 01-31 = day 90", () => {
    expect(dayNumber(2026, 10, 3)).toBe(1);
    expect(dayNumber(2026, 11, 31)).toBe(59);
    expect(dayNumber(2027, 0, 1)).toBe(60);
    expect(dayNumber(2027, 0, 31)).toBe(90);
    expect(commitDates.has("2026-12-31"), "day 59 must be a day origin/main saw").toBe(true);
    expect(Farm).toContain("day 60");
    expect(arm).toContain("2027-01-01");
  });

  it("the lit/dark census is what origin/main holds: 47 lit / 12 dark over 11-03→12-31", () => {
    expect(windowDays.length).toBe(59);
    expect(litDays.length).toBe(47);
    expect(darkDays.map(short).sort()).toEqual([
      "11-04", "11-05", "11-07", "11-24", "11-27",
      "12-07", "12-09", "12-11", "12-16", "12-20", "12-22", "12-23",
    ]);
    expect(Farm).toContain("**47 lit / 12 dark**");
    expect(Farm).toContain(
      "November's five: 11-04, 11-05, 11-07, 11-24, 11-27. December's seven: 12-07, 12-09, 12-11, 12-16, 12-20, 12-22, 12-23."
    );
  });

  it("the verb-window ban (C-1220 law): no ship/land/push/visible claim lights a dark day", () => {
    const pat = /(?:ship|land|push|visib|lit by)[^\n.]{0,40}\b(1[12]-\d{2})\b/gi;
    let m: RegExpExecArray | null;
    let hits = 0;
    while ((m = pat.exec(arm))) {
      hits++;
      expect(DARK.has(m[1]), `arming doc lights ${m[1]}, a day the remote never saw`).toBe(false);
    }
    expect(hits, "the ban must actually fire on the day-59 prose").toBeGreaterThan(0);
  });

  it("the December ledger closes honest: 31 reached rows, 30 SHIPPED + 1 BLOCKED (C-1226)", () => {
    const ledger = read(LEDGER_PATH);
    const dec = [...ledger.matchAll(
      /^\|\s*(C-12\d{2})\s*\|.*\|\s*(SHIPPED|BLOCKED|SWAPPED)\s*\|\s*([0-9a-f]{7,})\s*\|\s*(2026-12-\d{2})\s*\|\s*$/gm
    )].map((r) => ({ id: r[1], status: r[2], hash: r[3], date: r[4] }));
    expect(dec.length).toBe(31);
    expect(dec.filter((r) => r.status === "SHIPPED").length).toBe(30);
    expect(dec.filter((r) => r.status === "BLOCKED").map((r) => r.id)).toEqual(["C-1226"]);
    for (const r of dec) {
      let ok = true;
      try {
        execSync(`git cat-file -e ${r.hash}^{commit}`, { stdio: "ignore" });
      } catch {
        ok = false;
      }
      expect(ok, `${r.id} hash ${r.hash} must resolve in git`).toBe(true);
      expect(commitDates.has(r.date), `${r.id} dated ${r.date} — a day git never saw`).toBe(true);
    }
  });
});

describe("the January ledger extension — statuses live there, held to December's bar", () => {
  const ledger = read(LEDGER_PATH);
  const jan = [...ledger.matchAll(
    /^\|\s*(C-01\d{2})\s*\|.*\|\s*(SHIPPED|BLOCKED|SWAPPED)\s*\|\s*([0-9a-f]{7,})\s*\|\s*(2027-01-\d{2})\s*\|\s*$/gm
  )].map((r) => ({ id: r[1], status: r[2], hash: r[3], date: r[4] }));

  // PT calendar day — the ledger dates in Pacific; the machine clock is PT,
  // and a UTC early morning still belongs to the same PT day.
  const todayPT = (() => {
    const now = new Date();
    const pt = new Date(now.getTime() - 8 * 3_600_000); // PST = UTC-8 in January
    return pt.toISOString().slice(0, 10);
  })();

  it("ids are UNIQUE, ASCENDING, and every one is an armed row — no invented rows, no double-lights", () => {
    const ids = jan.map((r) => r.id);
    expect(new Set(ids).size, "a row can never be lit twice").toBe(ids.length);
    expect([...ids].sort()).toEqual(ids);
    const armedIds = new Set(armed.map((r) => r.id));
    for (const id of ids) {
      expect(armedIds.has(id), `${id} is not an armed January row`).toBe(true);
    }
  });

  it("SHIPPED ⇒ 7-hex hash that resolves + a 2027-01 date that is not backdated", () => {
    for (const r of jan) {
      if (r.status !== "SHIPPED") continue;
      expect(r.hash, `${r.id} commit`).toMatch(/^[0-9a-f]{7}$/);
      expect(r.date, `${r.id} date`).toMatch(/^2027-01-\d\d$/);
      let ok = true;
      try {
        execSync(`git cat-file -e ${r.hash}^{commit}`, { stdio: "ignore" });
      } catch {
        ok = false;
      }
      expect(ok, `${r.id} hash ${r.hash} must resolve in git`).toBe(true);
      // Backdating sweep: every dated-to day BEFORE today must be a day the
      // remote saw. Today's own row is excluded — this run is still pushing
      // it; origin/main (not this file) is what lights it.
      if (r.date < todayPT) {
        expect(commitDates.has(r.date), `${r.id} dated ${r.date} — a day git never saw`).toBe(true);
      }
    }
  });

  it("the ledger carries the January extension heading — statuses live there, not in the snapshot", () => {
    expect(ledger).toContain("## January 2027 extension");
  });
});

describe("the debts ride, the README indexes, the paths resolve", () => {
  it("the 402 wall is quoted from its receipt, and C-1226 rides named as the blocked debt", () => {
    const wall = "API key budget exceeded. Current spend: $20.03, limit: $20.00";
    const receipt = read("docs/OPS/receipts/uptime-2026-12-28.json");
    expect(receipt).toContain(wall);
    expect(Farm).toContain(wall);
    expect(arm).toContain("C-1226 stays BLOCKED");
    expect(Farm).toContain("relabeling never does");
    expect(Farm).toContain("eighth consecutive named day");
  });

  it("the arming doc is provenance-marked as C-0101's and names its map + ledger", () => {
    expect(arm).toContain("ARMED 2027-01-01 (C-0101, day 60 of the train)");
    expect(arm).toContain("docs/ROADMAP-2027.md");
    expect(arm).toContain("docs/COMMIT-TRAIN-C.md");
    expect(arm).toContain("docs/COMMIT-TRAIN-DECEMBER.md");
    expect(arm).toMatch(/no backdating/i);
    expect(arm).toMatch(/one visible push per calendar day/i);
    expect(arm).toMatch(/committed daily = PUSHED to GitHub/);
  });

  it("the README indexes the armed train (C-1224 no-orphan-docs law)", () => {
    const readme = read("README.md");
    expect(readme).toContain("docs/COMMIT-TRAIN-JANUARY.md");
    expect(readme).toContain("lib/__tests__/january-train.test.ts");
  });

  it("every backticked repo path in the arming doc resolves on disk", () => {
    const paths = [...arm.matchAll(/`([A-Za-z0-9_.\-/]+\/[A-Za-z0-9_.\-/]+)`/g)]
      .map((m) => m[1])
      .filter((p) => !p.startsWith("http"));
    expect(paths.length).toBeGreaterThanOrEqual(2);
    for (const p of paths) {
      expect(existsSync(p), `backticked path missing: ${p}`).toBe(true);
    }
  });
});
