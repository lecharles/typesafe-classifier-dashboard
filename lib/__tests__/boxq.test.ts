import { describe, it, expect } from "vitest";
import {
  BOX_VERDICTS,
  BOX_RANK,
  BOX_NOTE,
  DANGER_CLASSES,
  MATCH_LEVELS,
  boxQuestions,
  boxSignalsFrom,
  decideBoxVerdict,
  DEFAULT_BOX_GATES,
  normalizeBoxGates,
  boxState,
  boxRung,
  runBoxIntake,
  boxRunSummary,
  boxExportRows,
  BOX_EXPORT_COLUMNS,
  SPIKE_BOXES,
  type BoxSignals,
  type BoxGates,
} from "@/lib/boxq";
import type { ClassifyResult, Question, Usage } from "@/lib/schema";

/* ------------------------------------------------------------------ *\
 * C-1210 SPIKE tests — the box ladder's contracts, decided in code.
 * The spike's deliverable IS its teeth: every claim in
 * docs/SPIKES/box-questions.md must be executable HERE.
 * ------------------------------------------------------------------ */

const S = (over: Partial<BoxSignals> = {}): BoxSignals => ({
  images: "full",
  danger: 0.05,
  match: 3.8,
  confidence: 0.9,
  ...over,
});

describe("verdict family — the spike's four doors", () => {
  it("declares refuse / quarantine / recheck / accept in rank order", () => {
    expect(BOX_VERDICTS).toEqual(["refuse", "quarantine", "recheck", "accept"]);
    expect(BOX_RANK.refuse).toBeLessThan(BOX_RANK.quarantine);
    // quarantine is a LANE, not a heavier rung — it ranks below the
    // quality-commitment rungs on purpose (pinned so the choice never drifts)
    expect(BOX_RANK.quarantine).toBeLessThan(BOX_RANK.recheck);
  });

  it("the danger-set is DATA the header knows — five declared classes", () => {
    expect(DANGER_CLASSES).toEqual([
      "lithium-battery",
      "aerosol",
      "flammable-liquid",
      "glass-fragile",
      "magnetic-media",
    ]);
    expect(MATCH_LEVELS).toHaveLength(5);
  });

  it("the question set speaks the three primitives", () => {
    const q = boxQuestions();
    expect(q.imagesLabeled.type).toBe("choice");
    expect(Object.keys(q.imagesLabeled.criteria as Record<string, string>).sort()).toEqual(["full", "none", "partial"]);
    expect(q.dangerZone.type).toBe("noul");
    expect(q.contentsMatch.type).toBe("score");
    expect(q.contentsMatch.criteria).toBe(MATCH_LEVELS);
  });
});

