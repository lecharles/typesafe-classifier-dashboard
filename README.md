# TypeSafe Classifier Dashboard — the Jev Expertise Hub

**Structured text classification** — not free-text generation — told as a visual story,
with every verdict decided **in code**. Paste any text (support emails, video titles, chat
scrolls, marketplace records, anything you own) and the hub returns typed, machine-readable
answers with confidence scores, then charts them — today across **21 surfaces**: three
original dashboards plus eighteen use-case lanes (tool dispatcher, model router, guardrails,
citation checker, RAG re-ranker, emulated-vs-Jev harness, memory curator, BS detector,
date/value extractor, chat filter, entity dedup, corpus upload, calibration view, cost
ledger, hierarchical beam classifier, skill suggester, intelliprompter tick-off, usage
analytics).

Local-first. Two interchangeable backends: the **real Jev (TypeSafe System One) API** and a
**Vercel AI Gateway emulation** of the same primitives. Same schemas, same ladders — and a
harness that measures how far apart the two actually agree.

## The idea: ask the model to *decide*, not to write

Modeled on [typesafe.ai](https://docs.typesafe.ai/introduction)'s three decision primitives:

| Primitive | Meaning | Returns |
|-----------|---------|---------|
| **Choice** | pick one option from a set | choice + per-option probabilities + confidence |
| **Score** | rate on an ordered rubric (2–10 levels) | level + probabilities + confidence |
| **Noul** | yes/no | probability of "yes" (0–1) |

Every question is atomic and evaluated independently; **application code composes them into
verdicts**. That composition is the product: a router tier, a guardrail block, a merge call —
always a small, readable, fully unit-tested rule ladder, never a vibes-based prompt.

## The laws this hub runs on

These are tested contracts, not style preferences — the suite fails if any of them drifts:

- **Verdicts in code.** Every lane ends in a pure-function rule ladder (floors → gates →
  demotions) over the primitives' answers. A declared floor is absolute: no model score can
  talk it down; doubt only ever demotes *toward* caution, never into a destructive lane.
- **Never trust a payload.** Server-side zod schemas at every API edge; the SQLite store
  refuses rows its self-consistency guard doesn't recognize — at write **and** at read
  (broken rows are counted, never dropped silently).
- **Balanced receipts.** Every intake/batch answers `seen = kept + rejected + dupes + …`
  structurally. A dead batch side is excluded **and counted**, so an error never inflates a
  success rate and an empty run renders real zeros instead of a fabricated 100%.
- **Batch ladder 5 → 10 → All.** Non-rung limits are refused server-side.
- **One export primitive.** Every table leaves through `lib/export.ts` (D8 CSV/JSON) with
  stable column order — pinned by tests lane by lane.
- **Agreement-as-correctness.** The calibration view grades the hub against the real Jev API
  through the harness — labeled honestly for what it is, ten fixed bins, weighted ECE.
- **Ledger-not-vibes.** The cost dashboard re-prices every run from receipts that travel with
  their own rate sheet; history never re-prices itself under an edited sheet.
- **Committed daily = pushed to GitHub.** This repo runs a daily commit train
  ([docs/COMMIT-TRAIN-C.md](docs/COMMIT-TRAIN-C.md)); a local commit is worth zero.

## The 21 surfaces

| Level | Route | Lane | Decided in code |
|-------|-------|------|-----------------|
| 1 | `/playground` | Playground | classify any text live, raw request/response in `?dev=1` |
| 2 | `/emails` | Email triage | category · urgency · priority (+ click-to-filter, row drill-over) |
| 3 | `/youtube` | YouTube analyzer | topic · clickbait · sentiment · promo/news (+ C-1216 strict LIVE door: official API only, refuses loudly, never a sample in disguise) |
| 4 | `/dispatch` | Tool dispatcher (UC#1) | 5-function registry, every arg a Choice; plan/execute behind two confidence gates |
| 5 | `/router` | Model router (UC#2) | risk floor → difficulty ladder → code floor → confidence bump ⇒ cheap / mid / frontier |
| 6 | `/guardrails` | LLM guardrails (UC#3) | category & disposition floors → severity ladder → jailbreak/leak floors ⇒ pass / review / block |
| 7 | `/citations` | Citation checker (UC#4) | support floors + vague-quote gate + fabrication floor ⇒ pass / review / flag |
| 8 | `/rerank` | RAG re-ranker (UC#5) | relevance ladder → grounding cap → conflict floor → top-k demotion ⇒ ship / bench / drop |
| 9 | `/harness` | Emulated vs Jev (harness v2) | agreement + calibration across ALL seven corpora — same states, both backends, per-dataset ECE |
| 10 | `/memory` | Memory curator (UC#6) | PII floor (absolute) → reuse ladder → volatility cap ⇒ keep / review / forget |
| 11 | `/bs` | Internet BS detector (UC#7) | intensity ladder → malice floor → payoff cap ⇒ clean / suspicious / bs + worst-first leaderboard |
| 12 | `/extract` | Date/value extractor (UC#8) | code detects + validates + normalizes (Feb 30 never ships) → precision ladder ⇒ resolved / guessed / vague / rejected |
| 13 | `/chat` | Live chat filter (UC#9) | toxicity ladder → promo floor → spoiler cap ⇒ allow / hold / block + cross-batch strike ledger (watch → timeout → ban) |
| 14 | `/entities` | Entity alignment / dedup (UC#10) | similarity ladder → conflict floor → generic cap ⇒ distinct / review / merge, contradiction-safe cluster fold |
| 15 | `/upload` | Bring-your-own-corpus (D-era + 11-25) | quote-aware parser, official-API-only live pulls, exact-host allowlist; screens through the UC#7 ladder — and since 12-15 the paste gate (`/api/byod`) rides YOUR rows through the bs / guardrails / chat / extract lanes' own ladders on their galleries |
| 16 | `/calibration` | Calibration view (11-26) | ten fixed bins, weighted ECE, verdict thresholds — per dataset and overall via harness v2 |
| 17 | `/cost` | Cost / token dashboard (11-27) | rate sheet as data, weighted Σcost÷Σtokens, budget verdicts, three receipt sources one ledger |
| 18 | `/hierarchy` | Hierarchical classifier (12-07) | taxonomy tree, every node a Choice; greedy pick vs JOINT-probability beam, flips counted, near-ties held, no invented mass |
| 19 | `/skills` | Skill suggester — agent catalogs (UC#11) | fit ladder → risk floor (routes, never separates) → doubt hatch (adopt→bench only) ⇒ adopt / bench / skip, plus a per-job coverage fold: solo / stack / thin / GAP |
| 20 | `/iprompter` | Intelliprompter — live tick-off (12-09) | answered ladder → contradiction floor (caps the tick to ask-again, routes never separates) → doubt hatch (tick→probe only) ⇒ tick / probe / park, boards folded in checklist order, and a cross-rung ledger that remembers WHEN each box closed and how often a contradiction reopened it |
| 21 | `/analytics` | Usage analytics (12-18) | anonymous lane-click beacon → balanced intake receipt (seen = kept + pruned + refused BY CONSTRUCTION, junk counted never swallowed) → rank IN CODE (visits desc → lane asc) with day buckets DERIVED from the server clock; no user ids, no cookies, no third parties; an empty store answers zero, never invented traffic |

Nav (`app/layout.tsx`), gallery cards (`app/page.tsx`), and this table are kept equal by
tests (`lib/__tests__/docs-gallery.test.ts`).

## Backends

| Provider | Selected by | Calls | Notes |
|----------|-------------|-------|-------|
| `jev` | `TYPESAFE_API_KEY`, **or** `AI_GATEWAY_API_KEY` + `TYPESAFE_API_BASE=https://ai-gateway.vercel.sh/typesafe` (default when either is available) | `POST {base}/v1/systemone` | Real TypeSafe/Jev. One request answers **all** questions. Retry on 429/529/5xx with `Retry-After`. Model via `JEV_MODEL` (auto: `jev` via gateway, `jev-latest` direct). |
| `gateway` | fallback when no Jev route | Vercel AI Gateway chat completions | Emulated primitives via strict-JSON prompting (`anthropic/claude-3-haiku`, `nova-micro` fallback). |

Override globally with `CLASSIFIER_PROVIDER=jev|gateway`, or per request with
`"provider"` in the body of `/api/classify` and friends. Every result carries its
`provider`; `GET /api/models` proxies `GET /v1/models` for connectivity checks. The harness
(Level 9) runs the **same states through both backends** and books **two receipts per item** —
which is how the calibration bins and the cost ledger earn their numbers.

## Architecture

Every page talks only to server-side API routes (**37 route groups** under `app/api/`); each
lane has a `lib/<lane>.ts` with pure functions + zod schemas; a shared
`lib/gateway.ts`/`lib/jev.ts` pair fronts the two backends; finished reports persist to a
SQLite store (`lib/sqlite.ts`, node:sqlite — zero new deps) that restores on page load behind
the never-trusts-a-payload guard. The API key never reaches the browser.

```
browser ──POST──▶ /api/<lane>[-batch]        (zod refuses junk at the edge)
                     │
                     ▼
                  lib/<lane>.ts              (detect → ask → decide ladder — pure)
                     │
                     ▼
              lib/jev.ts / lib/gateway.ts    (one call all questions / strict-JSON emulation)
                     │
                     ▼
              reports → lib/sqlite.ts        (guard at write, skip-and-count at read)
                     └──▶ /api/<lane>        GET serves newest — runs survive restarts
```

- `lib/export.ts` — the ONE CSV/JSON primitive every table rides (D8).
- `lib/batch.ts` — concurrency pool with per-item error isolation.
- `lib/regression.ts` — the gallery walk: all 21 surfaces driven through their real runners
  over the shipped corpora with a deterministic emulated classifier; the receipt guard
  recomputes from its own rows, so a liar never reloads.
- `?dev=1` on any lane shows per-item raw payloads + retries (shared dev view).

## Gallery

From the live hub (v0.2.0 train), one shot per surface — home and the three
store-restored surfaces (calibration, cost, analytics) were re-earned 2026-12-26 off the
day's rebuild with zero spend; the other 18 live rung-5 shots date to 2026-12-12, with
`/analytics` shot 2026-12-20 with its slice SHIPPED 2026-12-21, because the AI Gateway
has answered 402 to every live probe since 2026-12-24 (standing risk #4, re-probed on
2026-12-26) and no mocked data ever enters the gallery. Regenerate with
`npm run screenshots` against a running server:

| | |
|---|---|
| ![Home](screenshots/00-home.png) | ![Playground](screenshots/01-playground.png) |
| ![Email triage](screenshots/02-emails.png) | ![YouTube analyzer](screenshots/03-youtube.png) |
| ![Tool dispatcher](screenshots/04-dispatch.png) | ![Model router](screenshots/05-router.png) |
| ![Guardrails](screenshots/06-guardrails.png) | ![Citation checker](screenshots/07-citations.png) |
| ![Re-ranker](screenshots/08-rerank.png) | ![Emulated vs Jev harness](screenshots/09-harness.png) |
| ![Memory curator](screenshots/10-memory.png) | ![BS detector](screenshots/11-bs.png) |
| ![Date/value extractor](screenshots/12-extract.png) | ![Chat filter](screenshots/13-chat.png) |
| ![Entity dedup](screenshots/14-entities.png) | ![Upload](screenshots/15-upload.png) |
| ![Calibration](screenshots/16-calibration.png) | ![Cost ledger](screenshots/17-cost.png) |
| ![Hierarchical beam classifier](screenshots/18-hierarchy.png) | ![Skill suggester](screenshots/19-skills.png) |
| ![Intelliprompter tick-off](screenshots/20-iprompter.png) | ![Usage analytics](screenshots/21-analytics.png) |

## Setup

```bash
cp .env.example .env.local     # paste your Vercel AI Gateway key — one key covers both backends
npm install
npm run dev                    # http://localhost:3000
```

### Environment variables

| Var | Required | Purpose |
|-----|----------|---------|
| `AI_GATEWAY_API_KEY` | one key covers everything | Vercel AI Gateway key (`vck_...`). Powers BOTH real Jev (via the TypeSafe route below) and the emulated fallback (`anthropic/claude-3-haiku`). |
| `TYPESAFE_API_BASE` | for real Jev via gateway | Set to `https://ai-gateway.vercel.sh/typesafe` to route the `jev` provider through AI Gateway. |
| `TYPESAFE_API_KEY` | alternative | Direct console.typesafe.ai key (takes precedence over the gateway route). |
| `JEV_MODEL` | no | Jev model/alias. Default auto: `jev` (gateway) / `jev-latest` (direct). |
| `CLASSIFIER_PROVIDER` | no | Force default backend: `jev` or `gateway`. |
| `CLASSIFIER_MODEL` | no | Emulated-path gateway model id. Default `anthropic/claude-3-haiku`. |
| `YOUTUBE_API_KEY` | no | Enables the live YouTube Data API path (official API only: https + exact-host allowlist + pinned path). Without it, bundled samples are used and live pulls refuse honestly. |
| `RESULTS_DB_PATH` | no | Pin the SQLite results store. Default `./data/jev-results.db` — and on Vercel (when `VERCEL=1`) the default flips to `/tmp` because serverless disks are read-only. |

> **Rate limits:** the gateway free tier allows ~5 requests per minute. Classifiers honor
> `Retry-After`, so batches always complete — they just take a few minutes on larger rungs.
> Paid credits remove the cap.

## Testing

```bash
npm test          # vitest: 1000+ tests — every ladder boundary, payload refusal, receipt
                  # balance, export column order, doc↔code equality, the gallery walk
npx tsc --noEmit  # strict typecheck
npm run build     # NEVER while a dev/started server shares .next — stop it first
```

The suite is the contract: rule ladders are replayed against receipts saved from REAL live
runs (see [docs/CASE-STUDIES/](docs/CASE-STUDIES/)), docs claims are diffed against code, and
weakening an existing test to pass is not a fix — it's a incident.

## Deploy

**One-click (Vercel):**

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Flecharles%2Ftypesafe-classifier-dashboard&project-name=typesafe-classifier-dashboard&env=AI_GATEWAY_API_KEY%2CTYPESAFE_API_BASE%2CTYPESAFE_API_KEY%2CJEV_MODEL%2CCLASSIFIER_PROVIDER%2CCLASSIFIER_MODEL%2CYOUTUBE_API_KEY%2CRESULTS_DB_PATH&envDescription=One%20key%20covers%20both%20backends%20(AI%20Gateway).%20Everything%20else%20is%20optional%3B%20without%20keys%20the%20hub%20still%20builds%20and%20every%20lane%20refuses%20honestly.&envLink=https%3A%2F%2Fgithub.com%2Flecharles%2Ftypesafe-classifier-dashboard%2Fblob%2Fmain%2F.env.example)

Paste `AI_GATEWAY_API_KEY` (+ `TYPESAFE_API_BASE=https://ai-gateway.vercel.sh/typesafe`
for real Jev) and the hub builds and runs. Node 22 is pinned via `engines`, the batch
routes declare `runtime`/`maxDuration` themselves, and the SQLite results store
auto-flips to `/tmp` on serverless (per-instance, ephemeral — the durable store is the
VPS). Runbook, caveats, and post-deploy checks: [docs/DEPLOY-VERCEL.md](docs/DEPLOY-VERCEL.md).

**Self-host (the VPS way):** `next build` + `next start` behind `launch-8094.sh` (port 8094),
keys sourced from `~/secrets/*.env` — never in git.

## Docs & the commit train

- [docs/COMMIT-TRAIN-C.md](docs/COMMIT-TRAIN-C.md) — the daily ledger (this lane's release
  note of record: every row SHIPPED with a pushed hash). December extension in the same file.
- [docs/COMMIT-TRAIN-DECEMBER.md](docs/COMMIT-TRAIN-DECEMBER.md) — the armed all-TODO snapshot.
- [docs/COMMIT-TRAIN-JANUARY.md](docs/COMMIT-TRAIN-JANUARY.md) — the armed January train (C-0101,
  day 60): all 31 rows C-0101…C-0131 armed row-for-row VERBATIM from [docs/ROADMAP-2027.md](docs/ROADMAP-2027.md)'s
  January table — drift, invention, or reordering goes red in `lib/__tests__/january-train.test.ts`,
  which also re-derives the 47 lit / 12 dark census and the day-60/90 arithmetic from
  `git log origin/main` and pins the January ledger extension to December's integrity bar; all-TODO
  snapshot, statuses live in the ledger, zero spend.
- [docs/STREAK-2027.md](docs/STREAK-2027.md) — the streak ledger, day 61 (C-0102): the daily
  lit/dark counter made STANDING — arithmetic decided in code by `lib/streak.ts`, the 2026 twelve
  held as a fixed-window fact the guard refuses to relit, and 2027 re-derived from
  `git log origin/main` at every run (`lib/__tests__/streak.test.ts`), never remembered;
  the pending day belongs to `git ls-remote`, printed after the push, never before.
- [docs/ROADMAP-YEAR-END.md](docs/ROADMAP-YEAR-END.md) / [docs/ROADMAP-V2.md](docs/ROADMAP-V2.md)
  / [docs/ROADMAP.md](docs/ROADMAP.md) — the calendars the train burns.
- [docs/CASE-STUDIES/](docs/CASE-STUDIES/) — five studies: dispatcher
  ([01-tool-call-dispatcher.md](docs/CASE-STUDIES/01-tool-call-dispatcher.md)), router
  ([02-model-router.md](docs/CASE-STUDIES/02-model-router.md)), guardrails
  ([03-guardrails.md](docs/CASE-STUDIES/03-guardrails.md)), memory curator
  ([04-memory-curator.md](docs/CASE-STUDIES/04-memory-curator.md)), BS detector
  ([05-bs-detector.md](docs/CASE-STUDIES/05-bs-detector.md)) — real prose with every number
  pinned to receipts on disk (live jev runs where credits allowed, deterministic emulated
  walks where they didn't; the docs say which), digits and all.
- [docs/PERF-1211.md](docs/PERF-1211.md) — the perf pass: latency percentiles, the
  honesty rule of the classify cache (only deterministic emulation caches), bundle-size
  bands — every claim executed by `lib/__tests__/perf.test.ts`.
- [docs/SECURITY-1212.md](docs/SECURITY-1212.md) — key handling canary-proven, CSP on
  :8094, the dep-audit findings deferred WITH exploit-path verdicts and re-open triggers,
  pinned by `lib/__tests__/security.test.ts`.
- [docs/OPS-UPTIME-1228.md](docs/OPS-UPTIME-1228.md) — the year-end uptime + deploy audit
  (C-1228): all three lanes probed (6 of 6 up), CSP and head-on-remote verified live, the
  gateway 402 wall re-probed, and the December dark days re-derived from `origin/main` —
  every digit re-read from `docs/OPS/receipts/` by `lib/__tests__/uptime.test.ts`,
  zero spend by construction.
- [docs/SPIKES/box-questions.md](docs/SPIKES/box-questions.md) — the C-1210 spike: images
  as an intake floor, danger-zone as a routing header; findings decide whether a surface
  is ever armed (`lib/__tests__/boxq.test.ts`).
- [docs/RETRO-NOVEMBER.md](docs/RETRO-NOVEMBER.md) — 51 visible commits, 36→719 tests,
  honest about the five dark days.
- [docs/YEAR-JOURNAL-2026.md](docs/YEAR-JOURNAL-2026.md) — the year as the train saw it: lit and
  dark days re-derived from `git log`, numbers pinned as floors by `lib/__tests__/year-journal.test.ts`.
- [docs/BEST-OF-2026.md](docs/BEST-OF-2026.md) — the year curated from existing evidence: five shots,
  five receipts (LIVE/EMULATED labels checked against the filenames), the eight laws each with its
  best demonstration, and the dark days re-derived from `git log` — every claim pinned by
  `lib/__tests__/best-of.test.ts`, zero spend, no new pixels.
- [docs/RETRO-2026.md](docs/RETRO-2026.md) — the year-end retro (C-1230): the ledger restated as
  history — 117 visible commits through the 12-29 build, 36→719→1,614 tests, 28 SHIPPED + 1 honest
  BLOCKED December row with hashes diffed against the ledger, twelve dark days named from
  `git log origin/main`, and the 402 wall quoted from its receipt — every digit re-derived by
  `lib/__tests__/retro-2026.test.ts`, zero spend.
- [docs/ROADMAP-2027.md](docs/ROADMAP-2027.md) — the January train draft (C-1231): the year-end
  calendar's column C ends 12-31, so this map arms 31 dated rows, every one citing a registry
  source whose anchor is re-read VERBATIM from ROADMAP-V2 / the retro's carry-rules / the
  standing risks / the open debts by `lib/__tests__/roadmap-2027.test.ts`; the day-59 streak
  census is re-derived from `git log origin/main`, and the blocked screenshot row (C-1226) rides
  with its 402 wall quoted from the receipt — all TODO, nothing pre-lit, zero spend.
- [docs/DEMO-WALKTHROUGH.md](docs/DEMO-WALKTHROUGH.md) — the demo film: a real screen
  capture of the live hub with a machine-readable chapter track (`screenshots/demo/`),
  narration pinned to the recording's actual timestamps, zero mocked data in the film;
  re-recorded 12-29 (C-1229) as the FULL year-end walk — all seven store-restorable
  surfaces, 21 surfaces, every filmed receipt lane-matched against the live SQLite store.
- `/landing` (`app/landing/page.tsx`) — the public landing page (C-1217): the front door
  for a first-time visitor — what the hub is, every lane it ships, the eight laws. Fully
  static, zero client JS, zero API calls; `lib/landing.ts` is its data and
  `lib/__tests__/landing.test.ts` pins it to the real nav.
- [AGENTS.md](AGENTS.md) — the security mandate the whole lane runs under.

## Technologies

- **Framework:** Next.js 14 (App Router), React 18, TypeScript
- **AI:** real Jev API and/or Vercel AI Gateway (`anthropic/claude-3-haiku`, fallback `amazon/nova-micro`)
- **Validation:** zod — the single source of truth for questions, answers, and API bodies
- **Charts:** Recharts · **Persistence:** node:sqlite · **Testing:** Vitest + Testing Library
- **Gallery shots:** Playwright headless Chromium, `scripts/screenshots.mjs`

## About

Built to explore structured LLM classification (Choice/Score/Noul), the Vercel AI Gateway,
and Next.js — turning fuzzy model output into typed, validated, chartable decisions, one
committed-and-**pushed** day at a time.
