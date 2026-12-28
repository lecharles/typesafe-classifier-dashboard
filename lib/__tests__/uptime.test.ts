import { describe, it, expect } from "vitest";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { execSync } from "node:child_process";
import {
  UPTIME_LANES,
  LATENCY_BUDGET_MS,
  EXPECTED_STATUS,
  evaluateProbe,
  foldLaneVerdict,
  windowDays,
  deriveVisibleDays,
  buildUptimeReport,
  isUptimeReport,
  visibleDaysMatchLog,
  type LaneProbe,
  type UptimeReceipt,
  type ProbeOutcome,
} from "@/lib/uptime";

/* ------------------------------------------------------------------ *
 * C-1228 (12-28 row) — UPTIME + DEPLOY CHECK, ALL THREE LANES.
 *
 * The audit row's own teeth: verdicts decided IN CODE (evaluateProbe /
 * foldLaneVerdict), the store-wall guard recomputing every count from
 * its own bytes (isUptimeReport), and — receipts-before-prose turned
 * on the auditor — the LIVE receipt re-read so every digit the doc
 * prints is the receipt's digit, every dark day re-derived from
 * git's remote log, and the C-1220 verb-window ban run over the page.
 * ------------------------------------------------------------------ */

const RECEIPT = "docs/OPS/receipts/uptime-2026-12-28.json";
const DOC = "docs/OPS-UPTIME-1228.md";
const SCRIPT = "scripts/uptime.mjs";

const probe = (over: Partial<LaneProbe> = {}): LaneProbe => ({
  lane: "C",
  label: "x",
  target: "http://127.0.0.1:8094/",
  status: 200,
  latencyMs: 42,
  ...over,
});

/* ------------------------------------------------------------------ */

describe("evaluateProbe — the verdict ladder, decided in code", () => {
  it("an in-budget 200 is UP", () => {
    expect(evaluateProbe(probe())).toEqual({ verdict: "up", reason: "HTTP 200 in 42ms" });
  });

  it("the budget boundary is inclusive: exactly LATENCY_BUDGET_MS is still UP", () => {
    expect(evaluateProbe(probe({ latencyMs: LATENCY_BUDGET_MS })).verdict).toBe("up");
  });

  it("one ms over budget is DEGRADED — slow is named, never rounded away", () => {
    expect(evaluateProbe(probe({ latencyMs: LATENCY_BUDGET_MS + 1 })).verdict).toBe("degraded");
  });

  it("no answer is DOWN (a timeout is never 'probably fine')", () => {
    expect(evaluateProbe(probe({ status: null, latencyMs: null })).verdict).toBe("down");
  });

  it("every off-expectation status is DOWN: 402, 500, and a 301 redirect alike", () => {
    for (const s of [301, 402, 404, 500, 503]) {
      expect(evaluateProbe(probe({ status: s })).verdict, `HTTP ${s}`).toBe("down");
    }
  });

  it("a 200 without timing is DEGRADED: it answered blind — no claimed latency it never showed", () => {
    expect(evaluateProbe(probe({ latencyMs: null })).verdict).toBe("degraded");
  });

  it("a negative or non-finite latency cannot buy an UP", () => {
    expect(evaluateProbe(probe({ latencyMs: -5 })).verdict).toBe("degraded");
    expect(evaluateProbe(probe({ latencyMs: Number.NaN })).verdict).toBe("degraded");
  });

  it("the pinned contract: budget 4000ms, expected status 200, three lanes C/T/S", () => {
    expect(LATENCY_BUDGET_MS).toBe(4000);
    expect(EXPECTED_STATUS).toBe(200);
    expect([...UPTIME_LANES]).toEqual(["C", "T", "S"]);
  });
});

describe("foldLaneVerdict — worst-of, so one dead route never averages away", () => {
  const out = (v: ProbeOutcome["verdict"]): ProbeOutcome => ({
    ...probe(),
    verdict: v,
    reason: v,
  });

  it("empty probes fold DOWN, not 'nothing to report'", () => {
    expect(foldLaneVerdict([])).toBe("down");
  });

  it("down beats degraded beats up, in any input order", () => {
    expect(foldLaneVerdict([out("up"), out("degraded"), out("down")])).toBe("down");
    expect(foldLaneVerdict([out("down"), out("up")])).toBe("down");
    expect(foldLaneVerdict([out("up"), out("degraded")])).toBe("degraded");
    expect(foldLaneVerdict([out("degraded"), out("up")])).toBe("degraded");
    expect(foldLaneVerdict([out("up"), out("up")])).toBe("up");
  });
});

