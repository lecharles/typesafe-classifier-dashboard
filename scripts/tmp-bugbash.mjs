// throwaway bug-bash sweep: console/page errors + failed requests on every nav route
import { chromium } from "playwright";

const BASE = "http://127.0.0.1:8094";
const ROUTES = ["", "/landing", "/playground", "/emails", "/youtube", "/dispatch", "/router",
  "/guardrails", "/citations", "/rerank", "/harness", "/memory", "/bs", "/extract", "/chat",
  "/entities", "/upload", "/calibration", "/cost", "/hierarchy", "/skills", "/iprompter", "/analytics"];

const browser = await chromium.launch();
const page = await browser.newPage();
let issues = 0;
for (const r of ROUTES) {
  const errs = [];
  const onConsole = (m) => { if (m.type() === "error") errs.push(`console: ${m.text().slice(0, 160)}`); };
  const onPageErr = (e) => errs.push(`pageerror: ${String(e).slice(0, 160)}`);
  const onReqFail = (rq) => { if (!rq.url().includes("favicon")) errs.push(`reqfail: ${rq.method()} ${rq.url()} ${rq.failure()?.errorText}`); };
  page.on("console", onConsole); page.on("pageerror", onPageErr); page.on("requestfailed", onReqFail);
  const resp = await page.goto(BASE + r, { waitUntil: "networkidle" }).catch((e) => ({ status: () => "NAV-ERR", err: e.message }));
  const status = resp.status ? resp.status() : resp.err;
  await page.waitForTimeout(400);
  // dev view on one lane page
  page.off("console", onConsole); page.off("pageerror", onPageErr); page.off("requestfailed", onReqFail);
  const clean = errs.length === 0;
  if (!clean) issues += errs.length;
  console.log(`${clean ? "OK  " : "FAIL"} ${r || "/"} [${status}] ${errs.join(" | ")}`);
}
// beacon dogfood: click a lane card on home, expect POST /api/analytics
{
  const posts = [];
  page.on("request", (rq) => { if (rq.url().endsWith("/api/analytics") && rq.method() === "POST") posts.push(rq.postData()); });
  await page.goto(BASE + "/", { waitUntil: "networkidle" });
  await page.click('a[href="/bs"]');
  await page.waitForTimeout(600);
  await page.goBack({ waitUntil: "networkidle" }).catch(() => {});
  await page.goto(BASE + "/", { waitUntil: "networkidle" });
  await page.click('a[href="/bs"]'); // double-click law: immediate second click same lane = debounced
  await page.click('a[href="/chat"]');
  await page.waitForTimeout(800);
  console.log("beacon posts:", JSON.stringify(posts));
}
await browser.close();
console.log(issues === 0 ? "SWEEP CLEAN" : `SWEEP FOUND ${issues} ISSUES`);
