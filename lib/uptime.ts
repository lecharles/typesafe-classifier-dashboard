/**
 * C-1228 (12-28 row): UPTIME + DEPLOY CHECK, ALL THREE LANES.
 *
 * The year-end calendar asks, on the second-to-last working day of the
 * year: are the lanes actually UP, is what's deployed what's committed,
 * and has GitHub actually SEEN every day it claims? Until today that
 * question was answered from memory at the start of each run — three
 * curls typed into a terminal and trusted in prose. This row makes the
 * audit a lane: RAW EVIDENCE (script-collected probes + checks + git's
 * own calendar) goes in, verdicts are decided IN CODE, and the receipt
 * guard recomputes every claim from its own bytes.
 *
 * The laws, applied:
 *  - VERDICTS IN CODE: evaluateProbe decides up/degraded/down from
 *    status + latency against pinned constants; nothing downstream
 *    re-decides, everything recomputes.
 *  - THE NEVER-TRUSTS-A-PAYLOAD GUARD: isUptimeReport recomputes the
 *    per-probe verdicts, the per-lane worst-of fold, every total, and
 *    the lit/dark partition from the report's own parts. A report whose
 *    counters disagree with its own probes cannot be built, cannot
 *    reload, and cannot be cited by the doc.
 *  - RECEIPTS BEFORE PROSE: scripts/uptime.mjs collects raw probes and
 *    writes the receipt; THIS code is the only decider; docs/OPS-UPTIME-1228.md
 *    quotes numbers that the suite re-reads from the receipt bytes.
 *  - CANONICAL CLOCKS (the 12-19 bug-bash lesson): collectedAt must be
 *    canonical UTC ISO; a smuggled offset clock fails the guard.
 *  - DARK DAYS ARE NAMED, NOT RELIT: the visibility audit derives the
 *    lit/dark partition from what the REMOTE's log says (origin/main),
 *    never from the local calendar — a local-only commit is invisible,
 *    which is the whole point of Carlos' rule.
 */

/* ------------------------------------------------------------------ *
 * Registry + pinned constants (the suite pins these as contract).
 * ------------------------------------------------------------------ */

/** The three commit-train lanes of docs/ROADMAP-YEAR-END.md. */
export const UPTIME_LANES = ["C", "T", "S"] as const;
export type UptimeLane = (typeof UPTIME_LANES)[number];

/** A root that answers slower than this is DEGRADED, not up-in-spirit. */
export const LATENCY_BUDGET_MS = 4000;

/** The only status a health probe may answer with to count as UP. */
export const EXPECTED_STATUS = 200;

/** Worst-of fold order for a lane over its probes. */
const VERDICT_RANK: Record<ProbeVerdict, number> = { down: 0, degraded: 1, up: 2 };

/* ------------------------------------------------------------------ *
 * Raw evidence shapes (what scripts/uptime.mjs writes).
 * ------------------------------------------------------------------ */

export type LaneProbe = {
  lane: UptimeLane;
  /** human label, unique across the whole report ("C home", "T root") */
  label: string;
  target: string;
  /** HTTP status as answered; null = no answer at all (refused/timeout) */
  status: number | null;
  /** wall-clock ms of the request; null = an answer came without timing */
  latencyMs: number | null;
};

export type OpsCheckVerdict = "pass" | "warn" | "fail";
export type OpsCheck = {
  name: string;
  verdict: OpsCheckVerdict;
  detail: string;
};

export type UptimeReceipt = {
  id: string;
  collectedAt: string;
  /** calendar window audited, MM-DD inclusive (the visibility audit) */
  window: { from: string; to: string };
  probes: LaneProbe[];
  checks: OpsCheck[];
  /** every date (YYYY-MM-DD, PT) the REMOTE's log shows, from git */
  commitDates: string[];
};

/* ------------------------------------------------------------------ *
 * Report shapes (decided in code).
 * ------------------------------------------------------------------ */

