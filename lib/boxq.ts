import { classify } from "@/lib/classify";
import { BATCH_LADDER } from "@/lib/dispatch";
import type { ClassifyResult, Provider, Question, Usage } from "@/lib/schema";

/**
 * C-1210: BOX-QUESTIONS SPIKE (images / danger-zone) — ROADMAP-V2's
 * "Later" item, the calendar row 12-10. A SPIKE, not a surface: the
 * deliverable is a WORKING PROTOTYPE + FINDINGS, and the findings
 * decide whether the lane earns a gallery card later.
 *
 * The question: can the hub's three typed primitives answer questions
 * about a physical BOX — a shipping carton whose evidence is IMAGES —
 * when Jev (the API as shipped) reads TEXT and never pixels?
 *
 * The spike's answer: YES, by declaring the images as SLOTS instead of
 * pretending to see them. Each face photographed arrives as a labeled
 * caption string; the classifier judges the DECLARATION, never the
 * pixels. That makes two brand-new question shapes legible in code:
 *
 *   imagesLabeled → Choice  full / partial / none — did the box get
 *                 photographed the way intake requires? (THE IMAGE
 *                 PRESENCE FLOOR: an unphotographed box is not a box
 *                 with a bad score, it is a box nobody may JUDGE —
 *                 REFUSED at intake, before any ladder runs. Absence
 *                 of evidence is an intake decision, never a number.)
 *   dangerZone    → Noul    probability the contents belong to the
 *                 DANGER-SET (batteries, aerosols, glass, magnetic
 *                 media — the header list, declared as DATA)
 *   contentsMatch → Score   five levels, empty … exact match against
 *                 the declared manifest
 *
 * and CODE decides refuse / quarantine / recheck / accept IN CODE,
 * rule order (THE DANGER-ZONE HEADER):
 *
 *   IMAGE PRESENCE floor → DANGER-ZONE floor (a suspected-hazardous
 *   box never rides the score ladder at all — the header FORCES the
 *   quarantine lane. It ROUTES, it never separates: danger outranks
 *   a bad match, and a danger box photographed or not is still
 *   quarantined — the floor cannot be talked down by clean images) →
 *   contentsMatch ladder → DOUBT HATCH (low confidence demotes
 *   accept→recheck and NOTHING else — doubt can never clear a
 *   quarantine, never lift a refuse, and never turn a recheck into
 *   an accept).
 *
 * House discipline unchanged: payload validated per question (score
 * outside declared levels, noul outside 0..1, undeclared choice keys
 * — hard named errors), batch ladder 5 → 10 → All with non-rung
 * refusal, one export primitive, deterministic under shuffle.
 */

/* ------------------------------------------------------------------ *\
 * Verdicts.
 * \* ------------------------------------------------------------------ */

export const BOX_VERDICTS = ["refuse", "quarantine", "recheck", "accept"] as const;
export type BoxVerdict = (typeof BOX_VERDICTS)[number];

/**
 * Rank orders how much the hub COMMITS to the box being in circulation:
 * refuse sends it back, quarantine parks it in the hazard lane, recheck
 * queues a human, accept lets it ship. Quarantine deliberately ranks
 * BELOW recheck — not because it is a lighter call but because it is
 * a DIFFERENT LANE (hazard routing, not quality routing); the ladder
 * never walks between the two, only into quarantine.
 */
export const BOX_RANK: Record<BoxVerdict, number> = { refuse: 0, quarantine: 1, recheck: 2, accept: 3 };

export const BOX_NOTE: Record<BoxVerdict, string> = {
  refuse: "no images, no judgment — photograph the box and come back",
  quarantine: "danger-zone header fired — hazard lane, not the quality lane",
  recheck: "on evidence, but not clean enough to accept — human recheck",
  accept: "declared manifest matched on labeled images — the box ships",
};

export const BOX_BADGE: Record<BoxVerdict, "good" | "warn" | "bad"> = {
  accept: "good",
  recheck: "warn",
  quarantine: "bad",
  refuse: "bad",
};

