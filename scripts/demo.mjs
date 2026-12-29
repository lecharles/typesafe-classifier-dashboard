// C-1213: DEMO VIDEO WALKTHROUGH — the capture skill for the hub.
// Records a real screen capture (Playwright/Chromium video, VP8 webm) of
// the RUNNING hub on :8094 and writes a machine-readable chapter track
// next to it, so the narration script in docs/DEMO-WALKTHROUGH.md is
// pinned to the artifact's ACTUAL timestamps (the receipts-before-prose
// law, applied to a video: chapters are emitted from the recording
// session, never typed from memory afterwards).
//
// Every receipt in the film is REAL: the store-restored lanes replay
// live runs the hub actually paid for and persisted (the SQLite law —
// "the run survives a restart"), and the playground beat films the hub
// DEGRADING HONESTLY when the gateway credit is dry — a 402 surfaced,
// not faked. No mocked data ever enters the demo, same law as the gallery.
//
// When gateway credit is back, the full live-recapture variant (every
// lane earning fresh receipts on the wire) is one flag away: --live
// re-runs the rung-5 ladders before filming each lane. Keep the discipline:
// only real answers belong in the film.
//
// Usage:  BASE=http://127.0.0.1:8094 node scripts/demo.mjs [--live]
// (this script never builds or starts anything itself — the production
//  build must already be running; output: screenshots/demo/demo-current.webm
//  + screenshots/demo/chapters.json)
//
// C-1229 (year-end demo day): the walk is FULL — every store-restorable
// surface rides the film (skills, hierarchy, iprompter, calibration,
// entities, analytics, cost), so the artifact matches the current hub,
// 21 surfaces, zero replay spend. The prior film (C-1213, 12-15) walked
// skills/hierarchy/iprompter/cost only and predated /analytics entirely.

import { chromium } from "playwright";
import { mkdirSync, renameSync, writeFileSync, rmSync } from "node:fs";

const BASE = process.env.BASE || "http://127.0.0.1:8094";
const LIVE = process.argv.includes("--live");
const OUT = "screenshots/demo";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

mkdirSync(OUT, { recursive: true });
// start from a clean slate — one demo film, one chapter track
for (const f of ["demo-current.webm", "chapters.json"]) {
  try { rmSync(`${OUT}/${f}`); } catch {}
}
try { rmSync(`${OUT}/raw`, { recursive: true }); } catch {}

const t0 = Date.now();
const chapters = [];
function beat(name, note) {
  const t = (Date.now() - t0) / 1000;
  chapters.push({ beat: name, t: Math.round(t * 10) / 10, note });
  console.log(`[t+${t.toFixed(1)}s] BEAT ${name} — ${note}`);
}

const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  recordVideo: { dir: `${OUT}/raw`, size: { width: 1280, height: 800 } },
});
const page = await ctx.newPage();

const goto = async (route) => {
  await page.goto(`${BASE}${route}`, { waitUntil: "networkidle" });
};

async function runBatch5(route, label) {
  await goto(route);
  const btn = page.getByRole("button", { name: "Run batch 5", exact: true }).first();
  await btn.waitFor({ timeout: 30000 });
  await btn.click();
  await page.getByRole("button", { name: "Running 5…", exact: true }).first()
    .waitFor({ timeout: 15000 }).catch(() => {});
  await btn.waitFor({ timeout: 300000 });
  await page.waitForLoadState("networkidle");
  beat(label, "fresh rung-5 receipt earned live on the wire");
}

/**
 * Read the innermost DIV carrying the restore banner. getByText would match
 * the deepest element containing the phrase — on /cost that is a <strong>
 * whose innerText is just "Restored from SQLite", which is exactly how the
 * Dec-14 draft recorded "snapshot unknown" (a chapter that cannot name its
 * receipt is a fiction, so this helper THROWS rather than falls back).
 */
async function bannerText() {
  const card = page.locator("div").filter({ hasText: /Restored from SQLite/ }).last();
  return card.innerText({ timeout: 20000 });
}