export type ProbeVerdict = "up" | "degraded" | "down";

export type ProbeOutcome = LaneProbe & { verdict: ProbeVerdict; reason: string };

export type LaneResult = {
  lane: UptimeLane;
  verdict: ProbeVerdict;
  probes: ProbeOutcome[];
};

export type UptimeTotals = {
  probes: number;
  up: number;
  degraded: number;
  down: number;
  checks: number;
  pass: number;
  warn: number;
  fail: number;
  lanes: number;
  laneUp: number;
  laneDegraded: number;
  laneDown: number;
};

export type UptimeReport = {
  id: string;
  collectedAt: string;
  window: { from: string; to: string };
  lanes: LaneResult[];
  checks: OpsCheck[];
  visibleDays: { lit: string[]; dark: string[] };
  totals: UptimeTotals;
};

/* ------------------------------------------------------------------ *
 * Decide in code.
 * ------------------------------------------------------------------ */

/**
 * One probe → one verdict + a one-line reason. Rule order:
 * no answer is DOWN (an unanswered ping is never "probably fine");
 * an off-expectation status is DOWN; a missing timing on a good
 * status is DEGRADED (it answered, but blind — we refuse to claim a
 * latency we did not see); over-budget is DEGRADED; else UP.
 */
export function evaluateProbe(p: LaneProbe): { verdict: ProbeVerdict; reason: string } {
  if (p.status === null) return { verdict: "down", reason: "no answer (timeout/refused)" };
  if (!Number.isInteger(p.status) || p.status !== EXPECTED_STATUS) {
    return { verdict: "down", reason: `HTTP ${p.status}, expected ${EXPECTED_STATUS}` };
  }
  if (p.latencyMs === null) return { verdict: "degraded", reason: "answered without timing" };
  if (!Number.isFinite(p.latencyMs) || p.latencyMs < 0) {
    return { verdict: "degraded", reason: "answered with an unmeasurable latency" };
  }
  if (p.latencyMs > LATENCY_BUDGET_MS) {
    return { verdict: "degraded", reason: `slow: ${p.latencyMs}ms > ${LATENCY_BUDGET_MS}ms` };
  }
  return { verdict: "up", reason: `HTTP 200 in ${p.latencyMs}ms` };
}

/** worst-of fold: one dead route can never average away a lane's verdict. */
export function foldLaneVerdict(outcomes: ProbeOutcome[]): ProbeVerdict {
  if (outcomes.length === 0) return "down";
  return outcomes.reduce(
    (worst, o) => (VERDICT_RANK[o.verdict] < VERDICT_RANK[worst] ? o.verdict : worst),
    "up" as ProbeVerdict,
  );
}

/** Every MM-DD in [from..to], UTC-calendar iteration (no Date-local drift). */
export function windowDays(from: string, to: string): string[] {
  const out: string[] = [];
  if (!/^\d{2}-\d{2}$/.test(from) || !/^\d{2}-\d{2}$/.test(to)) return out;
  const [fm, fd] = from.split("-").map(Number);
  const [tm, td] = to.split("-").map(Number);
  if (fm < 1 || fm > 12 || tm < 1 || tm > 12) return out;
  for (let d = new Date(Date.UTC(2026, fm - 1, fd)); d <= new Date(Date.UTC(2026, tm - 1, td));
    d = new Date(d.getTime() + 86_400_000)) {
    out.push(d.toISOString().slice(5, 10));
  }
  return out;
}

/**
 * The visibility audit, derived: lit = the remote's log has that day;
 * dark = it does not. A dark day is NAMED here — it is never relit,
 * and no doc may claim a ship/land/push/visible on one (the C-1220
 * verb-window ban, run over the doc by the suite).
 */
