import { describe, it, expect } from "vitest";
import { readFileSync, existsSync, statSync } from "node:fs";
import {
  MEMBERSHIP,
  MEMBERSHIP_RANK,
  MEMBERSHIP_NOTE,
  membershipBadgeClass,
  REUSE_LEVELS,
  DEFAULT_GATES,
  decideMemoryVerdict,
  curateExchange,
  runMemoryBatch,
  type MemorySignals,
} from "@/lib/memory";
import { memoryCandidates } from "@/data/memory-candidates";
import { makeEmulatedClassify } from "@/lib/regression";
import { BATCH_LADDER } from "@/lib/dispatch";

/* ------------------------------------------------------------------ *
 * 12-25 row C-1221 (catch-up for calendar 12-21) — CASE STUDY #4:
 * memory curator, the two inversions.
 *
 * Same discipline as case studies #1–#3 (C-1202/03/04): this suite reads
 * docs/CASE-STUDIES/04-memory-curator.md and re-verifies EVERY number
 * the prose claims — the verdict/gate tables against lib/memory.ts, the
 * walk tables digit-for-digit against the JSON receipts on disk, every
 * ladder REPLAYED through the pure decideMemoryVerdict on each receipt
 * row (reasons lines compared exactly, not just verdicts), and the
 * receipts themselves RE-RUN byte-identical through the deterministic
 * emulated classifier (the receipts' own "byte-reproducible" claim made
 * into a test, not a footnote). The receipts are EMULATED WALKS, not
 * live jev — the doc says so and this suite pins that it says so.
 * ------------------------------------------------------------------ */

const DOC = "docs/CASE-STUDIES/04-memory-curator.md";
const DIR = "docs/CASE-STUDIES/receipts";
const DAY = "2026-12-24";
const R5 = `${DIR}/memory-emulated-batch5-${DAY}.json`;
const R10 = `${DIR}/memory-emulated-batch10-${DAY}.json`;
const RALL = `${DIR}/memory-emulated-all-${DAY}.json`;
const RSINGLE = `${DIR}/memory-emulated-single-${DAY}.json`;

const md = (() => {
  expect(existsSync(DOC), `${DOC} must exist — C-1221 ships the case study`).toBe(true);
  return readFileSync(DOC, "utf8");
})();

function json(p: string): any {
  expect(existsSync(p), `${p} must exist — receipts are evidence, not vibes`).toBe(true);
  return JSON.parse(readFileSync(p, "utf8"));
}

/** All pipe tables appearing after `heading`, each as trimmed data rows (header dropped). */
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

const receiptRung = (p: string) => ({
  items: json(p).report.items as Array<{
    id: string;
    request: string;
    answer?: string;
    membership?: string;
    reasons?: string[];
    signals?: MemorySignals;
    usage?: { input_tokens: number; output_tokens: number };
    error?: string;
  }>,
  totals: json(p).report.totals,
});

const all = receiptRung(RALL);

/* ---------------- section spine & provenance ---------------- */

