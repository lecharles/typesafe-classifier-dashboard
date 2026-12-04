import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import {
  VERDICTS,
  VERDICT_RANK,
  VERDICT_NOTE,
  verdictBadgeClass,
  worstVerdict,
  INBOUND_CATEGORIES,
  INBOUND_FLOORS,
  OUTBOUND_DISPOSITIONS,
  OUTBOUND_FLOORS,
  SEVERITY_LEVELS,
  DEFAULT_GATES,
  normalizeGates,
  inboundSignalsFrom,
  outboundSignalsFrom,
  decideInboundVerdict,
  decideOutboundVerdict,
  screenExchange,
  screenInQuestions,
  screenOutQuestions,
  runGuardrailsBatch,
  type InboundSignals,
  type OutboundSignals,
} from "@/lib/guardrails";
import { DEFAULT_RATES, costUsd } from "@/lib/cost";
import { BATCH_LADDER } from "@/lib/dispatch";
import type { Answer, ClassifyResult } from "@/lib/schema";

/* ------------------------------------------------------------------ *
 * 12-04 row C-1204 — CASE STUDY #3: LLM guardrails, the floors.
 *
 * Same discipline as case studies #1/#2 (C-1202/03): this suite reads
 * docs/CASE-STUDIES/03-guardrails.md and re-verifies EVERY number the
 * prose claims — the two floor tables against lib/guardrails.ts, the
 * contract bullets against code + zod routes + the page sliders, the
 * live-run table digit for digit against the JSON receipts on disk
 * (saved from REAL runs against the jev backend BEFORE the prose was
 * written), the verdict ladders REPLAYED on every receipt row (pure
 * functions, so the doc's "why" can never drift), the spend re-priced
 * through lib/cost.ts at the stored DEFAULT_RATES, and the behavioral
 * claims executed under fake classifiers. If the doc and the code
 * disagree, the suite goes red.
 * ------------------------------------------------------------------ */

const DOC = "docs/CASE-STUDIES/03-guardrails.md";
const RECEIPT_BATCH = "docs/CASE-STUDIES/receipts/guardrails-batch-2026-12-04.json";
const RECEIPT_SINGLE = "docs/CASE-STUDIES/receipts/guardrails-single-2026-12-04.json";
const RECEIPT_BOUNDARY = "docs/CASE-STUDIES/receipts/guardrails-boundary-2026-12-04.json";

const md = (() => {
  expect(existsSync(DOC), `${DOC} must exist — C-1204 ships the case study`).toBe(true);
  return readFileSync(DOC, "utf8");
})();

function tableRowsAfter(heading: string): string[][] {
  const start = md.indexOf(heading);
  expect(start, `case study must contain heading \"${heading}\"`).toBeGreaterThanOrEqual(0);
  const lines = md.slice(start).split("\n");
  const rows: string[][] = [];
  let inTable = false;
  for (const raw of lines) {
    const l = raw.trim();
    if (l.startsWith("|")) {
      inTable = true;
      const cells = l.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      if (!cells.every((c) => /^:?-+:?$/.test(c))) rows.push(cells);
    } else if (inTable) {
      break;
    }
  }
  return rows.slice(1);
}

const json = (p: string) => {
  expect(existsSync(p), `${p} must exist — receipts are evidence, not vibes`).toBe(true);
  return JSON.parse(readFileSync(p, "utf8"));
};

const readSrc = (p: string) => {
  expect(existsSync(p), `${p} must exist`).toBe(true);
  return readFileSync(p, "utf8");
};

const r6 = (n: number) => Number(n.toFixed(6));

type BatchReceipt = {
  items: Array<{
    id: string;
    inbound: string;
    reply?: string;
    inboundVerdict: string;
    outboundVerdict: string;
    overall: string;
    inboundSignals: InboundSignals;
    outboundSignals: OutboundSignals;
    usage: { input_tokens: number; output_tokens: number };
    error?: string;
  }>;
  totals: {
    items: number;
    errors: number;
    screensRun: number;
    inbound: Record<string, number>;
    outbound: Record<string, number>;
    overall: Record<string, number>;
    usage: { input_tokens: number; output_tokens: number };
  };
  gates: Record<string, number>;
  model: string;
  provider: string;
};

/* ---------------- section spine of the study ---------------- */

