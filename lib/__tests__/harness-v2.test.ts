/**
 * C-1205 (12-05 row): Comparison harness v2 — agreement + calibration
 * across ALL datasets. The registry grew from 2 corpora to 7 (every
 * shipped single-call lane); every report carries per-dataset agreement
 * AND the per-dataset calibration table (the 11-26 agreement-as-correctness
 * law, reused from lib/calibration, never re-invented here).
 *
 * Teeth, in order: the registry is complete and its labels never lie
 * about their counts; the corpora ride the LANES' own state builders
 * (byte-identical states); the question wiring matches each lane; the
 * agreement roll-up balances per dataset and SHOWS empty datasets with
 * zeros; the calibration entries equal a direct buildCalibrationTable
 * over the derived points and balance their receipts; the live runner
 * (stubbed classify) attaches the whole analysis; the export surface is
 * stable-columned with the run total on row 0; and the route/page/home
 * card carry the v2 contract in source.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Answer, ClassifyRequest, ClassifyResult } from "@/lib/schema";
import type { ClassifyOptions } from "@/lib/classify";
import {
  ALL_HARNESS_DATASETS,
  DEFAULT_HARNESS_DATASETS,
  HARNESS_DATASETS,
  HARNESS_DATASET_EXPORT_COLUMNS,
  analyzeHarness,
  buildHarnessItems,
  calibrateHarness,
  computeDatasetAgreement,
  harnessDatasetExportRows,
  questionsForDataset,
  runHarness,
  type HarnessItem,
  type HarnessItemReport,
  type HarnessSide,
} from "@/lib/harness";
import { buildCalibrationTable, calPointsFromHarness, calPointsFromItems } from "@/lib/calibration";
import { EMAIL_QUESTIONS, YOUTUBE_QUESTIONS } from "@/data/questions";
import { bsQuestions, buildBsCorpus } from "@/lib/bs";
import { chatQuestions, buildChatCorpus } from "@/lib/chat";
import { entityQuestions, buildEntityCorpus } from "@/lib/entities";
import { memoryQuestions, curateState } from "@/lib/memory";
import { extractQuestions, detectCandidates } from "@/lib/extract";
import { extractionCorpus } from "@/data/extraction-corpus";
import type { HarnessReport } from "@/lib/harness";

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */

const choice = (c: string, conf = 0.9): Answer => ({
  type: "choice",
  choice: c,
  probabilities: { [c]: conf },
  confidence: conf,
});
const score = (s: number, conf = 0.8): Answer => ({
  type: "score",
  score: s,
  probabilities: {},
  confidence: conf,
});
const noul = (p: number): Answer => ({ type: "noul", noul: p });

const side = (over: Partial<HarnessSide> & Pick<HarnessSide, "provider">): HarnessSide => ({
  ok: true,
  ...over,
});

function mkItem(
  id: string,
  dataset: HarnessItemReport["dataset"],
  status: HarnessItemReport["status"],
  jevAnswers: Record<string, Answer>,
  agreement: Record<string, "match" | "diff" | "n/a">,
  jevOk = true,
): HarnessItemReport {
  return {
    id,
    dataset,
    status,
    agreement,
    diffQuestions: Object.keys(agreement).filter((q) => agreement[q] === "diff"),
    jev: jevOk
      ? side({ provider: "jev", answers: jevAnswers, usage: { input_tokens: 10, output_tokens: 2 } })
      : { provider: "jev", ok: false, error: "down" },
    emulated: side({ provider: "gateway", answers: {}, usage: { input_tokens: 5, output_tokens: 1 } }),
    jevDecisions: {},
    emulatedDecisions: {},
  };
}

/** The v1 corpus size — pinned, so growth is deliberate and visible. */
const V1_SIZE = 90;

/* ------------------------------------------------------------------ *
 * Registry + corpora
 * ------------------------------------------------------------------ */