/** 0 empty … 4 exact match — the five-rung contentsMatch ladder. */
export const MATCH_LEVELS = [
  "empty — the images show nothing of the declared contents",
  "wrong — what is visible cannot be the manifest",
  "adjacent — related goods, not the declared ones",
  "partial — some manifest lines are visible",
  "exact — the visible goods match the manifest",
];

/** THE DANGER-SET, AS DATA — the hazard classes the header knows. */
export const DANGER_CLASSES = ["lithium-battery", "aerosol", "flammable-liquid", "glass-fragile", "magnetic-media"] as const;
export type DangerClass = (typeof DANGER_CLASSES)[number];

function clampRank(v: number): BoxVerdict {
  return BOX_VERDICTS[Math.min(Math.max(0, v), BOX_VERDICTS.length - 1)];
}

/* ------------------------------------------------------------------ *\
 * The typed questions — one set, every box.
 * \* ------------------------------------------------------------------ */

export function boxQuestions(): Record<string, Question> {
  return {
    imagesLabeled: {
      type: "choice",
      instructions:
        "Judging ONLY the declared image captions (the hub never sees pixels): do the photographs COVER the box the intake protocol requires — all faces plus the contents spread?",
      criteria: {
        full: "required faces + contents are all photographed AND captioned",
        partial: "some required views or captions are missing",
        none: "no usable photographs were declared at all",
      },
    },
    dangerZone: {
      type: "noul",
      instructions:
        "From the declared manifest and captions, how likely is this box in the DANGER-SET (lithium battery, aerosol, flammable liquid, glass-fragile, magnetic media)? A line that merely mentions the word in a disclaimer is not the contents.",
      criteria: { true: "contents plausibly belong to the danger-set", false: "no danger-set member declared" },
    },
    contentsMatch: {
      type: "score",
      instructions:
        "Against the declared manifest, how fully do the CAPTIONED images evidence the exact goods inside? Only what the captions state counts; an unseen face proves nothing.",
      criteria: MATCH_LEVELS,
    },
  };
}

/* ------------------------------------------------------------------ *\
 * Signals + gates.
 * \* ------------------------------------------------------------------ */

export type BoxSignals = {
  images: "full" | "partial" | "none";
  danger: number;
  /** contentsMatch level index (fractional allowed, as Jev scores) */
  match: number;
  /** classification confidence carried from the contentsMatch Score */
  confidence: number;
};

export type BoxGates = {
  /** match at or above which a clean, fully-photographed box ACCEPTS */
  acceptAt: number;
  /** match at or below which the declaration is WRONG — recheck's hard base */
  wrongAt: number;
  /** danger probability at or above which the header FORCES quarantine */
  dangerFloor: number;
  /** confidence below which an accept is demoted to recheck */
  lowConfBump: number;
};

export const DEFAULT_BOX_GATES: BoxGates = {
  acceptAt: 3.5,
  wrongAt: 1.0,
  dangerFloor: 0.6,
  lowConfBump: 0.6,
};

/** Merge partial slider values over the shipped defaults. Keys PRESENT
 *  BUT UNDEFINED must not clobber a default — filter first. */
export function normalizeBoxGates(partial?: Partial<BoxGates>): BoxGates {
  const out: BoxGates = { ...DEFAULT_BOX_GATES };
  if (partial) {
    for (const k of Object.keys(out) as (keyof BoxGates)[]) {
      if (partial[k] !== undefined) out[k] = partial[k] as number;
    }
  }
  return out;
}

/* ------------------------------------------------------------------ *\
 * The payload wall — nothing untyped survives.
 * \* ------------------------------------------------------------------ */

