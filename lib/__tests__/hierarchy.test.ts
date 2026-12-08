import { describe, it, expect, beforeAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  TAXONS,
  ROOT_ID,
  taxonById,
  isLeaf,
  leafIds,
  pathOf,
  hierarchyQuestion,
  DEFAULT_HIERARCHY_GATES,
  normalizeHierarchyGates,
  validateChoiceAt,
  optionProbability,
  descendHierarchy,
  runHierarchyBatch,
  buildHierarchyCorpus,
  hierarchyExportRows,
  isHierarchyBatchReport,
  isHierarchyResult,
  hierarchyRunSummary,
  HIERARCHY_RUN_LANE,
  type HierarchyBatchReport,
  type DescendResult,
} from "@/lib/hierarchy";
import { EMAIL_QUESTIONS } from "@/data/questions";
import { emails } from "@/data/emails";
import { emailState } from "@/lib/harness";
import { toCSV } from "@/lib/export";
import { openResultsDb, saveBatchRun, loadLatestRun } from "@/lib/sqlite";
import type { classify as ClassifyFn } from "@/lib/classify";

/* ------------------------------------------------------------------ *
 * C-1207 (12-07) — hierarchical classification EXPERIMENT:
 * beam search over Choice probabilities vs the greedy step-by-step
 * descent, verdict decided IN CODE. Every number the dashboard may
 * print is pinned here: the tree, the payload wall, the two walks,
 * the flip arithmetic, the store guard, the export.
 * ------------------------------------------------------------------ */

type ScriptEntry = {
  choice: string;
  probabilities?: Record<string, number>;
  confidence?: number;
  type?: string;
};
type Script = Record<string, ScriptEntry>;

const USAGE = { in: 100, out: 20 };

function scripted(script: Script, usage: { in: number; out: number } = USAGE) {
  const asked: string[] = [];
  const fn = (async (
    req: { state: string; questions: Record<string, unknown> },
    opts?: { trace?: boolean },
  ) => {
    const node = Object.keys(req.questions)[0];
    asked.push(node);
    const spec = script[node];
    if (!spec) throw new Error(`no script for node ${node} (asked ${asked.join(",")})`);
    return {
      answers: {
        [node]: {
          type: spec.type ?? "choice",
          choice: spec.choice,
          probabilities: spec.probabilities ?? {},
          confidence: spec.confidence ?? 0.9,
        },
      },
      usage: { input_tokens: usage.in, output_tokens: usage.out },
      model: "fake-jev",
      provider: "jev",
      ...(opts?.trace ? { trace: { provider_used: "jev", endpoint: "fake", request: req, attempts: [], retries: 0 } } : {}),
    };
  }) as unknown as typeof ClassifyFn;
  return { fn, asked };
}

/* ------------------------------------------------------------------ *
 * The taxonomy — declared once, mirrored by nothing.
 * ------------------------------------------------------------------ */

describe("the taxonomy", () => {
  it("root mirrors the SHIPPED email categories, key for key", () => {
    const flat = Object.keys((EMAIL_QUESTIONS.category as { criteria: Record<string, string> }).criteria);
    const rootKeys = TAXONS[ROOT_ID].childIds.map((id) => TAXONS[id].key);
    expect(rootKeys).toEqual(flat); // same order, same set — the tree GROWS the flat list
  });
  it("22 leaves ship, unique, all really leaves", () => {
    const leaves = leafIds();
    expect(leaves.length).toBe(22);
    expect(new Set(leaves).size).toBe(22);
    for (const l of leaves) expect(isLeaf(l), l).toBe(true);
    expect(leaves).toContain("billing/refund/request");
    expect(leaves).toContain("bug/data/notifications");
    expect(leaves).toContain("other/off-topic");
  });

  it("every internal node is a declared Choice over ITS children; every leaf asks nothing", () => {
    for (const t of Object.values(TAXONS)) {
      if (t.childIds.length === 0) {
        expect(t.ask, `${t.id} is a leaf`).toBeNull();
        continue;
      }
      expect(typeof t.ask, `${t.id} must ask`).toBe("string");
      expect(t.ask!.length).toBeGreaterThan(8);
      expect(Object.keys(t.criteria).sort()).toEqual(
        t.childIds.map((c) => (c.startsWith(`${t.id}/`) ? c.slice(t.id.length + 1) : c)).sort(),
      );
      for (const c of t.childIds) expect(taxonById(c).parent).toBe(t.id);
    }
  });

  it("depth is bounded and the deep branches reach level 3", () => {
    for (const t of Object.values(TAXONS)) expect(t.depth).toBeLessThanOrEqual(3);
    expect(TAXONS["billing/refund/request"].depth).toBe(3);
    expect(TAXONS["bug/access/login"].depth).toBe(3);
    expect(TAXONS["praise/product"].depth).toBe(2); // uneven tree, honestly uneven
    expect(pathOf("billing/refund/request")).toEqual(["root", "billing", "billing/refund", "billing/refund/request"]);
  });

  it("hierarchyQuestion returns the declared Choice; asking a leaf throws", () => {
    const q = hierarchyQuestion("billing") as { type: string; instructions: string; criteria: Record<string, string> };
    expect(q.type).toBe("choice");
    expect(q.instructions).toBe(taxonById("billing").ask);
    expect(Object.keys(q.criteria).sort()).toEqual(["charge", "invoice", "refund"]);
    expect(() => hierarchyQuestion("praise/product")).toThrow(/leaf — nothing to ask/);
    expect(() => taxonById("nope")).toThrow(/hierarchy: unknown node "nope"/);
  });

  it("the corpus is the shipped email states, byte-identical, unique ids", () => {
    const corpus = buildHierarchyCorpus();
    expect(corpus.length).toBe(emails.length);
    expect(corpus.map((c) => c.state)).toEqual(emails.map((e) => emailState(e)));
    expect(new Set(corpus.map((c) => c.id)).size).toBe(corpus.length);
  });
});

