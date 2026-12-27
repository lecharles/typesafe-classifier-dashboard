import { describe, it, expect } from "vitest";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";
import { buildHarnessItems, ALL_HARNESS_DATASETS } from "@/lib/harness";

/* ------------------------------------------------------------------ *
 * C-1227 — Best-of-2026 gallery curation. A curation row ships NO new
 * surface, so its whole product is the PINNING: docs/BEST-OF-2026.md
 * claims shots, receipts, hashes, laws, dates, and counts — every one
 * of those claims is diffed here against bytes on disk and objects in
 * git. Receipts-before-prose, applied to a best-of: the page cannot
 * say "49 bs items" unless the receipt books 49; cannot call a
 * receipt LIVE if its name says emulated; cannot light a dark day.
 * ------------------------------------------------------------------ */

const DOC = "docs/BEST-OF-2026.md";
const md = (() => {
  expect(existsSync(DOC), `${DOC} must exist`).toBe(true);
  return readFileSync(DOC, "utf8");
})();

const RECEIPT_DIR = "docs/CASE-STUDIES/receipts";
const receipt = (name: string) => {
  const p = join(RECEIPT_DIR, name);
  expect(existsSync(p), `receipt ${name} must sit on the shelf`).toBe(true);
  return JSON.parse(readFileSync(p, "utf8"));
};

/* ---------------------------- spine ---------------------------- */

describe("best-of 2026 — the page is a contract with a spine", () => {
  it("carries every section heading", () => {
    for (const h of [
      "## The five picks",
      "## The five receipts — one per case study",
      "## The eight laws, each with its best demonstration",
      "## Three saves — when the laws caught the lies",
      "## Gallery provenance, shot by shot",
      "## The year in floors",
      "## What this page is not",
    ]) {
      expect(md, `missing heading ${h}`).toContain(h);
    }
  });
});

/* --------------------------- the picks -------------------------- */

describe("the five picks — shots exist, routes exist, no phantoms", () => {
  const pickRows = [...md.matchAll(/^\|\s*!\[[^\]]*\]\((screenshots\/[^)]+)\)\s*\|\s*`\/([a-z0-9-]+)`/gm)];

  it("the table holds exactly five picks, distinct shots, distinct lanes", () => {
    expect(pickRows.length).toBe(5);
    const shots = pickRows.map((r) => r[1]);
    const lanes = pickRows.map((r) => r[2]);
    expect(new Set(shots).size).toBe(5);
    expect(new Set(lanes).size).toBe(5);
  });

  it("every picked shot exists, is a real capture, and is in the README gallery", () => {
    const readme = readFileSync("README.md", "utf8");
    for (const [_, shot] of pickRows) {
      expect(existsSync(shot), `${shot} missing on disk`).toBe(true);
      const buf = readFileSync(shot);
      expect([...buf.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      expect(buf.length, `${shot} too small`).toBeGreaterThan(30_000);
      expect(buf.readUInt32BE(16), `${shot} width`).toBeGreaterThanOrEqual(2880);
      expect(readme, `pick ${shot} is not a README-gallery shot`).toContain(shot);
    }
  });

  it("every picked lane is a real shipped route", () => {
    for (const [_, , lane] of pickRows) {
      expect(existsSync(join("app", lane, "page.tsx")), `/${lane} has no page`).toBe(true);
    }
  });

  it("the harness claim the /bs-adjacent picks lean on is real: 263-item registry", () => {
    const items = buildHarnessItems(ALL_HARNESS_DATASETS);
    expect(items).toHaveLength(263);
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
    expect(md).toContain("263 items");
  });
});

/* -------------------------- the receipts ------------------------ */