describe("windowDays / deriveVisibleDays — the calendar is derived", () => {
  it("12-01→12-27 is exactly 27 MM-DD days, ascending", () => {
    const d = windowDays("12-01", "12-27");
    expect(d.length).toBe(27);
    expect(d[0]).toBe("12-01");
    expect(d[26]).toBe("12-27");
  });

  it("malformed windows yield no days, and from>to yields none", () => {
    expect(windowDays("13-01", "13-02")).toEqual([]);
    expect(windowDays("12-27", "12-01")).toEqual([]);
    expect(windowDays("nope", "12-27")).toEqual([]);
  });

  it("lit + dark partition the window exactly, from the log's dates", () => {
    const v = deriveVisibleDays({ from: "12-01", to: "12-03" }, ["2026-12-01", "2026-12-03"]);
    expect(v).toEqual({ lit: ["12-01", "12-03"], dark: ["12-02"] });
  });

  it("a day the log shows but the window excludes never appears", () => {
    const v = deriveVisibleDays({ from: "12-01", to: "12-01" }, ["2026-11-30", "2026-12-01"]);
    expect(v.lit).toEqual(["12-01"]);
    expect(v.dark).toEqual([]);
  });
});

/* ------------------------------------------------------------------ *
 * The store-wall guard: a report that disagrees with its own bytes
 * cannot pass. Each liar flavor is refused BY NAME.
 * ------------------------------------------------------------------ */

