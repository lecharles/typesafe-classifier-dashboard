import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import {
  REGISTRY,
  questionsFor,
  planDispatch,
  executePlan,
  runDispatchBatch,
  applyEffect,
  DEFAULT_EXEC_GATE,
  BATCH_LADDER,
  type DispatchPlan,
  type ToolFunction,
} from "@/lib/dispatch";
import type { Answer, ClassifyResult } from "@/lib/schema";

/* ------------------------------------------------------------------ *
 * 12-02 row C-1202 — CASE STUDY #1: tool-call dispatcher.
 * Docs with teeth: this suite reads docs/CASE-STUDIES/01-tool-call-
 * dispatcher.md and re-verifies EVERY number the prose claims — the
 * registry table against lib/dispatch.ts, the contract bullets against
 * code + zod routes + the page, the live-run tables against the JSON
 * receipts on disk, and the behavioral claims by running the real
 * dispatcher under fake classifiers. If the doc and the code disagree,
 * the suite goes red. (Precedent: train-close.test.ts, deploy.test.ts.)
 * ------------------------------------------------------------------ */

const DOC = "docs/CASE-STUDIES/01-tool-call-dispatcher.md";
const RECEIPT_BATCH = "docs/CASE-STUDIES/receipts/dispatch-batch-2026-12-02.json";
const RECEIPT_SINGLE = "docs/CASE-STUDIES/receipts/dispatch-single-2026-12-02.json";

