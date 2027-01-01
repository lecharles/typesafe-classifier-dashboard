# C-lane January train — ARMED 2027-01-01 (C-0101, day 60 of the train)

Source: docs/ROADMAP-2027.md, January table, column C. Armed DRAFT → **TODO**
row-for-row VERBATIM from that map — the 11-30 month close's own discipline
(docs/COMMIT-TRAIN-DECEMBER.md is the precedent this page mirrors): the roadmap
plans, origin/main decides. Oldest-first, one visible push per calendar day,
no backdating — the retro's carry-rules (docs/RETRO-2026.md, "Carried into
2027") ride the new year unchanged.

## Day 60 — the streak, told by git

The train's calendar window opened 11-03 — day 1 — and 2026 closed at day 59:
12-31, pushed 9753ab1 on 12-31 and lit by it. This page's own push makes
today, 2027-01-01, day 60. Re-derived from `git log origin/main` over the FIXED 11-03→12-31
window: **47 lit / 12 dark** — November's five: 11-04, 11-05, 11-07, 11-24,
11-27. December's seven: 12-07, 12-09, 12-11, 12-16, 12-20, 12-22, 12-23. The
twelve stay the year's fixed-window fact; January adds none. The counter is
recomputed by the suite at every run, never remembered, and the proof of any
lit day is `git ls-remote origin main` — never a claim.