/* ------------------------------------------------------------------ *
 * The payload wall.
 * ------------------------------------------------------------------ */

describe("the payload wall — the hub never trusts a payload", () => {
  const ok = { type: "choice", choice: "refund", probabilities: { refund: 0.8, charge: 0.15, invoice: 0.05 }, confidence: 0.8 };

  it("a full valid answer passes and keeps exactly what it declared", () => {
    const v = validateChoiceAt("billing", ok);
    expect(v.choice).toBe("refund");
    expect(v.probabilities).toEqual({ refund: 0.8, charge: 0.15, invoice: 0.05 });
    expect(v.confidence).toBe(0.8);
  });

  it("a choice outside the declared set names itself in the refusal", () => {
    expect(() => validateChoiceAt("billing", { ...ok, choice: "shrinkflation" })).toThrow(
      /hierarchy: billing choice "shrinkflation" is outside the declared set/,
    );
  });

  it("probabilities naming an undeclared option are refused — a payload cannot smuggle branches", () => {
    expect(() => validateChoiceAt("billing", { ...ok, probabilities: { refund: 0.8, alien: 0.2 } })).toThrow(
      /prices an undeclared option "alien"/,
    );
  });

  it("probabilities that are not real 0..1 numbers are refused (NaN, negative, over 1, strings)", () => {
    for (const bad of [NaN, -0.1, 1.5, "0.5", undefined, Infinity]) {
      expect(() => validateChoiceAt("billing", { ...ok, probabilities: { refund: bad as number } }), String(bad)).toThrow(
        /probability for "refund" is not a real 0\.\.1 number/,
      );
    }
  });

  it("wrong-typed or missing answers throw with the node named", () => {
    expect(() => validateChoiceAt("billing", { ...ok, type: "score" })).toThrow(/billing answer missing or not a choice/);
    expect(() => validateChoiceAt("billing", undefined)).toThrow(/billing answer missing or not a choice/);
    expect(() => validateChoiceAt("billing", { ...ok, choice: 42 })).toThrow(/missing or not a choice/);
  });

  it("a missing confidence is 0 — never silently trusted", () => {
    const v = validateChoiceAt("billing", { type: "choice", choice: "refund" });
    expect(v.confidence).toBe(0);
  });

  it("optionProbability: priced mass wins, the choice may fall back to confidence, everything else is UNPRICED (no invented mass)", () => {
    const v = validateChoiceAt("billing", ok);
    expect(optionProbability("billing", v, "refund")).toEqual({ p: 0.8, source: "probability" });
    const sparse = validateChoiceAt("billing", { type: "choice", choice: "refund", probabilities: {}, confidence: 0.7 });
    expect(optionProbability("billing", sparse, "refund")).toEqual({ p: 0.7, source: "confidence" });
    expect(optionProbability("billing", sparse, "charge")).toEqual({ p: 0, source: "unpriced" });
    // even a confidence cannot rescue a sibling the payload did not price
    expect(optionProbability("billing", sparse, "invoice")).toEqual({ p: 0, source: "unpriced" });
    // and an explicitly-priced 0 probability is honored as 0, not "missing"
    const zero = validateChoiceAt("billing", { type: "choice", choice: "refund", probabilities: { refund: 0 }, confidence: 0.9 });
    expect(optionProbability("billing", zero, "refund")).toEqual({ p: 0, source: "probability" });
    expect(() => optionProbability("billing", v, "alien")).toThrow(/undeclared option "alien"/);
  });
});