export function boxSignalsFrom(answers: Record<string, unknown>): BoxSignals {
  const imgs = answers.imagesLabeled as { type?: string; choice?: string } | undefined;
  if (imgs?.type !== "choice" || imgs.choice !== "full" && imgs.choice !== "partial" && imgs.choice !== "none") {
    throw new Error("boxq: imagesLabeled answer is not a declared choice (full/partial/none)");
  }
  const danger = answers.dangerZone as { type?: string; noul?: number } | undefined;
  if (
    danger?.type !== "noul" ||
    typeof danger.noul !== "number" ||
    !Number.isFinite(danger.noul) ||
    danger.noul < 0 ||
    danger.noul > 1
  ) {
    throw new Error("boxq: dangerZone answer missing or not a probability");
  }
  const match = answers.contentsMatch as
    | { type?: string; score?: number; confidence?: number }
    | undefined;
  if (
    match?.type !== "score" ||
    typeof match.score !== "number" ||
    !Number.isFinite(match.score) ||
    match.score < 0 ||
    match.score >= MATCH_LEVELS.length
  ) {
    throw new Error("boxq: contentsMatch score is outside the declared levels");
  }
  return {
    images: imgs.choice,
    danger: danger.noul,
    match: match.score,
    // missing confidence is ZERO, never silently trusted
    confidence:
      typeof match.confidence === "number" && Number.isFinite(match.confidence) ? match.confidence : 0,
  };
}

/* ------------------------------------------------------------------ *\
 * Pure in-code verdict ladder — THE DANGER-ZONE HEADER, IN CODE.
 * \* ------------------------------------------------------------------ */

export type BoxDecision = {
  verdict: BoxVerdict;
  /** the header that rides the intake card — set only when the floor fired */
  header: DangerClass | null;
  reasons: string[];
};

/**
 * `hazards` lists the DANGER_CLASSES the manifest DECLARES (the header
 * names one on screen). Unknown/absent labels never invent a class —
 * the header falls back to the danger-set name as a whole.
 */
export function decideBoxVerdict(
  s: BoxSignals,
  gates: BoxGates = DEFAULT_BOX_GATES,
  hazards: string[] = [],
): BoxDecision {
  const reasons: string[] = [];

  // IMAGE PRESENCE floor — unphotographed boxes are REFUSED at intake.
  // This is not a rung on the ladder; it is the doorway. No score for
  // a box nobody may judge.
  if (s.images === "none") {
    reasons.push("images none — the intake protocol refuses to score an unphotographed box (absence of evidence is an intake decision, never a number)");
    reasons.push("box verdict: refuse (" + BOX_NOTE.refuse + ")");
    return { verdict: "refuse", header: null, reasons };
  }

  // DANGER-ZONE header floor — absolute, short-circuiting. A suspected
  // hazard box never rides the quality ladder: the floor ROUTES to the
  // hazard lane and never separates (danger outranks even a wrong-
  // contents call — quarantine is the heavier commitment, not a rank).
  if (s.danger >= gates.dangerFloor) {
    const named = hazards.find((h): h is DangerClass => (DANGER_CLASSES as readonly string[]).includes(h));
    const header = named ?? null;
    reasons.push(
      `danger probability ${s.danger.toFixed(2)} ≥ floor ${gates.dangerFloor.toFixed(2)} — ${
        header ? `declared ${header}` : "a danger-set member is plausible"
      }: the DANGER-ZONE HEADER forces the quarantine lane regardless of the match score (routes, never separates; images cannot talk the floor down)`,
    );
    reasons.push(`box verdict: quarantine (${BOX_NOTE.quarantine})`);
    return { verdict: "quarantine", header, reasons };
  }

  // ContentsMatch ladder — the quality base.
  let rank: number;
  if (s.match >= gates.acceptAt) {
    rank = BOX_RANK.accept;
    reasons.push(`match ${s.match.toFixed(1)} ≥ accept gate ${gates.acceptAt} — captions evidence the manifest`);
  } else if (s.match <= gates.wrongAt) {
    rank = BOX_RANK.recheck;
    reasons.push(`match ${s.match.toFixed(1)} ≤ wrong gate ${gates.wrongAt} — what is visible is not the declaration`);
  } else {
    rank = BOX_RANK.recheck;
    reasons.push(`match ${s.match.toFixed(1)} between wrong ${gates.wrongAt} and accept ${gates.acceptAt} — partially evidenced`);
  }

  // PARTIAL-IMAGE cap — half-photographed boxes can never ACCEPT on the
  // evidence that exists (the unseen face proves nothing). Cap routes
  // accept→recheck only; a recheck base stays a recheck.
  if (s.images === "partial" && rank === BOX_RANK.accept) {
    rank = BOX_RANK.recheck;
    reasons.push("images partial — an accept needs EVERY required face: the cap routes accept→recheck (missing evidence never upgrades a call)");
  }

  // Confidence demotion — doubt moves accept→recheck and NOTHING else.
  if (s.confidence < gates.lowConfBump && rank === BOX_RANK.accept) {
    rank = BOX_RANK.recheck;
    reasons.push(
      `match confidence ${s.confidence.toFixed(2)} below ${gates.lowConfBump.toFixed(2)} — uncertain never lets a box ship on a score's word; doubt moves accept→recheck, it can neither clear a quarantine nor lift a refuse`,
    );
  }

  const verdict = clampRank(rank);
  reasons.push(`box verdict: ${verdict} (${BOX_NOTE[verdict]})`);
  return { verdict, header: null, reasons };
}