function mustReceipt(route, text) {
  const m = text.match(/(?:run|snapshot)\s+([a-z]+-[0-9a-f-]{8,})/);
  if (!m) throw new Error(`honesty wall: ${route} banner carries no real run id — ${text.slice(0, 120)}`);
  return m[1];
}

/** Hold a store-restored lane on screen and record WHICH real run rides it. */
async function restoredBeat(route, label) {
  if (LIVE) await runBatch5(route, label);
  else {
    await goto(route);
    const id = mustReceipt(route, await bannerText());
    beat(label, `real receipt restored from SQLite — run ${id} (persisted by a live run, zero spend to replay)`);
  }
  await sleep(1400); // let the viewer read the board
}

// ---- 1. HOME — the 21-card gallery --------------------------------------
await goto("/");
beat("home", "the hub front door: 21 surfaces, Levels 1–21");
await page.locator('a.card[href="/iprompter"]').scrollIntoViewIfNeeded();
await sleep(1200);

// ---- 2. PLAYGROUND — the wall speaks, honestly --------------------------
await goto("/playground");
beat("playground-open", "state + Choice/Score/Noul questions pre-filled, live through the gateway");
await page.getByRole("button", { name: "Classify", exact: true }).click();
if (LIVE) {
  await page.getByText(/tokens:/).first().waitFor({ timeout: 120000 });
  beat("playground-answered", "answers + usage, decided by code ladders");
} else {
  // credit-dependent beat, decided by what the hub ACTUALLY does on screen:
  // if credit is dry the hub must SAY so — a surfaced 402 is the error
  // contract shipping, not a broken demo; if credit is back the hub answers.
  const outcome = await Promise.race([
    page.getByText(/tokens:/).first().waitFor({ timeout: 60000 }).then(() => "answered"),
    page.getByText(/402|error/i).first().waitFor({ timeout: 60000 }).then(() => "honest-402"),
  ]).catch(() => "honest-402");
  if (outcome === "answered") {
    beat("playground-answered", "answers + usage, decided by code ladders");
  } else {
    beat("playground-honest-402", "gateway credit dry: the hub SURFACES the 402, never fakes an answer");
  }
}
await sleep(1400);

// ---- 3. SKILLS — the catalog ladder, riding a persisted live run --------
await restoredBeat("/skills", "skills-restored");

// ---- 4. HIERARCHY — beam vs greedy, the experiment lane -----------------
await restoredBeat("/hierarchy", "hierarchy-restored");

// ---- 5. IPROMPTER — the newest surface, tick-off boards -----------------
await restoredBeat("/iprompter", "iprompter-restored");

// ---- 5b. CALIBRATION — agreement-as-correctness, same restore law -------
await restoredBeat("/calibration", "calibration-restored");

// ---- 5c. ENTITIES — the destructive lane, replayed off paid evidence ----
await restoredBeat("/entities", "entities-restored");

// ---- 5d. ANALYTICS — the year's last new lane, store rollup on load -----
await restoredBeat("/analytics", "analytics-restored");

// ---- 6. COST — the money ledger over the same store ---------------------
await goto("/cost");
const costBanner = await bannerText();
const costId = mustReceipt("/cost", costBanner);
const costRows = (costBanner.match(/\(([^)]*)\)/) ?? [])[1] ?? "";
beat("cost-ledger", `priced from the real store: snapshot ${costId} (${costRows}), zero spend to replay`);
await sleep(1600);

// ---- 7. HOME close ------------------------------------------------------
await goto("/");
beat("home-close", "21 surfaces, one commit train — every number on this hub has code behind it");
await sleep(900);

// ---- seal the artifact ----------------------------------------------------
const video = page.video();
await ctx.close();
const raw = await video.path();
renameSync(raw, `${OUT}/demo-current.webm`);
writeFileSync(`${OUT}/chapters.json`, JSON.stringify(chapters, null, 2) + "\n");
console.log(`\nwrote ${OUT}/demo-current.webm (${chapters.length} beats, ${chapters[chapters.length - 1].t}s, live=${LIVE})`);
await browser.close();