describe("isUptimeReport — never trust a payload, not even your own receipt", () => {
  const honestReceipt = (): UptimeReceipt => ({
    id: "uptime-2026-12-28",
    collectedAt: "2026-12-28T13:35:24.516Z",
    window: { from: "12-01", to: "12-27" },
    probes: [
      { lane: "C", label: "C home", target: "http://127.0.0.1:8094/", status: 200, latencyMs: 63 },
      { lane: "T", label: "T root", target: "http://127.0.0.1:8090/", status: 200, latencyMs: 4 },
      { lane: "S", label: "S root", target: "http://127.0.0.1:8091/", status: 503, latencyMs: 9 },
    ],
    checks: [
      { name: "head-on-remote", verdict: "pass", detail: "equal shas" },
      { name: "gateway-budget", verdict: "warn", detail: "402" },
    ],
    commitDates: ["2026-12-01", "2026-12-02"],
  });

  it("accepts a report built by buildUptimeReport itself (round trip)", () => {
    const r = buildUptimeReport(honestReceipt());
    expect(isUptimeReport(r)).toBe(true);
    expect(r.totals).toEqual({
      probes: 3, up: 2, degraded: 0, down: 1,
      checks: 2, pass: 1, warn: 1, fail: 0,
      lanes: 3, laneUp: 2, laneDegraded: 0, laneDown: 1,
    });
    expect(r.lanes.map((l) => l.lane)).toEqual(["C", "T", "S"]);
    expect(r.lanes.find((l) => l.lane === "S")!.verdict).toBe("down");
  });

  it("a relit day in the partition is refused (lit+dark must be exactly the window)", () => {
    const r = buildUptimeReport(honestReceipt());
    r.visibleDays.lit = [...r.visibleDays.lit, "12-05"];
    expect(isUptimeReport(r)).toBe(false);
  });

  it("a day counted twice in lit is refused (the partition must be a true set)", () => {
    const r = buildUptimeReport(honestReceipt());
    // 12-01 is genuinely lit here; relisting it makes lit+dark overlap —
    // either the merged census is the wrong length OR a day is both,
    // and the guard must refuse the report like every other fiction.
    r.visibleDays.lit = [...r.visibleDays.lit, "12-01"];
    const merged = [...r.visibleDays.lit, ...r.visibleDays.dark];
    expect(new Set(merged).size).toBeLessThan(merged.length);
    expect(isUptimeReport(r)).toBe(false);
  });

  it("a flipped probe verdict (a down called up) is re-decided and refused", () => {
    const r = buildUptimeReport(honestReceipt());
    const s = r.lanes.find((l) => l.lane === "S")!;
    s.verdict = "up";
    expect(isUptimeReport(r)).toBe(false);
  });

  it("a re-written reason string is refused — the reason is code's, not the writer's", () => {
    const r = buildUptimeReport(honestReceipt());
    r.lanes[0].probes[0].reason = "looked fine to me";
    expect(isUptimeReport(r)).toBe(false);
  });

  it("tampered totals are recounted and refused", () => {
    for (const key of ["probes", "up", "down", "checks", "lanes", "laneUp"] as const) {
      const r = buildUptimeReport(honestReceipt());
      (r.totals as any)[key] = (r.totals as any)[key] + 1;
      expect(isUptimeReport(r), `totals.${key} tamper`).toBe(false);
    }
  });

  it("an unknown lane name is refused at the wall", () => {
    const r = buildUptimeReport(honestReceipt());
    (r.lanes[0] as any).lane = "X";
    expect(isUptimeReport(r)).toBe(false);
  });

  it("a lane appearing twice cannot double-light a green", () => {
    const r = buildUptimeReport(honestReceipt());
    r.lanes = [r.lanes[0], { ...r.lanes[0] }];
    expect(isUptimeReport(r)).toBe(false);
  });

  it("lanes shuffled out of registry order are refused (order is a fact)", () => {
    const r = buildUptimeReport(honestReceipt());
    r.lanes = [r.lanes[2], r.lanes[1], r.lanes[0]];
    expect(isUptimeReport(r)).toBe(false);
  });

  it("a smuggled offset clock fails the canonical-clock rule (the 12-19 lesson)", () => {
    const r = buildUptimeReport(honestReceipt());
    // same instant, non-canonical text — Date.parse round-trips to Z form
    (r as any).collectedAt = "2026-12-28T18:35:24.516+05:00";
    expect(isUptimeReport(r)).toBe(false);
  });

  it("an id that disagrees with its own collectedAt date is refused", () => {
    const r = buildUptimeReport(honestReceipt());
    r.id = "uptime-2026-12-29";
    expect(isUptimeReport(r)).toBe(false);
  });

  it("a duplicate probe label across lanes is refused (each answer names itself once)", () => {
    const r = buildUptimeReport(honestReceipt());
    r.lanes[1].probes[0].label = "C home";
    expect(isUptimeReport(r)).toBe(false);
  });

  it("a check verdict off the pass/warn/fail enum is refused", () => {
    const r = buildUptimeReport(honestReceipt());
    (r.checks[0] as any).verdict = "vibes";
    expect(isUptimeReport(r)).toBe(false);
  });

  it("visibleDaysMatchLog: agrees with the shipped date list, disagrees with a relit one", () => {
    const r = buildUptimeReport(honestReceipt());
    expect(visibleDaysMatchLog(r, ["2026-12-01", "2026-12-02"])).toBe(true);
    expect(visibleDaysMatchLog(r, ["2026-12-01", "2026-12-02", "2026-12-03"])).toBe(false);
  });
});

/* ------------------------------------------------------------------ *
 * THE LIVE RECEIPT — the audit's audit. Every number below is re-read
 * from the receipt bytes collected by scripts/uptime.mjs on 12-28.
 * ------------------------------------------------------------------ */

