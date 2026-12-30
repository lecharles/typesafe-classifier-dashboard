import { describe, it, expect } from "vitest";
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";

/* ------------------------------------------------------------------ *
 * C-1230 — the 2026 RETRO, pinned the way every history page on this
 * lane is: receipts before prose. The retro claims commit censuses,
 * lit/dark partitions, ledger statuses, shelf counts, a film and a
 * 402 wall. This suite RE-DERIVES every one of those from
 * `git log origin/main`, the ledger, and the bytes on disk — a retro
 * that quietly relights a dark day, misquotes the ledger, or inflates
 * a census goes red. The window ends 12-29 (the last build before
 * this row), so the pins stay true as days pile on.
 * ------------------------------------------------------------------ */

const DOC = "docs/RETRO-2026.md";
const md = (() => {
  expect(existsSync(DOC), `${DOC} must exist`).toBe(true);
  return readFileSync(DOC, "utf8");
})();
const flat = (s: string) => s.replace(/\s+/g, " ");
const LEDGER = readFileSync("docs/COMMIT-TRAIN-C.md", "utf8");
const README = readFileSync("README.md", "utf8");

/* ------------------------- git, the only court ------------------------- */

const isoDays = execSync("git log origin/main --date=short --pretty=%ad", { encoding: "utf8" })
  .split("\n")
  .map((l) => l.trim())
  .filter(Boolean);
const allDates = [...new Set(isoDays)].sort();

/** commits whose author date is ≤ 2026-12-29 (the close window of the retro) */
const byClose = allDates.filter((d) => d <= "2026-12-29");
const commitDates = new Set(byClose); // MM-DD era is implied by month filter below

function windowDays(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = new Date(from + "T00:00:00Z"); d <= new Date(to + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + 1)) {
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}
const lit = (iso: string) => commitDates.has(iso);

const NOV = windowDays("2026-11-02", "2026-11-30");
const DEC = windowDays("2026-12-01", "2026-12-29");
const novDark = NOV.filter((d) => !lit(d)).map((d) => d.slice(5));
const decDark = DEC.filter((d) => !lit(d)).map((d) => d.slice(5));
const DARK = new Set([...novDark, ...decDark]);

const monthCounts: Record<string, number> = {};
for (const d of byClose) {
  const m = d.slice(0, 7);
  monthCounts[m] = (monthCounts[m] ?? 0) + 1;
}
// commit census per month (dates counted per commit, not per day):
const monthCommits: Record<string, number> = {};
for (const d of isoDays) {
  if (d > "2026-12-29") continue;
  const m = d.slice(0, 7);
  monthCommits[m] = (monthCommits[m] ?? 0) + 1;
}
const commitCountByClose = Number(
  execSync('git rev-list --count origin/main --until="2026-12-29 23:59:59"', { encoding: "utf8" }).trim(),
);

/* --------------------------- the row table --------------------------- */

/** Parse retro rows: | Row | Slice | Status | Commit | Ship day | */
const retroRows = [...md.matchAll(
  /^\|\s*(C-12\d\d)\s*\|\s*([^|]+?)\s*\|\s*(SHIPPED|BLOCKED)\s*\|\s*([0-9a-f]{7})\s*\|\s*(\d\d-\d\d)\s*\|/gm,
)].map((m) => ({ id: m[1], slice: m[2], status: m[3], commit: m[4], day: m[5] }));

/** Parse the ledger's December extension the same way train-close does. */
const ledgerRows = LEDGER.split("\n")
  .map((l) => l.trim())
  .filter((l) => /^\|\s*C-12\d\d\s*\|/.test(l))
  .map((l) => {
    const cells = l.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
    return {
      id: cells[0],
      status: cells[cells.length - 3],
      commit: cells[cells.length - 2],
      date: cells[cells.length - 1],
    };
  });

