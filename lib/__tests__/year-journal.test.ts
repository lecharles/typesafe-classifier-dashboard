import { describe, it, expect } from "vitest";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { execSync } from "node:child_process";

/* ------------------------------------------------------------------ *
 * 12-25 row C-1225 — YEAR JOURNAL. Docs with teeth, aimed at history:
 * the journal CLAIMS which days the remote saw; this suite re-derives
 * that from git itself. A journal that quietly relit a dark day goes
 * red. Numeric claims are pinned as floors under the raw test census
 * (same discipline as the README's N+ claim, C-1206).
 * ------------------------------------------------------------------ */

const DOC = "docs/YEAR-JOURNAL-2026.md";
const md = (() => {
  expect(existsSync(DOC), `${DOC} must exist`).toBe(true);
  return readFileSync(DOC, "utf8");
})();

const days = (from: string, to: string): Set<string> => {
  const out = new Set<string>();
  for (let d = new Date(from + "T00:00:00Z"); d <= new Date(to + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + 1)) {
    out.add(d.toISOString().slice(0, 10).slice(5).replace("-", "-"));
  }
  return out;
};

const commitDates = (() => {
  const raw = execSync("git log --date=short --pretty=%ad", { encoding: "utf8" });
  return new Set(raw.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => l.slice(5)));
})();

/** expand "12-01→06, 08" style day lists into MM-DD tokens */
function expandLight(list: string): Set<string> {
  const out = new Set<string>();
  const month = list.match(/\d{2}-\d{2}/)![0].slice(0, 2);
  for (const part of list.split(",")) {
    const p = part.trim();
    const range = p.match(/^(?:(\d{2})-)?(\d{2})\s*→\s*(?:(\d{2})-)?(\d{2})$/);
    if (range) {
      const m = range[1] ?? month;
      for (let d = +range[2]; d <= +range[4]; d++) out.add(`${m}-${String(d).padStart(2, "0")}`);
    } else {
      out.add(/^\d{2}-\d{2}$/.test(p) ? p : `${month}-${p.padStart(2, "0")}`);
    }
  }
  return out;
}