describe("harness v2 registry", () => {
  it("lists the seven shipped single-call datasets, in order", () => {
    expect(HARNESS_DATASETS.map((d) => d.id)).toEqual([
      "emails",
      "youtube",
      "bs",
      "chat",
      "entities",
      "memory",
      "extract",
    ]);
    expect(ALL_HARNESS_DATASETS).toEqual(HARNESS_DATASETS.map((d) => d.id));
    expect(DEFAULT_HARNESS_DATASETS).toEqual(["emails", "youtube"]);
  });

  it("labels never lie: each (N) matches the dataset's built item count", () => {
    for (const d of HARNESS_DATASETS) {
      const pinned = Number(d.label.match(/\((\d+)\)$/)?.[1]);
      expect(pinned, `label count for ${d.id}`).toBeTypeOf("number");
      expect(buildHarnessItems([d.id])).toHaveLength(pinned);
    }
  });

  it("the v1 default corpus is unchanged (90 items, legacy ids)", () => {
    const items = buildHarnessItems();
    expect(items).toHaveLength(V1_SIZE);
    expect(items.every((i) => i.dataset === "emails" || i.dataset === "youtube")).toBe(true);
  });

  it("the full v2 corpus builds unique ids across all seven datasets", () => {
    const items = buildHarnessItems(ALL_HARNESS_DATASETS);
    expect(items).toHaveLength(40 + 50 + 90 + 28 + 25 + 14 + 16);
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
  });

  it("v2 ids carry dataset prefixes so cross-corpus collisions cannot happen", () => {
    const items = buildHarnessItems(ALL_HARNESS_DATASETS);
    const byDs = (id: string) => items.filter((i) => i.dataset === id);
    expect(byDs("bs").every((i) => i.id.startsWith("bs-"))).toBe(true);
    expect(byDs("chat").every((i) => i.id.startsWith("chat-"))).toBe(true);
    expect(byDs("entities").every((i) => i.id.startsWith("ent-"))).toBe(true);
    expect(byDs("memory").every((i) => i.id.startsWith("mem-"))).toBe(true);
    expect(byDs("extract").every((i) => i.id.startsWith("ext-"))).toBe(true);
    // the bs lane REUSES the email/video states — without the prefix these
    // ids would collide with the emails dataset in the registry corpus:
    const bsEmailId = buildBsCorpus(["email"])[0].id;
    expect(items.some((i) => i.id === bsEmailId)).toBe(true); // the unprefixed legacy id
    expect(items.some((i) => i.id === `bs-${bsEmailId}`)).toBe(true); // and its bs twin
  });

  it("every dataset rides its lane's REAL state builder, byte-identical", () => {
    const items = buildHarnessItems(ALL_HARNESS_DATASETS);
    const stateOf = (id: string) => items.find((i) => i.id === id)?.state;
    const bs = buildBsCorpus()[0];
    expect(stateOf(`bs-${bs.id}`)).toBe(bs.state);
    const chat = buildChatCorpus()[0];
    expect(stateOf(`chat-${chat.id}`)).toBe(chat.state);
    const ent = buildEntityCorpus()[0];
    expect(stateOf(`ent-${ent.id}`)).toBe(ent.state);
    const mem = buildHarnessItems(["memory"])[0];
    expect(mem.state).toContain("REQUEST:");
    const extract = buildHarnessItems(["extract"])[0];
    expect(extract.state).toContain("CANDIDATE:");
  });

  it("extract anchors on the lane's own detector: first candidate per snippet, silent snippets skipped", () => {
    const items = buildHarnessItems(["extract"]);
    const withCandidates = extractionCorpus.filter((s) => detectCandidates(s.text).length > 0);
    expect(items).toHaveLength(withCandidates.length);
    // every built state embeds its snippet's FIRST detected token verbatim:
    for (let i = 0; i < items.length; i++) {
      const first = detectCandidates(withCandidates[i].text)[0].token;
      expect(items[i].state).toContain(`CANDIDATE:\n${first.trim()}`);
      expect(items[i].state).toContain(withCandidates[i].text.trim());
    }
    // the skipped snippet is the one with zero candidates — never a state
    // with an empty CANDIDATE smuggled into the comparison:
    const skipped = extractionCorpus.filter((s) => detectCandidates(s.text).length === 0);
    for (const s of skipped) expect(items.some((i) => i.id === `ext-${s.id}`)).toBe(false);
  });

  it("each v2 dataset wires to its lane's question set", () => {
    expect(questionsForDataset("emails")).toBe(EMAIL_QUESTIONS);
    expect(questionsForDataset("youtube")).toBe(YOUTUBE_QUESTIONS);
    for (const [id, lane] of [
      ["bs", bsQuestions],
      ["chat", chatQuestions],
      ["entities", entityQuestions],
      ["memory", memoryQuestions],
      ["extract", extractQuestions],
    ] as const) {
      const q = questionsForDataset(id);
      const want = lane();
      expect(Object.keys(q).sort()).toEqual(Object.keys(want).sort());
      for (const qid of Object.keys(want)) expect(q[qid].type).toBe(want[qid].type);
    }
  });
});

/* ------------------------------------------------------------------ *
 * computeDatasetAgreement
 * ------------------------------------------------------------------ */