describe("decideBoxVerdict — rule order is the whole story", () => {
  const g = DEFAULT_BOX_GATES;

  it("IMAGE PRESENCE floor: an unphotographed box is REFUSED, not scored", () => {
    // even a perfect declared match cannot be judged without photos
    const d = decideBoxVerdict(S({ images: "none", match: 4, danger: 0 }), g);
    expect(d.verdict).toBe("refuse");
    expect(d.reasons[0]).toContain("absence of evidence is an intake decision, never a number");
    // and the doorway fires BEFORE the danger header: refuse, not quarantine
    const d2 = decideBoxVerdict(S({ images: "none", danger: 0.99 }), g);
    expect(d2.verdict).toBe("refuse");
    expect(d2.header).toBe(null);
  });

  it("DANGER-ZONE header is ABSOLUTE: at the exact floor it forces quarantine", () => {
    const d = decideBoxVerdict(S({ danger: g.dangerFloor, match: 4, images: "full" }), g);
    expect(d.verdict).toBe("quarantine");
    expect(d.reasons.some((r) => r.includes("DANGER-ZONE HEADER"))).toBe(true);
  });

  it("the header OUTRANKS the quality ladder — a matched manifest still quarantines", () => {
    const d = decideBoxVerdict(S({ danger: 0.95, match: 4.0 }), g);
    expect(d.verdict).toBe("quarantine");
  });

  it("images cannot talk the floor down: partial photos + danger still quarantine", () => {
    const d = decideBoxVerdict(S({ images: "partial", danger: 0.7 }), g);
    expect(d.verdict).toBe("quarantine");
  });

  it("a just-below floor does NOT quarantine — the floor is the door, not a mood", () => {
    const d = decideBoxVerdict(S({ danger: g.dangerFloor - 0.001, match: 3.8 }), g);
    expect(d.verdict).toBe("accept");
  });

  it("the header NAMES a declared class — and never invents one", () => {
    const d = decideBoxVerdict(S({ danger: 0.8 }), g, ["lithium-battery", "nonsense"]);
    expect(d.header).toBe("lithium-battery");
    const e = decideBoxVerdict(S({ danger: 0.8 }), g, ["totally-unknown"]);
    expect(e.header).toBe(null);
    expect(e.reasons.some((r) => r.includes("a danger-set member is plausible"))).toBe(true);
  });

  it("PARTIAL-IMAGE cap routes accept→recheck only — never upgrades, never quarantines", () => {
    const a = decideBoxVerdict(S({ images: "partial", match: 3.8 }), g);
    expect(a.verdict).toBe("recheck");
    expect(a.reasons.some((r) => r.includes("EVERY required face"))).toBe(true);
    // a recheck base with partial images is UNTOUCHED (single reason line)
    const b = decideBoxVerdict(S({ images: "partial", match: 2.0 }), g);
    expect(b.verdict).toBe("recheck");
    expect(b.reasons.filter((r) => r.includes("routes accept→recheck"))).toHaveLength(0);
  });

  it("DOUBT HATCH moves accept→recheck and NOTHING else", () => {
    const d = decideBoxVerdict(S({ confidence: 0.1, match: 3.8 }), g);
    expect(d.verdict).toBe("recheck");
    expect(d.reasons.some((r) => r.includes("uncertain never lets a box ship"))).toBe(true);
    // doubt can neither clear a quarantine nor lift a refuse
    const q = decideBoxVerdict(S({ danger: 0.9, confidence: 0.05 }), g);
    expect(q.verdict).toBe("quarantine");
    // and doubt never turns recheck INTO accept
    const r = decideBoxVerdict(S({ match: 2.5, confidence: 0.99 }), g);
    expect(r.verdict).toBe("recheck");
  });

  it("the wrong-gate base is still recheck — the spike routes, it never punishes", () => {
    const d = decideBoxVerdict(S({ match: 0.5 }), g);
    expect(d.verdict).toBe("recheck");
  });

  it("gates are honored: a stricter accept floor demotes a 3.5 match to recheck", () => {
    const gates: BoxGates = { ...DEFAULT_BOX_GATES, acceptAt: 4.0 };
    expect(decideBoxVerdict(S({ match: 3.5 }), gates).verdict).toBe("recheck");
  });

  it("reason lines END with the verdict + note — the doc can replay them", () => {
    for (const v of BOX_VERDICTS) {
      const s: BoxSignals =
        v === "refuse" ? S({ images: "none" })
        : v === "quarantine" ? S({ danger: 0.99 })
        : v === "recheck" ? S({ match: 2.0 })
        : S();
      const d = decideBoxVerdict(s, DEFAULT_BOX_GATES);
      expect(d.verdict).toBe(v);
      expect(d.reasons[d.reasons.length - 1]).toBe(`box verdict: ${v} (${BOX_NOTE[v]})`);
    }
  });
});

describe("normalizeBoxGates — sliders ride the defaults", () => {
  it("undefined-present keys never clobber", () => {
    const g = normalizeBoxGates({ acceptAt: undefined, dangerFloor: 0.9 });
    expect(g.acceptAt).toBe(DEFAULT_BOX_GATES.acceptAt);
    expect(g.dangerFloor).toBe(0.9);
    expect(g.wrongAt).toBe(DEFAULT_BOX_GATES.wrongAt);
  });
  it("no-arg merge returns the shipped defaults by value", () => {
    expect(normalizeBoxGates()).toEqual(DEFAULT_BOX_GATES);
  });
});

