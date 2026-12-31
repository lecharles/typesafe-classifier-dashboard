import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { execSync } from "node:child_process";

/* ------------------------------------------------------------------ *
 * C-1231 — January roadmap + day-59 streak commit (the 12-31 row).
 *
 * A roadmap is a promise about days GitHub has not seen yet, so the
 * discipline here is the inverse of the history suites: nothing may be
 * LIT, everything must TRACE. Every January row cites a registry src;
 * every src's anchor is re-read VERBATIM from its source file at test
 * time — a row whose theme drifted out of ROADMAP-V2.md, the retro's
 * carry-rules, the standing risks, or the open debts goes red. The
 * streak day count and the lit/dark census are RE-DERIVED from
 * `git log origin/main` over the FIXED 11-03→12-30 window (stable as
 * today lights), never remembered. The verb-window ban rides, the 402
 * wall must ride quoted from its receipt, and no row may ship with a
 * status other than TODO — the roadmap plans, origin/main decides.
 * ------------------------------------------------------------------ */

const MD_PATH = "docs/ROADMAP-2027.md";
const md = readFileSync(MD_PATH, "utf8");
const flat = (s: string) => s.replace(/\s+/g, " ").trim();
const FMD = flat(md);

/* ---- parse the table rows ---------------------------------------- */
type Row = {
  date: string; // 2027-01-NN
  dow: string; // Fri | Sat | ...
  id: string; // C-01NN
  slice: string;
  srcs: string[];
  status: string;
};
const rows: Row[] = [];
for (const line of md.split("\n")) {
  const m = line.match(
    /^\|\s*(2027-01-\d{2})\s*\((\w{3})\)\s*\|\s*(C-01\d{2})\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*(\w+)\s*\|\s*$/
  );
  if (m) {
    rows.push({
      date: m[1],
      dow: m[2],
      id: m[3],
      slice: m[4],
      srcs: m[5].split(";").map((s) => s.trim().replace(/^SRC:/, "")).filter(Boolean),
      status: m[6],
    });
  }
}

/* ---- parse the source registry ----------------------------------- */
type Src = { id: string; anchor: string; file: string };
const registry = new Map<string, Src>();
for (const line of md.split("\n")) {
  const m = line.match(/^\|\s*([A-Z0-9][A-Z0-9-]*)\s*\|\s*([^|]+?)\s*\|\s*(docs\/[^|]+?)\s*\|\s*$/);
  if (m && m[1] !== "Src" && !/^-+$/.test(m[1])) {
    registry.set(m[1], { id: m[1], anchor: m[2], file: m[3] });
  }
}