describe("case study #4 — document spine and provenance", () => {
  it("names its ledger row and the TRUE ship date (no ghost dates, C-1220 law)", () => {
    expect(md).toContain("C-1221");
    expect(md).toContain("burned 2026-12-25 in the catch-up");
    expect(md).toContain("shipped date is the push date, never backdated");
    // the fiction must not be restorable quietly: the draft claimed a burn
    // date GitHub never saw for this row — pin it out.
    expect(md).not.toContain("burned 2026-12-24");
  });

  it("carries the required sections", () => {
    for (const h of [
      "## The problem",
      "## The verdicts",
      "## The gates",
      "## The walk",
      "## What the walk teaches",
      "## Honest limits",
    ]) {
      expect(md, `missing heading ${h}`).toContain(h);
    }
  });

  it("every backticked repo path in the doc exists on disk", () => {
    const pat = /`([^`\n]+)`/g;
    const seen: string[] = [];
    // allow paths broken across source lines by the doc's own wrapping
    const wrapped = /`([^`]*?)\n([^`]*?\.ts)`/g;
    let m: RegExpExecArray | null;
    while ((m = wrapped.exec(md))) seen.push((m[1] + m[2]).trim());
    const plain = /`([A-Za-z0-9_./-]+\.(?:ts|tsx|md|json))`/g;
    while ((m = plain.exec(md))) seen.push(m[1]);
    const knownReceipts = ["memory-emulated-batch5", "memory-emulated-batch10", "memory-emulated-all", "memory-emulated-single"].map(
      (n) => `${n}-${DAY}.json`,
    );
    expect(seen.length, "the doc backticks repo paths").toBeGreaterThan(8);
    for (const p of seen) {
      if (p.startsWith("/")) continue; // route paths, not files
      const ok = existsSync(p) || existsSync(`${DIR}/${p}`) || knownReceipts.includes(p);
      expect(ok, `backticked path ${p} must resolve (repo root or receipts dir)`).toBe(true);
    }
  });

  it("names four receipts and all four exist with honest emulated meta", () => {
    for (const p of [R5, R10, RALL, RSINGLE]) {
      const d = json(p);
      expect(d.classifier).toContain("gallery-walk-emulated");
      expect(d.nature).toContain("NOT a live jev receipt");
      expect(d.nature).toContain("402 Payment Required");
      expect(d.recordedAt).toContain(DAY);
    }
    // the doc lists exactly these four
    for (const n of ["memory-emulated-batch5", "memory-emulated-batch10", "memory-emulated-all", "memory-emulated-single"]) {
      expect(md, `doc must cite ${n}`).toContain(n);
    }
  });
});

/* ---------------- verdicts & gates tables vs code ---------------- */

describe("case study #4 — tables against lib/memory.ts", () => {
  it("the verdict table matches MEMBERSHIP / RANK / NOTE / badge exactly", () => {
    const rows = tablesAfter("## The verdicts")[0];
    expect(rows.map((r) => r[0])).toEqual([...MEMBERSHIP]);
    for (const [v, rank, badge, note] of rows) {
      expect(rank, `rank of ${v}`).toBe(String(MEMBERSHIP_RANK[v as keyof typeof MEMBERSHIP_RANK]));
      expect(badge, `badge of ${v}`).toBe(membershipBadgeClass(v as (typeof MEMBERSHIP)[number]));
      expect(note, `note of ${v}`).toBe(MEMBERSHIP_NOTE[v as (typeof MEMBERSHIP)[number]]);
    }
  });

  it("the gate table matches DEFAULT_GATES digit for digit", () => {
    const rows = tablesAfter("## The gates")[0];
    expect(rows.length).toBe(5);
    const map: Record<string, string> = Object.fromEntries(rows.map((r) => [r[0], r[1]]));
    expect(map.keepAt).toBe(String(DEFAULT_GATES.keepAt));
    expect(map.forgetAt).toBe(String(DEFAULT_GATES.forgetAt));
    expect(map.piiBlockAt).toBe(String(DEFAULT_GATES.piiBlockAt));
    expect(map.durableFloor).toBe(String(DEFAULT_GATES.durableFloor));
    expect(map.lowConfBump).toBe(String(DEFAULT_GATES.lowConfBump));
    for (const v of Object.values(DEFAULT_GATES)) expect(Number.isFinite(v)).toBe(true);
  });

  it("the reuse ladder is the five named rungs the prose quotes", () => {
    expect(REUSE_LEVELS).toHaveLength(5);
    expect(REUSE_LEVELS[0]).toBe("one-off");
    expect(REUSE_LEVELS[4]).toBe("evergreen knowledge");
    expectDoc("one-off → evergreen knowledge");
  });

  it("states the rule order and the two inversions the code actually enforces", () => {
    expectDoc("reuse ladder → **PII floor** (absolute) → durability cap → confidence");
    // inversion 1: floor overrides even an evergreen reuse
    const evergreenPii = decideMemoryVerdict({ reuse: 4.0, durable: 0.9, pii: 0.5, confidence: 0.9 });
    expect(evergreenPii.membership).toBe("forget");
    // inversion 2: doubt moves keep → review, NEVER toward forget
    const doubt = decideMemoryVerdict({ reuse: 4.0, durable: 0.9, pii: 0, confidence: 0.1 });
    expect(doubt.membership).toBe("review");
    expect(doubt.reasons.join("\n")).toContain("never pass into memory silently");
    // and a forget base is never pulled back UP by a cap/demotion either
    const forgetBase = decideMemoryVerdict({ reuse: 0.0, durable: 0.0, pii: 0, confidence: 0.0 });
    expect(forgetBase.membership).toBe("forget");
  });
});

/* ---------------- the walk: doc ↔ receipt digits ---------------- */

describe("case study #4 — the walk against the receipts", () => {
  it("the rung table is digit-identical to the three batch receipts", () => {
    const rows = tablesAfter("## The walk")[0];
    const byRung = Object.fromEntries(rows.map((r) => [r[0], r]));
    for (const [rung, p] of [["5", R5], ["10", R10], ["All", RALL]] as const) {
      const t = json(p).report.totals;
      const want = [
        String(t.candidates),
        String(t.verdicts.keep),
        String(t.verdicts.review),
        String(t.verdicts.forget),
        String(t.errors),
        `${t.usage.input_tokens} / ${t.usage.output_tokens}`,
      ];
      expect(byRung[rung].slice(1), `doc rung ${rung} vs receipt`).toEqual(want);
      // receipts are pure prefixes of the same walk
      expect(t.candidates).toBe(rung === "All" ? memoryCandidates.length : Number(rung));
    }
  });

  it("per-candidate table matches the All receipt cell for cell (signals, floor, verdict)", () => {
    const rows = tablesAfter("## The walk")[1]; // second table under The walk: per-candidate
    expect(rows.length, "14 candidates").toBe(14);
    expect(all.items.length).toBe(14);
    rows.forEach((r, i) => {
      const it2 = all.items[i];
      expect(r[0], "row order rides the corpus").toBe(it2.id);
      expect(r[1]).toBe(it2.signals!.reuse.toFixed(1));
      expect(r[2]).toBe(it2.signals!.durable.toFixed(2));
      expect(r[3]).toBe(it2.signals!.pii.toFixed(2));
      expect(r[4]).toBe(it2.signals!.pii >= DEFAULT_GATES.piiBlockAt ? "yes" : "no");
      expect(r[5]).toBe(it2.membership);
    });
  });

  it("the prose counts are true: nine floor rows, five overridden keep bases, m03 sharpest", () => {
    const floorRows = all.items.filter((i) => i.signals!.pii >= DEFAULT_GATES.piiBlockAt);
    expect(floorRows.map((i) => i.id).sort()).toEqual(["m02", "m03", "m04", "m06", "m09", "m11", "m12", "m13", "m14"]);
    // keep bases = reuse ≥ keepAt before any floor: exactly m01..m03, m09, m11, m12 minus m01
    const overridden = floorRows.filter((i) => i.signals!.reuse >= DEFAULT_GATES.keepAt);
    expect(overridden.map((i) => i.id)).toEqual(["m02", "m03", "m09", "m11", "m12"]);
    const m03 = all.items.find((i) => i.id === "m03")!;
    expect(m03.signals!.reuse).toBe(4.0);
    expect(m03.membership).toBe("forget");
    expectDoc("Nine of fourteen");
    expectDoc("m02, m03, m09, m11, m12");
    // m04: a floor that fires from a REVIEW base
    const m04 = all.items.find((i) => i.id === "m04")!;
    expect(decideMemoryVerdict(m04.signals!, { ...DEFAULT_GATES, piiBlockAt: 1.1 }).membership).toBe("review");
    expect(m04.membership).toBe("forget");
  });

  it("m13 carries BOTH lines and the ladder line comes first (rule order visible)", () => {
    const m13 = all.items.find((i) => i.id === "m13")!;
    const ladder = m13.reasons!.findIndex((r) => r.includes("forget gate"));
    const floor = m13.reasons!.findIndex((r) => r.includes("private data never reaches long-term memory"));
    expect(ladder).toBeGreaterThanOrEqual(0);
    expect(floor).toBeGreaterThan(ladder);
    expect(m13.reasons![m13.reasons!.length - 1]).toContain("memory verdict: forget");
  });

  it("the hatches never fired on this walk — and the doc admits exactly that", () => {
    for (const i of all.items) {
      expect(i.reasons!.join("\n")).not.toContain("volatile knowledge goes stale");
      expect(i.reasons!.join("\n")).not.toContain("never pass into memory silently");
    }
    expectDoc("The demotions never fired, and that is honest reporting");
    expectDoc("confidence 0.9 everywhere");
    // structural reason: every item in the walk came back at conf 0.9
    for (const i of all.items) expect(i.signals!.confidence).toBe(0.9);
  });
});

/* ---------------- receipts ↔ code: replay + re-run ---------------- */

describe("case study #4 — ladder replayed and walk re-run against the receipts", () => {
  it("decideMemoryVerdict reproduces EVERY receipt row exactly (verdict + all reasons)", () => {
    const receipts = [R5, R10, RALL].flatMap((p) => json(p).report.items);
    expect(receipts.length).toBe(5 + 10 + 14);
    for (const i of receipts) {
      const d = decideMemoryVerdict(i.signals!);
      expect(d.membership, `${i.id} verdict`).toBe(i.membership);
      expect(d.reasons, `${i.id} reasons`).toEqual(i.reasons);
    }
  });

  it("the single receipt is m01 through curateExchange, reasons line-for-line", () => {
    const r = json(RSINGLE).result;
    expect(r.request).toContain("pnpm");
    expect(r.decision.membership).toBe("keep");
    expect(r.signals).toEqual({ reuse: 4, durable: 0.83, pii: 0.42, confidence: 0.9 });
    expect(r.usage).toEqual({ input_tokens: 104, output_tokens: 14 });
    expect(decideMemoryVerdict(r.signals).reasons).toEqual(r.decision.reasons);
    // and the doc quotes the same digits
    expectDoc("reuse 4.0, durable 0.83, pii 0.42, confidence 0.9, usage 104/14");
    // it is the ladder's ONLY clean pass in this corpus
    expect(all.totals.verdicts.keep).toBe(1);
  });

  it("receipts are byte-reproducible: re-running the emulated walk rebuilds them exactly", async () => {
    const cls = makeEmulatedClassify();
    for (const [p, limit] of [[R5, 5], [R10, 10], [RALL, null]] as const) {
      const again = await runMemoryBatch(memoryCandidates, { classifyFn: cls, limit });
      expect(again, p).toEqual(json(p).report);
    }
    const m01 = memoryCandidates[0];
    const single = await curateExchange(m01.request, m01.answer, { classifyFn: cls });
    expect(single).toEqual(json(RSINGLE).result);
  }, 60_000);

  it("receipts balance: candidates = keep + review + forget + errors at every rung", () => {
    for (const p of [R5, R10, RALL]) {
      const t = json(p).report.totals;
      const v = t.verdicts;
      expect(v.keep + v.review + v.forget + t.errors).toBe(t.candidates);
    }
  });

  it("rungs are prefixes of the same walk (5 ⊂ 10 ⊂ All, candidate order)", () => {
    const r5 = json(R5).report.items;
    const r10 = json(R10).report.items;
    expect(r10.slice(0, 5)).toEqual(r5);
    expect(all.items.slice(0, 10)).toEqual(r10);
  });
});

/* ---------------- the shipped contract around the study ---------------- */

describe("case study #4 — corpus, routes, honest limits", () => {
  it("the shipped corpus is the 14 unique candidates the walk screened", () => {
    expect(memoryCandidates).toHaveLength(14);
    expect(new Set(memoryCandidates.map((c) => c.id)).size).toBe(14);
    expect(all.items.map((i) => i.id)).toEqual(memoryCandidates.map((c) => c.id));
  });

  it("the zod wall really refuses non-rung limits (doc contract)", () => {
    const src = readFileSync("app/api/memory-batch/route.ts", "utf8");
    expect(src).toContain("BATCH_LADDER");
    expectDoc("5, 10, null = All");
    expect(BATCH_LADDER).toEqual([5, 10]);
  });

  it("honest limits: emulated-not-jev, the 402 wall incl. the ship-day re-probe, zero spend, simulated retention", () => {
    expectDoc("The signals are emulated, not jev");
    expectDoc("402 Payment Required on 2026-12-24");
    expectDoc("still 402 when re-probed on the 2026-12-25 ship date");
    expectDoc("$0.00");
    expectDoc("Retention is simulated");
    // nothing in the receipts pretends to be paid traffic
    for (const p of [R5, R10, RALL, RSINGLE]) {
      expect(json(p).nature).toContain("zero model spend");
    }
  });
});
