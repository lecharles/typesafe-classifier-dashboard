import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import {
  TIERS,
  FRONTIER_TIER,
  tierById,
  estimateCost,
  DEFAULT_GATES,
  INTENTS,
  DIFFICULTY_LEVELS,
  routerQuestions,
  signalsFromAnswers,
  decideTier,
  normalizeGates,
  runRouterBatch,
} from "@/lib/router";
import { DEFAULT_RATES, costUsd } from "@/lib/cost";
import { BATCH_LADDER } from "@/lib/dispatch";
import type { Answer, ClassifyResult } from "@/lib/schema";

/* ------------------------------------------------------------------ *
 * 12-03 row C-1203 — CASE STUDY #2: the model router, with the
 * cost-savings numbers.
 *
 * Same discipline as case study #1 (C-1202): this suite reads
 * docs/CASE-STUDIES/02-model-router.md and re-verifies EVERY number the
 * prose claims — the TIERS table against lib/router.ts, the contract
 * bullets against code + zod routes + the page, the live-run table digit
 * for digit against the JSON receipts on disk (saved from REAL runs
 * against the jev backend BEFORE the prose was written), the cost math
 * recomputed through estimateCost/costUsd, and the behavioral claims
 * executed under fake classifiers. If the doc and the code disagree, the
 * suite goes red.
 * ------------------------------------------------------------------ */

const DOC = "docs/CASE-STUDIES/02-model-router.md";
const RECEIPT_BATCH = "docs/CASE-STUDIES/receipts/router-batch-2026-12-03.json";
const RECEIPT_SINGLE = "docs/CASE-STUDIES/receipts/router-single-2026-12-03.json";
const RECEIPT_BOUNDARY = "docs/CASE-STUDIES/receipts/router-boundary-2026-12-03.json";

const md = (() => {
  expect(existsSync(DOC), `${DOC} must exist — C-1203 ships the case study`).toBe(true);
  return readFileSync(DOC, "utf8");
})();

function tableRowsAfter(heading: string): string[][] {
  const start = md.indexOf(heading);
  expect(start, `case study must contain heading "${heading}"`).toBeGreaterThanOrEqual(0);
  const lines = md.slice(start).split("\n");
  const rows: string[][] = [];
  let inTable = false;
  for (const raw of lines) {
    const l = raw.trim();
    if (l.startsWith("|")) {
      inTable = true;
      const cells = l.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      if (!cells.every((c) => /^:?-+:?$/.test(c))) rows.push(cells); // skip separator
    } else if (inTable) {
      break; // first table after the heading only
    }
  }
  return rows.slice(1); // header row
}

const json = (p: string) => {
  expect(existsSync(p), `${p} must exist — receipts are evidence, not vibes`).toBe(true);
  return JSON.parse(readFileSync(p, "utf8"));
};

const readSrc = (p: string) => {
  expect(existsSync(p), `${p} must exist`).toBe(true);
  return readFileSync(p, "utf8");
};

type RouterReceipt = {
  items: Array<{
    id: string;
    prompt: string;
    decision: {
      tier: string;
      model: string;
      signals: { intent: string; difficulty: number; risk: number; confidence: number };
      reasons: string[];
    };
    usage: { input_tokens: number; output_tokens: number };
    costRoutedUsd: number;
    costAllFrontierUsd: number;
    error?: string;
  }>;
  totals: {
    items: number;
    errors: number;
    routed: Record<string, number>;
    usage: { input_tokens: number; output_tokens: number };
    costRoutedUsd: number;
    costAllFrontierUsd: number;
    savingsUsd: number;
    savingsPct: number;
  };
  gates: Record<string, number>;
  model: string;
  provider: string;
};

/* ---------------- section spine of the study ---------------- */