describe("the year retro — spine", () => {
  it("carries the six contracted sections", () => {
    for (const h of [
      "## The numbers — 11-02 → 12-29, re-derived from the remote",
      "## What December shipped, row by row",
      "## The twelve dark days, named",
      "## The wall — re-probed a sixth consecutive named day",
      "## The laws, re-proven",
      "## Carried into 2027",
    ]) {
      expect(md, `missing heading ${h}`).toContain(h);
    }
  });

  it("names the rows the table does not carry — today and tomorrow", () => {
    expect(md).toContain("C-1230");
    expect(md).toContain("C-1231");
    expect(md).toContain("January roadmap");
  });
});

describe("December row by row — the retro table is the LEDGER, restated", () => {
  it("the table is dense: C-1201…C-1229, no gaps, no duplicates", () => {
    const ids = retroRows.map((r) => r.id);
    expect(new Set(ids).size, "ids must be unique").toBe(ids.length);
    expect(ids.length).toBe(29);
    expect(ids).toEqual(
      Array.from({ length: 29 }, (_, i) => `C-${1201 + i}`),
    );
  });

  it("status + hash + ship day match the ledger cell-for-cell", () => {
    const byId = new Map(ledgerRows.map((r) => [r.id, r]));
    for (const row of retroRows) {
      const led = byId.get(row.id);
      expect(led, `ledger carries ${row.id}`).toBeDefined();
      expect(row.status, `${row.id} status vs ledger`).toBe(led!.status);
      expect(row.commit, `${row.id} hash vs ledger`).toBe(led!.commit);
      expect(row.day, `${row.id} ship day vs ledger date`).toBe(led!.date.slice(5));
    }
  });

  it("28 SHIPPED, 1 BLOCKED — and the blocked one is C-1226, named blocked not relabeled", () => {
    const shipped = retroRows.filter((r) => r.status === "SHIPPED");
    const blocked = retroRows.filter((r) => r.status === "BLOCKED");
    expect(shipped.length).toBe(28);
    expect(blocked.map((r) => r.id)).toEqual(["C-1226"]);
    expect(md).toContain("**28 SHIPPED, 1 BLOCKED**");
    expect(md).toContain("1c39ee4"); // the partial landed; the row stays blocked
  });

  it("every retro hash resolves in git; every ship day is a day the remote saw", () => {
    for (const row of retroRows) {
      let ok = true;
      try {
        execSync(`git cat-file -e ${row.commit}^{commit}`, { stdio: "ignore" });
      } catch {
        ok = false;
      }
      expect(ok, `${row.commit} (${row.id}) must resolve`).toBe(true);
      expect(commitDates.has(`2026-${row.day}`), `${row.id} dated ${row.day} — a day git never saw`).toBe(true);
    }
  });

  it("no backdating: every ledger December row is dated to a lit day", () => {
    for (const r of ledgerRows) {
      if (r.date > "2026-12-29") continue; // this row + tomorrow land live
      expect(commitDates.has(r.date), `${r.id} ledger date ${r.date} unseen by git`).toBe(true);
    }
  });
});

describe("the dark days — re-derived from the remote, both months", () => {
  it("November's five, exactly", () => {
    expect([...novDark].sort()).toEqual(["11-04", "11-05", "11-07", "11-24", "11-27"]);
    expect(flat(md)).toContain("November's five: 11-04, 11-05, 11-07, 11-24, 11-27.");
  });

  it("December's seven, exactly", () => {
    expect([...decDark].sort()).toEqual(["12-07", "12-09", "12-11", "12-16", "12-20", "12-22", "12-23"]);
    expect(flat(md)).toContain("December's seven: 12-07, 12-09, 12-11, 12-16, 12-20, 12-22, 12-23.");
  });

  it("the printed totals are the totals git holds: 46 lit / 12 dark over the 58-day window", () => {
    const litDays = NOV.filter(lit).length + DEC.filter(lit).length;
    const darkDays = novDark.length + decDark.length;
    expect(NOV.length + DEC.length).toBe(58);
    expect(litDays).toBe(46);
    expect(darkDays).toBe(12);
    expect(md).toContain("**46 lit / 12 dark**");
    expect(md).toMatch(/twelve dark days/i);
  });

  it("the verb-window ban: no ship/land/push/visible/lit-by claim lights a dark day", () => {
    const pat = /(?:ship|land|push|visib|lit by)[^\n.]{0,40}\b(1[12]-\d{2})\b/gi;
    let m: RegExpExecArray | null;
    let hits = 0;
    while ((m = pat.exec(md))) {
      hits++;
      expect(DARK.has(m[1]), `retro lights ${m[1]}, a day the remote never saw`).toBe(false);
    }
    expect(hits, "the ban must actually fire on the ship-day rows").toBeGreaterThan(5);
  });
});

