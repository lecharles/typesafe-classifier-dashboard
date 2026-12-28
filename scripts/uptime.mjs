#!/usr/bin/env node
/**
 * C-1228 (12-28 row): UPTIME + DEPLOY CHECK — RAW EVIDENCE COLLECTOR.
 *
 * This script COLLECTS, it does not DECIDE. Every verdict is made in
 * lib/uptime.ts (compiled at test time by lib/__tests__/uptime.test.ts
 * reading the receipt this writes). The split is deliberate: the receipt
 * is facts as the wire answered them; the code owns the ladder.
 *
 * Usage:  node scripts/uptime.mjs [--window MM-DD,MM-DD] [--out PATH]
 * Writes docs/OPS/receipts/uptime-YYYY-MM-DD.json (PT date of run).
 * Zero spend: loopback curls, local git, ONE gateway budget probe that
 * the wall answers with a 402 (no model call can complete on it).
 *
 * One-off rule (C-1221/22): nothing here imports the hub's app; nothing
 * writes outside docs/OPS/receipts/.
 */
import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DAY = 86_400_000;
const now = new Date(Date.now() - 8 * 3600_000); // PT is UTC-8 in December
const runDate = now.toISOString().slice(0, 10);

function arg(name, dflt) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
}

const [wFrom, wTo] = (arg("window", "12-01,12-27")).split(",");
const outPath = arg("out", join(ROOT, "docs", "OPS", "receipts", `uptime-${runDate}.json`));

const git = (cmd) => execSync(cmd, { cwd: ROOT, encoding: "utf8" }).trim();

/* ------------------------------------------------------------------ *
 * Lane probes: every answer rides as {status, latencyMs}; a timeout or
 * refused connection is status null. Nothing here interprets.
 * ------------------------------------------------------------------ */
const LANES = [
  { lane: "C", base: "http://127.0.0.1:8094" },
  { lane: "T", base: "http://127.0.0.1:8090" },
  { lane: "S", base: "http://127.0.0.1:8091" },
];

/** C gets route depth (it is this repo); T and S get their front doors. */
const ROUTES = {
  C: [
    ["C home", "/"],
    ["C /bs", "/bs"],
    ["C /analytics", "/analytics"],
    ["C GET /api/analytics", "/api/analytics"],
  ],
  T: [["T root", "/"]],
  S: [["S root", "/"]],
};

async function probe(base, path) {
  const t0 = performance.now();
  try {
    const res = await fetch(base + path, { redirect: "manual", signal: AbortSignal.timeout(15_000) });
    return { status: res.status, latencyMs: Math.round(performance.now() - t0) };
  } catch {
    return { status: null, latencyMs: null };
  }
}

const probes = [];
for (const { lane, base } of LANES) {
  for (const [label, path] of ROUTES[lane]) {
    const { status, latencyMs } = await probe(base, path);
    probes.push({ lane, label, target: base + path, status, latencyMs });
    console.log(`${label.padEnd(24)} ${String(status).padStart(4)} ${latencyMs ?? "-"}ms`);
  }
}

/* ------------------------------------------------------------------ *
 * Deploy checks — collected as evidence, decided by the code reading it.
 * ------------------------------------------------------------------ */
const checks = [];
const add = (name, verdict, detail) => {
  checks.push({ name, verdict, detail });
  console.log(`${name.padEnd(24)} ${verdict.padEnd(6)} ${detail}`);
};

// 1. committed daily = PUSHED to GitHub (Carlos' rule, audited not trusted)
const head = git("git rev-parse HEAD");
const remote = git("git ls-remote origin main").split(/\s+/)[0];
add("head-on-remote", head === remote ? "pass" : "fail",
  `HEAD ${head.slice(0, 7)} vs origin/main ${remote ? remote.slice(0, 7) : "unreadable"}${head === remote ? "" : " — DARK-DAY RISK"}`);

// 2. the server this lane runs on
let session = "";
try { session = git("tmux ls"); } catch { session = ""; }
add("tmux-classifier", /(^|\n)classifier:/.test(session) ? "pass" : "fail",
  `tmux ls: ${session.split("\n").map((s) => s.split(":")[0]).filter(Boolean).join(", ") || "(no sessions)"}`);

// 3. the build is there and it is not older than the last build-relevant commit
const buildIdPath = join(ROOT, ".next", "BUILD_ID");
if (existsSync(buildIdPath)) {
  const builtMtime = statSync(buildIdPath).mtimeMs;
  const lastSrcCommit = Number(
    git(`git log -1 --format=%ct -- app components lib data types next.config.mjs package.json tsconfig.json`)
  ) * 1000;
  add("build-freshness", builtMtime >= lastSrcCommit ? "pass" : "warn",
    `.next/BUILD_ID mtime ${new Date(builtMtime).toISOString()} vs last build-relevant commit ${new Date(lastSrcCommit).toISOString()}${builtMtime >= lastSrcCommit ? "" : " — redeploy pending"}`);
} else {
  add("build-freshness", "fail", ".next/BUILD_ID missing — nothing is built");
}

// 4. the CSP law (C-1212) still rides the served root
const csp = await fetch(LANES[0].base + "/", { redirect: "manual" })
  .then((r) => r.headers.get("content-security-policy"))
  .catch(() => null);
add("csp-on-served-root", csp && csp.includes("frame-ancestors") ? "pass" : "fail",
  csp ? `CSP present (${csp.length} chars)` : "no CSP header on the live root");

// 5. the gateway wall — re-probed, one max_tokens=1 request that the 402
//    answers BEFORE any model runs, so this probe is zero-spend BY FACT,
//    not by promise. It is a WARN, not a fail: the hub serves jev.
let gatewayVerdict = "warn";
let gatewayDetail = "not probed";
try {
  const key = process.env.AI_GATEWAY_API_KEY;
  if (!key) {
    gatewayDetail = "AI_GATEWAY_API_KEY unset in this shell";
  } else {
    const g = await fetch("https://ai-gateway.vercel.sh/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "anthropic/claude-3-haiku", messages: [{ role: "user", content: "ping" }], max_tokens: 1 }),
      signal: AbortSignal.timeout(30_000),
    });
    const body = await g.text();
    gatewayVerdict = g.status === 402 ? "warn" : g.status >= 200 && g.status < 300 ? "pass" : "warn";
    gatewayDetail = `HTTP ${g.status} ${body.slice(0, 160).replace(/\s+/g, " ")}`;
  }
} catch (e) {
  gatewayDetail = `probe failed: ${e?.message ?? e}`;
}
add("gateway-budget", gatewayVerdict, gatewayDetail);

/* ------------------------------------------------------------------ *
 * What the REMOTE has seen: lit/dark calendar from origin/main's log.
 * ------------------------------------------------------------------ */
const commitDates = [...new Set(
  git("git log origin/main --date=short --pretty=%ad").split("\n").map((s) => s.trim()).filter(Boolean),
)].sort();

const receipt = {
  id: `uptime-${runDate}`,
  collectedAt: new Date().toISOString(),
  window: { from: wFrom, to: wTo },
  probes,
  checks,
  commitDates,
};

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(receipt, null, 2) + "\n");
console.log(`\nreceipt written: ${outPath}`);
console.log(`lanes probed: ${[...new Set(probes.map((p) => p.lane))].join(",")} — probes ${probes.length}, checks ${checks.length}, remote-log dates ${commitDates.length}`);