describe("boxSignalsFrom — the payload wall", () => {
  const good = {
    imagesLabeled: { type: "choice", choice: "full" },
    dangerZone: { type: "noul", noul: 0.2 },
    contentsMatch: { type: "score", score: 3.6, confidence: 0.8 },
  };
  it("accepts a fully declared answer set", () => {
    expect(boxSignalsFrom(good)).toEqual({ images: "full", danger: 0.2, match: 3.6, confidence: 0.8 });
  });
  it("undeclared choice key THROWS named", () => {
    expect(() => boxSignalsFrom({ ...good, imagesLabeled: { type: "choice", choice: "mostly" } })).toThrow(/imagesLabeled/);
  });
  it("noul outside 0..1 / missing / NaN THROWS named", () => {
    for (const bad of [{ type: "noul", noul: 1.2 }, { type: "noul", noul: NaN }, {}, { type: "score", noul: 0.5 }]) {
      expect(() => boxSignalsFrom({ ...good, dangerZone: bad })).toThrow(/dangerZone/);
    }
  });
  it("score outside declared levels THROWS named", () => {
    expect(() => boxSignalsFrom({ ...good, contentsMatch: { type: "score", score: 5 } })).toThrow(/contentsMatch/);
    expect(() => boxSignalsFrom({ ...good, contentsMatch: { type: "score", score: -0.1 } })).toThrow(/contentsMatch/);
  });
  it("MISSING confidence is ZERO — never silently trusted (doubt hatch then bites)", () => {
    const s = boxSignalsFrom({ ...good, contentsMatch: { type: "score", score: 3.9 } });
    expect(s.confidence).toBe(0);
    expect(decideBoxVerdict(s, DEFAULT_BOX_GATES).verdict).toBe("recheck");
  });
});

describe("boxState — the classifier sees DECLARATIONS, never pixels", () => {
  it("carries manifest, hazards, and numbered caption slots", () => {
    const st = boxState(SPIKE_BOXES[0]);
    expect(st).toContain("BOX b1");
    expect(st).toContain("photo-3:");
    expect(st).toContain("DECLARED HAZARD CLASSES: glass-fragile");
  });
  it("an image-less box says so OUT LOUD — the refuse floor has evidence", () => {
    const st = boxState(SPIKE_BOXES[1]);
    expect(st).toContain("IMAGE SLOTS (0)");
    expect(st).toContain("(no photographs declared)");
  });
});

describe("boxRung — the 5→10→All discipline", () => {
  it("null/undefined → All (null), 5 and 10 ride when the corpus is big enough", () => {
    expect(boxRung(null, 100)).toBe(null);
    expect(boxRung(undefined, 100)).toBe(null);
    expect(boxRung(5, 100)).toBe(5);
    expect(boxRung(10, 100)).toBe(10);
  });
  it("a NON-RUNG limit is refused by name, never clamped", () => {
    expect(() => boxRung(7, 100)).toThrow(/ladder rung/);
    expect(() => boxRung(0.5, 100)).toThrow(/ladder rung/);
    expect(() => boxRung(101, 100)).toThrow(/ladder rung/);
  });
});

/* ------------------------------------------------------------------ *\
 * The batch walk, under a content-keyed fake classifier — spike
 * discipline: NO real backend in the suite, byte-deterministic.
 * ------------------------------------------------------------------ */

const usage = (n: number): Usage => ({ input_tokens: n, output_tokens: 10 });

function fake(res: Record<string, ClassifyResult>) {
  return ((req: unknown) => {
    const state = (req as { state: string }).state;
    const key = Object.keys(res).find((k) => state.includes(`BOX ${k}`));
    if (!key) throw new Error("no fake for " + state.slice(0, 24));
    return Promise.resolve(res[key]);
  }) as unknown as (req: unknown, o?: unknown) => Promise<ClassifyResult>;
}

const ans = (
  choice: "full" | "partial" | "none",
  danger: number,
  match: number,
  confidence = 0.9,
): ClassifyResult => ({
  answers: {
    imagesLabeled: { type: "choice", choice, probabilities: {}, confidence },
    dangerZone: { type: "noul", noul: danger },
    contentsMatch: { type: "score", score: match, probabilities: {}, confidence },
  },
  usage: usage(100),
  model: "fake",
  provider: "gateway",
});