describe("the numbers table — censuses recomputed off git and the tree", () => {
  it("117 visible commits through the 12-29 build; 12 Sept, 62 Nov, 43 Dec; October silent", () => {
    expect(commitCountByClose).toBe(117);
    expect(monthCommits["2026-09"]).toBe(12);
    expect(monthCommits["2026-11"]).toBe(62);
    expect(monthCommits["2026-12"]).toBe(43);
    expect(monthCommits["2026-10"] ?? 0).toBe(0);
    expect(md).toContain("**117**");
    expect(md).toContain("12 in Sept, 62 in Nov, 43 in Dec");
    expect(md).toContain("October silent");
  });

  it("the repo was born 2026-09-23, the train rolls 11-02, v0.2.0 is the release", () => {
    expect(allDates[0]).toBe("2026-09-23");
    expect(commitDates.has("2026-11-02")).toBe(true);
    expect(execSync("git tag", { encoding: "utf8" }).split("\n")).toContain("v0.2.0");
    expect(md).toContain("2026-09-23");
    expect(md).toContain("v0.2.0");
  });

  it("the test chain 36 → 719 → 1,614 is sourced from the ledger, floored by the raw it() census", () => {
    expect(md).toContain("**36**");
    expect(md).toContain("36 → 719");
    expect(md).toContain("1,614");
    const c1229 = ledgerRows.find((r) => r.id === "C-1229");
    const c1229Line = LEDGER.split("\n").find((l) => l.includes("| C-1229 |"))!;
    expect(c1229, "C-1229 rides the ledger").toBeDefined();
    expect(c1229Line, "the 12-29 build booked 1609→1614 in the ledger").toContain("1609→1614");
    const floor = Number(flat(md).match(/\*\*([\d,]+)\+\*\* as a floor/)?.[1]?.replace(/,/g, ""));
    expect(floor).toBe(1600);
    let raw = 0;
    for (const dir of ["lib/__tests__", "components/__tests__"]) {
      for (const f of readdirSync(dir)) {
        if (!/\.test\.(ts|tsx)$/.test(f)) continue;
        raw += (readFileSync(join(dir, f), "utf8").match(/^\s*(?:it|test)\s*\(/gm) ?? []).length;
      }
    }
    expect(raw, "raw it() census must back the 1,600+ floor").toBeGreaterThanOrEqual(1600);
  });

  it("21 gallery surfaces == the home card census; 37 route groups == ls app/api/", () => {
    const page = readFileSync("app/page.tsx", "utf8");
    expect((page.match(/num:\s*"Level \d+"/g) ?? []).length).toBe(21);
    expect(md).toContain("**21** (Level-1 playground → Level-21 analytics)");
    const groups = readdirSync("app/api", { withFileTypes: true }).filter((d) => d.isDirectory());
    expect(groups.length).toBe(37);
    expect(md).toContain("**37**");
  });

  it("the shelf counts off disk: 5 studies / 15 receipts / 22 shots", () => {
    const studies = readdirSync("docs/CASE-STUDIES").filter((f) => /^\d.*\.md$/.test(f));
    const receipts = readdirSync("docs/CASE-STUDIES/receipts").filter((f) => f.endsWith(".json"));
    const shots = readdirSync("screenshots").filter((f) => f.endsWith(".png"));
    expect(studies.length).toBe(5);
    expect(receipts.length).toBe(15);
    expect(shots.length).toBe(22);
    expect(md).toContain("**5 / 15 / 22**");
  });

  it("the film's digits are the film's: 11 beats, 2,517,903 bytes", () => {
    const chapters = JSON.parse(readFileSync("screenshots/demo/chapters.json", "utf8"));
    const beats = Array.isArray(chapters) ? chapters.length : chapters.beats.length;
    expect(beats).toBe(11);
    expect(statSync("screenshots/demo/demo-current.webm").size).toBe(2517903);
    expect(md).toContain("**11 beats, 2,517,903 bytes**");
  });
});

describe("the wall — the 402 quoted in prose is the 402 the receipt booked", () => {
  const WALL = "Current spend: $20.03, limit: $20.00";

  it("the retro quotes the wall verbatim", () => {
    // the prose line-wraps inside the quote — compare on the flattened text
    expect(md).toContain("402");
    expect(flat(md)).toContain(WALL);
    expect(md).toContain("12-24");
    expect(md).toContain("sixth consecutive named day");
  });

  it("the same string sits in the C-1228 uptime receipt — no invented wall text", () => {
    const receipt = readFileSync("docs/OPS/receipts/uptime-2026-12-28.json", "utf8");
    expect(receipt).toContain(WALL);
    expect(receipt).toContain("402");
  });

  it("the ledger arithmetic agrees: 12-28 fourth, 12-29 fifth, today sixth", () => {
    expect(LEDGER).toContain("fourth consecutive named day");
    expect(LEDGER).toContain("FIFTH consecutive named day");
    // C-1226 must be BLOCKED in the ledger, as the retro restates it
    expect(ledgerRows.find((r) => r.id === "C-1226")!.status).toBe("BLOCKED");
  });
});

describe("the laws — the eight names, diffed against the README", () => {
  const section = md.slice(
    md.indexOf("## The laws, re-proven"),
    md.indexOf("## Carried into 2027"),
  );
  const retroLaws = [...section.matchAll(/^\d+\.\s+\*\*([^*]+?)\.\*\*/gm)].map((m) => m[1]);
  const readmeSection = README.slice(
    README.indexOf("## The laws this hub runs on"),
    README.indexOf("## The 21 surfaces"),
  );
  const readmeLaws = [...readmeSection.matchAll(/^-\s+\*\*([^*]+?)\.\*\*/gm)].map((m) => m[1]);

  it("eight laws, and the names match the README list verbatim, in order", () => {
    expect(readmeLaws.length).toBe(8);
    expect(retroLaws.length).toBe(8);
    expect(retroLaws).toEqual(readmeLaws);
  });
});

describe("history hygiene", () => {
  it("every backticked repo path in the retro exists on disk", () => {
    const seen: string[] = [];
    const pat = /`([A-Za-z0-9_./-]+\.(?:ts|tsx|md|json))`/g;
    let m: RegExpExecArray | null;
    while ((m = pat.exec(md))) seen.push(m[1]);
    expect(seen.length).toBeGreaterThan(2);
    for (const p of seen) expect(existsSync(p), `${p} must exist`).toBe(true);
  });

  it("the README indexes this retro (the C-1224 no-orphan-docs law)", () => {
    expect(README).toContain("docs/RETRO-2026.md");
  });

  it("the retro says what it is written FROM — ledger, remote, receipts, not memory", () => {
    expect(md).toContain("docs/COMMIT-TRAIN-C.md");
    expect(md).toContain("git log origin/main");
    expect(md).toContain("never from memory");
    expect(md).toContain("Nothing on this page was lit retroactively");
  });
});
