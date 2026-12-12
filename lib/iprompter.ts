import { classify } from "@/lib/classify";
import { BATCH_LADDER } from "@/lib/dispatch";
import { IP_SESSIONS, ipPairs, type IpSession, type IpQuestion } from "@/data/iprompter-corpus";
import type { ClassifyResult, Provider, Question, Usage } from "@/lib/schema";

/** Re-exported for the API/UI — the sessions and checklists are declared ONCE. */
export { IP_SESSIONS } from "@/data/iprompter-corpus";
export type { IpSession, IpQuestion, IpTurn } from "@/data/iprompter-corpus";

/**
 * C-1209: INTELLIPROMPTER PROTOTYPE — live transcript tick-off.
 * ROADMAP-V2 Track C stretch item ("Intelliprompter (live transcript
 * tick-off)"), the calendar row 12-09.
 *
 * A meeting arrives as a STREAM and a checklist must close. Humans at
 * the table re-ask what is already on the record and let what nobody
 * answered slide off the agenda. The Intelliprompter runs the ladder
 * the other way: the transcript is the state, the checklist is the
 * question set, and CODE decides per (session, question) pair whether
 * the box is ticked, whether the question is the NEXT thing to ask,
 * or whether this transcript is never going to answer it.
 *
 * Two typed questions per pair, ONE classify call:
 *
 *   answered     → Score  five rungs, silent … verbatim on the record
 *   contradicted → Noul   probability the feed now carries TWO answers
 *                         that cannot both be true
 *
 * and CODE decides tick / probe / park IN CODE, rule order:
 *
 *   answered ladder → CONTRADICTION FLOOR (a question with rival
 *   answers on the record never closes on a score's word — capped to
 *   probe, the ask-it-again lane. The floor routes, it never
 *   separates: a contradicted question stays CHASED, it is never
 *   silently parked out of the report) → CONFIDENCE DEMOTION (doubt
 *   moves tick→probe and NOTHING else — uncertain never checks a box,
 *   but doubt can never park a question either: a park is an
 *   exclusion and exclusions need evidence, not vibes).
 *
 * THE LIVE PART: every rung re-walks each pair over the transcript
 * SO FAR (turns 1..N of the rung), so a question can be silent at
 * rung 5 and TICKED at rung 10 — the tick-off ledger folds each rung
 * exactly once and remembers WHEN each box closed (by which turn) and
 * HOW MANY TIMES a tick was reopened by a later contradiction. The
 * fold answers the product question: what do I ask next, in priority
 * order — probe first, checklist order, never arrival order.
 *
 * House discipline unchanged: payloads validated (score outside the
 * declared levels, non-0..1 noul, missing answers — all hard errors
 * ISOLATED per pair), batch ladder 5 → 10 → All, finished reports
 * persist through the shared SQLite store behind a guard that
 * REPLAYS the ladder AND RECOMPUTES the whole fold from its own rows
 * — a liar cannot reload — and D8 exports with a stable column order.
 */

/* ------------------------------------------------------------------ *
 * Verdicts.
 * ------------------------------------------------------------------ */

export const IP_VERDICTS = ["park", "probe", "tick"] as const;
export type IpVerdict = (typeof IP_VERDICTS)[number];

/**
 * Rank orders how much the code COMMITS: park excludes, probe chases,
 * tick CLOSES a checklist line — so tick sits on top and, like
 * skills' adopt and memory's keep-then-forget walls, it is the hardest
 * rung to earn: the floor and the doubt hatch can only ever move a
 * pair OUT of tick.
 */
export const IP_RANK: Record<IpVerdict, number> = { park: 0, probe: 1, tick: 2 };

export const IP_NOTE: Record<IpVerdict, string> = {
  park: "this transcript is not going to answer it — take it somewhere else",
  probe: "still open — this is what to ask next",
  tick: "answered on the record — the box closed in code",
};

export const IP_BADGE: Record<IpVerdict, "good" | "warn" | "bad"> = {
  tick: "good",
  probe: "warn",
  park: "bad",
};

/** 0 silent … 4 verbatim — the five-rung answeredness ladder. */
export const ANSWERED_LEVELS = [
  "silent — the transcript never touches the question",
  "murmured — it brushes the topic without committing to anything",
  "partial — a piece of the answer is on the record",
  "solid — the substance is stated, in substance's words",
  "verbatim — the exact, quotable answer is on the record",
];

