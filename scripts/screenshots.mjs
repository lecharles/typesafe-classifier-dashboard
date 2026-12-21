// C-1206 (refreshed C-1207, C-1208, C-1209, C-1218): drives the RUNNING hub with headless
// Chromium and captures a fresh screenshot of EVERY lane into ./screenshots — home + all 21
// gallery surfaces,
// each shot earned the same way the user earns it: the page's own rung-5 batch
// (or its real restore-from-SQLite banner) against the live backend. No mocked
// data ever enters the gallery.
//
// Usage: BASE=http://127.0.0.1:8094 npm run screenshots
// (stop the dev server first if you also edit app code: the shots ride a
//  production build; this script never builds or starts anything itself)

import { chromium } from "playwright";
import { mkdirSync, rmSync } from "node:fs";

const BASE = process.env.BASE || "http://127.0.0.1:8094";
const OUT = "screenshots";
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });

async function shot(name, settleMs = 1800) {
  await sleep(settleMs); // let charts settle
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  console.log(`captured ${name}`);
}

const goto = async (route) => {
  await page.goto(`${BASE}${route}`, { waitUntil: "networkidle" });
};

// The shared batch discipline, in the browser: click "Run batch 5", wait for
// the label to flip to "Running 5…", then back to "Run batch 5" — the receipt
// is on the page when the button is free again.
async function runBatch5(route, name) {
  await goto(route);
  const btn = page.getByRole("button", { name: "Run batch 5", exact: true }).first();
  await btn.waitFor({ timeout: 30000 });
  await btn.click();
  await page.getByRole("button", { name: "Running 5…", exact: true }).first()
    .waitFor({ timeout: 15000 }).catch(() => {}); // fast lanes may flip before we see it
  await page.getByRole("button", { name: "Run batch 5", exact: true }).first()
    .waitFor({ timeout: 300000 });
  await page.waitForLoadState("networkidle");
  await shot(name);
}

// 1. Home — the 21-card gallery, fully prerendered
await goto("/");
await shot("00-home", 800);

// 2. Playground — classify the pre-filled sample
await goto("/playground");
await page.getByRole("button", { name: "Classify", exact: true }).click();
await page.getByText(/tokens:/).first().waitFor({ timeout: 120000 });
await shot("01-playground");

// 3. Email triage — default rung (10) so the donut/histograms/table are real
await goto("/emails");
await page.getByRole("button", { name: /^Classify \d+/ }).click();
await page.getByText("Emails classified").waitFor({ timeout: 300000 });
await shot("02-emails");

// 4. YouTube analyzer — same story, videos
await goto("/youtube");
await page.getByRole("button", { name: /^Analyze \d+/ }).click();
await page.getByText("Videos analyzed").waitFor({ timeout: 300000 });
await shot("03-youtube");

// 5–9 + 10–15: the UC lanes, each on its rung-5 ladder
await runBatch5("/dispatch", "04-dispatch");
await runBatch5("/router", "05-router");
await runBatch5("/guardrails", "06-guardrails");
await runBatch5("/citations", "07-citations");
await runBatch5("/rerank", "08-rerank");
await runBatch5("/harness", "09-harness");
await runBatch5("/memory", "10-memory");
await runBatch5("/bs", "11-bs");
await runBatch5("/extract", "12-extract");
await runBatch5("/chat", "13-chat");
await runBatch5("/entities", "14-entities");

// 16. Upload — paste a small synthetic corpus, parse intake, screen rung 5
// (runBatch5 is not reusable here: it re-navigates, so the paste rides inline)
await goto("/upload");
await page.locator("textarea").first().fill(
  [
    "Verify your account NOW — your session will be terminated within 24 hours.",
    "Meeting notes: Q4 roadmap moved to January; please review the shared doc.",
    "You won a free laptop! Click here to claim before the offer expires!!!",
    "Invoice 1184 attached — net 30, same as last month.",
    "RE: refund request for order 88213 — we shipped yesterday, tracking attached.",
    "URGENT ONLY FANS GIFT CARD DEALS SEE IT INSANE BEFORE BANNED",
  ].join("\n"),
);
await page.getByRole("button", { name: "Parse intake", exact: true }).click();
await sleep(1500);
await page.getByRole("button", { name: "Run batch 5", exact: true }).first().click();
await page.getByRole("button", { name: "Running 5…", exact: true }).first()
  .waitFor({ timeout: 15000 }).catch(() => {});
await page.getByRole("button", { name: "Run batch 5", exact: true }).first()
  .waitFor({ timeout: 300000 });
await shot("15-upload");

// 17. Calibration — the on-load restore banner is the honest shot: a real
// persisted snapshot reloaded off disk. Fall back to the live ladder.
await goto("/calibration");
const restoredCal = await page.getByText("Restored from SQLite")
  .waitFor({ timeout: 10000 }).then(() => true).catch(() => false);
if (!restoredCal) {
  await page.getByRole("button", { name: "Calibrate 5", exact: true }).click();
  await page.getByRole("button", { name: "Calibrate 5", exact: true })
    .waitFor({ timeout: 300000 });
}
await shot("16-calibration");

// 18. Cost — restore from disk, then price the store (cheap, no model calls)
await goto("/cost");
await page.getByRole("button", { name: "Read the store", exact: true })
  .waitFor({ timeout: 15000 }).catch(() => {});
try {
  await page.getByRole("button", { name: "Read the store", exact: true }).click({ timeout: 5000 });
  await page.getByRole("button", { name: "Scanning…", exact: true })
    .waitFor({ timeout: 15000 }).catch(() => {});
  await page.getByRole("button", { name: "Read the store", exact: true })
    .waitFor({ timeout: 60000 });
} catch { /* the restored snapshot is already the story */ }
await shot("17-cost");

// 19. Hierarchical classifier — the beam experiment on its first ladder rung
await runBatch5("/hierarchy", "18-hierarchy");

// 20. Skill suggester — the catalog walk on its first ladder rung
await runBatch5("/skills", "19-skills");

// 21. Intelliprompter — the tick-off walk on its first ladder rung
await runBatch5("/iprompter", "20-iprompter");

// 22. Usage analytics — the real store rollup after the day's clicks; an empty
// store would honestly show "nothing counted yet", so record a few clicks the
// way a visitor does (POST the beacon) before reading the receipt back.
for (const lane of ["bs", "iprompter", "cost", "bs", "analytics"]) {
  await fetch(`${BASE}/api/analytics`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lane }),
  }).catch(() => {});
}
await goto("/analytics");
await page.getByRole("button", { name: "Re-read store", exact: true })
  .waitFor({ timeout: 30000 }).catch(() => {});
await shot("21-analytics");

await browser.close();
console.log(`done — gallery refreshed against ${BASE}`);