/* ------------------------------------------------------------------ *
 * The descent — greedy follows the pick, the beam follows the math.
 * ------------------------------------------------------------------ */

/* The rescue script: greedy argmax walks into billing, whose whole subtree
   is weak; the bug branch, named second at the root, owns the joint winner.
   Keys are FULL node ids — the lane asks each node by its path. */
const RESCUE: Script = {
  root: { choice: "billing", probabilities: { billing: 0.52, bug: 0.47, feature_request: 0.008, complaint: 0.001, praise: 0.001, other: 0 } },
  billing: { choice: "refund", probabilities: { refund: 0.4, charge: 0.3, invoice: 0.3 } },
  "billing/refund": { choice: "request", probabilities: { request: 0.51, status: 0.49 } },
  "billing/charge": { choice: "duplicate", probabilities: { duplicate: 0.8, "after-cancel": 0.2 } },
  bug: { choice: "access", probabilities: { access: 0.95, data: 0.03, platform: 0.02 } },
  "bug/access": { choice: "login", probabilities: { login: 0.95, password: 0.05 } },
  feature_request: { choice: "request", probabilities: { request: 0.6, improvement: 0.4 } },
};

describe("the descent", () => {
  it("a sparse payload (only the choice priced) makes beam == greedy — the beam never invents mass", async () => {
    const { fn } = scripted({
      root: { choice: "billing", probabilities: { billing: 0.9 } },
      billing: { choice: "refund", probabilities: { refund: 0.9 } },
      "billing/refund": { choice: "request", probabilities: { request: 0.9 } },
    });
    const r = await descendHierarchy("S", { classifyFn: fn });
    expect(r.verdict).toBe("deep");
    expect(r.label).toBe("billing/refund/request");
    expect(r.flip).toBe(false);
    expect(r.mismatch).toBe(false);
    expect(r.greedy.path).toEqual(["root", "billing", "billing/refund", "billing/refund/request"]);
    expect(r.beamTop.path).toEqual(r.greedy.path);
    expect(r.leaves.length).toBe(1);
    expect(r.reasons.join("\n")).toContain("greedy and beam agree on the leaf");
  });

  it("width 1 is greedy BY CONSTRUCTION even with full probability maps", async () => {
    const { fn } = scripted(RESCUE);
    const r = await descendHierarchy("S", { classifyFn: fn, gates: { width: 1, ambiguityGate: 0 } });
    expect(r.beamTop.path[r.beamTop.path.length - 1]).toBe("billing/refund/request");
    expect(r.label).toBe("billing/refund/request");
    expect(r.flip).toBe(false); // beam had exactly the greedy lane to keep alive
  });

  it("THE RESCUE: beam width 3 flips the leaf on joint probability, and says why", async () => {
    const { fn, asked } = scripted(RESCUE);
    const r = await descendHierarchy("S", { classifyFn: fn });
    expect(r.greedy.path[r.greedy.path.length - 1]).toBe("billing/refund/request");
    expect(r.beamTop.path[r.beamTop.path.length - 1]).toBe("bug/access/login");
    expect(r.label).toBe("bug/access/login");
    expect(r.flip).toBe(true);
    expect(r.verdict).toBe("deep");
    // greedy .52·.4·.51 = .10608; beam .47·.95·.95 = .4239 — pinned to 4dp where shown
    expect(r.beamTop.prob).toBeCloseTo(0.47 * 0.95 * 0.95, 10);
    expect(r.greedy.prob).toBeCloseTo(0.52 * 0.4 * 0.51, 10);
    expect(r.reasons.join("\n")).toContain("BEAM FLIPS GREEDY");
    // the pruning law: branches the beam dropped are NEVER asked
    expect(asked).not.toContain("bug/data");
    expect(asked).not.toContain("bug/platform");
    expect(asked).not.toContain("billing/invoice");
    expect(r.calls).toBe(asked.length);
    expect(asked.length).toBe(7); // root + {billing,bug,feature} + {refund,charge,access}
  });

  it("the mismatch law: choice ≠ its own probability argmax is FLAGGED, not silently obeyed or ignored", async () => {
    const { fn } = scripted({
      ...RESCUE,
      root: { choice: "billing", probabilities: { billing: 0.4, bug: 0.59, feature_request: 0.01, complaint: 0, praise: 0, other: 0 } },
    });
    const r = await descendHierarchy("S", { classifyFn: fn });
    expect(r.mismatch).toBe(true);
    expect(r.reasons.join("\n")).toContain("stated choice disagrees with its own probability argmax");
    expect(r.greedy.path[1]).toBe("billing"); // greedy obeys the named pick…
    expect(r.beamTop.path[1]).toBe("bug"); // …the beam obeys the math
  });

  it("a near-tie HELDS the label: ambiguous never commits a leaf silently", async () => {
    const { fn } = scripted({
      root: { choice: "billing", probabilities: { billing: 0.5, bug: 0.5, feature_request: 0, complaint: 0, praise: 0, other: 0 } },
      billing: { choice: "refund", probabilities: { refund: 1, charge: 0, invoice: 0 } },
      "billing/refund": { choice: "request", probabilities: { request: 0.5, status: 0.5 } },
      bug: { choice: "access", probabilities: { access: 1, data: 0, platform: 0 } },
      "bug/access": { choice: "login", probabilities: { login: 0.5, password: 0.5 } },
    });
    const r = await descendHierarchy("S", { classifyFn: fn });
    expect(r.verdict).toBe("ambiguous");
    expect(r.label).toBeNull();
    expect(r.gap).toBeLessThan(0.02);
    expect(r.beamRunner).not.toBeNull();
    // the two candidates ride the report — a human (or the dev view) sees BOTH
    expect(r.leaves.map((l) => l.path[l.path.length - 1])).toContain("billing/refund/request");
    expect(r.leaves.map((l) => l.path[l.path.length - 1])).toContain("bug/access/login");
    expect(r.reasons.join("\n")).toContain("label HELD");
  });

  it("gap exactly at the gate commits (the boundary is ≥, pinned)", async () => {
    const { fn } = scripted({
      root: { choice: "billing", probabilities: { billing: 0.5, bug: 0.5, feature_request: 0, complaint: 0, praise: 0, other: 0 } },
      billing: { choice: "refund", probabilities: { refund: 1, charge: 0, invoice: 0 } },
      "billing/refund": { choice: "request", probabilities: { request: 1, status: 0 } },
      bug: { choice: "access", probabilities: { access: 1, data: 0, platform: 0 } },
      "bug/access": { choice: "login", probabilities: { login: 0.96, password: 0.04 } },
    });
    const r = await descendHierarchy("S", { classifyFn: fn, gates: DEFAULT_HIERARCHY_GATES });
    expect(Math.abs(r.gap - 0.02)).toBeLessThan(1e-12);
    expect(r.verdict).toBe("deep");
    expect(r.label).toBe("billing/refund/request");
  });

  it("no priced descent anywhere = shallow — the label stops where probability does", async () => {
    const { fn } = scripted({
      root: { choice: "billing", probabilities: { billing: 0.9 } },
      billing: { choice: "refund", probabilities: { refund: 0, charge: 0, invoice: 0 }, confidence: 0 },
    });
    const r = await descendHierarchy("S", { classifyFn: fn });
    expect(r.verdict).toBe("shallow");
    expect(r.label).toBeNull();
    expect(r.beamTop.prob).toBe(0);
    expect(r.gap).toBe(0);
    expect(r.reasons.join("\n")).toContain("the label stops where probability does");
    // greedy stalled at the same node — a disbelieved choice is not a step
    expect(r.greedy.stalled).toBe(true);
    expect(r.greedy.stalledAt).toBe("billing");
    expect(r.greedy.prob).toBeNull();
    expect(r.flip).toBe(false); // a stalled walk cannot be "flipped" — both sides must reach leaves
  });

  it("greedy can stall while the beam completes — flip stays honest about it", async () => {
    const { fn } = scripted({
      root: { choice: "billing", probabilities: { billing: 0, bug: 0.8, feature_request: 0, complaint: 0, praise: 0, other: 0 }, confidence: 0 },
      bug: { choice: "access", probabilities: { access: 1, data: 0, platform: 0 } },
      "bug/access": { choice: "login", probabilities: { login: 1, password: 0 } },
    });
    const r = await descendHierarchy("S", { classifyFn: fn });
    expect(r.greedy.stalled).toBe(true);
    expect(r.greedy.stalledAt).toBe("root");
    expect(r.flip).toBe(false);
    expect(r.verdict).toBe("deep");
    expect(r.label).toBe("bug/access/login");
    expect(r.reasons.join("\n")).toContain("greedy stalled");
  });

  it("shared prefixes are asked ONCE per item — the beam earns its calls by not re-asking", async () => {
    const { fn, asked } = scripted(RESCUE);
    const r = await descendHierarchy("S", { classifyFn: fn });
    expect(new Set(asked).size).toBe(asked.length);
    expect(r.calls).toBe(7);
    expect(r.usage).toEqual({ input_tokens: 700, output_tokens: 140 });
    expect(r.model).toBe("fake-jev");
    expect(r.provider).toBe("jev");
  });

  it("dev trace attaches per-node wire entries; without dev, no trace rides the result", async () => {
    const { fn } = scripted(RESCUE);
    const quiet = await descendHierarchy("S", { classifyFn: fn });
    expect(quiet.trace).toBeUndefined();
    const loud = await descendHierarchy("S", { classifyFn: fn, trace: true });
    expect(loud.trace).toBeTruthy();
    expect(Object.keys(loud.trace!).sort()).toEqual(
      ["bug/access", "billing", "billing/charge", "billing/refund", "bug", "feature_request", "root"].sort(),
    );
  });

  it("two identical descents are byte-identical — the experiment is deterministic", async () => {
    const a = await descendHierarchy("S", { classifyFn: scripted(RESCUE).fn });
    const b = await descendHierarchy("S", { classifyFn: scripted(RESCUE).fn });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("a throwing classifier rejects the single descent outright (no partial silent success)", async () => {
    const boom = (async () => {
      throw new Error("backend down");
    }) as unknown as typeof ClassifyFn;
    await expect(descendHierarchy("S", { classifyFn: boom })).rejects.toThrow(/backend down/);
  });

  it("leaf ties are broken by PATH ORDER, never by luck (width 2 vs width 3 cannot change the top)", async () => {
    const near = {
      root: { choice: "billing", probabilities: { billing: 0.5, bug: 0.5, feature_request: 0, complaint: 0, praise: 0, other: 0 } },
      billing: { choice: "refund", probabilities: { refund: 1, charge: 0, invoice: 0 } },
      "billing/refund": { choice: "request", probabilities: { request: 1, status: 0 } },
      bug: { choice: "access", probabilities: { access: 1, data: 0, platform: 0 } },
      "bug/access": { choice: "login", probabilities: { login: 1, password: 0 } },
    };
    const w2 = await descendHierarchy("S", { classifyFn: scripted(near).fn, gates: { width: 2, ambiguityGate: 0.02 } });
    const w3 = await descendHierarchy("S", { classifyFn: scripted(near).fn, gates: { width: 3, ambiguityGate: 0.02 } });
    // equal joints (.5 vs .5): ids asc wins — "billing/refund/request" before "bug/access/login"
    expect(w2.beamTop.path.join("/")).toBe(w3.beamTop.path.join("/"));
    expect(w2.beamTop.path.join("/")).toBe("root/billing/billing/refund/billing/refund/request");
    expect(w2.verdict).toBe("ambiguous");
  });
});

/* ------------------------------------------------------------------ *
 * Gates.
 * ------------------------------------------------------------------ */

describe("gates — sliders are honored, garbage is clamped", () => {
  it("normalize merges partials over the shipped defaults", () => {
    expect(normalizeHierarchyGates()).toEqual(DEFAULT_HIERARCHY_GATES);
    expect(normalizeHierarchyGates({ width: 5 })).toEqual({ width: 5, ambiguityGate: 0.02 });
    expect(normalizeHierarchyGates({ ambiguityGate: 0.5 }).ambiguityGate).toBe(0.5);
  });

  it("width clamps to the declared 1..6 ladder and gate to 0..1 — no NaN walk, no 40-wide beam", () => {
    expect(normalizeHierarchyGates({ width: 0 }).width).toBe(1);
    expect(normalizeHierarchyGates({ width: -3 }).width).toBe(1);
    expect(normalizeHierarchyGates({ width: 99 }).width).toBe(6);
    expect(normalizeHierarchyGates({ width: 2.4 }).width).toBe(2);
    expect(normalizeHierarchyGates({ ambiguityGate: NaN }).ambiguityGate).toBe(0.02);
    expect(normalizeHierarchyGates({ ambiguityGate: 7 }).ambiguityGate).toBe(1);
    expect(normalizeHierarchyGates({ width: Infinity }).width).toBe(3);
  });
});

/* ------------------------------------------------------------------ *
 * The batch — the lane's 5 → 10 → All discipline.
 * ------------------------------------------------------------------ */

const SPARSE_ALL: Script = {}; // filled lazily: every node prices only its first child
for (const t of Object.values(TAXONS)) {
  if (t.childIds.length === 0) continue;
  const key = (id: string) => (id.startsWith(`${t.id}/`) ? id.slice(t.id.length + 1) : id);
  const first = key(t.childIds[0]);
  SPARSE_ALL[t.id] = { choice: first, probabilities: { [first]: 0.9 } };
}

describe("the batch — 5 → 10 → All over the experiment", () => {
  const corpus = buildHierarchyCorpus();

  it("walks exactly the rung it is asked for (default 5, rung 10, All, clamps)", async () => {
    const d5 = await runHierarchyBatch(corpus, { classifyFn: scripted(SPARSE_ALL).fn });
    expect(d5.totals.items).toBe(5);
    const d10 = await runHierarchyBatch(corpus, { classifyFn: scripted(SPARSE_ALL).fn, limit: 10 });
    expect(d10.totals.items).toBe(10);
    const all = await runHierarchyBatch(corpus, { classifyFn: scripted(SPARSE_ALL).fn, limit: null });
    expect(all.totals.items).toBe(corpus.length);
    const over = await runHierarchyBatch(corpus, { classifyFn: scripted(SPARSE_ALL).fn, limit: 999 });
    expect(over.totals.items).toBe(corpus.length); // All by design, same contract as the other lanes
    const none = await runHierarchyBatch(corpus, { classifyFn: scripted(SPARSE_ALL).fn, limit: 0 });
    expect(none.totals.items).toBe(0);
    expect(none.totals.flipRate).toBeNull(); // never a fabricated 0
  });

  it("tallies balance: deep + ambiguous + shallow + errors = items, compared = flips + agrees", async () => {
    const { fn } = scripted(RESCUE);
    const report = await runHierarchyBatch(corpus, { classifyFn: fn, limit: null });
    const t = report.totals;
    expect(t.items).toBe(corpus.length);
    expect(t.deep + t.ambiguous + t.shallow + t.errors).toBe(t.items);
    expect(t.compared).toBe(t.flips + t.agrees);
    expect(t.errors).toBe(0);
    expect(t.deep).toBe(corpus.length);
    expect(t.flips).toBe(corpus.length); // every email hits the same rescue script
    expect(t.flipRate).toBe(1);
    expect(t.calls).toBe(7 * corpus.length);
    expect(t.usage).toEqual({ input_tokens: 700 * corpus.length, output_tokens: 140 * corpus.length });
  });

  it("an error on one email is ISOLATED and COUNTED — the batch never dies and never forgets", async () => {
    const fn = (async (req: { state: string; questions: Record<string, unknown> }) => {
      if (req.state.includes("unacceptable")) throw new Error("boom for e05");
      const node = Object.keys(req.questions)[0];
      const spec = SPARSE_ALL[node];
      if (!spec) throw new Error(`unplanned node ${node}`);
      return {
        answers: { [node]: { type: "choice", choice: spec.choice, probabilities: spec.probabilities, confidence: 0.9 } },
        usage: { input_tokens: 10, output_tokens: 2 },
        model: "fake-jev",
        provider: "jev",
      };
    }) as unknown as typeof ClassifyFn;
    const report = await runHierarchyBatch(corpus, { classifyFn: fn, limit: null });
    expect(report.totals.errors).toBe(1);
    const bad = report.items.find((i) => i.id === "e05")!;
    expect(bad.error).toContain("boom for e05");
    expect(bad.result).toBeUndefined();
    for (const i of report.items.filter((x) => x.id !== "e05")) expect(i.error).toBeUndefined();
    expect(report.totals.deep).toBe(corpus.length - 1);
    expect(report.totals.deep + report.totals.errors).toBe(report.totals.items);
  });

  it("an empty corpus never calls the classifier", async () => {
    let called = 0;
    const fn = (async () => {
      called++;
      throw new Error("should never run");
    }) as unknown as typeof ClassifyFn;
    const report = await runHierarchyBatch([], { classifyFn: fn, limit: null });
    expect(called).toBe(0);
    expect(report.items).toEqual([]);
    expect(report.totals.items).toBe(0);
    expect(report.totals.flipRate).toBeNull();
    expect(report.totals.calls).toBe(0);
  });

  it("input order rides out unchanged, and a shuffle cannot move a number (order-free determinism)", async () => {
    const a = await runHierarchyBatch(corpus.slice(0, 6), { classifyFn: scripted(SPARSE_ALL).fn, limit: null });
    const b = await runHierarchyBatch([...corpus.slice(0, 6)].reverse(), { classifyFn: scripted(SPARSE_ALL).fn, limit: null });
    expect(a.items.map((i) => i.id)).toEqual(corpus.slice(0, 6).map((i) => i.id));
    expect(b.items.map((i) => i.id)).toEqual([...corpus.slice(0, 6)].reverse().map((i) => i.id));
    const sum = (r: typeof a) => JSON.stringify(r.totals);
    expect(sum(a)).toBe(sum(b)); // totals live above order; rows keep the request order
  });

  it("gates echo into the report (the receipt names the ladder it walked)", async () => {
    const report = await runHierarchyBatch(corpus.slice(0, 5), {
      classifyFn: scripted(SPARSE_ALL).fn,
      gates: { width: 2 },
      limit: null,
    });
    expect(report.gates).toEqual({ width: 2, ambiguityGate: 0.02 });
    expect(report.model).toBe("fake-jev");
    expect(report.provider).toBe("jev");
  });
});

/* ------------------------------------------------------------------ *
 * The store guard — the persisted experiment never lies on reload.
 * ------------------------------------------------------------------ */

describe("the store guard", () => {
  let report: HierarchyBatchReport;
  beforeAll(async () => {
    report = await runHierarchyBatch(buildHierarchyCorpus(), { classifyFn: scripted(SPARSE_ALL).fn, limit: 10 });
  });

  const fresh = (): HierarchyBatchReport => JSON.parse(JSON.stringify(report));

  it("the lane's own live report passes the guard and survives a JSON round trip", () => {
    expect(isHierarchyBatchReport(report)).toBe(true);
    expect(isHierarchyBatchReport(fresh())).toBe(true);
  });

  it("non-objects, arrays and empty items are refused outright", () => {
    for (const junk of [null, undefined, 42, "x", []]) expect(isHierarchyBatchReport(junk)).toBe(false);
    const empty = fresh();
    empty.items = [];
    expect(isHierarchyBatchReport(empty)).toBe(false);
  });

  it("every tampered tally is RECOMPUTED and refused (flips, deep, errors, calls, usage, flipRate)", () => {
    for (const mutate of [
      (r: HierarchyBatchReport) => (r.totals.flips += 1),
      (r: HierarchyBatchReport) => (r.totals.deep += 1),
      (r: HierarchyBatchReport) => (r.totals.errors += 1),
      (r: HierarchyBatchReport) => (r.totals.calls += 1),
      (r: HierarchyBatchReport) => (r.totals.usage.input_tokens += 1),
      (r: HierarchyBatchReport) => (r.totals.agrees += 1),
      (r: HierarchyBatchReport) => (r.totals.flipRate = 0.5),
      (r: HierarchyBatchReport) => (r.totals.compared = 99),
    ]) {
      const bad = fresh();
      mutate(bad);
      expect(isHierarchyBatchReport(bad), "tampered tally must not reload").toBe(false);
    }
  });

  it("a verdict that disagrees with its own label law cannot reload", () => {
    const liar = fresh();
    (liar.items[0].result as DescendResult).label = null; // deep without a committed leaf
    expect(isHierarchyBatchReport(liar)).toBe(false);
    const liar2 = fresh();
    const r2 = liar2.items[1].result as DescendResult;
    r2.verdict = "ambiguous"; // ambiguous WITH a label committed
    expect(isHierarchyBatchReport(liar2)).toBe(false);
    const liar3 = fresh();
    (liar3.items[2].result as DescendResult).verdict = "vibes" as never;
    expect(isHierarchyBatchReport(liar3)).toBe(false);
  });

  it("a path naming nodes that do not exist in the tree cannot reload", () => {
    const liar = fresh();
    const r = liar.items[3].result as DescendResult;
    r.beamTop.path = ["root", "billing", "billing/makeshift"];
    expect(isHierarchyBatchReport(liar)).toBe(false);
  });

  it("a gap that disagrees with its own two numbers is refused (the receipt recomputes it)", () => {
    const liar = fresh();
    const r = liar.items[4].result as DescendResult;
    r.gap = r.gap + 0.5;
    expect(isHierarchyBatchReport(liar)).toBe(false);
  });

  it("isHierarchyResult rejects a call count under 1 or over the budget", () => {
    const r = fresh().items[0].result as DescendResult;
    expect(isHierarchyResult({ ...r, calls: 0 })).toBe(false);
    expect(isHierarchyResult({ ...r, calls: 41 })).toBe(false);
    expect(isHierarchyResult({ ...r, reasons: ["one line only"] })).toBe(false);
  });

  it("hierarchyRunSummary computes FROM THE ROWS — a liar's totals cannot move it", () => {
    const s = hierarchyRunSummary(report);
    expect(s).toEqual({ compared: 10, errors: 0 });
    const bad = fresh();
    bad.totals.errors = 999;
    expect(hierarchyRunSummary(bad)).toEqual({ compared: 10, errors: 0 });
  });

  it("live SQLite round trip + liar refused AT WRITE", () => {
    const dir = mkdtempSync(join(tmpdir(), "jev-hier-"));
    const db = openResultsDb(join(dir, "h.db"));
    try {
      const saved = saveBatchRun(db, {
        lane: HIERARCHY_RUN_LANE,
        payload: report,
        guard: isHierarchyBatchReport,
        summarize: hierarchyRunSummary,
        limit: null,
        savedAt: "2026-12-07T12:00:00.000Z",
      });
      expect(saved.runId.startsWith("hierarchy-")).toBe(true);
      const db2 = openResultsDb(join(dir, "h.db"));
      const latest = loadLatestRun<HierarchyBatchReport>(db2, HIERARCHY_RUN_LANE, isHierarchyBatchReport);
      expect(latest).not.toBeNull();
      expect(JSON.stringify(latest!.payload)).toBe(JSON.stringify(report));
      expect(latest!.summary).toEqual({ compared: 10, errors: 0 });
      db2.close();
      const bad = fresh();
      bad.totals.deep += 1;
      expect(() =>
        saveBatchRun(db, { lane: HIERARCHY_RUN_LANE, payload: bad, guard: isHierarchyBatchReport, summarize: hierarchyRunSummary }),
      ).toThrow(/does not recognize/);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/* ------------------------------------------------------------------ *
 * D8 export — the experiment leaves the browser in columns.
 * ------------------------------------------------------------------ */

describe("D8 export", () => {
  const COLS = [
    "id", "subject", "root", "greedy_leaf", "beam_leaf", "verdict", "flip", "mismatch",
    "gap", "beam_prob", "calls", "in_tokens", "out_tokens", "error",
  ];

  it("one row per item, stable column order, first", async () => {
    const report = await runHierarchyBatch(buildHierarchyCorpus(), { classifyFn: scripted(RESCUE).fn, limit: 5 });
    const rows = hierarchyExportRows(report);
    expect(rows.length).toBe(5);
    for (const r of rows) expect(Object.keys(r)).toEqual(COLS);
    expect(rows[0].verdict).toBe("deep");
    expect(rows[0].flip).toBe("yes");
    expect(rows[0].beam_leaf).toBe("bug/access/login");
    expect(rows[0].greedy_leaf).toBe("billing/refund/request");
    expect(Number(rows[0].gap)).toBeGreaterThan(0.02);
    expect(Number(rows[0].gap)).toBeLessThanOrEqual(1);
    expect(Number(rows[0].calls)).toBe(7);
  });

  it("a stalled greedy row says WHERE it stalled; an error row carries the error and blanks", async () => {
    const boomOne = (async (req: { state: string; questions: Record<string, unknown> }) => {
      if (req.state === emails[0].subject) throw new Error("single-item boom");
      const node = Object.keys(req.questions)[0];
      const spec = SPARSE_ALL[node];
      if (!spec) throw new Error(`unplanned ${node}`);
      return {
        answers: { [node]: { type: "choice", choice: spec.choice, probabilities: spec.probabilities, confidence: 0.9 } },
        usage: { input_tokens: 1, output_tokens: 1 },
        model: "fake",
        provider: "gateway",
      };
    }) as unknown as typeof ClassifyFn;
    const corpus = [{ id: "z1", state: emails[0].subject }, ...buildHierarchyCorpus().slice(0, 2)];
    const report = await runHierarchyBatch(corpus, { classifyFn: boomOne, limit: null });
    const rows = hierarchyExportRows(report);
    expect(rows[0].error).toContain("single-item boom");
    expect(rows[0].verdict).toBe("");
    expect(rows[1].verdict).toBe("deep");
    const csv = toCSV(rows);
    expect(csv.split("\r\n").length).toBe(4); // header + 3 rows
  });

  it("subjects with commas and quotes escape safely through toCSV", async () => {
    const tricky = [{ id: "t1", state: 'Subject: "charged, twice", help\n\nbody' }];
    const report = await runHierarchyBatch(tricky, { classifyFn: scripted(SPARSE_ALL).fn, limit: null });
    const csv = toCSV(hierarchyExportRows(report));
    expect(csv).toContain('"""charged, twice"", help"');
  });
});