export function deriveVisibleDays(
  window: { from: string; to: string },
  commitDates: string[],
): { lit: string[]; dark: string[] } {
  const seen = new Set(commitDates.map((d) => d.slice(5)));
  const lit: string[] = [];
  const dark: string[] = [];
  for (const day of windowDays(window.from, window.to)) {
    (seen.has(day) ? lit : dark).push(day);
  }
  return { lit, dark };
}

/** Recompute every verdict, fold, total, and day partition from raw parts. */
export function buildUptimeReport(r: UptimeReceipt): UptimeReport {
  const lanes: LaneResult[] = [];
  for (const lane of UPTIME_LANES) {
    const probes = r.probes.filter((p) => p.lane === lane);
    if (probes.length === 0) continue;
    const outcomes: ProbeOutcome[] = probes.map((p) => ({ ...p, ...evaluateProbe(p) }));
    lanes.push({ lane, verdict: foldLaneVerdict(outcomes), probes: outcomes });
  }
  const checks = r.checks.map((c) => ({ ...c }));
  const totals: UptimeTotals = {
    probes: 0,
    up: 0,
    degraded: 0,
    down: 0,
    checks: checks.length,
    pass: 0,
    warn: 0,
    fail: 0,
    lanes: lanes.length,
    laneUp: 0,
    laneDegraded: 0,
    laneDown: 0,
  };
  for (const l of lanes) {
    totals.probes += l.probes.length;
    for (const o of l.probes) totals[o.verdict] += 1;
    totals[l.verdict === "up" ? "laneUp" : l.verdict === "degraded" ? "laneDegraded" : "laneDown"] += 1;
  }
  for (const c of checks) totals[c.verdict] += 1;
  return {
    id: r.id,
    collectedAt: r.collectedAt,
    window: { ...r.window },
    lanes,
    checks,
    visibleDays: deriveVisibleDays(r.window, r.commitDates),
    totals,
  };
}

/* ------------------------------------------------------------------ *
 * The store-wall guard.
 * ------------------------------------------------------------------ */

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isProbe = (v: unknown): v is LaneProbe => {
  if (!isObj(v)) return false;
  const p = v as Partial<LaneProbe>;
  return (
    typeof p.lane === "string" &&
    (UPTIME_LANES as readonly string[]).includes(p.lane) &&
    typeof p.label === "string" &&
    typeof p.target === "string" &&
    (p.status === null || (typeof p.status === "number" && Number.isInteger(p.status))) &&
    (p.latencyMs === null || (typeof p.latencyMs === "number" && Number.isFinite(p.latencyMs)))
  );
};

const isCheck = (v: unknown): v is OpsCheck =>
  isObj(v) &&
  typeof (v as Partial<OpsCheck>).name === "string" &&
  ["pass", "warn", "fail"].includes(String((v as Partial<OpsCheck>).verdict)) &&
  typeof (v as Partial<OpsCheck>).detail === "string";

/**
 * The guard trusts NOTHING it is handed: every per-probe verdict is
 * re-decided by evaluateProbe, every lane verdict re-folded, every
 * total recounted, the day partition re-derived, and the clock
 * canonicalized. A report that disagrees with its own bytes cannot
 * pass — same discipline as every lane's store guard.
 */