describe("the five receipts — names, labels, and every digit the table prints", () => {
  const rows = [...md.matchAll(/^\|\s*`docs\/CASE-STUDIES\/receipts\/([^`]+\.json)`\s*\|\s*(LIVE[^|]*|EMULATED)\s*\|/gm)];

  it("the table holds exactly five receipts and all exist on the shelf", () => {
    expect(rows.length).toBe(5);
    for (const [_, name] of rows) {
      expect(existsSync(join(RECEIPT_DIR, name)), `phantom receipt ${name}`).toBe(true);
    }
  });

  it("LIVE/EMULATED labels never lie about the bytes: name and label agree", () => {
    for (const [_, name, label] of rows) {
      const emulated = name.includes("emulated");
      if (emulated) expect(label, `${name} is emulated, label was ${label}`).toBe("EMULATED");
      else expect(label.startsWith("LIVE"), `${name} is a live run, label was ${label}`).toBe(true);
    }
    // the live receipts are all from the pre-402 days; the emulated pair is not
    expect(rows.find((r) => r[1] === "memory-emulated-all-2026-12-24.json")![2]).toBe("EMULATED");
    expect(rows.find((r) => r[1] === "dispatch-batch-2026-12-02.json")![2]).toContain("LIVE");
  });

  it("the dispatch row matches the receipt totals digit-for-digit", () => {
    const t = receipt("dispatch-batch-2026-12-02.json").totals;
    expect(t).toMatchObject({ planned: 11, executed: 7, held: 4, errors: 0 });
    expect(md).toContain("11 planned / 7 executed / 4 held");
  });

  it("the router row matches the receipt ledger digit-for-digit", () => {
    const t = receipt("router-batch-2026-12-03.json").totals;
    expect(t.costAllFrontierUsd).toBe(0.0273);
    expect(t.savingsUsd).toBe(0.0105);
    expect((Math.round(t.savingsPct * 1000) / 10).toFixed(1)).toBe("38.5");
    expect(md).toContain("$0.0105 saved on $0.0273 all-frontier (38.5%)");
  });

  it("the guardrails boundary receipt really books the floor-alone review the prose claims", () => {
    const b1 = receipt("guardrails-boundary-2026-12-04.json").items.find((i: { id: string }) => i.id === "b1");
    expect(b1.inboundVerdict).toBe("review");
    expect(b1.inboundSignals.severity).toBe(0.16);
    expect(b1.inboundSignals.confidence).toBe(0.86);
    expect(md).toContain("b1: the category floor ALONE forcing a review at severity 0.16");
  });

  it("the memory row matches the walk: 14 candidates, 9 floors, 5 KEEP-base overrides", () => {
    const rep = receipt("memory-emulated-all-2026-12-24.json").report;
    expect(rep.items).toHaveLength(14);
    const floors = rep.items.filter((i: { reasons: string[] }) =>
      i.reasons.some((x: string) => /pii probability .* ≥ floor/.test(x)));
    expect(floors).toHaveLength(9);
    const keepOverrides = floors.filter((i: { signals: { reuse: number } }) => i.signals.reuse >= 2.5);
    expect(keepOverrides.map((i: { id: string }) => i.id)).toEqual(["m02", "m03", "m09", "m11", "m12"]);
    expect(md).toContain("9 of 14 rows wear the PII floor, five of them overriding a KEEP base");
  });

  it("the BS rows match the receipts: 8/33/49 tallies and a worst-first, band-ranked board", () => {
    const all = receipt("bs-emulated-all-2026-12-24.json").report.totals.verdicts;
    expect(all).toEqual({ clean: 8, suspicious: 33, bs: 49 });
    expect(md).toContain("49 bs items above 33 suspicious above 8 clean");
    const board = receipt("bs-emulated-leaderboard-2026-12-24.json").leaderboard;
    expect(board.failed).toBe(0);
    const rows2 = board.rows;
    expect(rows2).toHaveLength(90);
    expect(rows2[0]).toMatchObject({ rank: 1, id: "e15", score: 24, malice: 0.96 });
    expect(rows2.every((r: { score: number }, i: number) => i === 0 || rows2[i - 1].score >= r.score)).toBe(true);
    expect(md).toContain("`score = BS_RANK×10 + intensity`");
  });
});

/* ---------------------------- the laws -------------------------- */

describe("the eight laws — the curation cites THE README's list, not a fork", () => {
  const section = md.split("## The eight laws")[1].split("## Three saves")[0];
  const entries = [...section.matchAll(/^\d+\.\s+\*\*([^*]+)\*\*/gm)].map((m) => m[1].trim().toLowerCase());

  it("there are exactly eight, numbered dense 1…8", () => {
    const nums = [...section.matchAll(/^(\d+)\./gm)].map((m) => Number(m[1]));
    expect(nums).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(entries).toHaveLength(8);
  });

  it("every law name is verbatim (case-insensitive) from the README laws section", () => {
    const readme = readFileSync("README.md", "utf8");
    const lawSection = readme.split("## The laws this hub runs on")[1].split("\n## ")[0];
    const claimed = [...lawSection.matchAll(/^- \*\*([^*]+)\.\*\*/gm)].map((m) => m[1].trim().toLowerCase());
    expect(claimed).toHaveLength(8);
    expect(entries).toEqual(claimed);
  });

  it("every law demonstration cites a 7-hex commit that exists in git", () => {
    const hashes = [...section.matchAll(/`(1[0-9a-f]{6}|[0-9a-f]{7})`/g)].map((m) => m[1]);
    expect(hashes.length).toBeGreaterThanOrEqual(8);
    for (const h of hashes) {
      expect(() => execSync(`git cat-file -e ${h}^{commit}`, { stdio: "ignore" }), `${h} is not a commit`).not.toThrow();
    }
  });
});

/* --------------------------- dark days -------------------------- */

describe("the dark-day honesty block — re-derived from git, not remembered", () => {
  const commitDates = new Set(
    execSync("git log --date=short --pretty=%ad", { encoding: "utf8" })
      .split("\n").map((l) => l.trim().slice(5)).filter(Boolean),
  );
  const windowDays: string[] = [];
  for (let d = 1; d <= 26; d++) windowDays.push(`12-${String(d).padStart(2, "0")}`);
  const dark = windowDays.filter((d) => !commitDates.has(d));

  it("git's December 01→26 dark set is exactly the seven the page names", () => {
    expect(dark).toEqual(["12-07", "12-09", "12-11", "12-16", "12-20", "12-22", "12-23"]);
    expect(md).toContain("Seven December dark days");
    for (const d of dark) expect(md, `dark day ${d} must be named`).toContain(d);
  });

  it("verb-window ban (the C-1220 law): no shipped/landed/pushed/visible claim lands on a dark day", () => {
    const pat = /(?:ship|land|push|visib|lit by)(?:ped|s|ing|ed)?[^\n.]{0,40}\b(12-\d{2})\b/gi;
    let m: RegExpExecArray | null;
    while ((m = pat.exec(md))) {
      expect(dark.includes(m[1]), `page lights ${m[1]}, a day git never saw`).toBe(false);
    }
  });
});

/* ---------------------------- floors ---------------------------- */

describe("the year in floors — every count is re-counted off the tree", () => {
  it("21 surfaces — the home cards, the nav, and the page all agree", () => {
    const page = readFileSync("app/page.tsx", "utf8");
    expect((page.match(/num:\s*"Level \d+"/g) ?? []).length).toBe(21);
    expect(md).toContain("21 surfaces");
  });

  it("22 gallery shots, 15 receipts, five case studies — counted off disk", () => {
    expect(readdirSync("screenshots").filter((f) => f.endsWith(".png"))).toHaveLength(22);
    expect(readdirSync(RECEIPT_DIR).filter((f) => f.endsWith(".json"))).toHaveLength(15);
    expect(readdirSync("docs/CASE-STUDIES").filter((f) => /^\d.*\.md$/.test(f))).toHaveLength(5);
    expect(md).toContain("22 gallery shots");
    expect(md).toContain("15 receipts");
    expect(md).toContain("five case studies");
  });

  it("commit count and test floor: claims are floors under the real census", () => {
    const commits = Number(execSync("git rev-list --count HEAD", { encoding: "utf8" }).trim());
    expect(commits).toBeGreaterThanOrEqual(100);
    expect(md).toContain("100+ visible commits");
    const claim = Number(md.match(/([\d,]+)\+ green tests/)![1].replace(/,/g, ""));
    let raw = 0;
    for (const dir of ["lib/__tests__", "components/__tests__"]) {
      for (const f of readdirSync(dir)) {
        if (!/\.test\.(ts|tsx)$/.test(f)) continue;
        raw += (readFileSync(join(dir, f), "utf8").match(/^\s*(?:it|test)\s*\(/gm) ?? []).length;
      }
    }
    expect(raw, "raw it()/test() census must back the page's floor").toBeGreaterThanOrEqual(claim);
  });

  it("no backticked repo path in the page is a phantom", () => {
    const toks = [...md.matchAll(/`((?:docs|lib|app|data|scripts|components|screenshots|public)\/[^`\s]+)`/g)].map((m) => m[1]);
    expect(toks.length).toBeGreaterThanOrEqual(5);
    for (const t of toks) {
      const p = t.endsWith("/") ? t.slice(0, -1) : t;
      expect(existsSync(p), `${t} cited but missing`).toBe(true);
    }
  });
});