function clampRank(v: number): IpVerdict {
  return IP_VERDICTS[Math.min(Math.max(0, v), IP_VERDICTS.length - 1)];
}

/* ------------------------------------------------------------------ *
 * The typed questions — one set, every pair.
 * ------------------------------------------------------------------ */

export function iprompterQuestions(): Record<string, Question> {
  return {
    answered: {
      type: "score",
      instructions:
        "For THIS checklist question, how fully has THIS transcript so far actually answered it — from silent, through murmured and partial, to solid and verbatim? A promise to answer later is at best partial; only what is ON the record counts.",
      criteria: ANSWERED_LEVELS,
    },
    contradicted: {
      type: "noul",
      instructions:
        "Does the transcript now carry TWO answers to this question that cannot both be true — a figure or commitment that a later turn walks back or replaces? True = the record contradicts itself and the box cannot honestly close; false = the answers seen are consistent (including: only one answer seen, or none).",
      criteria: { true: "rival answers on the record", false: "no contradiction seen" },
    },
  };
}

/* ------------------------------------------------------------------ *
 * Checklist intake — the paste-in wall for the single live route.
 * The transcript arrives as TEXT and the checklist is parsed HERE —
 * the never-trusts-a-payload wall in miniature: blanks skipped AND
 * counted, overlong lines refused AND counted, the receipt balances
 * seen = kept + refused + blankSkipped + capDropped by construction.
 * ------------------------------------------------------------------ */

export const IP_CHECKLIST_CAP = 8;
export const IP_CHECKLIST_LINE_MAX = 200;

export type ChecklistReceipt = {
  kept: IpQuestion[];
  refused: { line: number; why: string }[];
  blankSkipped: number;
  capDropped: number;
  seen: number;
};

/** THE INTAKE, IN CODE — every line is accounted for or refused. */
export function parseChecklist(raw: string): ChecklistReceipt {
  const lines = raw.split(/\r?\n/);
  const kept: IpQuestion[] = [];
  const refused: { line: number; why: string }[] = [];
  let blankSkipped = 0;
  let capDropped = 0;
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i].trim();
    if (!text) {
      blankSkipped += 1; // blanks are COUNTED, never invisible
      continue;
    }
    if (text.length > IP_CHECKLIST_LINE_MAX) {
      refused.push({ line: i + 1, why: `over ${IP_CHECKLIST_LINE_MAX} chars — a checklist line is a question, not a paragraph` });
      continue;
    }
    if (kept.length >= IP_CHECKLIST_CAP) {
      capDropped += 1;
      continue;
    }
    kept.push({ id: `a${kept.length + 1}`, text });
  }
  return { kept, refused, blankSkipped, capDropped, seen: lines.length };
}

/* ------------------------------------------------------------------ *
 * Signals + gates.
 * ------------------------------------------------------------------ */

export type IpSignals = {
  /** answeredness level index (fractional values allowed, as Jev scores) */
  score: number;
  /** probability the transcript carries rival answers */
  contradicted: number;
  /** classification confidence (the answered Score's confidence) */
  confidence: number;
};

export type IpGates = {
  /** answeredness at or above which a clean pair TICKS */
  tickAt: number;
  /** answeredness at or below which the pair PARKS — this feed will never answer it */
  parkAt: number;
  /** contradiction probability at or above which a tick is FORBIDDEN (capped to probe) */
  contradictFloor: number;
  /** confidence below which a TICK is demoted to probe (doubt never closes a box) */
  lowConfBump: number;
};

export const DEFAULT_IP_GATES: IpGates = {
  tickAt: 3.0,
  parkAt: 1.0,
  contradictFloor: 0.6,
  lowConfBump: 0.6,
};

/** Merge partial slider values over the shipped gate defaults. Keys
 *  PRESENT BUT UNDEFINED must not clobber a default — filter first. */
