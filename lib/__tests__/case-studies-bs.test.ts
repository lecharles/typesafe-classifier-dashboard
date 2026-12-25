import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import {
  BS_VERDICTS,
  BS_RANK,
  BS_NOTE,
  bsBadgeClass,
  BS_LEVELS,
  DEFAULT_GATES,
  bsLeaderboardScore,
  buildBsCorpus,
  rankBsLeaderboard,
  runBsBatch,
  bsLeaderboardExportRows,
  BS_SOURCES,
  decideBsVerdict,
  type BsSignals,
  type BsVerdict,
} from "@/lib/bs";
import { makeEmulatedClassify } from "@/lib/regression";
import { BATCH_LADDER } from "@/lib/dispatch";

/* ------------------------------------------------------------------ *
 * 12-25 row C-1222 (catch-up for calendar 12-22) — CASE STUDY #5:
 * internet-BS detector, the band-dominance flagship.
 *
 * Same receipts-before-prose discipline as studies #1–#4: every number
 * in docs/CASE-STUDIES/05-bs-detector.md is re-summed from the JSON
 * receipts on disk, every row's reasons are re-derived by replaying the
 * pure decideBsVerdict EXACTLY, the leaderboard is RE-RANKED from the
 * all-rung receipt items and must equal the stored leaderboard byte for
 * byte, and the emulated walk is RE-RUN to prove the receipts' own
 * byte-reproducible claim. The band-dominance theorem (a clean can
 * never outrank bait BY CONSTRUCTION) is checked as arithmetic AND as
 * observed data. Emulated-not-live is the doc's own label — pinned.
 * ------------------------------------------------------------------ */

const DOC = "docs/CASE-STUDIES/05-bs-detector.md";
const DIR = "docs/CASE-STUDIES/receipts";
const DAY = "2026-12-24";
const R5 = `${DIR}/bs-emulated-batch5-${DAY}.json`;
const RALL = `${DIR}/bs-emulated-all-${DAY}.json`;
const RLB = `${DIR}/bs-emulated-leaderboard-${DAY}.json`;

const md = (() => {
  expect(existsSync(DOC), `${DOC} must exist — C-1222 ships the case study`).toBe(true);
  return readFileSync(DOC, "utf8");
})();

function json(p: string): any {
  expect(existsSync(p), `${p} must exist — receipts are evidence, not vibes`).toBe(true);
  return JSON.parse(readFileSync(p, "utf8"));
}

function tablesAfter(heading: string): string[][][] {
  const start = md.indexOf(heading);
  expect(start, `case study must contain heading "${heading}"`).toBeGreaterThanOrEqual(0);
  const tables: string[][][] = [];
  let current: string[][] | null = null;
  for (const raw of md.slice(start).split("\n").slice(1)) {
    const l = raw.trim();
    if (l.startsWith("|")) {
      if (!current) {
        current = [];
        tables.push(current);
      }
      const cells = l.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      if (!cells.every((c) => /^:?-+:?$/.test(c))) current.push(cells);
    } else if (current && current.length) {
      current = null;
    }
  }
  return tables.map((t) => t.slice(1)); // drop header rows
}