/* ------------------------------------------------------------------ *\
 * State composition — the classifier sees the DECLARATION, never pixels.
 * \* ------------------------------------------------------------------ */

export type BoxRecord = {
  id: string;
  manifest: string[];
  /** image slots: caption strings ONLY (the spike's honest representation) */
  captions: string[];
  /** declared hazard classes from the manifest (may be empty) */
  hazards: string[];
};

export function boxState(box: BoxRecord): string {
  return [
    `BOX ${box.id}`,
    `DECLARED MANIFEST: ${box.manifest.join("; ") || "(none)"}`,
    box.hazards.length ? `DECLARED HAZARD CLASSES: ${box.hazards.join(", ")}` : "DECLARED HAZARD CLASSES: (none)",
    ``,
    `IMAGE SLOTS (${box.captions.length}):`,
    ...(box.captions.length ? box.captions.map((c, i) => `  photo-${i + 1}: ${c}`) : ["  (no photographs declared)"]),
  ].join("\n");
}

/* ------------------------------------------------------------------ *\
 * Live runners — spike-scope: single + batch over declared boxes.
 * \* ------------------------------------------------------------------ */

export type BoxOptions = {
  classifyFn?: typeof classify;
  gates?: BoxGates;
  provider?: Provider;
  trace?: boolean;
};

export type BoxIntakeResult = BoxSignals & {
  verdict: BoxVerdict;
  header: DangerClass | null;
  reasons: string[];
  usage: Usage;
  model: string;
  provider: Provider;
};

export async function intakeBox(box: BoxRecord, opts: BoxOptions = {}): Promise<BoxIntakeResult> {
  const run = opts.classifyFn ?? classify;
  const gates = opts.gates ?? DEFAULT_BOX_GATES;
  const res: ClassifyResult = await run(
    { state: boxState(box), questions: boxQuestions() },
    { provider: opts.provider, trace: opts.trace },
  );
  const signals = boxSignalsFrom(res.answers);
  const { verdict, header, reasons } = decideBoxVerdict(signals, gates, box.hazards);
  return { ...signals, verdict, header, reasons, usage: res.usage, model: res.model, provider: res.provider };
}

export type BoxBatchItem = {
  id: string;
  result?: BoxIntakeResult;
  error?: string;
};

export type BoxTally = Record<BoxVerdict, number> & { errors: number };

export type BoxBatchReport = {
  items: BoxBatchItem[];
  totals: BoxTally;
  gates: BoxGates;
  usage: Usage;
  limit: number | null;
  generatedAt: string;
};

/** THE LADDER, IN CODE: the batch walks 5 → 10 → All; nothing in between. */
export function boxRung(limit: number | null | undefined, size: number): number | null {
  if (limit === null || limit === undefined) return null;
  if (!Number.isInteger(limit) || limit < 0 || limit > size) {
    throw new Error(`boxq: limit must be a batch ladder rung (5, 10) or All — got ${String(limit)}`);
  }
  if (!(BATCH_LADDER as readonly number[]).includes(limit)) {
    throw new Error(`boxq: limit must be a batch ladder rung (5, 10) or All — got ${limit}`);
  }
  return limit;
}