Statuses: TODO → SHIPPED (with hash + PT date in docs/COMMIT-TRAIN-C.md's
January extension — this page stays the all-TODO snapshot). Gate reminders
from the map: weekend rows are Light (docs/tests/polish); the gateway-credit
watch (standing risk #4) applies to every spend-bearing row.

| Date | Row | Slice | Status |
|------|-----|-------|--------|
| 01-01 (Fri) | C-0101 | Arm the January train — COMMIT-TRAIN-JANUARY.md armed from this roadmap row-for-row, the 11-30 close's own discipline; day-60 streak ledger with its pushed hashes | TODO |
| 01-02 (Sat) | C-0102 | Light: streak ledger, day 61 — 2027's lit/dark re-derived daily from `git log origin/main`; the 2026 twelve stay a fixed-window fact | TODO |
| 01-03 (Sun) | C-0103 | Light: ledger CI teeth — generalize the retro's no-backdating sweep into a standing suite: every SHIPPED row's hash must resolve on origin/main and its date must be a lit day | TODO |
| 01-04 (Mon) | C-0104 | Kill the sourced-env flake — every no-key test proves independence from an ambient AI_GATEWAY_API_KEY; green in BOTH shells or say which is which | TODO |
| 01-05 (Tue) | C-0105 | Uptime receipts go weekly — `scripts/uptime.mjs` runs Mondays, uptime-2027-*.json lands in docs/OPS/receipts/, head-on-remote equality machine-checked | TODO |
| 01-06 (Wed) | C-0106 | Resurrect the PAT (standing risk #2) — fresh PAT, the issue/milestone sync backfill runs, the ledger tells the 401 story honestly | TODO |
| 01-07 (Thu) | C-0107 | C-1226 retry day — re-probe the gateway; credits live ⇒ the full rung-5 gallery refresh, shot-by-shot receipts; still 402 ⇒ re-probe line recorded, row stays BLOCKED | TODO |
| 01-08 (Fri) | C-0108 | v0.3.0-rc prep — a version contract test (package.json == the ledger's claim) + the changelog seeded from the December ledger | TODO |
| 01-09 (Sat) | C-0109 | Light: box-questions decision ADR — arm as a surface or retire the spike, decided by the C-1210 spike's own findings | TODO |
| 01-10 (Sun) | C-0110 | Light: hierarchy promotion decision — the C-1207 experiment becomes a lane with a dashboard or is archived with its evidence | TODO |
| 01-11 (Mon) | C-0111 | Track B completion sweep — every surface carries RawIO's exact request/response/latency; any gap wired closed in the same commit | TODO |
| 01-12 (Tue) | C-0112 | One filter state — all stats/tables/charts share a filter state; chart→table→detail drill paths land on the lanes that still lack them | TODO |
| 01-13 (Wed) | C-0113 | Export parity — CSV/JSON with probabilities for calibration/cost/analytics, the original export gap extended to the newest lanes | TODO |
| 01-14 (Thu) | C-0114 | Comparison harness v3 — agreement re-run across all datasets against the year-end hub; the emulated column always ships, the jev column only with credits | TODO |
| 01-15 (Fri) | C-0115 | Case study #6 — entity alignment/dedup: receipts first from runs already on disk, prose after | TODO |
| 01-16 (Sat) | C-0116 | Light: zero-spend screenshot attempt #2 — re-earn the restorable surfaces from the day's production rebuild; provenance rewritten shot-by-shot | TODO |
| 01-17 (Sun) | C-0117 | Light: accessibility + keyboard-nav pass re-run over the 21-surface census, gaps fixed with teeth | TODO |
| 01-18 (Mon) | C-0118 | Perf pass #2 — bundle sizes and batch latencies re-measured against the 21-surface build; the C-1211 bands re-told honestly | TODO |
| 01-19 (Tue) | C-0119 | Security re-open day — every deferred dep-audit finding checked against its named trigger; CSP still on the served root; key-handling canary re-run | TODO |
| 01-20 (Wed) | C-0120 | Persistence ADR — the SQLite store's next step: keep, split, or Postgres; the decision lands as an ADR with teeth | TODO |
| 01-21 (Thu) | C-0121 | README + landing truth pass — the front door matches the 21-surface hub; docs-gallery teeth extended to 2027 copy | TODO |
| 01-22 (Fri) | C-0122 | Usage analytics v2 — week-over-week rollups + a lane-interest trend from the click ledger | TODO |
| 01-23 (Sat) | C-0123 | Light: coverage push #2 — the lib/ floor re-measured; the coverage-edges suites env-clean | TODO |
| 01-24 (Sun) | C-0124 | Light: onboarding recipes polish — the README quickstart dogfooded click-path against the current hub | TODO |
| 01-25 (Mon) | C-0125 | Budget alerting on the cost lane — the gateway-budget receipt makes the 402 wall announce itself instead of being discovered at run start | TODO |
| 01-26 (Tue) | C-0126 | Backup/restore drill — snapshot `data/results.db`, restore into scratch, every store-restorable lane proven to reload; the drill lands as a receipt | TODO |
| 01-27 (Wed) | C-0127 | Official-API intake #2 — pick and spike the next real corpus after YouTube; official APIs only, scraping still off the table | TODO |
| 01-28 (Thu) | C-0128 | Revisit the auth non-goal — "no auth yet" against a public :8094: a decision ADR either way, the non-goal changes only in writing | TODO |
| 01-29 (Fri) | C-0129 | Case study #7 — date/value extraction: the validate-in-code story, receipts already on disk | TODO |
| 01-30 (Sat) | C-0130 | Month close (docs): v0.3 tag, January retro written FROM the ledger, February rows armed verbatim — the 11-30 close's shape | TODO |
| 01-31 (Sun) | C-0131 | Light: day-90 streak ledger — the train's 90th calendar day re-derived from origin/main; February preview | TODO |
## Notes for the runner

- Inherited debts, armed where the map puts them: **C-1226 stays BLOCKED** at
  the gateway wall — re-probed at this run's start, eighth consecutive named
  day (12-26 through 01-01), same wall verbatim ("API key budget exceeded.
  Current spend: $20.03, limit: $20.00." — receipt
  docs/OPS/receipts/uptime-2026-12-28.json). Credits unblock it, relabeling
  never does; the retry row is C-0107. The dead PAT (standing risk #2) is
  C-0106; the sourced-env flake is paid on C-0104.
- Verbatim means verbatim: lib/__tests__/january-train.test.ts re-reads this
  table against docs/ROADMAP-2027.md at test time — a title that drifts,
  invents, or reorders goes red like broken code. The map's own registry
  teeth ride in lib/__tests__/roadmap-2027.test.ts.
- Zero-spend by default: curls, docs, tests, and reads of git are free;
  anything that costs gateway tokens is named as such on its row (C-0107,
  C-0116) and needs credits first.
- Catch-up rule unchanged: missed day → burn up to 3 oldest rows, ONE COMMIT
  EACH, updating the ledger's statuses + hashes in the same run; never
  backdate. committed daily = PUSHED to GitHub — a local commit is worth zero,
  and a calendar day must never go dark.