describe("the 12-28 receipt — all three lanes, probed not remembered", () => {
  const raw = readFileSync(RECEIPT, "utf8");
  const receipt = JSON.parse(raw) as UptimeReceipt;
  const report = buildUptimeReport(receipt);

  it("the receipt passes its own guard, fresh from disk", () => {
    expect(existsSync(RECEIPT)).toBe(true);
    expect(isUptimeReport(report)).toBe(true);
  });

  it("six probes, three lanes, every one answered 200 in budget", () => {
    expect(report.totals.probes).toBe(6);
    expect(report.totals.lanes).toBe(3);
    expect(report.totals.up).toBe(6);
    expect(report.totals.degraded).toBe(0);
    expect(report.totals.down).toBe(0);
    expect(report.lanes.every((l) => l.verdict === "up")).toBe(true);
  });

  it("the slowest answer of the run is 187ms — the doc's claim, recomputed", () => {
    const slowest = Math.max(...receipt.probes.map((p) => p.latencyMs ?? Infinity));
    expect(slowest).toBe(187);
  });

  it("every probed target is loopback (this audit left the box zero times)", () => {
    for (const p of receipt.probes) {
      expect(p.target, p.label).toMatch(/^http:\/\/127\.0\.0\.1:809[014](\/|$)/);
    }
  });

  it("checks balance: 3 pass + 2 warn + 0 fail, and both warns are named walls", () => {
    expect(report.totals.checks).toBe(5);
    expect(report.totals).toMatchObject({ pass: 3, warn: 2, fail: 0 });
    const byName = new Map(report.checks.map((c) => [c.name, c]));
    expect(byName.get("head-on-remote")!.verdict).toBe("pass");
    expect(byName.get("gateway-budget")!.verdict).toBe("warn");
    expect(byName.get("build-freshness")!.verdict).toBe("warn");
    expect(byName.get("gateway-budget")!.detail).toContain("HTTP 402");
    // the exact wall, quoted honestly: spend/limit come from the wire, not prose
    expect(byName.get("gateway-budget")!.detail).toContain("$20.03");
    expect(byName.get("gateway-budget")!.detail).toContain("limit: $20.00");
  });

  it("the head-on-remote detail proves both shas equal, and the sha is a real commit", () => {
    const d = report.checks.find((c) => c.name === "head-on-remote")!.detail;
    const m = d.match(/HEAD ([0-9a-f]{7}) vs origin\/main ([0-9a-f]{7})/);
    expect(m, d).toBeTruthy();
    expect(m![1]).toBe(m![2]);
    const resolved = execSync(`git rev-parse ${m![1]}`, { encoding: "utf8" }).trim();
    expect(resolved.startsWith(m![1])).toBe(true);
  });

  it("the CSP check proves the C-1212 header rode the DEPLOYED root (256 chars)", () => {
    const c = report.checks.find((x) => x.name === "csp-on-served-root")!;
    expect(c.verdict).toBe("pass");
    expect(c.detail).toMatch(/256 chars/);
  });

  it("the build-freshness warn is the ordering fact it claims: a 30-second flag, named", () => {
    const c = report.checks.find((x) => x.name === "build-freshness")!;
    expect(c.verdict).toBe("warn");
    expect(c.detail).toContain("redeploy pending");
  });
});

describe("the visibility audit — dark days re-derived from the REMOTE's log", () => {
  const receipt = JSON.parse(readFileSync(RECEIPT, "utf8")) as UptimeReceipt;
  const report = buildUptimeReport(receipt);
  const dark = report.visibleDays.dark;

  it("12-01→12-27 partitions 20 lit / 7 dark — exactly the days the year names", () => {
    expect(report.visibleDays.lit.length).toBe(20);
    expect(dark).toEqual(["12-07", "12-09", "12-11", "12-16", "12-20", "12-22", "12-23"]);
  });

  it("git itself still agrees: re-read origin/main's log, compare day-for-day", () => {
    const live = execSync("git log origin/main --date=short --pretty=%ad", { encoding: "utf8" })
      .split("\n").map((l) => l.trim()).filter(Boolean);
    expect(visibleDaysMatchLog(report, live)).toBe(true);
  });

  it("the receipt's own date list is a subset of git's (no invented visibility)", () => {
    const live = new Set(
      execSync("git log origin/main --date=short --pretty=%ad", { encoding: "utf8" })
        .split("\n").map((l) => l.trim()).filter(Boolean),
    );
    for (const d of receipt.commitDates) expect(live.has(d), `receipt date ${d} not in origin/main`).toBe(true);
  });
});

/* ------------------------------------------------------------------ *
 * THE DOC — every printed number is the receipt's number; the
 * verb-window ban and path-resolution run over the page itself.
 * ------------------------------------------------------------------ */