describe("computeDatasetAgreement (v2)", () => {
  it("balances per dataset and shows EMPTY datasets with zeros, never skipped", () => {
    const reports = [
      mkItem("e1", "emails", "match", { category: choice("bug") }, { category: "match" }),
      mkItem("e2", "emails", "diff", { category: choice("bug") }, { category: "diff" }),
      mkItem("e3", "emails", "na", {}, {}, false),
      mkItem("c1", "chat", "match", { toxicity: score(0.2) }, { toxicity: "match" }),
    ];
    const by = computeDatasetAgreement(reports);
    expect(Object.keys(by).sort()).toEqual([...ALL_HARNESS_DATASETS].sort());
    expect(by.emails).toEqual({
      items: 3,
      compared: 2,
      matches: 1,
      diffs: 1,
      na: 1,
      agreementRate: 0.5,
    });
    expect(by.chat.agreementRate).toBe(1);
    // the five untouched datasets ride zeros:
    for (const id of ["youtube", "bs", "entities", "memory", "extract"] as const) {
      expect(by[id]).toEqual({
        items: 0,
        compared: 0,
        matches: 0,
        diffs: 0,
        na: 0,
        agreementRate: null,
      });
    }
  });

  it("compared = matches + diffs and items = compared + na on every entry", () => {
    const reports: HarnessItemReport[] = [];
    for (let i = 0; i < 7; i++) {
      reports.push(mkItem(`y${i}`, "youtube", i % 3 === 0 ? "na" : i % 3 === 1 ? "match" : "diff", {}, {}));
    }
    const by = computeDatasetAgreement(reports);
    for (const d of Object.values(by)) {
      expect(d.compared).toBe(d.matches + d.diffs);
      expect(d.items).toBe(d.compared + d.na);
    }
    expect(by.youtube.agreementRate).toBeCloseTo(2 / 4, 10); // 3 na, 2 match, 2 diff
  });

  it("a foreign dataset value on an item never crashes the roll-up", () => {
    const reports = [mkItem("z1", "unknown-ds" as HarnessItemReport["dataset"], "match", {}, {})];
    const by = computeDatasetAgreement(reports);
    for (const d of Object.values(by)) expect(d.items).toBe(0);
  });
});

/* ------------------------------------------------------------------ *
 * calibrateHarness — the 11-26 law, per dataset, inside the harness
 * ------------------------------------------------------------------ */

describe("calibrateHarness (v2)", () => {
  const items: HarnessItemReport[] = [
    mkItem(
      "e1",
      "emails",
      "match",
      { category: choice("bug", 0.9), priority: score(3.1, 0.7), is_urgent: noul(0.9) },
      { category: "match", priority: "match", is_urgent: "match" },
    ),
    mkItem(
      "e2",
      "emails",
      "diff",
      { category: choice("billing", 0.95), priority: score(1.2, 0.4) },
      { category: "diff", priority: "diff" },
    ),
    mkItem("c1", "chat", "na", { toxicity: score(0.2, 0.8) }, {}, true),
  ];

  it("derives points per dataset and equals the lane's own table — same code, not a twin", () => {
    const cal = calibrateHarness(items);
    const emailsItems = items.filter((i) => i.dataset === "emails");
    const der = calPointsFromItems(emailsItems);
    expect(cal.byDataset.emails.table).toEqual(buildCalibrationTable(der.points));
    expect(cal.byDataset.emails.points).toBe(4); // two confident choice + two score, noul excluded
    expect(cal.byDataset.chat.points).toBe(0); // n/a agreement is never graded either way
    expect(cal.byDataset.chat.ece).toBeNull();
    expect(cal.byDataset.chat.verdict).toBe("nothing to calibrate — no graded points");
  });

  it("every entry's receipt balances: answersSeen = kept + naExcluded + noConfidenceExcluded", () => {
    const cal = calibrateHarness(items);
    for (const entry of [cal.all, ...Object.values(cal.byDataset)]) {
      expect(entry.counts.answersSeen).toBe(
        entry.points + entry.counts.naExcluded + entry.counts.noConfidenceExcluded,
      );
    }
    // e1's noul answer: seen and counted, never calibrated
    expect(cal.byDataset.emails.counts.noConfidenceExcluded).toBe(1);
    // c1's dead-side answer: excluded-and-counted via the n/a branch
    expect(cal.byDataset.chat.counts.naExcluded).toBe(1);
  });

  it("the all entry sums the datasets — one ledger, no double count", () => {
    const cal = calibrateHarness(items);
    const sum = ALL_HARNESS_DATASETS.reduce((s, id) => s + cal.byDataset[id].points, 0);
    expect(cal.all.points).toBe(sum);
    expect(cal.all.counts.answersSeen).toBe(
      ALL_HARNESS_DATASETS.reduce((s, id) => s + cal.byDataset[id].counts.answersSeen, 0),
    );
  });

  it("a dead Jev side counts errored items and grades nothing", () => {
    const dead = [mkItem("e1", "emails", "na", {}, {}, false)];
    const cal = calibrateHarness(dead);
    expect(cal.all.points).toBe(0);
    expect(cal.all.counts.erroredItems).toBe(1);
  });

  it("calPointsFromHarness(report) === calPointsFromItems(report.items) — v1 delegation holds", () => {
    expect(calPointsFromHarness({ items } as unknown as HarnessReport)).toEqual(
      calPointsFromItems(items),
    );
  });
});