export function isUptimeReport(v: unknown): v is UptimeReport {
  if (!isObj(v)) return false;
  const r = v as unknown as UptimeReport;
  if (!/^uptime-\d{4}-\d{2}-\d{2}$/.test(r.id)) return false;
  if (r.id !== `uptime-${r.collectedAt.slice(0, 10)}`) return false;
  // canonical UTC clock only (the 12-19 lesson: offsets are fictions waiting to happen)
  if (r.collectedAt !== new Date(Date.parse(r.collectedAt)).toISOString()) return false;
  if (!isObj(r.window) || !/^\d{2}-\d{2}$/.test(r.window.from) || !/^\d{2}-\d{2}$/.test(r.window.to))
    return false;
  if (r.window.from > r.window.to) return false;

  // probes: unique labels, registered lanes, verdicts that RE-decide
  const labels = new Set<string>();
  const laneNames = new Set<string>();
  let probes = 0;
  const counts = { up: 0, degraded: 0, down: 0 };
  for (const lane of r.lanes) {
    if (!isObj(lane)) return false;
    if (!(UPTIME_LANES as readonly string[]).includes(lane.lane)) return false;
    if (laneNames.has(lane.lane)) return false; // a lane cannot appear twice
    laneNames.add(lane.lane);
    if (!Array.isArray(lane.probes) || lane.probes.length === 0) return false;
    const outcomes: ProbeOutcome[] = [];
    for (const p of lane.probes) {
      if (!isProbe(p) || p.lane !== lane.lane) return false;
      if (labels.has(p.label)) return false;
      labels.add(p.label);
      const d = evaluateProbe(p);
      if (p.verdict !== d.verdict || p.reason !== d.reason) return false;
      outcomes.push(p);
      probes += 1;
      counts[d.verdict] += 1;
    }
    if (lane.verdict !== foldLaneVerdict(outcomes)) return false;
  }
  // lane order rides the registry order (C, T, S) — a shuffled report
  // reads differently and is refused like every other ordering fiction.
  let lastIdx = -1;
  for (const lane of r.lanes) {
    const idx = (UPTIME_LANES as readonly string[]).indexOf(lane.lane);
    if (idx <= lastIdx) return false;
    lastIdx = idx;
  }

  // checks: unique names, counted
  const checkNames = new Set<string>();
  const checkTotals = { pass: 0, warn: 0, fail: 0 };
  for (const c of r.checks) {
    if (!isCheck(c)) return false;
    if (checkNames.has(c.name)) return false;
    checkNames.add(c.name);
    checkTotals[c.verdict] += 1;
  }

  // the day partition: disjoint, sorted, exactly the window
  const days = windowDays(r.window.from, r.window.to);
  if (days.length === 0) return false;
  const lit = r.visibleDays?.lit;
  const dark = r.visibleDays?.dark;
  if (!Array.isArray(lit) || !Array.isArray(dark)) return false;
  const merged = [...lit, ...dark].sort();
  if (merged.length !== days.length) return false;
  for (let i = 0; i < days.length; i++) if (merged[i] !== days[i]) return false;
  if (new Set(merged).size !== merged.length) return false;
  if (lit.some((d, i) => i > 0 && d < lit[i - 1]) || dark.some((d, i) => i > 0 && d < dark[i - 1]))
    return false;

  // totals: recounted from the parts above, never accepted
  const t = r.totals;
  if (!isObj(t)) return false;
  const laneFold = { laneUp: 0, laneDegraded: 0, laneDown: 0 };
  for (const lane of r.lanes) {
    laneFold[lane.verdict === "up" ? "laneUp" : lane.verdict === "degraded" ? "laneDegraded" : "laneDown"] += 1;
  }
  return (
    t.probes === probes &&
    t.up === counts.up &&
    t.degraded === counts.degraded &&
    t.down === counts.down &&
    t.checks === checkNames.size &&
    t.pass === checkTotals.pass &&
    t.warn === checkTotals.warn &&
    t.fail === checkTotals.fail &&
    t.lanes === laneNames.size &&
    t.laneUp === laneFold.laneUp &&
    t.laneDegraded === laneFold.laneDegraded &&
    t.laneDown === laneFold.laneDown
  );
}

/**
 * Cross-check for callers that HAVE git's dates (the suite, the script):
 * the partition must agree with the remote's log day-for-day. The pure
 * guard cannot read git; this keeps the guard honest where git IS read.
 */
export function visibleDaysMatchLog(
  r: UptimeReport,
  commitDates: string[],
): boolean {
  const seen = new Set(commitDates.map((d) => d.slice(5)));
  return (
    r.visibleDays.lit.every((d) => seen.has(d)) &&
    r.visibleDays.dark.every((d) => !seen.has(d))
  );
}