const md = (() => {
  expect(existsSync(DOC), `${DOC} must exist — C-1202 ships the case study`).toBe(true);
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

/* ---------------- section spine of the study ---------------- */

describe("case study #1 — document spine", () => {
  it("carries the required sections and its ledger provenance", () => {
    for (const h of [
      "## The problem",
      "## The pattern: closed-set tools",
      "## Two gates, one law: the verdict is decided in code",
      "## The live run of 2026-12-02",
      "## What the dispatcher teaches about Jev",
      "## Honest limits",
      "## Claims this document makes — and what pins them",
    ]) {
      expect(md, `missing section ${h}`).toContain(h);
    }
    expect(md).toContain("C-1202");
    expect(md).toContain("2026-12-02");
    expect(md).toContain("lib/__tests__/case-studies.test.ts");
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

/* ---------------- registry claims vs the real registry ---------------- */

describe("case study #1 — the registry table is the registry", () => {
  it("lists exactly the shipped functions/args/options, cell for cell", () => {
    const rows = tableRowsAfter("## The pattern: closed-set tools").filter((r) => r.length === 3);
    const claimed = new Map<string, Map<string, string[]>>();
    for (const [fn, arg, opts] of rows) {
      if (!claimed.has(fn)) claimed.set(fn, new Map());
      claimed
        .get(fn)!
        .set(
          arg,
          opts
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        );
    }
    const real = new Map<string, Map<string, string[]>>(
      REGISTRY.map((f) => [
        f.name,
        new Map(Object.entries(f.args).map(([a, s]) => [a, [...s.options]])),
      ]),
    );
    expect([...claimed.keys()].sort()).toEqual([...real.keys()].sort());
    for (const [fn, args] of claimed) {
      expect([...args.keys()].sort(), `${fn} args`).toEqual([...real.get(fn)!.keys()].sort());
      for (const [arg, opts] of args) {
        expect(opts, `${fn}.${arg} options`).toEqual(real.get(fn)!.get(arg));
      }
    }
  });

  it("the counts it names (5 functions, 6 args, 11 questions) are true of REGISTRY", () => {
    expect(REGISTRY.length).toBe(5);
    const argCount = REGISTRY.reduce((n, f) => n + Object.keys(f.args).length, 0);
    expect(argCount).toBe(6);
    expect(md).toContain("11 questions total");
    expect(md).toContain("(5 gates + 6 arg choices)");
    const questionCount = REGISTRY.reduce(
      (n, f) => n + Object.keys(questionsFor(f)).length,
      0,
    );
    expect(questionCount).toBe(11); // 5 should_call gates + 6 choice args
  });

  it("claims one noul gate + one choice per arg — questionsFor agrees", () => {
    for (const fn of REGISTRY) {
      const qs = questionsFor(fn);
      expect(qs.should_call.type).toBe("noul");
      for (const arg of Object.keys(fn.args)) expect(qs[arg].type).toBe("choice");
      expect(Object.keys(qs).length).toBe(1 + Object.keys(fn.args).length);
    }
  });
});

/* ---------------- contract bullets vs code ---------------- */

describe("case study #1 — the contract bullets match the code", () => {
  const bullet = (prefix: string): string => {
    const line = md.split("\n").find((l) => l.startsWith(`- ${prefix}`));
    expect(line, `contract bullet "${prefix}" missing from the case study`).toBeDefined();
    return line!;
  };

  it("plan gate 0.5 and exec gate 0.85 ride the code, and exec is stricter", () => {
    expect(bullet("plan gate (default):")).toContain("0.5");
    expect(bullet("exec gate (default):")).toContain("0.85");
    expect(readSrc("lib/dispatch.ts")).toMatch(/opts\.gate \?\? 0\.5/);
    expect(DEFAULT_EXEC_GATE).toBe(0.85);
    expect(DEFAULT_EXEC_GATE).toBeGreaterThan(0.5);
  });

  it("batch ladder 5 → 10 → All matches BATCH_LADDER", () => {
    expect(bullet("batch ladder:")).toContain("5 → 10 → All");
    expect([...BATCH_LADDER]).toEqual([5, 10]);
  });

  it("zod caps (40 items, 20000/4000 chars) and maxDuration (120/180) match the routes", () => {
    expect(bullet("batch item cap (zod):")).toContain("40");
    expect(bullet("single-request state cap (zod):")).toContain("20000");
    expect(bullet("batch-request state cap (zod):")).toContain("4000");
    expect(bullet("maxDuration:")).toContain("120s single");
    expect(bullet("maxDuration:")).toContain("180s batch");
    const single = readSrc("app/api/dispatch/route.ts");
    const batch = readSrc("app/api/dispatch-batch/route.ts");
    expect(single).toMatch(/max\(20_000\)/);
    expect(single).toMatch(/export const maxDuration = 120/);
    expect(batch).toMatch(/max\(40\)/);
    expect(batch).toMatch(/max\(4_000\)/);
    expect(batch).toMatch(/export const maxDuration = 180/);
    expect(batch).toContain("limit must be a batch ladder rung (5, 10) or All");
  });

  it("default concurrency 3 matches runDispatchBatch", () => {
    expect(bullet("default batch concurrency:")).toContain("3");
    expect(readSrc("lib/dispatch.ts")).toMatch(/opts\.concurrency \?\? 3/);
  });
});

/* ---------------- live-run tables vs receipts on disk ---------------- */

type BatchReceipt = {
  items: Array<{
    id: string;
    state: string;
    plan?: { calls: unknown[]; usage: { input_tokens: number; output_tokens: number } };
    records: Array<{ fn: string; args: Record<string, string>; confidence: number; status: string; note: string }>;
    executed: number;
    held: number;
  }>;
  totals: { items: number; planned: number; executed: number; held: number; errors: number; usage: { input_tokens: number; output_tokens: number } };
  execGate: number;
  model: string;
  provider: string;
};

describe("case study #1 — the live-run table is the receipt, digit for digit", () => {
  const receipt = json(RECEIPT_BATCH) as BatchReceipt;

  it("the receipt is self-consistent before the doc is trusted from it", () => {
    let planned = 0,
      executed = 0,
      held = 0;
    for (const it of receipt.items) {
      planned += it.plan?.calls.length ?? 0;
      executed += it.executed;
      held += it.held;
      expect(it.records.length).toBe(it.executed + it.held);
      for (const r of it.records) {
        if (r.status === "executed") expect(r.note).toBe(applyEffect({ fn: r.fn, args: r.args, confidence: r.confidence }));
        else expect(r.note).toMatch(new RegExp(`below exec gate ${receipt.execGate.toFixed(2)} — routed to human review`));
      }
    }
    expect(receipt.totals).toMatchObject({ items: receipt.items.length, planned, executed, held, errors: 0 });
  });

  it("every per-item row of the doc table matches the receipt", () => {
    const rows = tableRowsAfter("## The live run of 2026-12-02")
      .filter((r) => r.length === 5)
      .filter((r) => /^t\d$/.test(r[0]));
    expect(rows.length).toBe(receipt.items.length);
    for (const row of rows) {
      const [id, subject, calls, exec, hold] = row;
      const item = receipt.items.find((x) => x.id === id);
      expect(item, `${id} not in receipt`).toBeDefined();
      expect(calls).toBe(String(item!.plan?.calls.length ?? 0));
      expect(exec).toBe(String(item!.executed));
      expect(hold).toBe(String(item!.held));
      expect(item!.state, `${id} subject`).toContain(subject);
    }
  });

  it("the totals row + the totals sentence match the receipt", () => {
    const totalRow = tableRowsAfter("## The live run of 2026-12-02").find((r) => r[0] === "All");
    expect(totalRow, "an All/totals row must exist").toBeDefined();
    expect(totalRow!.slice(2).map((s) => Number(s))).toEqual([
      receipt.totals.planned,
      receipt.totals.executed,
      receipt.totals.held,
    ]);
    const t = receipt.totals;
    expect(
      md.includes(
        `items ${t.items} · planned ${t.planned} · executed ${t.executed} · held ${t.held} · errors ${t.errors} · usage ${t.usage.input_tokens} input / ${t.usage.output_tokens} output tokens`,
      ),
      "the totals sentence must match the receipt digit for digit",
    ).toBe(true);
    expect(md).toContain(`execGate ${receipt.execGate}`);
    expect(receipt.model).toBe("jev");
    expect(receipt.provider).toBe("jev");
    expect(md).toContain("provider `jev` · model `jev`");
  });

  it("the prose about the interesting holds is TRUE of the receipt", () => {
    const byId = new Map(receipt.items.map((x) => [x.id, x]));
    // t2: spam tag executed at max confidence, legal escalation held below gate
    const t2 = byId.get("t2")!.records;
    expect(t2.find((r) => r.fn === "tag_email")!.status).toBe("executed");
    const esc = t2.find((r) => r.fn === "escalate")!;
    expect(esc.status).toBe("held");
    expect(esc.confidence).toBeLessThan(receipt.execGate);
    // t3: praise → send_reply planned but held (0.75-ish, under 0.85)
    const t3 = byId.get("t3")!;
    expect(t3.executed).toBe(0);
    expect(t3.held).toBe(1);
    expect(t3.records[0].fn).toBe("send_reply");
    expect(t3.records[0].confidence).toBeLessThan(receipt.execGate);
    // t5: the clean crash — every call executed
    const t5 = byId.get("t5")!;
    expect(t5.held).toBe(0);
    expect(t5.executed).toBe(t5.records.length);
    expect(t5.records.map((r) => r.fn)).toEqual(["tag_email", "escalate", "set_priority"]);
    expect(t5.records.every((r) => r.confidence >= receipt.execGate)).toBe(true);
    // calls sort confidence-descending in the plan (the receipt is the proof in the wild)
    const confs = byId.get("t1")!.records.map((r) => r.confidence);
    expect([...confs].sort((a, b) => b - a)).toEqual(confs);
    // the doc actually names these items and the hold law
    expect(md).toContain("uncertain kindness queues for a human");
  });

  it("the single-state run: 3 planned · 0 executed · 3 held, exactly as written", () => {
    const s = json(RECEIPT_SINGLE);
    expect(s.calls.length).toBe(3);
    expect(s.records.every((r: { status: string }) => r.status === "held")).toBe(true);
    expect(md).toContain("3 planned · 0 executed · 3 held");
    expect(md).toContain(`${s.usage.input_tokens} input / ${s.usage.output_tokens} output tokens`);
    // none of the three reached the exec gate — the plan gate never authorizes it
    expect(Math.max(...s.calls.map((c: { confidence: number }) => c.confidence))).toBeLessThan(0.85);
    expect(s.records.every((r: { confidence: number }) => r.confidence < 0.85)).toBe(true);
  });
});

/* ---------------- behavioral claims, executed ---------------- */

const noul = (p: number): Answer => ({ type: "noul", noul: p });
const choice = (c: string, conf = 0.9): Answer => ({
  type: "choice",
  choice: c,
  probabilities: { [c]: conf },
  confidence: conf,
});
const fake = (answers: Record<string, Answer>): ClassifyResult => ({
  answers,
  usage: { input_tokens: 10, output_tokens: 5 },
  model: "jev-test",
  provider: "gateway",
});

describe("case study #1 — behavioral claims run in this suite", () => {
  it("one shaky argument demotes the whole call: confidence = min across args", async () => {
    const classifyFn = (async () =>
      fake({ should_call: noul(0.95), template: choice("ack", 0.9), tone: choice("friendly", 0.55) })) as never;
    const plan = await planDispatch("praise mail", {
      registry: REGISTRY.filter((f) => f.name === "send_reply") as ToolFunction[],
      classifyFn: classifyFn as never,
    });
    expect(plan.calls.length).toBe(1);
    expect(plan.calls[0].confidence).toBe(0.55);
    expect(md).toContain("**minimum** of its argument confidences");
  });

  it("an option outside the declared set THROWS — it never ships as a corrupt call", async () => {
    const classifyFn = (async () =>
      fake({ should_call: noul(0.95), label: choice("urgent", 0.99) })) as never;
    await expect(
      planDispatch("any mail", {
        registry: REGISTRY.filter((f) => f.name === "tag_email") as ToolFunction[],
        classifyFn,
      }),
    ).rejects.toThrow(/outside the declared set/);
    expect(md).toContain("returned an option outside the declared set");
  });

  it("a plan naming an undeclared function is refused before any effect", () => {
    const liar: DispatchPlan = {
      calls: [{ fn: "delete_everything", args: {}, confidence: 1 }],
      model: "m",
      provider: "gateway",
      usage: { input_tokens: 0, output_tokens: 0 },
    };
    expect(() => executePlan(liar)).toThrow(/not a declared registry call/);
    expect(md).toContain("refusing to execute — not a declared registry call");
  });

  it("the effect sink sees executed calls only — held calls never emit", () => {
    const emitted: string[] = [];
    const records = executePlan(
      {
        calls: [
          { fn: "tag_email", args: { label: "spam" }, confidence: 0.9 },
          { fn: "escalate", args: { queue: "legal" }, confidence: 0.37 },
        ],
        model: "m",
        provider: "gateway",
        usage: { input_tokens: 0, output_tokens: 0 },
      },
      { onEffect: (r) => emitted.push(r.fn) },
    );
    expect(emitted).toEqual(["tag_email"]);
    expect(records.map((r) => r.status)).toEqual(["executed", "held"]);
    expect(records[1].note).toContain("routed to human review");
  });

  it("a boom on one item is isolated and counted — the batch survives", async () => {
    const classifyFn = (async (req: { state: string }) => {
      if (req.state.includes("BOOM")) throw new Error("gateway exploded");
      return fake({ should_call: noul(0.9), label: choice("bug", 0.95) });
    }) as never;
    const report = await runDispatchBatch(
      [
        { id: "a", state: "fine mail" },
        { id: "b", state: "BOOM mail" },
        { id: "c", state: "also fine" },
      ],
      { classifyFn, limit: null, registry: REGISTRY.filter((f) => f.name === "tag_email") as ToolFunction[] },
    );
    expect(report.totals.items).toBe(3);
    expect(report.totals.errors).toBe(1);
    expect(report.items.find((x) => x.id === "b")!.error).toContain("gateway exploded");
    expect(report.items.filter((x) => x.id !== "b").every((x) => x.executed === 1)).toBe(true);
    expect(md).toContain("isolated and counted");
  });

  it("the page ships both verbs and the 0.50–0.99 slider the study describes", () => {
    const page = readSrc("app/dispatch/page.tsx");
    expect(page).toContain('"Plan calls"');
    expect(page).toContain("Plan + execute in code");
    expect(md).toContain("exec gate 0.50–0.99");
    expect(page).toMatch(/min=\{0\.5\}\s*\n\s*max=\{0\.99\}/);
    expect(md).toContain("40-email demo corpus");
    const emailIds = readSrc("data/emails.ts").match(/\bid: "/g)?.length ?? 0;
    expect(emailIds).toBe(40);
  });
});

/* ---------------- the claims table itself ---------------- */

describe("case study #1 — the claims table stays honest", () => {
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