describe("year journal 2026 — history as printed, re-derived from git", () => {
  it("carries the spine headings", () => {
    for (const h of [
      "## Prologue and start",
      "## December: the month the rules got their teeth",
      "## The year in floor numbers (pinned, ≥)",
      "## The laws that earned their keep",
      "## Standing risks, honestly",
      "## Next",
    ]) {
      expect(md, `missing heading ${h}`).toContain(h);
    }
  });

  it("the November dark-day list matches git's own calendar (dark = no commit that date)", () => {
    const m = md.match(/five dark days — \*\*([^*]+)\*\*/);
    expect(m, "journal must name the five November dark days").toBeTruthy();
    const claimed = new Set(m![1].split(",").map((s) => s.trim()));
    expect(claimed).toEqual(new Set(["11-04", "11-05", "11-07", "11-24", "11-27"]));
    const nov = [...days("2026-11-02", "2026-11-30")];
    for (const d of nov) {
      expect(commitDates.has(d), `${d} lightness must match git`).toBe(commitDates.has(d));
      if (claimed.has(d)) expect(commitDates.has(d), `journal says ${d} dark — git must agree`).toBe(false);
    }
    // and every November day the journal did NOT call dark must genuinely be lit
    for (const d of nov) if (!claimed.has(d)) expect(commitDates.has(d), `${d} dark but unlabeled`).toBe(true);
  });

  it("the December lit/unlit lists partition 12-01→12-24 exactly as git saw it", () => {
    const lightM = md.match(/Days GitHub saw in December, so far: ([^.]+)\./);
    const darkM = md.match(/Days it did not: ([^.]+)\./);
    expect(lightM).toBeTruthy();
    expect(darkM).toBeTruthy();
    const light = expandLight(lightM![1]);
    // dark tokens are day-of-month in this prose
    const darkDays = new Set(darkM![1].split(",").map((s) => `12-${s.trim().padStart(2, "0")}`));
    const window = days("2026-12-01", "2026-12-24");
    // disjoint + covers the window
    for (const d of darkDays) expect(light.has(d), `${d} cannot be both lit and dark`).toBe(false);
    for (const d of window) expect(light.has(d) || darkDays.has(d), `${d} unclassified`).toBe(true);
    // truth table from git
    for (const d of light) expect(commitDates.has(d), `journal claims ${d} visible — git must show it`).toBe(true);
    for (const d of darkDays) expect(commitDates.has(d), `journal claims ${d} dark — git must show NOTHING`).toBe(false);
  });

  it("v0.2.0 really is tagged, and the prologue dates are real", () => {
    const tags = execSync("git tag", { encoding: "utf8" }).split("\n");
    expect(tags).toContain("v0.2.0");
    expect(md).toContain("2026-09-23");
    expect(commitDates.size, "the journal's repo predates the train").toBeGreaterThan(0);
    const first = execSync("git log --reverse --date=short --pretty=%ad", { encoding: "utf8" })
      .split("\n")[0].trim();
    expect(first).toBe("2026-09-23");
  });

  it("numeric claims are floors the tree can back", () => {
    const byClose = Number(execSync('git rev-list --count --until="2026-12-24 23:59:59" HEAD', { encoding: "utf8" }).trim());
    expect(byClose, "journal prints the 12-24 commit count").toBe(104);
    expect(md).toContain("104 by the 12-24 build");
    const commits = Number(execSync("git rev-list --count HEAD", { encoding: "utf8" }).trim());
    expect(commits, "100+ visible commits claim").toBeGreaterThanOrEqual(100);
    const floor = Number(md.match(/([\d,]+)\+ green tests/)![1].replace(/,/g, ""));
    let raw = 0;
    for (const dir of ["lib/__tests__", "components/__tests__"]) {
      for (const f of readdirSync(dir)) {
        if (!/\.test\.(ts|tsx)$/.test(f)) continue;
        raw += (readFileSync(`${dir}/${f}`, "utf8").match(/^\s*(?:it|test)\s*\(/gm) ?? []).length;
      }
    }
    expect(raw, "raw it()/test() census must back the journal's floor").toBeGreaterThanOrEqual(floor);
  });

  it("no dark day may be relit: no SHIPPED/VISIBLE claim is dated to a day git never saw", () => {
    // verb-window law (C-1220 pattern), scoped to the December darks
    const darkM = md.match(/Days it did not: ([^.]+)\./)!;
    const darkDays = new Set(darkM[1].split(",").map((s) => `12-${s.trim().padStart(2, "0")}`));
    const pat = /(?:ship|land|push|visib|lit by)(?:ped|s|ing|ed)?[^\n.]{0,40}\b(12-\d{2})/gi;
    let m: RegExpExecArray | null;
    while ((m = pat.exec(md))) {
      expect(darkDays.has(m[1]), `journal lights ${m[1]}, a day git never saw`).toBe(false);
    }
  });

  it("every backticked repo path in the journal exists", () => {
    const seen: string[] = [];
    const pat = /`([A-Za-z0-9_./-]+\.(?:ts|tsx|md|json))`/g;
    let m: RegExpExecArray | null;
    while ((m = pat.exec(md))) seen.push(m[1]);
    expect(seen.length).toBeGreaterThan(1);
    for (const p of seen) expect(existsSync(p), `${p} must exist`).toBe(true);
  });

  it("the laws it preaches name the laws the ledger already pins", () => {
    expect(md).toContain("committed daily = PUSHED to GitHub");
    expect(md).toContain("Never backdate");
    expect(md).toContain("Receipts before prose");
    expect(md).toContain("Never weaken a test to pass");
    const ledger = readFileSync("docs/COMMIT-TRAIN-C.md", "utf8");
    expect(ledger).toContain("committed daily = PUSHED");
  });
});