export function normalizeIpGates(partial?: Partial<IpGates>): IpGates {
  const out: IpGates = { ...DEFAULT_IP_GATES };
  if (partial) {
    for (const k of Object.keys(out) as (keyof IpGates)[]) {
      if (partial[k] !== undefined) out[k] = partial[k] as number;
    }
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * The payload wall — dispatcher discipline, nothing untyped survives.
 * ------------------------------------------------------------------ */

export function ipSignalsFrom(answers: Record<string, unknown>): IpSignals {
  const answered = answers.answered as
    | { type?: string; score?: number; confidence?: number }
    | undefined;
  if (
    answered?.type !== "score" ||
    typeof answered.score !== "number" ||
    !Number.isFinite(answered.score) ||
    answered.score < 0 ||
    answered.score >= ANSWERED_LEVELS.length
  ) {
    throw new Error("iprompter: answered score is outside the declared levels");
  }
  const contra = answers.contradicted as { type?: string; noul?: number } | undefined;
  if (
    contra?.type !== "noul" ||
    typeof contra.noul !== "number" ||
    !Number.isFinite(contra.noul) ||
    contra.noul < 0 ||
    contra.noul > 1
  ) {
    throw new Error("iprompter: contradicted answer missing or not a probability");
  }
  return {
    score: answered.score,
    contradicted: contra.noul,
    // missing confidence is ZERO, never silently trusted — the ladder's
    // doubt hatch then keeps any tick off the checklist
    confidence:
      typeof answered.confidence === "number" && Number.isFinite(answered.confidence)
        ? answered.confidence
        : 0,
  };
}

/* ------------------------------------------------------------------ *
 * Pure in-code verdict ladder.
 * ------------------------------------------------------------------ */

export type IpDecision = {
  verdict: IpVerdict;
  reasons: string[];
};

export function decideIpVerdict(s: IpSignals, gates: IpGates = DEFAULT_IP_GATES): IpDecision {
  const reasons: string[] = [];

  // Answeredness ladder — the base rung.
  let rank: number;
  if (s.score >= gates.tickAt) {
    rank = IP_RANK.tick;
    reasons.push(
      `answered ${s.score.toFixed(1)} ≥ tick gate ${gates.tickAt} — the ladder closes this box`,
    );
  } else if (s.score <= gates.parkAt) {
    rank = IP_RANK.park;
    reasons.push(
      `answered ${s.score.toFixed(1)} ≤ park gate ${gates.parkAt} — this transcript is not going to answer it`,
    );
  } else {
    rank = IP_RANK.probe;
    reasons.push(
      `answered ${s.score.toFixed(1)} between park ${gates.parkAt} and tick ${gates.tickAt} — partially on the record, still open`,
    );
  }

  // Contradiction floor — a question with rival answers never closes
  // on a score's word. The floor ROUTES to the ask-it-again lane; it
  // never separates: a contradicted-but-parked line stays parked
  // (nothing closed to reopen) and the cap never lifts a park.
  if (s.contradicted >= gates.contradictFloor && rank === IP_RANK.tick) {
    rank = IP_RANK.probe;
    reasons.push(
      `contradiction probability ${s.contradicted.toFixed(2)} ≥ floor ${gates.contradictFloor.toFixed(2)} — the record carries rival answers; the floor caps the tick to probe, ask-again (routes, never separates)`,
    );
  }

  // Confidence demotion — doubt never closes a box and never parks a
  // question either: it moves ONLY tick→probe.
  if (s.confidence < gates.lowConfBump && rank === IP_RANK.tick) {
    rank = IP_RANK.probe;
    reasons.push(
      `answered confidence ${s.confidence.toFixed(2)} below ${gates.lowConfBump.toFixed(2)} — uncertain never ticks a checklist line; doubt moves it to ask-next, it can neither close a box nor write this question off`,
    );
  }

  const verdict = clampRank(rank);
  reasons.push(`tick-off verdict: ${verdict} (${IP_NOTE[verdict]})`);
  return { verdict, reasons };
}

/* ------------------------------------------------------------------ *
 * State composition — the classifier sees the transcript SO FAR.
 * ------------------------------------------------------------------ */

/** The transcript prefix a rung actually walks: min(rung turns, seen). */
export function ipPrefixTurns(rung: number | null, totalTurns: number): number {
  if (rung === null) return totalTurns;
  return Math.max(0, Math.min(rung, totalTurns));
}

export function ipState(
  session: IpSession,
  question: IpQuestion,
  prefixTurns: number,
): string {
  const seen = session.turns.slice(0, prefixTurns);
  const lines = seen.map((t, i) => `${i + 1}. ${t.speaker}: ${t.text}`);
  return [
    `SESSION ${session.id} — ${session.title}`,
    `Context: ${session.brief}`,
    ``,
    `CHECKLIST QUESTION ${question.id} — ${question.text}`,
    ``,
    `TRANSCRIPT SO FAR (${seen.length} of ${session.turns.length} turns):`,
    ...(lines.length ? lines : ["(no turns yet)"]),
  ].join("\n");
}

/* ------------------------------------------------------------------ *
 * Live pair + batch runners.
 * ------------------------------------------------------------------ */

export type IpPairResult = IpSignals & {
  verdict: IpVerdict;
  reasons: string[];
  usage: Usage;
  model: string;
  provider: Provider;
  trace?: Record<string, unknown>;
};

export type IpOptions = {
  classifyFn?: typeof classify;
  gates?: IpGates;
  trace?: boolean;
};

export async function ipromptPair(
  session: IpSession,
  question: IpQuestion,
  prefixTurns: number,
  opts: IpOptions = {},
): Promise<IpPairResult> {
  const run = opts.classifyFn ?? classify;
  const gates = opts.gates ?? DEFAULT_IP_GATES;
  const res: ClassifyResult = await run(
    { state: ipState(session, question, prefixTurns), questions: iprompterQuestions() },
    opts.trace ? { trace: true } : {},
  );
  const signals = ipSignalsFrom(res.answers);
  const { verdict, reasons } = decideIpVerdict(signals, gates);
  const result: IpPairResult = {
    ...signals,
    verdict,
    reasons,
    usage: res.usage,
    model: res.model,
    provider: res.provider,
  };
  if (opts.trace && res.trace) result.trace = res.trace as unknown as Record<string, unknown>;
  return result;
}

/** Ask the whole checklist about ONE transcript-so-far — the single unit. */
export async function ipromptSession(
  session: IpSession,
  prefixTurns: number,
  opts: IpOptions = {},
): Promise<{ question: IpQuestion; result: IpPairResult }[]> {
  const gates = opts.gates ?? DEFAULT_IP_GATES;
  const out: { question: IpQuestion; result: IpPairResult }[] = [];
  for (const question of session.questions) {
    out.push({ question, result: await ipromptPair(session, question, prefixTurns, { ...opts, gates }) });
  }
  // the NEXT-ASK order is CHECKLIST order, never arrival or model order:
  // the human wrote the list, the code walks it
  return out;
}

export type IpBatchItem = {
  /** "s1/q2" */
  key: string;
  sessionId: string;
  questionId: string;
  /** turns the feed had reached when this pair was asked */
  prefix: number;
  state: string;
  result?: IpPairResult;
  error?: string;
};

export type IpTally = Record<IpVerdict, number> & { errors: number };

/**
 * The per-session tick-off board, decided IN CODE from the rung's rows:
 *  - ticked / probe / park : checklist lines in their code verdict
 *  - askNext : the checklist-ordered probes — what to ask next
 *  - reopened : how many times a box that had TICKED earlier in THIS
 *    walk's ladder history was pushed back open by the feed. The
 *    report only sees one rung; the reopen rides the fold ledger the
 *    page maintains across rungs, which the guard rechecks.
 *  - closed : every checklist line ticked AND none errored — the
 *    meeting can end, in code's words, not hope
 */
export type IpBoard = {
  sessionId: string;
  title: string;
  prefix: number;
  totalTurns: number;
  ticked: string[];
  probe: string[];
  park: string[];
  errored: string[];
  askNext: string[];
  closed: boolean;
};

/** Checklist order preserved — the board folds in HUMAN order. */
export function foldIpBoards(items: IpBatchItem[]): IpBoard[] {
  const bySession = new Map<string, IpBatchItem[]>();
  for (const it of items) {
    const arr = bySession.get(it.sessionId) ?? [];
    arr.push(it);
    bySession.set(it.sessionId, arr);
  }
  const boards: IpBoard[] = [];
  for (const session of IP_SESSIONS) {
    const rows = bySession.get(session.id);
    if (!rows || rows.length === 0) continue;
    const ticked: string[] = [];
    const probe: string[] = [];
    const park: string[] = [];
    const errored: string[] = [];
    for (const q of session.questions) {
      // checklist order, newest prefix wins inside one rung (there is
      // exactly one row per (session, question) — enforced by the
      // store guard's seen-pair wall)
      const row = rows.find((r) => r.questionId === q.id);
      if (!row) continue;
      if (!row.result) {
        errored.push(q.id);
      } else if (row.result.verdict === "tick") ticked.push(q.id);
      else if (row.result.verdict === "probe") probe.push(q.id);
      else park.push(q.id);
    }
    const prefix = Math.max(...rows.map((r) => r.prefix), 0);
    const observedAll = ticked.length + probe.length + park.length + errored.length === session.questions.length;
    boards.push({
      sessionId: session.id,
      title: session.title,
      prefix,
      totalTurns: session.turns.length,
      ticked,
      probe,
      park,
      errored,
      // what to ask next: the probes FIRST, checklist order — a park
      // is an exclusion claim, the transcript said nothing; you do not
      // "ask the transcript", you escalate it elsewhere
      askNext: probe.slice(),
      // closed is the loudest claim on the board: every checklist
      // line ticked, every line OBSERVED, nothing errored. A rung
      // that walked only two of three lines has NOT closed the box.
      closed:
        observedAll &&
        session.questions.length > 0 &&
        ticked.length === session.questions.length &&
        probe.length === 0 &&
        park.length === 0 &&
        errored.length === 0,
    });
  }
  return boards;
}

/* ------------------------------------------------------------------ *
 * The tick-off LEDGER across rungs — the live part, in code.
 * ------------------------------------------------------------------ */

export type IpLedgerEntry = {
  /** "s1/q2" */
  key: string;
  sessionId: string;
  questionId: string;
  /** the verdict the LAST fold assigned */
  verdict: IpVerdict;
  /** the turn count the feed had reached when the verdict last CHANGED */
  atTurn: number;
  /** how many times this box closed and was reopened (tick→non-tick) */
  reopened: number;
  /** how many rungs the ledger has folded for this pair */
  folds: number;
};

export type IpLedger = Record<string, IpLedgerEntry>;

/**
 * Fold one finished rung report into the ledger. THE LAWS:
 *  - a verdict that CHANGES from tick to non-tick is a REOPEN — it is
 *    COUNTED, never smoothed over (agreement-as-correctness family).
 *  - atTurn rides the prefix of the rung that made the change, so the
 *    board answers "the refund deadline was ticked at turn 7, the
 *    budget figure was reopened at turn 9".
 *  - a pair that vanishes from a later rung keeps its last verdict —
 *    silence is not evidence.
 */
export function foldIpLedger(ledger: IpLedger, report: IpBatchReport): IpLedger {
  const out: IpLedger = { ...ledger };
  for (const it of report.items) {
    if (!it.result) continue; // an errored row is excluded-and-counted, never a verdict
    const prev = out[it.key];
    const v = it.result.verdict;
    if (!prev) {
      out[it.key] = {
        key: it.key,
        sessionId: it.sessionId,
        questionId: it.questionId,
        verdict: v,
        atTurn: it.prefix,
        reopened: 0,
        folds: 1,
      };
      continue;
    }
    const reopened = prev.verdict === "tick" && v !== "tick" ? prev.reopened + 1 : prev.reopened;
    const changed = prev.verdict !== v;
    out[it.key] = {
      ...prev,
      verdict: v,
      atTurn: changed ? it.prefix : prev.atTurn,
      reopened,
      folds: prev.folds + 1,
    };
  }
  return out;
}

/** The fold, ranked: reopened first (the record lied once), then probes,
 *  parks, ticks — total order by (rank asc, key asc). */
export function ipLedgerRows(ledger: IpLedger): IpLedgerEntry[] {
  return Object.values(ledger).sort((a, b) => {
    if (a.reopened !== b.reopened) return b.reopened - a.reopened;
    const r = IP_RANK[a.verdict] - IP_RANK[b.verdict];
    if (r !== 0) return -r; // tick first — the closed boxes are the board
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });
}

/* ------------------------------------------------------------------ *
 * Batch runner.
 * ------------------------------------------------------------------ */

export type IpBatchReport = {
  items: IpBatchItem[];
  totals: IpTally & { sessions: number; compared: number; turnsWithWalked: number };
  boards: IpBoard[];
  gates: IpGates;
  /** the rung's prefix in turns (null = All = every turn of every session) */
  rung: number | null;
  model: string;
  provider: Provider;
};

export type RunIpOptions = {
  classifyFn?: typeof classify;
  gates?: IpGates;
  concurrency?: number;
};

export type IpPairInput = {
  key: string;
  sessionId: string;
  questionId: string;
};

/**
 * The shipped prototype corpus: 4 sessions × 3 checklist questions =
 * 12 pairs. The RUNG does double duty and the runner owns both halves
 * of it: it scopes the pairs (5 → 10 → All) AND the transcript
 * prefix — rung 5 composes each walked pair's state from turns 1–5,
 * All walks the full feeds. The state is RECOMPOSED IN CODE from the
 * ids, never accepted from a payload.
 */
export function buildIpCorpus(): IpPairInput[] {
  return ipPairs().map(({ session, question, key }) => ({
    key,
    sessionId: session.id,
    questionId: question.id,
  }));
}

/**
 * Run the checklist over the pairs, honoring the CALLER's explicit
 * limit only — the ladder (5 → 10 → All) is enforced where the limit
 * arrives (the route / the page), same discipline as every lane.
 */
export async function runIprompterBatch(
  items: IpPairInput[],
  opts: RunIpOptions & { limit?: number | null } = {},
): Promise<IpBatchReport> {
  const run = opts.classifyFn ?? classify;
  const gates = opts.gates ?? DEFAULT_IP_GATES;
  // undefined limit = first ladder rung (the route hands the ladder
  // explicitly); null = All. Same semantics as every batch lane.
  const limit = opts.limit === null ? items.length : (opts.limit ?? BATCH_LADDER[0]);
  const scoped = items.slice(0, Math.max(0, Math.min(limit, items.length)));
  // the rung IS the feed length: turns 1..5, turns 1..10, or the whole
  // transcript once the walk covers the corpus
  const rungTurns: number | null =
    opts.limit === null || scoped.length >= items.length ? null : Math.max(0, Math.min(limit, items.length));
  const concurrency = Math.min(Math.max(1, opts.concurrency ?? 3), scoped.length || 1);

  const reports: IpBatchItem[] = new Array(scoped.length);
  let cursor = 0;
  async function worker() {
    while (true) {
      const i = cursor++;
      if (i >= scoped.length) return;
      const it = scoped[i];
      const session = IP_SESSIONS.find((s) => s.id === it.sessionId);
      const question = session?.questions.find((q) => q.id === it.questionId);
      const prefix = session ? ipPrefixTurns(rungTurns, session.turns.length) : 0;
      const item: IpBatchItem = {
        key: it.key,
        sessionId: it.sessionId,
        questionId: it.questionId,
        prefix,
        state: session && question ? ipState(session, question, prefix) : "",
      };
      if (!session || !question) {
        item.error = `iprompter: unknown pair "${it.key}" — ${!session ? "session" : "question"} "${!session ? it.sessionId : it.questionId}" is not in the shipped corpus`;
        reports[i] = item;
        continue;
      }
      try {
        const res: ClassifyResult = await run(
          { state: item.state, questions: iprompterQuestions() },
          {},
        );
        const signals = ipSignalsFrom(res.answers);
        const { verdict, reasons } = decideIpVerdict(signals, gates);
        item.result = { ...signals, verdict, reasons, usage: res.usage, model: res.model, provider: res.provider };
      } catch (err) {
        item.error = err instanceof Error ? err.message : "iprompter pair failed";
      }
      reports[i] = item;
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const items2 = reports.filter((x) => !!x);
  const tally: IpBatchReport["totals"] = {
    park: 0,
    probe: 0,
    tick: 0,
    errors: 0,
    sessions: new Set(items2.map((x) => x.sessionId)).size,
    compared: items2.filter((x) => !!x.result).length,
    turnsWithWalked: Math.max(0, ...items2.map((x) => x.prefix)),
  };
  for (const it of items2) {
    if (it.error) tally.errors += 1;
    else tally[it.result!.verdict] += 1;
  }
  return {
    items: items2,
    totals: tally,
    boards: foldIpBoards(items2),
    gates,
    rung: rungTurns,
    model: items2.find((x) => x.result)?.result?.model ?? "",
    provider: items2.find((x) => x.result)?.result?.provider ?? "gateway",
  };
}

/* ------------------------------------------------------------------ *
 * The store guard — the persisted report never trusts a payload.
 * ------------------------------------------------------------------ */

export const IP_RUN_LANE = "iprompter";

function isIpSignals(v: unknown): v is IpSignals {
  const s = v as IpSignals;
  return (
    !!s &&
    typeof s.score === "number" &&
    Number.isFinite(s.score) &&
    s.score >= 0 &&
    s.score < ANSWERED_LEVELS.length &&
    typeof s.contradicted === "number" &&
    Number.isFinite(s.contradicted) &&
    s.contradicted >= 0 &&
    s.contradicted <= 1 &&
    typeof s.confidence === "number" &&
    Number.isFinite(s.confidence) &&
    s.confidence >= 0 &&
    s.confidence <= 1
  );
}

export function isIpPairResult(v: unknown): v is IpPairResult {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const r = v as IpPairResult;
  if (!IP_VERDICTS.includes(r.verdict)) return false;
  if (!isIpSignals(r)) return false;
  if (!Array.isArray(r.reasons) || r.reasons.length < 2 || !r.reasons.every((x) => typeof x === "string")) return false;
  const u = r.usage;
  if (!u || typeof u.input_tokens !== "number" || typeof u.output_tokens !== "number" || u.input_tokens < 0 || u.output_tokens < 0) return false;
  if (typeof r.model !== "string" || !["jev", "gateway"].includes(r.provider)) return false;
  return true;
}

function isIpBoard(v: unknown, session: IpSession): v is IpBoard {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const b = v as IpBoard;
  if (b.sessionId !== session.id) return false;
  for (const list of [b.ticked, b.probe, b.park, b.askNext]) {
    if (!Array.isArray(list) || list.some((x) => typeof x !== "string")) return false;
  }
  if (!Array.isArray(b.errored) || b.errored.some((x) => typeof x !== "string")) return false;
  if (typeof b.prefix !== "number" || b.prefix < 0 || b.prefix > session.turns.length) return false;
  if (typeof b.closed !== "boolean") return false;
  // a closed board may not hold ANY non-tick; an ask-next may only
  // hold probes; a line may appear on exactly one list
  const seen = new Set<string>();
  for (const list of [b.ticked, b.probe, b.park, b.errored]) {
    for (const id of list) {
      if (seen.has(id)) return false; // same question on two lists = a liar
      seen.add(id);
    }
  }
  if (b.closed && (b.probe.length > 0 || b.park.length > 0 || b.errored.length > 0)) return false;
  if (b.closed && b.ticked.length !== session.questions.length) return false;
  if (!b.askNext.every((id) => b.probe.includes(id))) return false;
  return true;
}

export function isIpBatchReport(payload: unknown): payload is IpBatchReport {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const p = payload as IpBatchReport;
  if (!Array.isArray(p.items) || p.items.length === 0) return false;
  const gates = p.gates as IpGates | undefined;
  if (
    !gates ||
    typeof gates.tickAt !== "number" ||
    typeof gates.parkAt !== "number" ||
    typeof gates.contradictFloor !== "number" ||
    typeof gates.lowConfBump !== "number" ||
    gates.contradictFloor < 0 || gates.contradictFloor > 1 ||
    gates.lowConfBump < 0 || gates.lowConfBump > 1 ||
    gates.parkAt >= gates.tickAt
  ) {
    return false;
  }
  if (!(p.rung === null || typeof p.rung === "number")) return false;
  if (typeof p.model !== "string" || !["jev", "gateway"].includes(p.provider as string)) return false;

  // EVERY number is recomputed from the rows — a liar cannot reload.
  const sessionIds = new Set(IP_SESSIONS.map((s) => s.id));
  let park = 0;
  let probe = 0;
  let tick = 0;
  let errors = 0;
  const seenPair = new Set<string>();
  for (const raw of p.items as unknown[]) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
    const it = raw as IpBatchItem;
    if (typeof it.key !== "string" || typeof it.state !== "string" || it.state.length === 0) return false;
    if (!sessionIds.has(it.sessionId)) return false;
    if (it.key !== `${it.sessionId}/${it.questionId}`) return false;
    if (seenPair.has(it.key)) return false; // same pair twice = a padded tally
    seenPair.add(it.key);
    const session = IP_SESSIONS.find((s) => s.id === it.sessionId)!;
    if (!session.questions.some((q) => q.id === it.questionId)) return false;
    if (typeof it.prefix !== "number" || !Number.isFinite(it.prefix) || it.prefix < 0 || it.prefix > session.turns.length) return false;
    // the state on disk must be EXACTLY the state the code would
    // compose today — a row cannot claim a transcript it never saw
    const q = session.questions.find((x) => x.id === it.questionId)!;
    if (it.state !== ipState(session, q, it.prefix)) return false;
    if (typeof it.error === "string") {
      errors += 1;
      if (it.result !== undefined) return false; // a row may not carry both
      continue;
    }
    if (!isIpPairResult(it.result)) return false;
    const r = it.result;
    // the ladder REPLAYED on the row's own signals — the verdict the
    // disk carries must be the verdict the code would call now
    const replay = decideIpVerdict({ score: r.score, contradicted: r.contradicted, confidence: r.confidence }, gates);
    if (replay.verdict !== r.verdict) return false;
    if (r.verdict === "park") park += 1;
    else if (r.verdict === "probe") probe += 1;
    else tick += 1;
  }
  const t = p.totals as IpBatchReport["totals"] | undefined;
  if (!t) return false;
  if (t.park !== park || t.probe !== probe || t.tick !== tick || t.errors !== errors) return false;
  if (park + probe + tick + errors !== p.items.length) return false;
  if (t.sessions !== new Set(p.items.map((x) => x.sessionId)).size) return false;
  if (t.compared !== park + probe + tick) return false;
  if (t.turnsWithWalked !== Math.max(0, ...p.items.map((x) => x.prefix))) return false;
  // the boards are RECOMPUTED, not accepted
  const boards = foldIpBoards(p.items);
  if (!Array.isArray(p.boards) || p.boards.length !== boards.length) return false;
  for (let i = 0; i < boards.length; i++) {
    const a = p.boards[i];
    const b = boards[i];
    const session = IP_SESSIONS.find((s) => s.id === b.sessionId);
    if (!session || !isIpBoard(a, session)) return false;
    if (a.sessionId !== b.sessionId || a.prefix !== b.prefix || a.closed !== b.closed) return false;
    if (a.ticked.join(",") !== b.ticked.join(",")) return false;
    if (a.probe.join(",") !== b.probe.join(",")) return false;
    if (a.park.join(",") !== b.park.join(",")) return false;
    if (a.errored.join(",") !== b.errored.join(",")) return false;
    if (a.askNext.join(",") !== b.askNext.join(",")) return false;
  }
  return true;
}

/** Recomputed FROM THE ROWS — errors ≤ compared is structural. */
export function ipRunSummary(payload: unknown): { compared: number; errors: number } {
  const p = payload as IpBatchReport;
  let errors = 0;
  for (const it of p.items) if (typeof it.error === "string") errors += 1;
  return { compared: p.items.length, errors };
}

/* ------------------------------------------------------------------ *
 * D8 export — one row per pair, stable column order.
 * ------------------------------------------------------------------ */

export function ipExportRows(report: IpBatchReport): Record<string, string | number | boolean | null>[] {
  const cols = (extra: Partial<Record<string, string | number | boolean | null>> = {}) => ({
    pair: "",
    session: "",
    question: "",
    turns_seen: "",
    answered: "",
    contradicted: "",
    confidence: "",
    verdict: "",
    in_tokens: "",
    out_tokens: "",
    error: "",
    ...extra,
  });
  return report.items.map((it) => {
    if (it.error) return cols({ pair: it.key, session: it.sessionId, question: it.questionId, turns_seen: it.prefix, error: it.error });
    const r = it.result!;
    return cols({
      pair: it.key,
      session: it.sessionId,
      question: it.questionId,
      turns_seen: it.prefix,
      answered: r.score.toFixed(2),
      contradicted: r.contradicted.toFixed(2),
      confidence: r.confidence.toFixed(2),
      verdict: r.verdict,
      in_tokens: r.usage.input_tokens,
      out_tokens: r.usage.output_tokens,
      error: "",
    });
  });
}

/** The boards, exported alongside the pairs — one row per session. */
export function ipBoardExportRows(report: IpBatchReport): Record<string, string | number | boolean | null>[] {
  const cols = (extra: Partial<Record<string, string | number | boolean | null>> = {}) => ({
    session: "",
    title: "",
    prefix: "",
    total_turns: "",
    ticked: "",
    probe: "",
    park: "",
    errored: "",
    ask_next: "",
    closed: "",
    ...extra,
  });
  return report.boards.map((b) =>
    cols({
      session: b.sessionId,
      title: b.title,
      prefix: b.prefix,
      total_turns: b.totalTurns,
      ticked: b.ticked.join(" "),
      probe: b.probe.join(" "),
      park: b.park.join(" "),
      errored: b.errored.join(" "),
      ask_next: b.askNext.join(" | "),
      closed: b.closed,
    }),
  );
}

/** The cross-rung tick-off ledger, exported — one row per pair folded. */
export function ipLedgerExportRows(ledger: IpLedger): Record<string, string | number | boolean | null>[] {
  const cols = (extra: Partial<Record<string, string | number | boolean | null>> = {}) => ({
    pair: "",
    verdict: "",
    at_turn: "",
    reopened: "",
    folds: "",
    ...extra,
  });
  return ipLedgerRows(ledger).map((e) =>
    cols({
      pair: e.key,
      verdict: e.verdict,
      at_turn: e.atTurn,
      reopened: e.reopened,
      folds: e.folds,
    }),
  );
}