/* ---- the remote's own calendar, fixed window 11-03 → 12-30 -------- */
const commitDates = new Set(
  execSync("git log origin/main --date=short --pretty=%ad", { encoding: "utf8" })
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean)
);
const windowDays: string[] = [];
{
  const d = new Date(Date.UTC(2026, 10, 3)); // 2026-11-03
  const end = new Date(Date.UTC(2026, 11, 30)); // 2026-12-30
  while (d <= end) {
    windowDays.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
}
const short = (iso: string) => iso.slice(5);
const litDays = windowDays.filter((d) => commitDates.has(d));
const darkDays = windowDays.filter((d) => !commitDates.has(d));
const DARK = new Set(darkDays.map(short));

const dayNumber = (y: number, m: number, dd: number, startMs: number) =>
  Math.floor((Date.UTC(y, m, dd) - startMs) / 86_400_000) + 1;
const TRAIN_START = Date.UTC(2026, 10, 3); // 11-03 = day 1

describe("the January table — dense ids, dense days, every status TODO", () => {
  it("31 rows, C-0101…C-0131 dense, one per calendar day of 2027-01", () => {
    expect(rows.length).toBe(31);
    rows.forEach((r, i) => {
      expect(r.id, `row ${i}`).toBe(`C-01${String(i + 1).padStart(2, "0")}`);
      expect(r.date, `row ${r.id}`).toBe(`2027-01-${String(i + 1).padStart(2, "0")}`);
    });
  });

  it("no row ships with a status other than TODO — the roadmap plans, origin/main decides", () => {
    for (const r of rows) {
      expect(r.status, `${r.id} pre-lit status ${r.status}`).toBe("TODO");
    }
  });

  it("the weekday labels are the real 2027 calendar", () => {
    const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    for (const r of rows) {
      const dd = Number(r.date.slice(8));
      expect(r.dow, `${r.id} dow`).toBe(names[new Date(Date.UTC(2027, 0, dd)).getUTCDay()]);
    }
  });

  it("weekend rows are Light or the docs-only month close — the streak rule rides", () => {
    for (const r of rows) {
      if (r.dow === "Sat" || r.dow === "Sun") {
        const scoped = /^Light:/.test(r.slice) || /^Month close \(docs\)/.test(r.slice);
        expect(scoped, `${r.id} (${r.dow}) is not a Light/close row: ${r.slice}`).toBe(true);
      }
    }
  });
});

describe("the source registry — every row traces to earned text", () => {
  it("every SRC a row cites exists in the registry (no phantom themes)", () => {
    expect(registry.size).toBeGreaterThanOrEqual(20);
    for (const r of rows) {
      expect(r.srcs.length, `${r.id} cites no source`).toBeGreaterThan(0);
      for (const s of r.srcs) {
        expect(registry.has(s), `${r.id} cites unregistered SRC:${s}`).toBe(true);
      }
    }
  });

  it("every registry entry is cited by at least one row (no phantom sources)", () => {
    const cited = new Set(rows.flatMap((r) => r.srcs));
    for (const id of registry.keys()) {
      expect(cited.has(id), `SRC:${id} is registered but cited by no row`).toBe(true);
    }
  });

  it("every anchor appears VERBATIM in the file it claims (drift goes red)", () => {
    for (const src of registry.values()) {
      expect(existsSync(src.file), `registry names a missing file: ${src.file}`).toBe(true);
      const body = flat(readFileSync(src.file, "utf8"));
      expect(body, `SRC:${src.id} anchor drifted out of ${src.file}`).toContain(flat(src.anchor));
    }
  });

  it("the six retro carry-rules, both risks, and the month's shape are all cited", () => {
    const cited = new Set(rows.flatMap((r) => r.srcs));
    for (const need of [
      "CARRY-1", "CARRY-2", "CARRY-3", "CARRY-4", "CARRY-5", "CARRY-6",
      "TRACK-A", "TRACK-B", "TRACK-C", "ARM", "CLOSE", "STRETCH",
      "RISK-2", "RISK-4", "DEBT-FLAKE", "DEBT-C1226",
    ]) {
      expect(cited.has(need), `SRC:${need} never rides a January row`).toBe(true);
    }
  });
});

describe("the day-59 streak — arithmetic and census re-derived, never remembered", () => {
  it("12-31 is day 59 and 2027-01-31 is day 90 of the 11-03 train window", () => {
    expect(dayNumber(2026, 11, 31, TRAIN_START)).toBe(59);
    expect(dayNumber(2027, 0, 31, TRAIN_START)).toBe(90);
    expect(FMD).toContain("12-31 is day 59");
    expect(md).toContain("day-90");
  });

  it("the lit/dark census is what origin/main holds: 46 lit / 12 dark over 11-03→12-30", () => {
    expect(windowDays.length).toBe(58);
    expect(litDays.length).toBe(46);
    expect(darkDays.map(short).sort()).toEqual([
      "11-04", "11-05", "11-07", "11-24", "11-27",
      "12-07", "12-09", "12-11", "12-16", "12-20", "12-22", "12-23",
    ]);
    expect(FMD).toContain("**46 lit / 12 dark** over the fixed 11-03→12-30 window");
    expect(FMD).toContain(
      "November's five: 11-04, 11-05, 11-07, 11-24, 11-27. December's seven: 12-07, 12-09, 12-11, 12-16, 12-20, 12-22, 12-23."
    );
  });

  it("the verb-window ban (C-1220 law): no ship/land/push/visible claim lights a dark day", () => {
    const pat = /(?:ship|land|push|visib|lit by)[^\n.]{0,40}\b(1[12]-\d{2})\b/gi;
    let m: RegExpExecArray | null;
    let hits = 0;
    while ((m = pat.exec(md))) {
      hits++;
      expect(DARK.has(m[1]), `roadmap lights ${m[1]}, a day the remote never saw`).toBe(false);
    }
    expect(hits, "the ban must actually fire on the ship-day prose").toBeGreaterThan(0);
  });

  it("the December ledger's shape is quoted honestly: 29 SHIPPED + 1 BLOCKED through 12-30", () => {
    const ledger = readFileSync("docs/COMMIT-TRAIN-C.md", "utf8");
    const dec = [...ledger.matchAll(/^\| (C-12\d{2}) \|.*\| (SHIPPED|BLOCKED) \| ([0-9a-f]{7,}) \| (2026-12-\d{2}) \|$/gm)]
      .filter((r) => r[4] <= "2026-12-30"); // the doc's claim is scoped "through 12-30"
    const shipped = dec.filter((r) => r[2] === "SHIPPED").length;
    const blocked = dec.filter((r) => r[2] === "BLOCKED").length;
    expect(shipped).toBe(29);
    expect(blocked).toBe(1);
    expect(dec.length).toBe(30);
    expect(FMD).toContain("closes its 30 reached rows at 29 SHIPPED + 1 honest BLOCKED through 12-30");
  });
});

describe("the debts ride, the README indexes, the paths resolve", () => {
  it("the 402 wall is quoted from its receipt, and C-1226 is named as the blocked debt", () => {
    const wall = "API key budget exceeded. Current spend: $20.03, limit: $20.00";
    const receipt = readFileSync("docs/OPS/receipts/uptime-2026-12-28.json", "utf8");
    expect(receipt).toContain(wall);
    expect(FMD).toContain(wall);
    expect(md).toContain("C-1226 stays BLOCKED");
    expect(md).toContain("relabeling never does");
  });

  it("the roadmap is provenance-marked as C-1231's and the README indexes it (C-1224 law)", () => {
    expect(md).toContain("Drafted 2026-12-31 by C-1231");
    const readme = readFileSync("README.md", "utf8");
    expect(readme).toContain("docs/ROADMAP-2027.md");
  });

  it("every backticked repo path in the roadmap resolves on disk", () => {
    const paths = [...md.matchAll(/`([A-Za-z0-9_.\-/]+\.[A-Za-z0-9]+)`/g)]
      .map((m) => m[1])
      .filter((p) => p.includes("/") && !p.startsWith("http") && !p.startsWith("uptime-2027"));
    expect(paths.length).toBeGreaterThanOrEqual(4);
    for (const p of paths) {
      expect(existsSync(p), `backticked path missing: ${p}`).toBe(true);
    }
  });
});