describe("docs/OPS-UPTIME-1228.md — receipts-before-prose, audited", () => {
  const doc = readFileSync(DOC, "utf8");
  const receipt = JSON.parse(readFileSync(RECEIPT, "utf8")) as UptimeReceipt;
  const report = buildUptimeReport(receipt);

  it("the doc cites its receipt by exact filename (and the filename is dated)", () => {
    expect(doc).toContain("uptime-2026-12-28.json");
    expect(receipt.id).toBe("uptime-2026-12-28");
  });

  it("no orphan evidence: every JSON under docs/OPS/receipts/ is cited by the doc", () => {
    const shelf = readdirSync("docs/OPS/receipts").filter((f) => f.endsWith(".json"));
    expect(shelf.length).toBeGreaterThanOrEqual(1);
    for (const f of shelf) expect(doc, `${f} sits uncited — orphan evidence`).toContain(f);
  });

  it("receipt names on the OPS shelf are honest: [a-z0-9-]+-YYYY-MM-DD.json", () => {
    for (const f of readdirSync("docs/OPS/receipts")) {
      expect(f, f).toMatch(/^[a-z0-9-]+-\d{4}-\d{2}-\d{2}\.json$/);
    }
  });

  it("the printed census digits match the recomputed report", () => {
    expect(doc).toContain("6 of 6");
    expect(doc).toContain("0 degraded, 0 down");
    expect(doc).toContain("20 lit days, 7 dark days");
    expect(doc).toContain("187 ms");
    expect(doc).toContain("256 chars");
    expect(doc).toContain("$20.03");
    expect(doc).toContain("limit: $20.00");
    expect(doc).toContain("c0979da");
    // per-lane latencies in the table are the receipt's latencies
    for (const p of receipt.probes) {
      expect(doc, `${p.label} latency claim`).toContain(`${p.latencyMs} ms`);
      expect(doc).toContain(p.label);
    }
  });

  it("the dark days are named exactly as the audit derived them", () => {
    const dayNums = (ds: string[]) => ds.map((d) => d.slice(3)).join(", ");
    expect(doc).toContain(dayNums(report.visibleDays.dark));
  });

  it("the two WARNs are told honestly, not airbrushed (the wall + the ordering fact)", () => {
    expect(doc).toContain("gateway-budget — WARN");
    expect(doc).toContain("build-freshness — WARN");
    expect(doc).toContain("C-1226 BLOCKED");
    expect(doc).toMatch(/never backdated/i);
  });

  it("the C-1220 verb-window ban: no ship/land/push/visible claim lights a dark day", () => {
    const darkSet = new Set(dark_report().visibleDays.dark);
    const pat = /(?:ship|land|push|visib|lit)(?:ped|s|ing|ed)?[^\n.]{0,40}\b(12-\d{2})/gi;
    let m: RegExpExecArray | null;
    while ((m = pat.exec(doc))) {
      expect(darkSet.has(m[1]), `doc lights ${m[1]}, a day the remote never saw`).toBe(false);
    }
  });

  it("every backticked repo path in the doc resolves on disk", () => {
    const pat = /`([A-Za-z0-9_./-]+\.(?:ts|tsx|md|json|mjs))`/g;
    let m: RegExpExecArray | null;
    let seen = 0;
    while ((m = pat.exec(doc))) {
      seen += 1;
      expect(existsSync(m[1]), `${m[1]} cited but missing`).toBe(true);
    }
    expect(seen).toBeGreaterThanOrEqual(5);
  });

  it("the README indexes the audit (the C-1224 no-orphan-docs law)", () => {
    expect(readFileSync("README.md", "utf8")).toContain(DOC);
  });
});

// helper split so the verb-window test names its source receipt
function dark_report() {
  return buildUptimeReport(JSON.parse(readFileSync(RECEIPT, "utf8")) as UptimeReceipt);
}

/* ------------------------------------------------------------------ *
 * THE SCRIPT — collects, never decides.
 * ------------------------------------------------------------------ */

describe("scripts/uptime.mjs — the collector's contract", () => {
  const src = readFileSync(SCRIPT, "utf8");

  it("exists and parses (node --check), and writes dated receipts to docs/OPS", () => {
    execSync(`node --check ${SCRIPT}`);
    expect(src).toContain("docs");
    expect(src).toContain("OPS");
    expect(src).toContain("receipts");
    expect(src).toMatch(/uptime-\$\{runDate\}\.json/);
  });

  it("it visits ALL THREE lanes on their pinned ports", () => {
    expect(src).toContain("127.0.0.1:8094");
    expect(src).toContain("127.0.0.1:8090");
    expect(src).toContain("127.0.0.1:8091");
  });

  it("it COLLECTS only: no imports from lib/ (the decider stays the TS side)", () => {
    expect(src).not.toMatch(/from\s+["']@?\/?lib\//);
    expect(src).not.toMatch(/require\(.*lib\//);
  });

  it("the visibility audit reads the REMOTE's log, never the local one (Carlos' rule)", () => {
    expect(src).toContain("git log origin/main");
    expect(src).toContain("git ls-remote origin main");
  });
});