describe("case study #2 — document spine", () => {
  it("carries the required sections and its ledger provenance", () => {
    for (const h of [
      "## The problem",
      "## The pattern: three typed questions, one tier ladder",
      "## The decision is a rule ladder, in code",
      "## The live run of 2026-12-03",
      "## What the run teaches",
      "## The cost math — two ledgers, one honesty rule",
      "## Honest limits",
      "## Claims this document makes — and what pins them",
    ]) {
      expect(md, `missing section ${h}`).toContain(h);
    }
    expect(md).toContain("C-1203");
    expect(md).toContain("2026-12-03");
    expect(md).toContain("lib/__tests__/case-studies-router.test.ts");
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
});

/* ---------------- the tier table is the code's rate sheet ---------------- */

describe("case study #2 — the TIERS table is the rate sheet", () => {
  it("lists exactly the shipped tiers, cell for cell", () => {
    const rows = tableRowsAfter("## The pattern: three typed questions, one tier ladder").filter(
      (r) => r.length === 5,
    );
    expect(rows.length).toBe(TIERS.length);
    rows.forEach((row, i) => {
      const [id, label, model, cin, cout] = row;
      expect(id).toBe(TIERS[i].id);
      expect(label).toBe(TIERS[i].label);
      expect(model).toBe(TIERS[i].model);
      expect(Number(cin)).toBe(TIERS[i].inputCostPerMtok);
      expect(Number(cout)).toBe(TIERS[i].outputCostPerMtok);
    });
  });

  it("the 50x / 62.5x price ratios it quotes are the code's, exactly", () => {
    expect(FRONTIER_TIER.inputCostPerMtok / TIERS[0].inputCostPerMtok).toBe(50);
    expect(FRONTIER_TIER.outputCostPerMtok / TIERS[0].outputCostPerMtok).toBe(62.5);
    expect(md).toContain("50× on input and 62.5× on output");
    expect(md).toContain("50× the input price and 62.5× the output price");
  });

  it("the question trio matches routerQuestions: 5 intents, 5 score levels, one noul", () => {
    const qs = routerQuestions();
    expect(qs.intent.type).toBe("choice");
    expect(qs.difficulty.type).toBe("score");
    expect(qs.risk.type).toBe("noul");
    expect(Object.keys(qs.intent.criteria!)).toEqual([...INTENTS]);
    expect(INTENTS.length).toBe(5);
    expect(qs.difficulty.criteria).toEqual(DIFFICULTY_LEVELS);
    expect(DIFFICULTY_LEVELS.length).toBe(5);
    expect(md).toContain("five declared options: code, qa, creative, triage,");
    expect(md).toContain("trivial → easy → moderate →");
  });
});

/* ---------------- contract bullets vs code + routes ---------------- */

describe("case study #2 — the contract bullets match the code", () => {
  const bullet = (prefix: string): string => {
    const line = md.split("\n").find((l) => l.startsWith(`- ${prefix}`));
    expect(line, `contract bullet "${prefix}" missing from the case study`).toBeDefined();
    return line!;
  };

  it("gates (defaults): 0.5 / 1.5 / 3 / 0.75 are DEFAULT_GATES", () => {
    expect(DEFAULT_GATES).toEqual({ riskFloor: 0.5, midAt: 1.5, frontierAt: 3, lowConfBump: 0.75 });
    expect(bullet("gates (defaults):")).toContain("riskFloor 0.5");
    expect(bullet("gates (defaults):")).toContain("midAt 1.5");
    expect(bullet("gates (defaults):")).toContain("frontierAt 3");
    expect(bullet("gates (defaults):")).toContain("lowConfBump 0.75");
  });

  it("batch ladder 5 → 10 → All matches BATCH_LADDER", () => {
    expect(bullet("batch ladder:")).toContain("5 → 10 → All");
    expect([...BATCH_LADDER]).toEqual([5, 10]);
  });

  it("zod caps (40/4000/20000) and maxDuration (120/180) match the routes", () => {
    expect(bullet("batch item cap (zod):")).toContain("40 items");
    expect(bullet("batch item cap (zod):")).toContain("4000");
    expect(bullet("single-request cap (zod):")).toContain("20000");
    expect(bullet("maxDuration:")).toContain("120s single");
    expect(bullet("maxDuration:")).toContain("180s batch");
    const single = readSrc("app/api/router/route.ts");
    const batch = readSrc("app/api/router-batch/route.ts");
    expect(single).toMatch(/max\(20_000\)/);
    expect(single).toMatch(/export const maxDuration = 120/);
    expect(batch).toMatch(/max\(40\)/);
    expect(batch).toMatch(/max\(4_000\)/);
    expect(batch).toMatch(/export const maxDuration = 180/);
    expect(batch).toContain("limit must be a batch ladder rung (5, 10) or All");
  });

  it("default concurrency 3 matches runRouterBatch", () => {
    expect(bullet("default batch concurrency:")).toContain("3");
    expect(readSrc("lib/router.ts")).toMatch(/opts\.concurrency \?\? 3/);
  });

  it("slider ranges match the page", () => {
    const page = readSrc("app/router/page.tsx");
    expect(bullet("sliders:")).toContain("0–1 step 0.05");
    expect(bullet("sliders:")).toContain("0–4 step 0.5");
    expect(page).toMatch(/\["riskFloor", "risk floor", 0, 1, 0\.05\]/);
    expect(page).toMatch(/\["lowConfBump", "confidence bump", 0, 1, 0\.05\]/);
    expect(page).toMatch(/\["midAt", "mid gate \(difficulty ≥\)", 0, 4, 0\.5\]/);
    expect(page).toMatch(/\["frontierAt", "frontier gate \(difficulty ≥\)", 0, 4, 0\.5\]/);
    // the page batches over the shipped 40-email corpus
    expect(md).toContain("40-email demo corpus");
    const emailIds = readSrc("data/emails.ts").match(/\bid: "/g)?.length ?? 0;
    expect(emailIds).toBe(40);
    expect(page).toContain('import { emails } from "@/data/emails"');
  });
});

/* ---------------- the batch receipt is self-consistent BEFORE the doc ---- */

describe("case study #2 — the batch receipt earns trust before the prose spends it", () => {
  const receipt = json(RECEIPT_BATCH) as RouterReceipt;

  it("every item's costs are estimateCost of its OWN usage at the code's tiers", () => {
    expect(receipt.items.length).toBe(10);
    for (const it of receipt.items) {
      expect(it.error, `${it.id} errored`).toBeUndefined();
      expect(it.decision.model).toBe(tierById(it.decision.tier as never).model);
      expect(it.costRoutedUsd).toBe(estimateCost(it.usage, tierById(it.decision.tier as never)));
      expect(it.costAllFrontierUsd).toBe(estimateCost(it.usage, FRONTIER_TIER));
      // frontier-routed items pay the same in both columns — zero per-item saving, by construction
      if (it.decision.tier === "frontier") expect(it.costRoutedUsd).toBe(it.costAllFrontierUsd);
      else expect(it.costRoutedUsd).toBeLessThan(it.costAllFrontierUsd);
    }
  });

  it("rerunning decideTier on the receipt signals reproduces every reasons line", () => {
    for (const it of receipt.items) {
      const again = decideTier(it.decision.signals as never, receipt.gates as never);
      expect(again.tier, it.id).toBe(it.decision.tier);
      expect(again.reasons, `${it.id} reasons`).toEqual(it.decision.reasons);
      expect(it.decision.reasons.at(-1)).toBe(
        `routed to ${tierById(it.decision.tier as never).label}: ${it.decision.model}`,
      );
    }
  });

  it("totals are the code's own sums of the same items (round4 + savings arithmetic)", () => {
    const T = receipt.totals;
    expect(T.items).toBe(receipt.items.length);
    expect(T.errors).toBe(receipt.items.filter((i) => i.error).length);
    const tally: Record<string, number> = { cheap: 0, mid: 0, frontier: 0 };
    let inTok = 0,
      outTok = 0,
      cr = 0,
      cf = 0;
    for (const it of receipt.items) {
      tally[it.decision.tier] += 1;
      inTok += it.usage.input_tokens;
      outTok += it.usage.output_tokens;
      cr += it.costRoutedUsd;
      cf += it.costAllFrontierUsd;
    }
    expect(T.routed).toEqual(tally);
    expect(T.usage).toEqual({ input_tokens: inTok, output_tokens: outTok });
    const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
    expect(T.costRoutedUsd).toBe(r4(cr));
    expect(T.costAllFrontierUsd).toBe(r4(cf));
    expect(T.savingsUsd).toBe(r4(T.costAllFrontierUsd - T.costRoutedUsd));
    expect(T.savingsPct).toBe(T.costAllFrontierUsd > 0 ? T.savingsUsd / T.costAllFrontierUsd : 0);
  });

  it("gates echo DEFAULT_GATES and the run really rode jev", () => {
    expect(receipt.gates).toEqual(DEFAULT_GATES);
    expect(receipt.model).toBe("jev");
    expect(receipt.provider).toBe("jev");
    for (const it of receipt.items) expect(it.id).toMatch(/^r\d+$/);
  });
});

/* ---------------- the doc table is the receipt, digit for digit ---------------- */

describe("case study #2 — the live-run table is the receipt, digit for digit", () => {
  const receipt = json(RECEIPT_BATCH) as RouterReceipt;

  it("all ten rows match: tier, signals (2dp) and both cost columns (8dp)", () => {
    const rows = tableRowsAfter("## The live run of 2026-12-03")
      .filter((r) => r.length === 9)
      .filter((r) => /^r\d+$/.test(r[0]));
    expect(rows.length).toBe(receipt.items.length);
    for (const row of rows) {
      const [id, , intent, diff, risk, conf, tier, cr, cf] = row;
      const it = receipt.items.find((x) => x.id === id);
      expect(it, `${id} not in receipt`).toBeDefined();
      expect(intent).toBe(it!.decision.signals.intent);
      expect(Number(diff)).toBeCloseTo(it!.decision.signals.difficulty, 2);
      expect(Number(risk)).toBeCloseTo(it!.decision.signals.risk, 2);
      expect(Number(conf)).toBeCloseTo(it!.decision.signals.confidence, 2);
      expect(tier).toBe(it!.decision.tier);
      expect(cr).toBe(it!.costRoutedUsd.toFixed(8));
      expect(cf).toBe(it!.costAllFrontierUsd.toFixed(8));
    }
  });

  it("the totals sentence matches the receipt, formatted exactly", () => {
    const T = receipt.totals;
    expect(
      md.includes(
        `items ${T.items} · errors ${T.errors} · cheap ${T.routed.cheap} · mid ${T.routed.mid}` +
          ` · frontier ${T.routed.frontier} · usage ${T.usage.input_tokens} input / ${T.usage.output_tokens} output tokens` +
          ` · routed $${T.costRoutedUsd.toFixed(4)} vs all-frontier $${T.costAllFrontierUsd.toFixed(4)}` +
          ` · saved $${T.savingsUsd.toFixed(4)} (${(T.savingsPct * 100).toFixed(1)}%)`,
      ),
      "the totals sentence must match the receipt digit for digit",
    ).toBe(true);
  });

  it("the cost-math paragraph's arithmetic is derivable from the receipt", () => {
    const T = receipt.totals;
    expect(md).toContain(
      `($${T.costAllFrontierUsd.toFixed(4)} − $${T.costRoutedUsd.toFixed(4)} = $${T.savingsUsd.toFixed(4)}, ratio ${(T.savingsPct * 100).toFixed(4)}…%, printed to one decimal as ${(T.savingsPct * 100).toFixed(1)}%)`,
    );
    // per-item extrapolations quoted in the prose
    expect(T.costRoutedUsd / T.items).toBeCloseTo(0.00168, 6);
    expect(T.costAllFrontierUsd / T.items).toBeCloseTo(0.00273, 6);
    expect(T.savingsUsd / T.items).toBeCloseTo(0.00105, 6);
    expect(md).toContain("$0.00168 per item routed");
    expect(md).toContain("$0.00273 all-frontier");
    expect(md).toContain("$0.00105 saved per item, $0.105 per hundred");
    // r5's 12x claim
    const r5 = receipt.items.find((i) => i.id === "r5")!;
    expect(r5.costAllFrontierUsd / r5.costRoutedUsd).toBeCloseTo(12, 0);
    expect(md).toContain("a 12× saving");
    // the REAL spend sentence: same usage at the cost lane's own stored rates
    const real = costUsd(T.usage, DEFAULT_RATES.jev);
    expect(real).toBeCloseTo(0.000242, 9);
    expect(md).toContain("$0.000242");
  });

  it("the prose stories are TRUE of the receipt", () => {
    const byId = new Map(receipt.items.map((x) => [x.id, x]));
    // r4 + r6: risk floor fired, rule line present, no ladder lines before it
    for (const id of ["r4", "r6"]) {
      const it = byId.get(id)!;
      expect(it.decision.reasons[0]).toContain("high-risk never runs on a cheap model");
      expect(it.decision.signals.risk).toBeGreaterThanOrEqual(DEFAULT_GATES.riskFloor);
      expect(it.decision.tier).toBe("frontier");
      expect(it.decision.reasons.filter((r) => r.includes("mid gate")).length).toBe(0);
    }
    // r6's difficulty really is under the frontier gate (the "would have climbed" story)
    expect(byId.get("r6")!.decision.signals.difficulty).toBeLessThan(DEFAULT_GATES.frontierAt);
    expect(byId.get("r6")!.decision.signals.confidence).toBeLessThan(DEFAULT_GATES.lowConfBump);
    // r10: the ONLY item the raw difficulty gate alone sent to frontier
    const gateOnly = receipt.items.filter(
      (i) => i.decision.reasons.some((r) => r.includes("frontier gate")),
    );
    expect(gateOnly.map((i) => i.id)).toEqual(["r10"]);
    // r2: three rules stacked (ladder line, code floor line, bump line)
    const r2 = byId.get("r2")!;
    expect(r2.decision.reasons[0]).toContain("cheap tier allowed");
    expect(r2.decision.reasons[1]).toContain("intent=code never runs on the cheapest model");
    expect(r2.decision.reasons[2]).toContain("raised one tier as a safety margin");
    // the display-rounding quirk the doc calls out: raw 1.46 prints as "1.5"
    expect(r2.decision.reasons[0]).toContain("difficulty 1.5 below mid gate 1.5");
    expect(r2.decision.signals.difficulty).toBeLessThan(DEFAULT_GATES.midAt);
    // r3: bump took a mid base to frontier
    const r3 = byId.get("r3")!;
    expect(r3.decision.reasons[0]).toContain("≥ mid gate");
    expect(r3.decision.tier).toBe("frontier");
    // r5: the lone mid; r1/r7/r9 stayed cheap with NO bump line
    expect(byId.get("r5")!.decision.tier).toBe("mid");
    expect(byId.get("r5")!.decision.reasons[1]).toContain("safety margin");
    for (const id of ["r1", "r7", "r9"]) {
      const it = byId.get(id)!;
      expect(it.decision.tier).toBe("cheap");
      expect(it.decision.reasons.join(" ")).not.toContain("safety margin");
    }
    expect(byId.get("r7")!.decision.signals.confidence).toBeGreaterThanOrEqual(DEFAULT_GATES.lowConfBump);
    // the naive-ladder count: six items would have been routed too cheap by difficulty alone
    const naive = receipt.items.filter((i) => {
      const s = i.decision.signals;
      const rank = s.difficulty >= DEFAULT_GATES.frontierAt ? 2 : s.difficulty >= DEFAULT_GATES.midAt ? 1 : 0;
      return TIERS[rank].id !== i.decision.tier;
    });
    expect(naive.length).toBe(6);
    expect(md).toContain("six items too cheap");
  });

  it("the single-state receipt: the floor alone, risk 0.96, exactly as written", () => {
    const s = json(RECEIPT_SINGLE);
    expect(s.decision.tier).toBe("frontier");
    expect(s.decision.signals.risk).toBeGreaterThanOrEqual(DEFAULT_GATES.riskFloor);
    expect(s.decision.reasons[0]).toBe(
      `risk ${s.decision.signals.risk.toFixed(2)} ≥ floor ${DEFAULT_GATES.riskFloor.toFixed(2)} — high-risk never runs on a cheap model`,
    );
    expect(s.decision.reasons.length).toBe(2); // floor + routed-to, nothing else
    expect(md).toContain(`risk ${s.decision.signals.risk.toFixed(2)} ≥ floor 0.50 — high-risk never runs on a cheap model`);
    expect(s.model).toBe("jev");
    expect(s.provider).toBe("jev");
    expect(md).toContain(`provider \`jev\` · model \`jev\``);
  });

  it("the boundary receipt: 0.76 stands (strict bump), All-by-design limit, round4 artifact", () => {
    const b = json(RECEIPT_BOUNDARY) as RouterReceipt;
    expect(b.items.length).toBe(1);
    const it = b.items[0];
    expect(it.id).toBe("x1");
    expect(it.decision.tier).toBe("cheap");
    expect(it.decision.signals.confidence).toBeGreaterThanOrEqual(DEFAULT_GATES.lowConfBump);
    expect(it.decision.reasons.join(" ")).not.toContain("safety margin");
    // the round4 artifact the doc confesses to
    expect(it.costRoutedUsd).toBeGreaterThan(0);
    expect(b.totals.costRoutedUsd).toBe(0);
    expect(b.totals.costRoutedUsd.toFixed(4)).toBe("0.0000");
    expect(md).toContain("$0.00004866");
    expect(md).toContain("routed $0.0000 against all-frontier");
    expect(it.costRoutedUsd.toFixed(8)).toBe("0.00004866");
  });
});

/* ---------------- behavioral claims, executed ---------------- */

const ans = (a: Record<string, Answer>): ClassifyResult => ({
  answers: a,
  usage: { input_tokens: 100, output_tokens: 20 },
  model: "jev-test",
  provider: "gateway",
});
const choice = (c: string, conf: number): Answer => ({
  type: "choice",
  choice: c,
  probabilities: { [c]: conf },
  confidence: conf,
});
const score = (v: number, conf: number): Answer => ({
  type: "score",
  score: v,
  probabilities: { [String(Math.round(v))]: conf },
  confidence: conf,
});
const noul = (p: number): Answer => ({ type: "noul", noul: p });

const sig = (over: Partial<Record<keyof ReturnType<typeof routerQuestions>, Answer>> = {}) => ({
  intent: choice("qa", 0.9),
  difficulty: score(1, 0.9),
  risk: noul(0.05),
  ...over,
});

describe("case study #2 — behavioral claims run in this suite", () => {
  it("the risk floor is absolute: over the floor, NOTHING else is consulted", () => {
    const d = decideTier({ intent: "qa", difficulty: 0, risk: 0.95, confidence: 1 });
    expect(d.tier).toBe("frontier");
    expect(d.reasons).toEqual([
      "risk 0.95 ≥ floor 0.50 — high-risk never runs on a cheap model",
      "routed to Frontier: anthropic/claude-3-5-sonnet",
    ]);
    // even a zero-confidence expert-risk reader still lands frontier via the floor
    expect(decideTier({ intent: "triage", difficulty: 0.1, risk: 0.5, confidence: 0 }).tier).toBe(
      "frontier",
    );
    expect(md).toContain("nothing else is consulted");
  });

  it("difficulty ladder at exact boundaries: 1.5 is mid, 3 is frontier, 1.49 is cheap", () => {
    expect(decideTier({ intent: "qa", difficulty: 1.5, risk: 0, confidence: 1 }).tier).toBe("mid");
    expect(decideTier({ intent: "qa", difficulty: 1.49, risk: 0, confidence: 1 }).tier).toBe("cheap");
    expect(decideTier({ intent: "qa", difficulty: 3, risk: 0, confidence: 1 }).tier).toBe("frontier");
    expect(decideTier({ intent: "qa", difficulty: 2.99, risk: 0, confidence: 1 }).tier).toBe("mid");
  });

  it("the code floor lifts a cheap base to mid and never past a higher verdict", () => {
    const d = decideTier({ intent: "code", difficulty: 0.5, risk: 0, confidence: 1 });
    expect(d.tier).toBe("mid");
    expect(d.reasons[1]).toBe("intent=code never runs on the cheapest model");
    // code at mid-or-above difficulty changes nothing — no code line is printed
    const d2 = decideTier({ intent: "code", difficulty: 2, risk: 0, confidence: 1 });
    expect(d2.reasons.join(" ")).not.toContain("cheapest model");
    expect(md).toContain("`intent=code never runs on the cheapest model` lifted it to");
  });

  it("the bump is strict and climbs exactly one rung, capped at frontier", () => {
    expect(
      decideTier({ intent: "qa", difficulty: 1, risk: 0, confidence: 0.75 }).tier,
    ).toBe("cheap"); // exactly on the gate: trusted
    expect(
      decideTier({ intent: "qa", difficulty: 1, risk: 0, confidence: 0.749 }).tier,
    ).toBe("mid"); // one rung up
    expect(
      decideTier({ intent: "qa", difficulty: 2.9, risk: 0, confidence: 0.05 }).tier,
    ).toBe("frontier"); // mid + bump, and the bump never exceeds frontier
    expect(
      decideTier({ intent: "qa", difficulty: 0, risk: 0, confidence: 0 }).tier,
    ).toBe("mid"); // cheap + ONE bump, never two
    expect(md).toContain("a confidence of exactly 0.75 is trusted and 0.749 is not");
  });

  it("signals are walled: out-of-set intent, bad difficulty, missing noul all THROW", () => {
    expect(() =>
      signalsFromAnswers({ intent: choice("refactor", 0.9), difficulty: score(1, 0.9), risk: noul(0.1) }),
    ).toThrow(/outside the declared set/);
    expect(() =>
      signalsFromAnswers({
        intent: choice("qa", 0.9),
        difficulty: { type: "score", score: 5, confidence: 0.9 } as never,
        risk: noul(0.1),
      }),
    ).toThrow(/outside the declared levels/);
    expect(() =>
      signalsFromAnswers({
        intent: choice("qa", 0.9),
        difficulty: { type: "score", score: Number.NaN, confidence: 0.9 } as never,
        risk: noul(0.1),
      }),
    ).toThrow(/outside the declared levels/);
    expect(() =>
      signalsFromAnswers({ intent: choice("qa", 0.9), difficulty: score(1, 0.9) }),
    ).toThrow(/risk answer missing/);
    // missing confidence counts as 0 — never silently trusted
    const s = signalsFromAnswers({
      intent: { type: "choice", choice: "qa", probabilities: {} } as never,
      difficulty: score(1, 0.9),
      risk: noul(0.1),
    });
    expect(s.confidence).toBe(0);
    expect(md).toContain("counts as 0 and is never silently trusted");
  });

  it("confidence is the MINIMUM across intent and difficulty", () => {
    const s = signalsFromAnswers(
      sig({ intent: choice("qa", 0.4), difficulty: score(1, 0.95) }),
    );
    expect(s.confidence).toBe(0.4);
    expect(md).toContain("**minimum** of the intent and difficulty confidences");
  });

  it("batch: errors are isolated and counted — excluded from mix, usage and both ledgers", async () => {
    const classifyFn = (async (req: { state: string }) => {
      if (req.state.includes("BOOM")) throw new Error("gateway exploded");
      return ans(sig({ intent: choice("qa", 0.95), difficulty: score(0.2, 0.95) }));
    }) as never;
    const report = await runRouterBatch(
      [
        { id: "a", prompt: "fine prompt" },
        { id: "b", prompt: "BOOM prompt" },
        { id: "c", prompt: "also fine" },
      ],
      { classifyFn, limit: null },
    );
    expect(report.totals.items).toBe(3);
    expect(report.totals.errors).toBe(1);
    expect(report.items.find((x) => x.id === "b")!.error).toContain("gateway exploded");
    expect(report.items.find((x) => x.id === "b")!.decision).toBeUndefined();
    expect(report.totals.routed).toEqual({ cheap: 2, mid: 0, frontier: 0 });
    // errored items never feed the usage totals nor either cost column
    const ok = report.items.filter((x) => !x.error);
    expect(report.totals.usage.input_tokens).toBe(ok.reduce((n, x) => n + x.usage!.input_tokens, 0));
    expect(report.totals.costRoutedUsd).toBe(
      Math.round(ok.reduce((n, x) => n + x.costRoutedUsd!, 0) * 1e4) / 1e4,
    );
    expect(md).toContain("isolated");
  });

  it("batch: limit null is All, 0 is nothing, non-rung clamps at the corpus edge", async () => {
    const classifyFn = (async () => ans(sig())) as never;
    const items = Array.from({ length: 7 }, (_, i) => ({ id: `i${i}`, prompt: `p${i}` }));
    expect((await runRouterBatch(items, { classifyFn, limit: null })).totals.items).toBe(7);
    expect((await runRouterBatch(items, { classifyFn, limit: 0 })).totals.items).toBe(0);
    expect((await runRouterBatch(items, { classifyFn, limit: 5 })).totals.items).toBe(5);
    expect((await runRouterBatch(items, { classifyFn, limit: 9 })).totals.items).toBe(7);
    expect((await runRouterBatch([], { classifyFn, limit: null })).totals.items).toBe(0);
  });

  it("normalizeGates merges partial sliders over the shipped defaults", () => {
    expect(normalizeGates({ riskFloor: 0.9 })).toEqual({ ...DEFAULT_GATES, riskFloor: 0.9 });
    expect(normalizeGates()).toEqual(DEFAULT_GATES);
    const gates = normalizeGates({ frontierAt: 1 });
    expect(decideTier({ intent: "qa", difficulty: 1.2, risk: 0, confidence: 1 }, gates).tier).toBe(
      "frontier",
    );
  });

  it("estimateCost is the two-column math the doc sells", () => {
    const u = { input_tokens: 1_000_000, output_tokens: 1_000_000 };
    expect(estimateCost(u, tierById("cheap"))).toBeCloseTo(0.3, 10);
    expect(estimateCost(u, FRONTIER_TIER)).toBeCloseTo(18, 10);
    expect(estimateCost({ input_tokens: 0, output_tokens: 0 }, FRONTIER_TIER)).toBe(0);
  });
});

/* ---------------- the claims table itself ---------------- */

describe("case study #2 — the claims table stays honest", () => {
  it("carries all 12 numbered claims, each pointing at a real evidence file", () => {
    const rows = tableRowsAfter("## Claims this document makes").filter(
      (r) => r.length === 3 && /^\d+$/.test(r[0]),
    );
    expect(rows.length).toBe(12);
    for (const [num, , evidence] of rows) {
      const files = [...evidence.matchAll(/`([^`]+)`/g)]
        .map((m) => m[1])
        .filter((s) => /\//.test(s) && /\.(ts|tsx|json|md)$/.test(s));
      expect(files.length, `claim ${num} names no evidence file`).toBeGreaterThan(0);
      for (const f of files) expect(existsSync(f), `claim ${num} cites missing ${f}`).toBe(true);
    }
  });
});