export async function runBoxIntake(
  boxes: BoxRecord[],
  opts: BoxOptions & { limit?: number | null } = {},
): Promise<BoxBatchReport> {
  const gates = opts.gates ?? DEFAULT_BOX_GATES;
  const rung = boxRung(opts.limit, boxes.length);
  const slice = rung === null ? boxes : boxes.slice(0, rung);
  const items: BoxBatchItem[] = [];
  const totals: BoxTally = { refuse: 0, quarantine: 0, recheck: 0, accept: 0, errors: 0 };
  const usage: Usage = { input_tokens: 0, output_tokens: 0 };
  for (const box of slice) {
    try {
      const r = await intakeBox(box, { ...opts, gates });
      items.push({ id: box.id, result: r });
      totals[r.verdict] += 1;
      usage.input_tokens += r.usage.input_tokens;
      usage.output_tokens += r.usage.output_tokens;
    } catch (err) {
      items.push({ id: box.id, error: err instanceof Error ? err.message : "failed" });
      totals.errors += 1; // boom ISOLATED and COUNTED, never poisons the batch
    }
  }
  return { items, totals, gates, usage, limit: rung, generatedAt: new Date().toISOString() };
}

/** The receipt balances BY CONSTRUCTION: every box lands in exactly one
 *  tally cell. Recomputed from the rows by anything that trusts it. */
export function boxRunSummary(report: BoxBatchReport): BoxTally & { boxes: number } {
  const t: BoxTally & { boxes: number } = { refuse: 0, quarantine: 0, recheck: 0, accept: 0, errors: 0, boxes: report.items.length };
  for (const it of report.items) {
    if (it.result) t[it.result.verdict] += 1;
    else t.errors += 1;
  }
  return t;
}

/* ------------------------------------------------------------------ *\
 * D8 export — one primitive, stable columns.
 * \* ------------------------------------------------------------------ */

export const BOX_EXPORT_COLUMNS = [
  "id",
  "verdict",
  "header",
  "images",
  "danger",
  "match",
  "confidence",
  "error",
] as const;

export function boxExportRows(report: BoxBatchReport): Record<(typeof BOX_EXPORT_COLUMNS)[number], string | number | null>[] {
  return report.items.map((it) => {
    if (!it.result) {
      return { id: it.id, verdict: "", header: "", images: "", danger: null, match: null, confidence: null, error: it.error ?? "failed" };
    }
    const r = it.result;
    return {
      id: it.id,
      verdict: r.verdict,
      header: r.header ?? "",
      images: r.images,
      danger: Math.round(r.danger * 1000) / 1000,
      match: Math.round(r.match * 100) / 100,
      confidence: Math.round(r.confidence * 100) / 100,
      error: "",
    };
  });
}

/* ------------------------------------------------------------------ *\
 * SPIKE corpus — synthetic declarations, captioned slots only.
 * \* ------------------------------------------------------------------ */

export const SPIKE_BOXES: BoxRecord[] = [
  {
    id: "b1",
    manifest: ["12× ceramic mug", "bubble wrap"],
    captions: ["top: taped carton, no labels", "open: mugs in bubble wrap, count 12", "side: fragile sticker"],
    hazards: ["glass-fragile"],
  },
  {
    id: "b2",
    manifest: ["laptop charger", "sleeve"],
    captions: [],
    hazards: [],
  },
  {
    id: "b3",
    manifest: ["power bank 20000mAh", "cable"],
    captions: ["open: black brick with battery markings", "top: sealed"],
    hazards: ["lithium-battery"],
  },
  {
    id: "b4",
    manifest: ["hiking boots size 42", "insoles"],
    captions: ["top: labeled", "open: boots visible, size tag readable"],
    hazards: [],
  },
  {
    id: "b5",
    manifest: ["spray paint 4×", "nozzle set"],
    captions: ["open: aerosol cans, hazard diamond visible"],
    hazards: ["aerosol", "flammable-liquid"],
  },
  {
    id: "b6",
    manifest: ["notebook", "pens"],
    captions: ["top: plain box"],
    hazards: [],
  },
];