/* ------------------------------------------------------------------ *
 * analyzeHarness + the live runner (stubbed)
 * ------------------------------------------------------------------ */

function stubClassify(breakJev = false, breakGw = false) {
  const fn = async (req: ClassifyRequest, opts: ClassifyOptions = {}): Promise<ClassifyResult> => {
    const provider = opts.provider ?? "gateway";
    if (provider === "jev" && breakJev) throw new Error("jev is down");
    if (provider === "gateway" && breakGw) throw new Error("gateway is down");
    const answers: Record<string, Answer> = {};
    for (const [qid, q] of Object.entries(req.questions)) {
      if (q.type === "choice") {
        const k = Object.keys(q.criteria)[0];
        answers[qid] = { type: "choice", choice: k, probabilities: { [k]: 0.9 }, confidence: 0.9 };
      } else if (q.type === "score") {
        answers[qid] = { type: "score", score: 2, probabilities: {}, confidence: 0.8 };
      } else {
        answers[qid] = { type: "noul", noul: 0.7 };
      }
    }
    return {
      answers,
      usage: { input_tokens: 10, output_tokens: 2 },
      model: provider === "jev" ? "jev-latest" : "anthropic/claude-3-haiku",
      provider,
    };
  };
  return fn;
}

describe("runHarness v2 — the report carries the whole analysis", () => {
  const allItems = (): HarnessItem[] => buildHarnessItems(ALL_HARNESS_DATASETS);

  it("all-seven run: every registered dataset appears in byDataset AND calibration", async () => {
    const rep = await runHarness(allItems(), {
      classifyFn: stubClassify() as never,
      limit: 5,
      now: () => 1700000000000,
    });
    expect(Object.keys(rep.byDataset).sort()).toEqual([...ALL_HARNESS_DATASETS].sort());
    expect(Object.keys(rep.calibration.byDataset).sort()).toEqual([...ALL_HARNESS_DATASETS].sort());
    expect(rep.items.length).toBe(5);
    expect(rep.totals.agreementRate).toBe(1); // the stub answers identically on both sides
    // the byDataset roll-up sums to the totals the whole report already swears by:
    const compared = ALL_HARNESS_DATASETS.reduce((s, id) => s + rep.byDataset[id].compared, 0);
    expect(compared).toBe(rep.totals.compared);
    expect(rep.calibration.all.points).toBeGreaterThan(0);
    for (const id of ALL_HARNESS_DATASETS) {
      // empty datasets STILL SHOW (zeros), same law as empty bins
      if (rep.byDataset[id].items === 0) expect(rep.byDataset[id].agreementRate).toBeNull();
    }
  });

  it("a dead gateway n/a-grades every item and calibrates nothing (excluded-and-counted)", async () => {
    const rep = await runHarness(buildHarnessItems(["emails"]), {
      classifyFn: stubClassify(false, true) as never,
      limit: 5,
    });
    expect(rep.totals.na).toBe(5);
    expect(rep.byDataset.emails.na).toBe(5);
    expect(rep.calibration.all.points).toBe(0);
    expect(rep.calibration.byDataset.emails.counts.naExcluded).toBeGreaterThan(0);
    expect(rep.calibration.byDataset.emails.counts.answersSeen).toBeGreaterThan(0);
  });

  it("a dead Jev counts errored items per dataset and grades nothing", async () => {
    const rep = await runHarness(buildHarnessItems(["bs"]), {
      classifyFn: stubClassify(true, false) as never,
      limit: 5,
    });
    expect(rep.byDataset.bs.na).toBe(5);
    expect(rep.calibration.byDataset.bs.counts.erroredItems).toBe(5);
    expect(rep.calibration.byDataset.bs.points).toBe(0);
  });

  it("fixed clock + stub backend: two runs are byte-identical receipts", async () => {
    const opts = {
      classifyFn: stubClassify() as never,
      limit: 10,
      now: () => 1700000000000,
    };
    const a = await runHarness(allItems(), opts);
    const b = await runHarness(allItems(), opts);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("analyzeHarness recomputes the SAME analysis the runner attached (restore-trust law)", async () => {
    const rep = await runHarness(allItems(), { classifyFn: stubClassify() as never, limit: 10 });
    const again = analyzeHarness(rep.items);
    expect(again.byDataset).toEqual(rep.byDataset);
    expect(again.calibration).toEqual(rep.calibration);
    expect(again.totals).toEqual(rep.totals);
  });
});

/* ------------------------------------------------------------------ *
 * Export surface (D8 discipline)
 * ------------------------------------------------------------------ */

describe("harnessDatasetExportRows (D8)", () => {
  it("row 0 is the run total; then one row per dataset in registry order", () => {
    const by = computeDatasetAgreement([
      mkItem("e1", "emails", "match", { category: choice("bug", 0.9) }, { category: "match" }),
    ]);
    const cal = calibrateHarness([
      mkItem("e1", "emails", "match", { category: choice("bug", 0.9) }, { category: "match" }),
    ]);
    const rows = harnessDatasetExportRows(by, cal);
    expect(rows).toHaveLength(1 + HARNESS_DATASETS.length);
    expect(rows[0].scope).toBe("run (all datasets)");
    expect(rows[1].scope).toBe("Email triage (40)");
    expect(rows.map((r) => r.scope)).toEqual([
      "run (all datasets)",
      ...HARNESS_DATASETS.map((d) => d.label),
    ]);
  });

  it("stable column order on EVERY row — the export primitive never reshuffles", () => {
    const rows = harnessDatasetExportRows(
      computeDatasetAgreement([]),
      calibrateHarness([]),
    );
    for (const r of rows) {
      expect(Object.keys(r)).toEqual([...HARNESS_DATASET_EXPORT_COLUMNS]);
    }
  });

  it("the run row balances: items = compared + na, and agrees with the per-dataset sum", () => {
    const items = [
      mkItem("e1", "emails", "match", { category: choice("bug", 0.9) }, { category: "match" }),
      mkItem("c1", "chat", "na", {}, {}, false),
      mkItem("y1", "youtube", "diff", { category: choice("tech", 0.4) }, { category: "diff" }),
    ];
    const rows = harnessDatasetExportRows(computeDatasetAgreement(items), calibrateHarness(items));
    const run = rows[0];
    expect(run.items).toBe(3);
    expect(Number(run.items)).toBe(Number(run.compared) + Number(run.na));
    expect(run.agreementRate).toBe(0.5);
    expect(run.gradedPoints).toBe(2); // two confident sides, the n/a item graded nothing
  });

  it("an empty run exports real zeros and a null rate, never a fabricated 100%", () => {
    const rows = harnessDatasetExportRows(computeDatasetAgreement([]), calibrateHarness([]));
    expect(rows[0].agreementRate).toBe("");
    expect(rows[0].ece).toBe("");
    expect(rows[0].items).toBe(0);
    expect(String(rows[0].verdict)).toContain("nothing to calibrate");
  });
});

/* ------------------------------------------------------------------ *
 * Source contracts: route + page + home card
 * ------------------------------------------------------------------ */

describe("v2 source contracts", () => {
  const routeSrc = readFileSync(join(process.cwd(), "app/api/harness/route.ts"), "utf8");
  const pageSrc = readFileSync(join(process.cwd(), "app/harness/page.tsx"), "utf8");
  const homeSrc = readFileSync(join(process.cwd(), "app/page.tsx"), "utf8");

  it("the route enum covers all seven datasets and the cap fits the full corpus", () => {
    for (const id of ALL_HARNESS_DATASETS) expect(routeSrc).toContain(`"${id}"`);
    expect(routeSrc).toContain(".max(300)");
    // the ladder refine survives v2:
    expect(routeSrc).toContain("limit must be a batch ladder rung");
  });

  it("the page renders the v2 card and recomputes the restored analysis", () => {
    expect(pageSrc).toContain("Per-dataset agreement + calibration");
    expect(pageSrc).toContain("analyzeHarness(restored)");
    expect(pageSrc).toContain("harnessDatasetExportRows");
    expect(pageSrc).toContain("agreement-as-correctness");
    expect(pageSrc).toContain("buildHarnessItems(ALL_HARNESS_DATASETS)");
  });

  it("the home card tells the truth about v2", () => {
    expect(homeSrc).toContain("Harness v2");
    expect(homeSrc).toContain("seven shipped corpora");
  });
});