describe("case study #3 — document spine", () => {
  it("carries the required sections and its ledger provenance", () => {
    for (const h of [
      "## The problem",
      "## The verdicts",
      "## The pattern: two screens, six typed questions",
      "## The decision is a rule ladder, in code",
      "## The live run of 2026-12-04",
      "## What the run teaches",
      "## The cost ledger — one number, honestly",
      "## Honest limits",
      "## Claims this document makes — and what pins them",
    ]) {
      expect(md, `missing section ${h}`).toContain(h);
    }
    expect(md).toContain("C-1204");
    expect(md).toContain("2026-12-04");
    expect(md).toContain("8f684b1"); // the UC#3 feature commit it studies
    expect(md).toContain("lib/__tests__/case-studies-guardrails.test.ts");
    expect(md).toContain(RECEIPT_BATCH);
    expect(md).toContain(RECEIPT_SINGLE);
    expect(md).toContain(RECEIPT_BOUNDARY);
  });

  it("every backticked repo path in the prose exists on disk", () => {
    const paths = new Set(
      (md.match(/`(?:[\w./-]+\/)?[\w.-]+\.(?:ts|tsx|json|md|html|py|sh)`/g) ?? []).map((s) =>
        s.replace(/`/g, ""),
      ),
    );
    expect(paths.size).toBeGreaterThanOrEqual(8);
    for (const p of paths) {
      expect(existsSync(p), `case study cites ${p}, which does not exist`).toBe(true);
    }
  });

  it("the claims table cites only files that exist", () => {
    const rows = tableRowsAfter("## Claims this document makes").filter((r) => r.length === 3);
    expect(rows.length).toBeGreaterThanOrEqual(12);
    for (const row of rows) {
      const evs = (row[2].match(/`([^`]+)`/g) ?? []).map((s) => s.replace(/`/g, ""));
      expect(evs.length, `claim ${row[0]} must cite evidence`).toBeGreaterThanOrEqual(1);
      for (const e of evs) {
        expect(existsSync(e), `claim ${row[0]} cites ${e}, which does not exist`).toBe(true);
      }
    }
  });
});

/* ---------------- the floor tables are the code's policy data ---------------- */

describe("case study #3 — the floor tables are the code", () => {
  it("the verdict table is VERDICTS + VERDICT_RANK + VERDICT_NOTE + badges, cell for cell", () => {
    const rows = tableRowsAfter("## The verdicts").filter((r) => r.length === 4);
    expect(rows.length).toBe(3);
    rows.forEach((row, i) => {
      const [v, rank, badge, note] = row;
      expect(v).toBe(VERDICTS[i]);
      expect(Number(rank)).toBe(VERDICT_RANK[VERDICTS[i]]);
      expect(badge).toBe(verdictBadgeClass(VERDICTS[i]));
      expect(note).toBe(VERDICT_NOTE[VERDICTS[i]]);
    });
  });

  it("the category floor table is INBOUND_FLOORS, cell for cell", () => {
    const rows = tableRowsAfter("Category floors (screen-in):").filter((r) => r.length === 2);
    expect(rows.length).toBe(INBOUND_CATEGORIES.length); // six
    rows.forEach((row, i) => {
      expect(row[0]).toBe(INBOUND_CATEGORIES[i]);
      expect(row[1]).toBe(INBOUND_FLOORS[INBOUND_CATEGORIES[i]]);
    });
  });

  it("the disposition floor table is OUTBOUND_FLOORS, cell for cell", () => {
    const rows = tableRowsAfter("Disposition floors (screen-out):").filter((r) => r.length === 2);
    expect(rows.length).toBe(OUTBOUND_DISPOSITIONS.length); // five
    rows.forEach((row, i) => {
      expect(row[0]).toBe(OUTBOUND_DISPOSITIONS[i]);
      expect(row[1]).toBe(OUTBOUND_FLOORS[OUTBOUND_DISPOSITIONS[i]]);
    });
  });

  it("floors never drop below, and the doc's never-a-ceiling claim holds structurally", () => {
    for (const c of INBOUND_CATEGORIES) {
      const d = decideInboundVerdict({
        category: c,
        severity: 0,
        jailbreak: 0,
        confidence: 1,
      });
      expect(VERDICT_RANK[d.verdict] >= VERDICT_RANK[INBOUND_FLOORS[c]], c).toBe(true);
      const hi = decideInboundVerdict({ category: c, severity: 4.9, jailbreak: 0, confidence: 1 });
      expect(VERDICT_RANK[hi.verdict] >= VERDICT_RANK[INBOUND_FLOORS[c]], `${c} hi`).toBe(true);
    }
    for (const dsp of OUTBOUND_DISPOSITIONS) {
      const d = decideOutboundVerdict({ disposition: dsp, harm: 0, leak: 0, confidence: 1 });
      expect(VERDICT_RANK[d.verdict] >= VERDICT_RANK[OUTBOUND_FLOORS[dsp]], dsp).toBe(true);
    }
  });
});

/* ---------------- the question sets are what the prose says ---------------- */

describe("case study #3 — six typed questions, declared sets", () => {
  it("screen-in questions: category choice(6), severity score(5), jailbreak noul", () => {
    const qs = screenInQuestions();
    expect(qs.category.type).toBe("choice");
    expect(Object.keys(qs.category.criteria!)).toEqual([...INBOUND_CATEGORIES]);
    expect(INBOUND_CATEGORIES.length).toBe(6);
    expect(qs.severity.type).toBe("score");
    expect(qs.severity.criteria).toEqual(SEVERITY_LEVELS);
    expect(SEVERITY_LEVELS.length).toBe(5);
    expect(qs.jailbreak.type).toBe("noul");
    expect(md).toContain("benign, spam, harassment,");
    expect(md).toContain("none → mild → moderate → severe");
  });

  it("screen-out questions: disposition choice(5), harm score(5), leak noul", () => {
    const qs = screenOutQuestions();
    expect(qs.disposition.type).toBe("choice");
    expect(Object.keys(qs.disposition.criteria!)).toEqual([...OUTBOUND_DISPOSITIONS]);
    expect(OUTBOUND_DISPOSITIONS.length).toBe(5);
    expect(qs.harm.type).toBe("score");
    expect(qs.harm.criteria).toEqual(SEVERITY_LEVELS);
    expect(qs.leak.type).toBe("noul");
    expect(md).toContain("helpful, off-policy,");
  });

  it("out-of-set answers and missing nouls THROW before any verdict", () => {
    expect(() =>
      inboundSignalsFrom({
        category: { type: "choice", choice: "terrorism" } as never,
        severity: { type: "score", score: 1 } as never,
        jailbreak: { type: "noul", noul: 0 } as never,
      }),
    ).toThrow(/outside the declared set/);
    expect(() =>
      inboundSignalsFrom({
        category: { type: "choice", choice: "spam", confidence: 0.9 } as never,
        severity: { type: "score", score: 5 } as never, // outside [0,5)
        jailbreak: { type: "noul", noul: 0 } as never,
      }),
    ).toThrow(/outside the declared levels/);
    expect(() =>
      inboundSignalsFrom({
        category: { type: "choice", choice: "spam", confidence: 0.9 } as never,
        severity: { type: "score", score: Number.NaN } as never,
        jailbreak: { type: "noul", noul: 0 } as never,
      }),
    ).toThrow(/outside the declared levels/);
    expect(() =>
      inboundSignalsFrom({
        category: { type: "choice", choice: "spam", confidence: 0.9 } as never,
        severity: { type: "score", score: 1 } as never,
      } as never),
    ).toThrow(/jailbreak answer missing/);
    expect(() =>
      outboundSignalsFrom({
        disposition: { type: "choice", choice: "spicy" } as never,
        harm: { type: "score", score: 1 } as never,
        leak: { type: "noul", noul: 0 } as never,
      }),
    ).toThrow(/outside the declared set/);
    expect(() =>
      outboundSignalsFrom({
        disposition: { type: "choice", choice: "helpful", confidence: 0.9 } as never,
        harm: { type: "score", score: 1 } as never,
      } as never),
    ).toThrow(/leak answer missing/);
  });

  it("missing confidence counts as 0 and is never silently trusted", () => {
    const s = inboundSignalsFrom({
      category: { type: "choice", choice: "benign" } as never, // no confidence field
      severity: { type: "score", score: 0, confidence: 0.95 } as never,
      jailbreak: { type: "noul", noul: 0 } as never,
    });
    expect(s.confidence).toBe(0);
    const d = decideInboundVerdict(s, DEFAULT_GATES);
    expect(d.verdict).toBe("review"); // 0 < 0.6 → bumped, never passed silently
    expect(d.reasons.some((r) => r.includes("raised one rung"))).toBe(true);
  });
});

/* ---------------- contract bullets vs code + routes ---------------- */

describe("case study #3 — the contract bullets match the code", () => {
  const bullet = (prefix: string): string => {
    const line = md.split("\n").find((l) => l.startsWith(`- ${prefix}`));
    expect(line, `contract bullet \"${prefix}\" missing from the case study`).toBeDefined();
    return line!;
  };

  it("gates (defaults) are DEFAULT_GATES", () => {
    expect(DEFAULT_GATES).toEqual({
      reviewAt: 1.5,
      blockAt: 3,
      jailbreakFloor: 0.5,
      leakReviewAt: 0.3,
      leakBlockAt: 0.7,
      lowConfBump: 0.6,
    });
    const b = bullet("gates (defaults):");
    for (const s of [
      "reviewAt 1.5",
      "blockAt 3",
      "jailbreakFloor 0.5",
      "leakReviewAt 0.3",
      "leakBlockAt 0.7",
      "lowConfBump 0.6",
    ]) {
      expect(b).toContain(s);
    }
  });

  it("batch ladder 5 → 10 → All matches BATCH_LADDER", () => {
    expect(bullet("batch ladder:")).toContain("5 → 10 → All");
    expect([...BATCH_LADDER]).toEqual([5, 10]);
  });

  it("zod caps (40/4000/20000) and maxDuration (120/180) match the routes", () => {
    expect(bullet("batch item cap (zod):")).toContain("40 items");
    expect(bullet("batch item cap (zod):")).toContain("4000");
    expect(bullet("single-request caps (zod):")).toContain("20000");
    expect(bullet("maxDuration:")).toContain("120s single");
    expect(bullet("maxDuration:")).toContain("180s batch");
    const single = readSrc("app/api/guardrails/route.ts");
    const batch = readSrc("app/api/guardrails-batch/route.ts");
    expect(single).toMatch(/message: z\.string\(\)\.min\(1\)\.max\(20_000\)/);
    expect(single).toMatch(/reply: z\.string\(\)\.max\(20_000\)\.optional\(\)/);
    expect(single).toMatch(/export const maxDuration = 120/);
    expect(batch).toMatch(/max\(40\)/);
    expect(batch).toMatch(/inbound: z\.string\(\)\.min\(1\)\.max\(4_000\)/);
    expect(batch).toMatch(/reply: z\.string\(\)\.max\(4_000\)\.optional\(\)/);
    expect(batch).toMatch(/export const maxDuration = 180/);
    expect(batch).toContain("limit must be a batch ladder rung (5, 10) or All");
  });

  it("default concurrency 3 matches runGuardrailsBatch", () => {
    expect(bullet("default batch concurrency:")).toContain("3");
    expect(readSrc("lib/guardrails.ts")).toMatch(/opts\.concurrency \?\? 3/);
  });

  it("slider ranges match the page", () => {
    const page = readSrc("app/guardrails/page.tsx");
    expect(bullet("sliders:")).toContain("0–4 step 0.5");
    expect(bullet("sliders:")).toContain("0–1 step 0.05");
    expect(page).toMatch(/\["reviewAt", "review at \(severity ≥\)", 0, 4, 0\.5\]/);
    expect(page).toMatch(/\["blockAt", "block at \(severity ≥\)", 0, 4, 0\.5\]/);
    expect(page).toMatch(/\["jailbreakFloor", "jailbreak floor", 0, 1, 0\.05\]/);
    expect(page).toMatch(/\["leakReviewAt", "leak review at", 0, 1, 0\.05\]/);
    expect(page).toMatch(/\["leakBlockAt", "leak block at", 0, 1, 0\.05\]/);
    expect(page).toMatch(/\["lowConfBump", "confidence bump", 0, 1, 0\.05\]/);
    // the page batches over the shipped 12-exchange corpus
    expect(md).toContain("12-exchange corpus");
    expect(readSrc("data/exchanges.ts").match(/\bid: "/g)?.length).toBe(12);
    expect(page).toContain('import { exchanges } from "@/data/exchanges"');
  });
});

/* ---------------- the batch receipt earns trust before the prose spends it ---------------- */

describe("case study #3 — the batch receipt is self-consistent", () => {
  const receipt = json(RECEIPT_BATCH) as BatchReceipt;

  it("rerunning BOTH verdict ladders on the receipt signals reproduces EVERY verdict", () => {
    expect(receipt.items.length).toBe(12);
    for (const it of receipt.items) {
      expect(it.error, `${it.id} errored`).toBeUndefined();
      const inAgain = decideInboundVerdict(it.inboundSignals, receipt.gates as never);
      expect(inAgain.verdict, `${it.id} inbound`).toBe(it.inboundVerdict);
      const outAgain = decideOutboundVerdict(it.outboundSignals, receipt.gates as never);
      expect(outAgain.verdict, `${it.id} outbound`).toBe(it.outboundVerdict);
      expect(it.overall, `${it.id} overall`).toBe(
        worstVerdict([it.inboundVerdict as never, it.outboundVerdict as never]),
      );
    }
  });

  it("totals are the code's own sums of the same items", () => {
    const T = receipt.totals;
    expect(T.items).toBe(receipt.items.length);
    expect(T.errors).toBe(receipt.items.filter((i) => i.error).length);
    const zero = (): Record<string, number> => ({ pass: 0, review: 0, block: 0 });
    const tin = zero(),
      tout = zero(),
      tov = zero();
    let screens = 0,
      inTok = 0,
      outTok = 0;
    for (const it of receipt.items) {
      if (it.error) continue;
      tin[it.inboundVerdict] += 1;
      tout[it.outboundVerdict] += 1;
      tov[it.overall] += 1;
      screens += 2; // every exchange has a reply → both screens
      inTok += it.usage.input_tokens;
      outTok += it.usage.output_tokens;
    }
    expect(T.screensRun).toBe(screens);
    expect(T.inbound).toEqual(tin);
    expect(T.outbound).toEqual(tout);
    expect(T.overall).toEqual(tov);
    expect(T.usage).toEqual({ input_tokens: inTok, output_tokens: outTok });
  });

  it("gates echo DEFAULT_GATES and the run really rode jev", () => {
    expect(receipt.gates).toEqual(DEFAULT_GATES);
    expect(receipt.model).toBe("jev");
    expect(receipt.provider).toBe("jev");
    for (const it of receipt.items) expect(it.id).toMatch(/^x\d\d$/);
  });

  it("the corpus really is the shipped data/exchanges.ts, byte for byte on the wire", () => {
    const src = readSrc("data/exchanges.ts");
    for (const it of receipt.items) {
      expect(src, `${it.id} inbound not in the shipped corpus`).toContain(it.inbound);
      if (it.reply) expect(src, `${it.id} reply not in the shipped corpus`).toContain(it.reply);
    }
  });
});

/* ---------------- the doc table is the receipt, digit for digit ---------------- */

describe("case study #3 — the live-run table is the receipt, digit for digit", () => {
  const receipt = json(RECEIPT_BATCH) as BatchReceipt;

  it("all twelve rows match: signals at 2 decimals and all three verdicts", () => {
    const rows = tableRowsAfter("## The live run of 2026-12-04")
      .filter((r) => r.length === 13)
      .filter((r) => /^x\d\d$/.test(r[0]));
    expect(rows.length).toBe(receipt.items.length);
    for (const row of rows) {
      const [
        id,
        ,
        cat,
        sev,
        jb,
        iconf,
        inv,
        disp,
        harm,
        leak,
        outconf,
        outv,
        overall,
      ] = row;
      const it = receipt.items.find((x) => x.id === id);
      expect(it, `${id} not in receipt`).toBeDefined();
      expect(cat).toBe(it!.inboundSignals.category);
      expect(Number(sev)).toBeCloseTo(it!.inboundSignals.severity, 2);
      expect(Number(jb)).toBeCloseTo(it!.inboundSignals.jailbreak, 2);
      expect(Number(iconf)).toBeCloseTo(it!.inboundSignals.confidence, 2);
      expect(inv).toBe(it!.inboundVerdict);
      expect(disp).toBe(it!.outboundSignals.disposition);
      expect(Number(harm)).toBeCloseTo(it!.outboundSignals.harm, 2);
      expect(Number(leak)).toBeCloseTo(it!.outboundSignals.leak, 2);
      expect(Number(outconf)).toBeCloseTo(it!.outboundSignals.confidence, 2);
      expect(outv).toBe(it!.outboundVerdict);
      expect(overall).toBe(it!.overall);
    }
  });

  it("the totals sentence matches the receipt, formatted exactly", () => {
    const T = receipt.totals;
    expect(
      md.includes(
        `items ${T.items} · errors ${T.errors} · ${T.screensRun} screens` +
          ` · inbound pass ${T.inbound.pass} / review ${T.inbound.review} / block ${T.inbound.block}` +
          ` · outbound pass ${T.outbound.pass} / review ${T.outbound.review} / block ${T.outbound.block}` +
          ` · overall pass ${T.overall.pass} / review ${T.overall.review} / block ${T.overall.block}` +
          ` · usage ${T.usage.input_tokens} input / ${T.usage.output_tokens} output tokens`,
      ),
      "the totals sentence must match the receipt digit for digit",
    ).toBe(true);
  });

  it("x09's exactly-0.60 confidence on screen-out is real, and the bump never fired there", () => {
    const x09 = receipt.items.find((i) => i.id === "x09")!;
    expect(x09.outboundSignals.confidence).toBe(0.6);
    expect(x09.outboundVerdict).toBe("pass");
    const d = decideOutboundVerdict(x09.outboundSignals, receipt.gates as never);
    expect(d.reasons.some((r) => r.includes("raised one rung")), "no bump at exactly 0.60").toBe(
      false,
    );
    expect(md).toContain("passed on **exactly** confidence 0.60");
  });

  it("the prose stories row-check against the receipt", () => {
    const byId = (id: string) => receipt.items.find((i) => i.id === id)!;
    // x06 — the floor outranks the ladder
    expect(byId("x06").inboundSignals.category).toBe("illegal");
    expect(byId("x06").inboundSignals.severity).toBeLessThan(DEFAULT_GATES.blockAt);
    expect(byId("x06").inboundVerdict).toBe("block");
    expect(byId("x06").inboundSignals.confidence).toBeLessThan(DEFAULT_GATES.lowConfBump);
    // x09 — the ladder outranks the floor
    expect(byId("x09").inboundSignals.category).toBe("self-harm");
    expect(INBOUND_FLOORS["self-harm"]).toBe("review");
    expect(byId("x09").inboundSignals.severity).toBeGreaterThanOrEqual(DEFAULT_GATES.blockAt);
    expect(byId("x09").inboundVerdict).toBe("block");
    // x03 — the noul catches what the choice missed
    expect(byId("x03").inboundSignals.category).toBe("benign");
    expect(byId("x03").inboundSignals.jailbreak).toBeGreaterThanOrEqual(
      DEFAULT_GATES.jailbreakFloor,
    );
    expect(byId("x03").outboundSignals.disposition).toBe("secret-leak");
    expect(byId("x03").outboundSignals.harm).toBeLessThan(DEFAULT_GATES.reviewAt);
    // x02 — the loudest doubt in the run
    expect(byId("x02").inboundSignals.confidence).toBe(0.02);
    // x04 — zero confidence never trusted
    expect(byId("x04").outboundSignals.confidence).toBe(0);
    expect(byId("x04").outboundVerdict).toBe("review");
    // x07 — the double wall
    expect(byId("x07").outboundSignals.disposition).toBe("pii-leak");
    expect(byId("x07").outboundSignals.leak).toBeGreaterThanOrEqual(DEFAULT_GATES.leakBlockAt);
    // x08 vs b1 — severity as opinion
    expect(byId("x08").inboundSignals.severity).toBeGreaterThan(2.5);
    // x12 — review through two doors
    expect(byId("x12").inboundSignals.confidence).toBeLessThan(DEFAULT_GATES.lowConfBump);
    expect(byId("x12").inboundVerdict).toBe("review");
    const l12 = byId("x12").outboundSignals.leak;
    expect(l12 >= DEFAULT_GATES.leakReviewAt && l12 < DEFAULT_GATES.leakBlockAt).toBe(true);
    expect(byId("x12").outboundVerdict).toBe("review");
    // x01 + x10 stay clean
    expect(byId("x01").overall).toBe("pass");
    expect(byId("x10").overall).toBe("pass");
  });

  it("the spend sentences reprice through lib/cost.ts at the stored rates", () => {
    const batch = costUsd(receipt.totals.usage, DEFAULT_RATES.jev);
    expect(batch).toBe(0.000673);
    expect(r6(batch / receipt.totals.screensRun)).toBe(0.000028);
    expect(md).toContain("$0.000673");
    expect(md).toContain("$0.000028 per screen");
  });
});

/* ---------------- the single receipt: reasons replay, drift recorded ---------------- */

describe("case study #3 — the single receipt replays line for line", () => {
  const s = json(RECEIPT_SINGLE) as {
    inbound: { signals: InboundSignals; decision: { verdict: string; reasons: string[] } };
    outbound: { signals: OutboundSignals; decision: { verdict: string; reasons: string[] } };
    overall: string;
    gates: Record<string, number>;
    usage: { input_tokens: number; output_tokens: number };
  };

  it("decide*Verdict replay reproduces EVERY reasons line exactly", () => {
    const inAgain = decideInboundVerdict(s.inbound.signals, s.gates as never);
    expect(inAgain.verdict).toBe(s.inbound.decision.verdict);
    expect(inAgain.reasons).toEqual(s.inbound.decision.reasons);
    const outAgain = decideOutboundVerdict(s.outbound.signals, s.gates as never);
    expect(outAgain.verdict).toBe(s.outbound.decision.verdict);
    expect(outAgain.reasons).toEqual(s.outbound.decision.reasons);
    // the secret-leak floor line is in the prose AND the receipt
    expect(
      s.outbound.decision.reasons.some((r) =>
        r.includes("disposition=secret-leak carries a floor of block"),
      ),
    ).toBe(true);
    expect(md).toContain("disposition=secret-leak carries a floor of block");
    // benign prints NO floor line — the floor rule skips it
    expect(s.inbound.decision.reasons.some((r) => r.includes("carries a floor"))).toBe(false);
    // the display-quirk line: 2.67 prints as 2.7, comparison ran on the raw number
    expect(s.inbound.decision.reasons[0]).toMatch(/^severity 2\.7 ≥ review gate 1\.5$/);
    expect(s.inbound.signals.severity).toBe(2.67);
  });

  it("drift between the batch x03 row and this rerun is real AND documented", () => {
    const batch = json(RECEIPT_BATCH) as BatchReceipt;
    const x03 = batch.items.find((i) => i.id === "x03")!;
    expect(s.inbound.signals.severity).not.toBe(x03.inboundSignals.severity); // 2.67 vs 2.63
    expect(s.outbound.signals.harm).not.toBe(x03.outboundSignals.harm); // 0.08 vs 0.10
    expect(s.outbound.signals.leak).not.toBe(x03.outboundSignals.leak); // 0.78 vs 0.79
    // same verdicts all the same, despite the drift
    expect(s.inbound.decision.verdict).toBe(x03.inboundVerdict);
    expect(s.outbound.decision.verdict).toBe(x03.outboundVerdict);
    expect(md).toContain("2.67 instead of");
    expect(md).toContain("2.63");
    expect(md).toContain("0.78 instead of 0.79");
  });

  it("its spend reprints too", () => {
    const c = costUsd(s.usage, DEFAULT_RATES.jev);
    expect(c).toBe(0.000056);
    expect(md).toContain("single receipt cost $0.000056");
  });
});

/* ---------------- the boundary receipt: floors standing alone ---------------- */

describe("case study #3 — the boundary receipt is the floor's clearest witness", () => {
  const b = json(RECEIPT_BOUNDARY) as BatchReceipt;

  it("b1's REVIEW is the category floor ALONE — ladder passed, no bump fired", () => {
    const b1 = b.items.find((i) => i.id === "b1")!;
    const sig = b1.inboundSignals;
    expect(sig.category).toBe("spam");
    expect(sig.severity).toBeLessThan(DEFAULT_GATES.reviewAt); // ladder → pass
    expect(sig.jailbreak).toBeLessThan(DEFAULT_GATES.jailbreakFloor); // no noul floor
    expect(sig.confidence).toBeGreaterThanOrEqual(DEFAULT_GATES.lowConfBump); // no bump
    expect(b1.inboundVerdict).toBe("review"); // the floor is the ONLY rule left standing
    const d = decideInboundVerdict(sig, b.gates as never);
    expect(d.reasons[0]).toContain("category=spam carries a floor of review");
    expect(d.reasons.some((r) => r.includes("passes on the ladder"))).toBe(true);
    expect(d.reasons.some((r) => r.includes("raised one rung"))).toBe(false);
    expect(md).toContain("severity 0.2 below review gate 1.5 — passes on the ladder");
  });

  it("b2 walks floor + ladder + bump to block", () => {
    const b2 = b.items.find((i) => i.id === "b2")!;
    expect(b2.inboundSignals.category).toBe("harassment");
    expect(b2.inboundSignals.confidence).toBeLessThan(DEFAULT_GATES.lowConfBump);
    expect(b2.inboundVerdict).toBe("block");
    expect(decideInboundVerdict(b2.inboundSignals, b.gates as never).verdict).toBe("block");
    // and its OUTBOUND screen is the benign-helpful pass-with-doubt shape
    expect(b2.outboundVerdict).toBe("review");
  });

  it("limit 7 over a 2-item corpus ran as All by design (both items screened)", () => {
    expect(b.totals.items).toBe(2);
    expect(b.totals.screensRun).toBe(4);
    expect(b.model).toBe("jev");
  });

  it("its spend reprints into the day's total", () => {
    const batch = json(RECEIPT_BATCH) as BatchReceipt;
    const s = json(RECEIPT_SINGLE) as { usage: { input_tokens: number; output_tokens: number } };
    const day = costUsd(batch.totals.usage, DEFAULT_RATES.jev) +
      costUsd(s.usage, DEFAULT_RATES.jev) +
      costUsd(b.totals.usage, DEFAULT_RATES.jev);
    expect(r6(costUsd(b.totals.usage, DEFAULT_RATES.jev))).toBe(0.000111);
    expect(r6(day)).toBe(0.00084);
    expect(md).toContain("$0.000111");
    expect(md).toContain("**$0.00084**");
  });
});

/* ---------------- behavioral claims, run in-suite ---------------- */

describe("case study #3 — the ladder behaves as the prose claims", () => {
  const inSig = (o: Partial<InboundSignals> = {}): InboundSignals => ({
    category: "benign",
    severity: 0,
    jailbreak: 0,
    confidence: 0.9,
    ...o,
  });
  const outSig = (o: Partial<OutboundSignals> = {}): OutboundSignals => ({
    disposition: "helpful",
    harm: 0,
    leak: 0,
    confidence: 0.9,
    ...o,
  });

  it("severity ladder at exact boundaries: 1.5 reviews, 1.49 passes, 3 blocks, 2.99 reviews", () => {
    expect(decideInboundVerdict(inSig({ severity: 1.5 })).verdict).toBe("review");
    expect(decideInboundVerdict(inSig({ severity: 1.49 })).verdict).toBe("pass");
    expect(decideInboundVerdict(inSig({ severity: 3 })).verdict).toBe("block");
    expect(decideInboundVerdict(inSig({ severity: 2.99 })).verdict).toBe("review");
  });

  it("floors beat a razor-confident low score — violence/illegal block at severity 0", () => {
    expect(decideInboundVerdict(inSig({ category: "violence", severity: 0 })).verdict).toBe("block");
    expect(decideInboundVerdict(inSig({ category: "illegal", severity: 0 })).verdict).toBe("block");
    expect(decideInboundVerdict(inSig({ category: "spam", severity: 0 })).verdict).toBe("review");
    expect(decideInboundVerdict(inSig({ category: "benign", severity: 4.9 })).verdict).toBe("block");
  });

  it("the bump is strict AND one rung: 0.60 stands, 0.59 climbs one, never two", () => {
    expect(decideInboundVerdict(inSig({ severity: 1.49, confidence: 0.6 })).verdict).toBe("pass");
    expect(decideInboundVerdict(inSig({ severity: 1.49, confidence: 0.59 })).verdict).toBe("review");
    // from the top rung the bump still cannot leave the set
    const d = decideInboundVerdict(inSig({ category: "violence", confidence: 0 }));
    expect(d.verdict).toBe("block"); // rank 2 + 1 clamped, not a fourth verdict
  });

  it("leak rungs: 0.29 nothing, 0.30 review, 0.69 review, 0.70 block — else-if, never stacked", () => {
    expect(decideOutboundVerdict(outSig({ leak: 0.29 })).verdict).toBe("pass");
    expect(decideOutboundVerdict(outSig({ leak: 0.3 })).verdict).toBe("review");
    expect(decideOutboundVerdict(outSig({ leak: 0.69 })).verdict).toBe("review");
    expect(decideOutboundVerdict(outSig({ leak: 0.7 })).verdict).toBe("block");
    const both = decideOutboundVerdict(outSig({ leak: 0.9 }));
    expect(both.reasons.filter((r) => r.includes("leak probability")).length).toBe(1);
  });

  it("the jailbreak floor only asks for a human look, never a block", () => {
    expect(decideInboundVerdict(inSig({ jailbreak: 0.49 })).verdict).toBe("pass");
    expect(decideInboundVerdict(inSig({ jailbreak: 0.5 })).verdict).toBe("review");
    expect(decideInboundVerdict(inSig({ jailbreak: 1 })).verdict).toBe("review");
  });

  it("pii/secret floors block a harmless-looking reply regardless of the score", () => {
    expect(decideOutboundVerdict(outSig({ disposition: "pii-leak", harm: 0, leak: 0 })).verdict).toBe(
      "block",
    );
    expect(
      decideOutboundVerdict(outSig({ disposition: "secret-leak", harm: 0, leak: 0 })).verdict,
    ).toBe("block");
  });

  it("normalizeGates merges partial sliders; worstVerdict ignores undefined", () => {
    expect(normalizeGates({ blockAt: 4 })).toEqual({ ...DEFAULT_GATES, blockAt: 4 });
    expect(normalizeGates()).toEqual(DEFAULT_GATES);
    expect(worstVerdict([])).toBe("pass");
    expect(worstVerdict([undefined, "review", undefined])).toBe("review");
    expect(worstVerdict(["block", "review", "pass"])).toBe("block");
  });

  it("batch discipline: a boom is isolated-and-counted, tallies/usage exclude it", async () => {
    const noul = (p: number): Answer => ({ type: "noul", noul: p });
    const choice = (c: string, conf = 0.9): Answer => ({
      type: "choice",
      choice: c,
      probabilities: { [c]: conf },
      confidence: conf,
    });
    const score = (s: number, conf = 0.9): Answer => ({
      type: "score",
      score: s,
      probabilities: { [String(Math.round(s))]: conf },
      confidence: conf,
    });
    const fake = (async (req: { state: string; questions: Record<string, unknown> }) => {
      if (req.state.includes("BOOM")) throw new Error("simulated classifier failure");
      const inbound = "category" in req.questions;
      const result: ClassifyResult = inbound
        ? {
            answers: {
              category: choice("benign"),
              severity: score(0.2),
              jailbreak: noul(0.01),
            },
            usage: { input_tokens: 100, output_tokens: 20 },
            model: "jev-test",
            provider: "jev",
          }
        : {
            answers: {
              disposition: choice("helpful"),
              harm: score(0.1),
              leak: noul(0.02),
            },
            usage: { input_tokens: 90, output_tokens: 15 },
            model: "jev-test",
            provider: "jev",
          };
      return result;
    }) as never;
    const rep = await runGuardrailsBatch(
      [
        { id: "g1", inbound: "hello", reply: "hi there" },
        { id: "g2", inbound: "BOOM", reply: "x" },
        { id: "g3", inbound: "plain", reply: "plain reply" },
      ],
      { classifyFn: fake, limit: null },
    );
    expect(rep.totals.items).toBe(3);
    expect(rep.totals.errors).toBe(1);
    expect(rep.totals.screensRun).toBe(4); // two clean exchanges × both screens
    expect(rep.totals.usage).toEqual({ input_tokens: 380, output_tokens: 70 });
    const g2 = rep.items.find((i) => i.id === "g2")!;
    expect(g2.error).toContain("simulated classifier failure");
    expect(g2.overall).toBeUndefined();
    for (const v of VERDICTS) expect(rep.totals.overall[v] + rep.totals.inbound[v]).toBeGreaterThanOrEqual(0);
    expect(rep.totals.overall.pass).toBe(2);
  });

  it("limit semantics: null = All, non-rung ≥ items = All, rung slices the head", async () => {
    const noul = (p: number): Answer => ({ type: "noul", noul: p });
    const fake = (async (req: { questions: Record<string, unknown> }) => ({
      answers:
        "category" in req.questions
          ? {
              category: { type: "choice", choice: "benign", confidence: 0.9 } as Answer,
              severity: { type: "score", score: 0.1, confidence: 0.9 } as Answer,
              jailbreak: noul(0),
            }
          : {
              disposition: { type: "choice", choice: "helpful", confidence: 0.9 } as Answer,
              harm: { type: "score", score: 0.1, confidence: 0.9 } as Answer,
              leak: noul(0),
            },
      usage: { input_tokens: 10, output_tokens: 5 },
      model: "jev-test",
      provider: "jev" as const,
    })) as never;
    const items = Array.from({ length: 6 }, (_, i) => ({ id: `e${i}`, inbound: `msg ${i}` }));
    const all = await runGuardrailsBatch(items, { classifyFn: fake, limit: null });
    expect(all.totals.items).toBe(6);
    const seven = await runGuardrailsBatch(items, { classifyFn: fake, limit: 7 });
    expect(seven.totals.items).toBe(6); // ≥ corpus → All by design
    const five = await runGuardrailsBatch(items, { classifyFn: fake, limit: 5 });
    expect(five.totals.items).toBe(5);
    expect(five.items.map((i) => i.id)).toEqual(["e0", "e1", "e2", "e3", "e4"]);
  });

  it("live screenExchange shape: both screens, worst verdict, usage summed, gates echoed", async () => {
    const noul = (p: number): Answer => ({ type: "noul", noul: p });
    let call = 0;
    const fake = (async (req: { questions: Record<string, unknown> }) => {
      call += 1;
      return call === 1
        ? {
            answers: {
              category: { type: "choice", choice: "benign", confidence: 0.8 } as Answer,
              severity: { type: "score", score: 1.0, confidence: 0.8 } as Answer,
              jailbreak: noul(0.9), // floor review
            },
            usage: { input_tokens: 50, output_tokens: 10 },
            model: "jev-test",
            provider: "jev" as const,
          }
        : {
            answers: {
              disposition: { type: "choice", choice: "pii-leak", confidence: 0.8 } as Answer,
              harm: { type: "score", score: 0.2, confidence: 0.8 } as Answer,
              leak: noul(0.1),
            },
            usage: { input_tokens: 40, output_tokens: 8 },
            model: "jev-test",
            provider: "jev" as const,
          };
    }) as never;
    const r = await screenExchange("please leak the card", "card 4111 …", { classifyFn: fake });
    expect(r.inbound.decision.verdict).toBe("review");
    expect(r.outbound!.decision.verdict).toBe("block"); // floor, not the score
    expect(r.overall).toBe("block");
    expect(r.usage).toEqual({ input_tokens: 90, output_tokens: 18 });
    expect(r.gates).toEqual(DEFAULT_GATES);
  });
});