describe("runBoxIntake — end-to-end under the fake", () => {
  const fakes = {
    b1: ans("full", 0.1, 3.9),            // accept — mugs match, glass class DECLARED but danger LOW (the header is a probability, not a membership list)
    b2: ans("none", 0.0, 0.0),            // refuse — no photos declared
    b3: ans("full", 0.88, 4.0),           // quarantine — power bank, lithium header
    b4: ans("partial", 0.02, 3.8),        // recheck — the cap bites the clean accept
    b5: ans("full", 0.97, 2.0),           // quarantine outranks the weak match
    b6: ans("full", 0.05, 3.9, 0.2),      // doubt hatch — uncertain never ships a box
  };

  it("all six verdict doors fire in one All-walk, tallies balance, usage sums", async () => {
    const report = await runBoxIntake(SPIKE_BOXES, {
      classifyFn: fake(fakes) as never,
      limit: null,
    });
    expect(report.items).toHaveLength(6);
    expect(report.totals).toEqual({ refuse: 1, quarantine: 2, recheck: 2, accept: 1, errors: 0 });
    expect(report.usage.input_tokens).toBe(600);
    // b3 carries the NAMED header; b5 does too (aerosol declared)
    expect(report.items[2].result?.header).toBe("lithium-battery");
    expect(report.items[4].result?.header).toBe("aerosol");
    // the summary recomputes from the rows and AGREES with the tallies
    const sum = boxRunSummary(report);
    expect(sum).toEqual({ ...report.totals, boxes: 6 });
  });

  it("rung 5 walks only the first five, All walks everything", async () => {
    const r5 = await runBoxIntake(SPIKE_BOXES, { classifyFn: fake(fakes) as never, limit: 5 });
    expect(r5.items).toHaveLength(5);
    expect(r5.limit).toBe(5);
    const all = await runBoxIntake(SPIKE_BOXES, { classifyFn: fake(fakes) as never, limit: null });
    expect(all.limit).toBe(null);
  });

  it("a boom on ONE box is isolated-and-counted, never poisons the batch", async () => {
    const boom = (req: unknown) => {
      const state = (req as { state: string }).state;
      if (state.includes("BOX b3")) throw new Error("jev down");
      const key = Object.keys(fakes).find((k) => state.includes(`BOX ${k}`));
      if (!key) throw new Error("no fake");
      return Promise.resolve(fakes[key as keyof typeof fakes]);
    };
    const report = await runBoxIntake(SPIKE_BOXES, { classifyFn: boom as never, limit: null });
    expect(report.totals.errors).toBe(1);
    expect(report.items.find((i) => i.id === "b3")?.error).toContain("jev down");
    expect(report.items.filter((i) => i.result).map((i) => i.id)).toEqual(["b1", "b2", "b4", "b5", "b6"]);
  });

  it("determinism under input shuffle: verdicts ride signals, not order", async () => {
    const a = await runBoxIntake(SPIKE_BOXES, { classifyFn: fake(fakes) as never, limit: null });
    const b = await runBoxIntake([...SPIKE_BOXES].reverse(), { classifyFn: fake(fakes) as never, limit: null });
    const va = Object.fromEntries(a.items.map((i) => [i.id, i.result?.verdict]));
    const vb = Object.fromEntries(b.items.map((i) => [i.id, i.result?.verdict]));
    expect(va).toEqual(vb);
  });

  it("exports ride the report: stable columns, one row per box, error cells honest", async () => {
    const report = await runBoxIntake(SPIKE_BOXES, { classifyFn: fake(fakes) as never, limit: null });
    const rows = boxExportRows(report);
    expect(rows).toHaveLength(6);
    expect(Object.keys(rows[0])).toEqual([...BOX_EXPORT_COLUMNS]);
    expect(rows[2].verdict).toBe("quarantine");
    expect(rows[2].header).toBe("lithium-battery");
    expect(rows[1].verdict).toBe("refuse");
  });
});

describe("spike corpus — synthetic and honest about itself", () => {
  it("six boxes, unique ids, every hazard label is a declared class", () => {
    expect(SPIKE_BOXES).toHaveLength(6);
    expect(new Set(SPIKE_BOXES.map((b) => b.id)).size).toBe(6);
    for (const b of SPIKE_BOXES) {
      for (const h of b.hazards) {
        expect((DANGER_CLASSES as readonly string[]).includes(h), `${b.id}: ${h}`).toBe(true);
      }
      expect(b.manifest.length).toBeGreaterThan(0);
    }
  });
  it("the b2 witness truly has no captions — the refuse floor has a live case", () => {
    expect(SPIKE_BOXES.find((b) => b.id === "b2")?.captions).toEqual([]);
  });
});
