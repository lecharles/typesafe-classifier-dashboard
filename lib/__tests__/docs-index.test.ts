import { describe, it, expect } from "vitest";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

/* ------------------------------------------------------------------ *
 * C-1224 — Light: docs + tests. The corner this row turns:
 *
 * The README's "Docs & the commit train" section is the hub's table of
 * contents — and tables of contents ROT. docs/PERF-1211.md,
 * docs/SECURITY-1212.md, and docs/SPIKES/box-questions.md each shipped
 * WITH a teeth suite (perf/security/boxq) and a ledger row, yet none
 * was ever added to the index: the docs-gallery suite proves backticked
 * PATHS resolve on disk, but it never asks whether every doc on disk
 * resolves BACK to the README. The same asymmetry burned this lane as
 * the missing-ledger-row corner (C-1214…C-1217, C-1223) — work that
 * exists where nobody indexed it.
 *
 * So: no orphan docs (every docs/…/*.md the lane writes must be
 * indexed or name-drop its way out of the archive), the archive is a
 * PINNED LIST not a wildcard folder (a fresh file cannot hide in
 * docs/superpowers/ by being old-adjacent), every index link resolves,
 * the studies census matches the prose, and every receipt is cited —
 * no orphan evidence, no phantom citations.
 * ------------------------------------------------------------------ */

const read = (p: string): string => {
  expect(existsSync(p), `${p} must exist`).toBe(true);
  return readFileSync(p, "utf8");
};

const README = read("README.md");

/** Walk docs/ recursively and return every .md path, repo-relative, sorted. */
function docsFiles(dir = "docs"): string[] {
  const out: string[] = [];
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, d.name);
    if (d.isDirectory()) out.push(...docsFiles(p));
    else if (d.name.endsWith(".md")) out.push(p.split("\\").join("/"));
  }
  return out.sort();
}

/** The September design archive — pinned BY NAME. A new file anywhere
 *  under docs/ (including here) fails the census until the index or the
 *  archive list is deliberately grown; hiding is never automatic. */
const ARCHIVE = [
  "docs/superpowers/PROGRESS.md",
  "docs/superpowers/plans/2026-09-23-classifier-dashboard.md",
  "docs/superpowers/specs/2026-09-23-classifier-dashboard-design.md",
];

describe("the README docs index — nothing ships where the map doesn't show", () => {
  const ALL = docsFiles();

  it("the docs census is the known year-end corpus (a new doc must join the index)", () => {
    const fresh = ALL.filter((f) => !ARCHIVE.includes(f));
    expect(fresh.length, "indexed-or-new docs on disk").toBeGreaterThanOrEqual(14);
  });

  it("every non-archive doc is indexed by path in the README", () => {
    for (const f of ALL) {
      if (ARCHIVE.includes(f)) continue;
      expect(README, `${f} exists but the README never links it — orphan doc`).toContain(f);
    }
  });

  it("the archive itself is a pinned list, and no file hides in it unlisted", () => {
    const inArchive = ALL.filter((f) => f.startsWith("docs/superpowers/"));
    expect(inArchive.sort()).toEqual([...ARCHIVE].sort());
  });

  it("every README link that points into docs/ resolves on disk", () => {
    const links = [...README.matchAll(/\]\((docs\/[^)\s]+)\)/g)].map((m) => m[1]);
    expect(links.length, "README should link the docs at all").toBeGreaterThanOrEqual(15);
    for (const l of links) {
      const p = l.endsWith("/") ? l.slice(0, -1) : l;
      expect(existsSync(p), `README links a dead path: ${l}`).toBe(true);
    }
  });
});

describe("the case-study shelf — five studies, counted from the tree", () => {
  const studies = readdirSync("docs/CASE-STUDIES")
    .filter((f) => /^\d.*\.md$/.test(f))
    .sort();

  it("the README's study census matches the shelf", () => {
    expect(studies.length).toBe(5);
    // the index says "five studies" — and names the shelf file-for-file
    expect(README).toContain("five studies");
    for (const s of studies) {
      expect(README, `case study ${s} not linked from the README`).toContain(
        `docs/CASE-STUDIES/${s}`,
      );
    }
  });

  it("study numbers are dense: 01…NN, no gaps, no duplicates", () => {
    const nums = studies.map((s) => Number(s.slice(0, 2)));
    expect(nums).toEqual(nums.map((_, i) => i + 1));
  });
});

describe("receipts — no orphan evidence, no phantom citations", () => {
  const RECEIPT_DIR = "docs/CASE-STUDIES/receipts";
  const receipts = readdirSync(RECEIPT_DIR).filter((f) => f.endsWith(".json")).sort();

  const prose = readdirSync("docs/CASE-STUDIES")
    .filter((f) => f.endsWith(".md"))
    .map((f) => readFileSync(join("docs/CASE-STUDIES", f), "utf8"))
    .join("\n");

  const suites = readdirSync("lib/__tests__")
    .filter((f) => /^case-studies.*\.test\.ts$/.test(f))
    .map((f) => readFileSync(join("lib/__tests__", f), "utf8"))
    .join("\n");

  it("the shelf carries the whole December receipt family", () => {
    expect(receipts.length).toBeGreaterThanOrEqual(15);
  });

  it("every receipt on disk is cited by a case study or its teeth suite", () => {
    for (const r of receipts) {
      const cited = prose.includes(r) || suites.includes(r);
      expect(cited, `${r} sits on the shelf uncited — orphan evidence`).toBe(true);
    }
  });

  it("every receipts/<name>.json the prose cites exists (no phantom receipts)", () => {
    const cited = [...prose.matchAll(/receipts\/([^\s)`]+\.json)/g)].map((m) => m[1]);
    expect(cited.length).toBeGreaterThanOrEqual(10);
    for (const c of new Set(cited)) {
      expect(existsSync(join(RECEIPT_DIR, c)), `prose cites a missing receipt: ${c}`).toBe(true);
    }
  });

  it("receipt names are honest: dated 2026-12-xx (the December runs), json end", () => {
    for (const r of receipts) {
      expect(r, `${r} malformed`).toMatch(/^[a-z0-9-]+-2026-12-\d\d\.json$/);
    }
  });
});