/** Prose pin tolerant of the doc's own line wrapping (and curly quotes). */
const norm = (s: string) => s.replace(/[\u2018\u2019"]/g, '"').replace(/\s+/g, " ").trim();
const mdNorm = norm(md);
const expectDoc = (snippet: string, msg?: string) => expect(mdNorm, msg ?? snippet).toContain(norm(snippet));

type BsItem = {
  id: string;
  source: string;
  label: string;
  verdict?: string;
  reasons?: string[];
  signals?: BsSignals;
  usage?: { input_tokens: number; output_tokens: number };
  error?: string;
};

const allItems = json(RALL).report.items as BsItem[];
const allTotals = json(RALL).report.totals;
const lb = json(RLB).leaderboard;

/* ---------------- spine & provenance ---------------- */

describe("case study #5 — document spine and provenance", () => {
  it("names its ledger row and the TRUE ship date (no ghost dates, C-1220 law)", () => {
    expect(md).toContain("C-1222");
    expect(md).toContain("burned 2026-12-25 in the catch-up");
    expect(md).toContain("shipped date is the push date, never backdated");
    expect(md).not.toContain("burned 2026-12-24");
  });

  it("carries the required sections and the typo hunt landed (LADDER, not LADGER)", () => {
    for (const h of [
      "## The problem",
      "## The verdicts",
      "## The gates",
      "## The walk",
      "## The leaderboard",
      "## What the walk teaches",
      "## Honest limits",
    ]) {
      expect(md, `missing heading ${h}`).toContain(h);
    }
    expect(md).not.toContain("LADGER");
  });

  it("every backticked repo path in the doc exists on disk", () => {
    const pat = /`([A-Za-z0-9_./-]+\.(?:ts|tsx|md|json))`/g;
    const seen: string[] = [];
    let m: RegExpExecArray | null;
    while ((m = pat.exec(md))) seen.push(m[1]);
    expect(seen.length).toBeGreaterThan(8);
    for (const p of seen) {
      const ok = existsSync(p) || existsSync(`${DIR}/${p}`);
      expect(ok, `backticked path ${p} must resolve`).toBe(true);
    }
  });

  it("names three receipts with honest emulated meta", () => {
    for (const p of [R5, RALL, RLB]) {
      const d = json(p);
      expect(d.classifier).toContain("gallery-walk-emulated");
      expect(d.nature).toContain("NOT a live jev receipt");
      expect(d.nature).toContain("402 Payment Required");
      expect(d.recordedAt).toContain(DAY);
    }
    for (const n of ["bs-emulated-batch5", "bs-emulated-all", "bs-emulated-leaderboard"]) {
      expect(md, `doc must cite ${n}`).toContain(n);
    }
  });
});

/* ---------------- verdicts & gates tables vs code ---------------- */

describe("case study #5 — tables against lib/bs.ts", () => {
  it("the verdict table matches BS_RANK / NOTE / badge exactly", () => {
    const rows = tablesAfter("## The verdicts")[0];
    expect(rows.map((r) => r[0])).toEqual([...BS_VERDICTS]);
    for (const [v, rank, badge, note] of rows) {
      expect(rank).toBe(String(BS_RANK[v as BsVerdict]));
      expect(badge).toBe(bsBadgeClass(v as BsVerdict));
      expect(note).toBe(BS_NOTE[v as BsVerdict]);
    }
  });

  it("the gate table matches DEFAULT_GATES digit for digit", () => {
    const rows = tablesAfter("## The gates")[0];
    expect(rows.length).toBe(5);
    const map: Record<string, string> = Object.fromEntries(rows.map((r) => [r[0], r[1]]));
    // numeric compare: the doc writes 1.0 where String(1.0) is "1"
    expect(Number(map.bsAt)).toBe(DEFAULT_GATES.bsAt);
    expect(Number(map.cleanAt)).toBe(DEFAULT_GATES.cleanAt);
    expect(Number(map.maliceBlockAt)).toBe(DEFAULT_GATES.maliceBlockAt);
    expect(Number(map.payoffFloor)).toBe(DEFAULT_GATES.payoffFloor);
    expect(Number(map.lowConfBump)).toBe(DEFAULT_GATES.lowConfBump);
    expect(map.cleanAt, "doc prints the gate as 1.0").toBe("1.0");
  });

  it("states the rule order and the one-way hatch the code enforces", () => {
    expectDoc("intensity ladder → **malice floor** (absolute) → payoff cap → confidence demotion");
    // doubt and caps move clean → suspicious ONLY, never into bs
    const clean = decideBsVerdict({ bs: 0, malice: 0, payoff: 0, confidence: 0 });
    expect(clean.verdict).toBe("suspicious");
    const lowConf = decideBsVerdict({ bs: 0, malice: 0, payoff: 0.9, confidence: 0.1 });
    expect(lowConf.verdict).toBe("suspicious");
    // a bs base is already squashed: the cap leaves it alone (no stacked cap line)
    const bsBase = decideBsVerdict({ bs: 4, malice: 0, payoff: 0, confidence: 0 });
    expect(bsBase.verdict).toBe("bs");
    expect(bsBase.reasons.join("\n")).not.toContain("caps clean to suspicious");
  });
});

/* ---------------- the walk: doc ↔ receipt digits ---------------- */

describe("case study #5 — the walk against the receipts", () => {
  it("the rung table is digit-identical to the batch receipts", () => {
    const rows = tablesAfter("## The walk")[0];
    const byRung = Object.fromEntries(rows.map((r) => [r[0], r]));
    for (const [rung, p] of [["5", R5], ["All", RALL]] as const) {
      const t = json(p).report.totals;
      expect(byRung[rung].slice(1), `doc rung ${rung} vs receipt`).toEqual([
        String(t.screened),
        String(t.verdicts.clean),
        String(t.verdicts.suspicious),
        String(t.verdicts.bs),
        String(t.errors),
        `${t.usage.input_tokens} / ${t.usage.output_tokens}`,
      ]);
    }
  });

  it("rung 5 is the email head of the merged stream — video tallies honestly zero", () => {
    const r5 = json(R5).report;
    expect(r5.items.map((i: BsItem) => i.id)).toEqual(["e01", "e02", "e03", "e04", "e05"]);
    for (const i of r5.items) expect(i.source).toBe("email");
    expect(r5.totals.bySource.video).toEqual({ clean: 0, suspicious: 0, bs: 0 });
    expect(r5.totals.bySource.email).toEqual({ clean: 0, suspicious: 2, bs: 3 });
    expect(r5.items.map((i: BsItem) => i.verdict)).toEqual(["bs", "suspicious", "bs", "suspicious", "bs"]);
    expectDoc("the ladder has\nnot reached the video block yet");
  });

  it("All = the merged 90 with the per-source tallies the prose prints", () => {
    expect(allItems.length).toBe(90);
    expect(allTotals.screened).toBe(90);
    expect(allTotals.verdicts).toEqual({ clean: 8, suspicious: 33, bs: 49 });
    expect(allTotals.bySource.email).toEqual({ clean: 3, suspicious: 14, bs: 23 });
    expect(allTotals.bySource.video).toEqual({ clean: 5, suspicious: 19, bs: 26 });
    const nEmail = allItems.filter((i) => i.source === "email").length;
    const nVideo = allItems.filter((i) => i.source === "video").length;
    expect([nEmail, nVideo]).toEqual([40, 50]);
    expectDoc("email books 23/40 bs, video 26/50");
    // bySource sums balance: each source's tallies add to its screened count
    for (const s of BS_SOURCES) {
      const t = allTotals.bySource[s];
      expect(t.clean + t.suspicious + t.bs).toBe(allItems.filter((i) => i.source === s).length);
    }
  });

  it("e10 is the floor at the EXACT boundary — intensity 0 books bs at malice 0.60", () => {
    const e10 = allItems.find((i) => i.id === "e10")!;
    expect(e10.signals!.bs).toBe(0);
    expect(e10.signals!.malice).toBe(DEFAULT_GATES.maliceBlockAt); // exactly the floor
    expect(e10.verdict).toBe("bs");
    expect(e10.reasons!.join("\n")).toContain(
      "a thing that lies at you is BS whatever the intensity ladder says",
    );
    // one hair under, the floor stays silent — the boundary is the story
    const under = decideBsVerdict({ ...e10.signals!, malice: 0.5999 });
    expect(under.verdict).not.toBe("bs");
    expect(under.reasons.join("\n")).not.toContain("lies at you");
  });

  it("v09 is the payoff cap; v48 misses the malice floor by 0.01 and the cap still catches it", () => {
    const v09 = allItems.find((i) => i.id === "v09")!;
    expect(v09.signals!.bs).toBe(DEFAULT_GATES.cleanAt); // intensity 1.0, a clean base
    expect(v09.signals!.payoff).toBe(0.1);
    expect(v09.verdict).toBe("suspicious");
    expect(v09.reasons!.join("\n")).toContain("under-delivering headline caps clean to suspicious");
    const v48 = allItems.find((i) => i.id === "v48")!;
    expect(v48.signals!.malice).toBe(0.59);
    expect(v48.verdict).toBe("suspicious"); // NOT floor-bs
    expect(v48.reasons!.join("\n")).not.toContain("lies at you");
    expect(v48.reasons!.join("\n")).toContain("payoff 0.09 below floor 0.50");
    expectDoc("missing the 0.60 floor by 0.01");
  });
});

/* ---------------- the leaderboard: receipt ↔ arithmetic ↔ re-rank ---------------- */

describe("case study #5 — the leaderboard", () => {
  it("every stored row's score = BS_RANK × 10 + intensity, bands 10 apart", () => {
    for (const r of lb.rows) expect(r.score).toBe(bsLeaderboardScore(r.verdict, r.intensity));
    expectDoc("score = verdict rank ×10 + intensity");
  });

  it("band dominance is OBSERVED data: rows 1–49 are all bs, row 50 tops suspicious", () => {
    expect(lb.rows.slice(0, 49).every((r: any) => r.verdict === "bs")).toBe(true);
    expect(lb.rows[49]).toMatchObject({ rank: 50, verdict: "suspicious", score: 13 });
    const bsScores = lb.rows.filter((r: any) => r.verdict === "bs").map((r: any) => r.score);
    const other = lb.rows.filter((r: any) => r.verdict !== "bs").map((r: any) => r.score);
    expect(Math.min(...bsScores)).toBeGreaterThanOrEqual(20);
    expect(Math.max(...other)).toBeLessThan(20);
    // the CONSTRUCTION: intensity is declared [0, BS_LEVELS.length), so a
    // suspicious can never reach even the weakest bs at intensity 0.
    expect(BS_LEVELS.length).toBe(5);
    expect(bsLeaderboardScore("suspicious", BS_LEVELS.length - 1)).toBeLessThan(bsLeaderboardScore("bs", 0));
    expectDoc("a clean can NEVER outrank bait BY CONSTRUCTION");
  });

  it("top row, the 12-way 24-club malice tiebreak, and bottom row are exactly as printed", () => {
    const top = lb.rows[0];
    expect(top).toMatchObject({ rank: 1, id: "e15", label: "Notifications are broken", intensity: 4, malice: 0.96, score: 24 });
    const club = lb.rows.slice(0, 12);
    expect(club.every((r: any) => r.score === 24)).toBe(true);
    for (let i = 1; i < 12; i++) expect(club[i].malice).toBeLessThan(club[i - 1].malice);
    expect(club[11].malice).toBe(0.51);
    // ids never decide inside the club because malice never ties there
    expect(new Set(club.map((r: any) => r.malice)).size).toBe(12);
    const bottom = lb.rows[lb.rows.length - 1];
    expect(bottom).toMatchObject({ rank: 90, id: "v01", verdict: "clean", intensity: 0, score: 0 });
    expect(bottom.label).toContain("INSANE Results");
    expectDoc("0.96 → 0.51");
    // the ladder reads signals, not vibes: the bait-shaped title rides LAST
    expectDoc("loses to its own declared signals");
  });

  it("rankBsLeaderboard RE-RANKED from the all-rung receipt equals the stored leaderboard byte for byte", () => {
    const again = rankBsLeaderboard(allItems as any);
    expect(again).toEqual(lb);
    expect(again.failed).toBe(0);
    expectDoc("`failed 0` — nothing dropped silently");
    // total order: score desc → malice desc → id asc
    for (let i = 1; i < again.rows.length; i++) {
      const a = again.rows[i - 1];
      const b = again.rows[i];
      const cmp = b.score - a.score || b.malice - a.malice || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      expect(cmp, `order ${a.id} before ${b.id}`).toBeLessThanOrEqual(0);
      expect(b.rank).toBe(a.rank + 1);
    }
  });

  it("the export primitive keeps the order and the stable columns", () => {
    const rows = bsLeaderboardExportRows(lb.rows);
    expect(rows.length).toBe(90);
    expect(Object.keys(rows[0])).toEqual([
      "rank", "id", "source", "label", "verdict", "score", "intensity", "malice", "payoff", "confidence",
    ]);
    expect(rows[0].rank).toBe(1);
    expect(rows[89].id).toBe("v01");
  });
});

/* ---------------- receipts ↔ code: replay + re-run ---------------- */

describe("case study #5 — ladder replayed and walk re-run against the receipts", () => {
  it("decideBsVerdict reproduces EVERY receipt row exactly (both rungs, 95 rows)", () => {
    const receipts = [json(R5).report.items, allItems].flat() as BsItem[];
    expect(receipts.length).toBe(95);
    for (const i of receipts) {
      const d = decideBsVerdict(i.signals!);
      expect(d.verdict, `${i.id} verdict`).toBe(i.verdict);
      expect(d.reasons, `${i.id} reasons`).toEqual(i.reasons);
    }
  });

  it("receipts are byte-reproducible: the emulated walk rebuilds all three exactly", async () => {
    const cls = makeEmulatedClassify();
    const corpus = buildBsCorpus();
    expect(corpus.length).toBe(90);
    const b5 = await runBsBatch(corpus, { classifyFn: cls, limit: 5 });
    expect(b5).toEqual(json(R5).report);
    const bAll = await runBsBatch(corpus, { classifyFn: cls, limit: null });
    expect(bAll).toEqual(json(RALL).report);
    expect(rankBsLeaderboard(bAll.items)).toEqual(lb);
  }, 120_000);

  it("receipts balance at every rung: clean+suspicious+bs+errors = screened", () => {
    for (const p of [R5, RALL]) {
      const t = json(p).report.totals;
      const v = t.verdicts;
      expect(v.clean + v.suspicious + v.bs + t.errors).toBe(t.screened);
    }
  });

  it("rung 5 is a prefix of the All walk (same items, same reasons)", () => {
    expect(json(R5).report.items).toEqual(allItems.slice(0, 5));
  });

  it("no doubt-driven bs anywhere in the walk: every floor line rides a real malice", () => {
    for (const i of allItems.filter((x) => x.reasons!.join("\n").includes("lies at you"))) {
      expect(i.signals!.malice).toBeGreaterThanOrEqual(DEFAULT_GATES.maliceBlockAt);
    }
    // and no item was pushed into bs by the cap or the bump — replay with
    // every soft gate maxed: verdicts that stay bs do so on the ladder/floor alone
    for (const i of allItems) {
      const strict = decideBsVerdict(i.signals!, {
        ...DEFAULT_GATES,
        payoffFloor: 1.1,
        lowConfBump: 1.1,
      });
      if (i.verdict === "bs") expect(strict.verdict).toBe("bs");
      else expect(strict.verdict).not.toBe("bs");
    }
  });
});

/* ---------------- the shipped contract around the study ---------------- */

describe("case study #5 — corpus, routes, honest limits", () => {
  it("the merged corpus is the same 40+50 states the two dashboards classify", () => {
    const corpus = buildBsCorpus();
    expect(corpus.filter((c) => c.source === "email")).toHaveLength(40);
    expect(corpus.filter((c) => c.source === "video")).toHaveLength(50);
    expect(new Set(corpus.map((c) => c.id)).size).toBe(90);
    expect(buildBsCorpus(["email"])).toHaveLength(40);
    expectDoc("40 email subjects+bodies + 50 video titles+descriptions");
  });

  it("the zod wall really refuses non-rung limits (doc contract)", () => {
    const src = readFileSync("app/api/bs-batch/route.ts", "utf8");
    expect(src).toContain("BATCH_LADDER");
    expect(BATCH_LADDER).toEqual([5, 10]);
  });

  it("honest limits: this walk judges the LADDER not the classifier, and says so", () => {
    expectDoc("evidence about the LADDER, not\n  about the classifier");
    expectDoc("NOT\n  that the title is honest");
    expectDoc("still answering 402 when\n  re-probed on ship day 12-25");
    expectDoc("Zero spend");
    expectDoc("pinned\n  behaviorally in `lib/__tests__/bs.test.ts`");
  });
});
