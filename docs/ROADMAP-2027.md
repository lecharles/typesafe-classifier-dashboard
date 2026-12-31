# ROADMAP-2027 — the C lane (Jev Expertise Hub) January train draft

Drafted 2026-12-31 by C-1231, the last dated row of
docs/ROADMAP-YEAR-END.md. That calendar's column C stops at 12-31, so from here
the queue had no map — this file is the map: 31 dated rows, all TODO, each one
citing a verbatim source anchor from documents this lane already earned.
`lib/__tests__/roadmap-2027.test.ts` re-reads every anchor from its source
file at test time — a January row that cannot point at a ROADMAP-V2 theme, a
retro carry-rule, a standing risk, or an open debt goes red. Receipts before
prose applies to roadmaps too: no themeless rows, no phantom sources, no
pre-lit status. Weekend rows are Light (docs/tests/polish), per the streak
rule the year kept.

## Day 59 — the streak, told by git

The train's calendar window opened 11-03 — day 1, the arming run that followed
the 11-02 break — and 12-31 is day 59. Re-derived from `git log origin/main`:
**46 lit / 12 dark** over the fixed 11-03→12-30 window. November's five:
11-04, 11-05, 11-07, 11-24, 11-27. December's seven: 12-07, 12-09, 12-11,
12-16, 12-20, 12-22, 12-23. Today goes lit-47 with this commit's push — the
proof is `git ls-remote origin main` == HEAD, never a claim, and the day
counter is recomputed by the suite rather than remembered. The December ledger
now closes its 30 reached rows at 29 SHIPPED + 1 honest BLOCKED through 12-30,
and nothing on this page was lit retroactively.

## Debts the January train inherits

1. **C-1226 stays BLOCKED** — the screenshot refresh needs gateway credits;
   the 402 was re-probed at this run's start, seventh consecutive named day,
   same wall verbatim (`API key budget exceeded. Current spend: $20.03, limit:
   $20.00.` — receipt `docs/OPS/receipts/uptime-2026-12-28.json`). Credits
   unblock it, relabeling never does.
2. **The dead PAT** (standing risk #2) — the issue/milestone sync has been dark
   since 10-25; SSH pushes kept the streak's visible record honest all year.
3. **The sourced-env flake** — no-key tests read an ambient AI_GATEWAY_API_KEY
   in a sourced-secrets shell (the 12-28 and 12-30 run notes name it); green in
   a clean env, owed a fix, January pays it.

## Sources — the registry

Every anchor below must appear VERBATIM (whitespace-insensitive) in the named
file; the rows in the January table cite these ids only. A source nobody cites
is a phantom and fails; a citation with no registry entry is a lie and fails.

| Src | Anchor (verbatim substring) | File |
|-----|-----------------------------|------|
| ARM | DRAFT→TODO VERBATIM from the calendar | docs/COMMIT-TRAIN-C.md |
| CARRY-1 | Push is the commit | docs/RETRO-2026.md |
| CARRY-2 | Light your OWN calendar day | docs/RETRO-2026.md |
| CARRY-3 | The ledger row lands in the same run as its commit | docs/RETRO-2026.md |
| CARRY-4 | receipts before prose | docs/RETRO-2026.md |
| CARRY-5 | Blocked stays blocked | docs/RETRO-2026.md |
| CARRY-6 | The dead PAT (since 10-25) still owes issue/milestone sync | docs/RETRO-2026.md |
| RISK-2 | PAT dead since 10-25 | docs/ROADMAP-YEAR-END.md |
| RISK-4 | Gateway credits | docs/ROADMAP-YEAR-END.md |
| TRACK-A | audit and upgrade every dashboard | docs/ROADMAP-V2.md |
| TRACK-B | see the full Jev payload behind every screen | docs/ROADMAP-V2.md |
| TRACK-C | C. Use-case gallery | docs/ROADMAP-V2.md |
| STRETCH | persistence/SQLite, real corpora upload, calibration view, one-click deploy | docs/ROADMAP-V2.md |
| FILTER-STATE | fed from the same filter state | docs/ROADMAP-V2.md |
| EXPORT | CSV/JSON export of results incl. probabilities | docs/ROADMAP-V2.md |
| NOAUTH | no auth yet | docs/ROADMAP-V2.md |
| ENTITY | Entity alignment / dedup | docs/ROADMAP-V2.md |
| BOXQ | danger-zone header | docs/ROADMAP-V2.md |
| HIER | beam search over Choice probabilities | docs/ROADMAP-V2.md |
| DEBT-C1226 | API key budget exceeded. Current spend: $20.03, limit: $20.00 | docs/OPS/receipts/uptime-2026-12-28.json |
| DEBT-FLAKE | AI_GATEWAY_API_KEY bleeding into the no-key tests | docs/COMMIT-TRAIN-C.md |
| SEC | re-open triggers | docs/COMMIT-TRAIN-C.md |
| V02 | package 0.1.0→0.2.0 | docs/COMMIT-TRAIN-C.md |
| CLOSE | Month close: v0.2 tag, November retro, December draft | docs/ROADMAP-YEAR-END.md |

## January 2027 — the daily rows (column C, all TODO)

| Date | Row | Slice | Sources | Status |
|------|-----|-------|---------|--------|
| 2027-01-01 (Fri) | C-0101 | Arm the January train — COMMIT-TRAIN-JANUARY.md armed from this roadmap row-for-row, the 11-30 close's own discipline; day-60 streak ledger with its pushed hashes | SRC:ARM;SRC:CARRY-1 | TODO |
| 2027-01-02 (Sat) | C-0102 | Light: streak ledger, day 61 — 2027's lit/dark re-derived daily from `git log origin/main`; the 2026 twelve stay a fixed-window fact | SRC:CARRY-2 | TODO |
| 2027-01-03 (Sun) | C-0103 | Light: ledger CI teeth — generalize the retro's no-backdating sweep into a standing suite: every SHIPPED row's hash must resolve on origin/main and its date must be a lit day | SRC:CARRY-3 | TODO |
| 2027-01-04 (Mon) | C-0104 | Kill the sourced-env flake — every no-key test proves independence from an ambient AI_GATEWAY_API_KEY; green in BOTH shells or say which is which | SRC:DEBT-FLAKE | TODO |
| 2027-01-05 (Tue) | C-0105 | Uptime receipts go weekly — `scripts/uptime.mjs` runs Mondays, uptime-2027-*.json lands in docs/OPS/receipts/, head-on-remote equality machine-checked | SRC:CARRY-1 | TODO |
| 2027-01-06 (Wed) | C-0106 | Resurrect the PAT (standing risk #2) — fresh PAT, the issue/milestone sync backfill runs, the ledger tells the 401 story honestly | SRC:RISK-2;SRC:CARRY-6 | TODO |
| 2027-01-07 (Thu) | C-0107 | C-1226 retry day — re-probe the gateway; credits live ⇒ the full rung-5 gallery refresh, shot-by-shot receipts; still 402 ⇒ re-probe line recorded, row stays BLOCKED | SRC:DEBT-C1226;SRC:CARRY-5 | TODO |
| 2027-01-08 (Fri) | C-0108 | v0.3.0-rc prep — a version contract test (package.json == the ledger's claim) + the changelog seeded from the December ledger | SRC:V02 | TODO |
| 2027-01-09 (Sat) | C-0109 | Light: box-questions decision ADR — arm as a surface or retire the spike, decided by the C-1210 spike's own findings | SRC:BOXQ | TODO |
| 2027-01-10 (Sun) | C-0110 | Light: hierarchy promotion decision — the C-1207 experiment becomes a lane with a dashboard or is archived with its evidence | SRC:HIER | TODO |
| 2027-01-11 (Mon) | C-0111 | Track B completion sweep — every surface carries RawIO's exact request/response/latency; any gap wired closed in the same commit | SRC:TRACK-B | TODO |
| 2027-01-12 (Tue) | C-0112 | One filter state — all stats/tables/charts share a filter state; chart→table→detail drill paths land on the lanes that still lack them | SRC:FILTER-STATE;SRC:TRACK-A | TODO |
| 2027-01-13 (Wed) | C-0113 | Export parity — CSV/JSON with probabilities for calibration/cost/analytics, the original export gap extended to the newest lanes | SRC:EXPORT | TODO |
| 2027-01-14 (Thu) | C-0114 | Comparison harness v3 — agreement re-run across all datasets against the year-end hub; the emulated column always ships, the jev column only with credits | SRC:TRACK-C | TODO |
| 2027-01-15 (Fri) | C-0115 | Case study #6 — entity alignment/dedup: receipts first from runs already on disk, prose after | SRC:TRACK-C;SRC:CARRY-4;SRC:ENTITY | TODO |
| 2027-01-16 (Sat) | C-0116 | Light: zero-spend screenshot attempt #2 — re-earn the restorable surfaces from the day's production rebuild; provenance rewritten shot-by-shot | SRC:DEBT-C1226;SRC:CARRY-5 | TODO |
| 2027-01-17 (Sun) | C-0117 | Light: accessibility + keyboard-nav pass re-run over the 21-surface census, gaps fixed with teeth | SRC:TRACK-A | TODO |
| 2027-01-18 (Mon) | C-0118 | Perf pass #2 — bundle sizes and batch latencies re-measured against the 21-surface build; the C-1211 bands re-told honestly | SRC:TRACK-A | TODO |
| 2027-01-19 (Tue) | C-0119 | Security re-open day — every deferred dep-audit finding checked against its named trigger; CSP still on the served root; key-handling canary re-run | SRC:SEC | TODO |
| 2027-01-20 (Wed) | C-0120 | Persistence ADR — the SQLite store's next step: keep, split, or Postgres; the decision lands as an ADR with teeth | SRC:STRETCH | TODO |
| 2027-01-21 (Thu) | C-0121 | README + landing truth pass — the front door matches the 21-surface hub; docs-gallery teeth extended to 2027 copy | SRC:TRACK-A | TODO |
| 2027-01-22 (Fri) | C-0122 | Usage analytics v2 — week-over-week rollups + a lane-interest trend from the click ledger | SRC:TRACK-A | TODO |
| 2027-01-23 (Sat) | C-0123 | Light: coverage push #2 — the lib/ floor re-measured; the coverage-edges suites env-clean | SRC:DEBT-FLAKE | TODO |
| 2027-01-24 (Sun) | C-0124 | Light: onboarding recipes polish — the README quickstart dogfooded click-path against the current hub | SRC:TRACK-A | TODO |
| 2027-01-25 (Mon) | C-0125 | Budget alerting on the cost lane — the gateway-budget receipt makes the 402 wall announce itself instead of being discovered at run start | SRC:RISK-4 | TODO |
| 2027-01-26 (Tue) | C-0126 | Backup/restore drill — snapshot `data/results.db`, restore into scratch, every store-restorable lane proven to reload; the drill lands as a receipt | SRC:STRETCH | TODO |
| 2027-01-27 (Wed) | C-0127 | Official-API intake #2 — pick and spike the next real corpus after YouTube; official APIs only, scraping still off the table | SRC:STRETCH | TODO |
| 2027-01-28 (Thu) | C-0128 | Revisit the auth non-goal — "no auth yet" against a public :8094: a decision ADR either way, the non-goal changes only in writing | SRC:NOAUTH | TODO |
| 2027-01-29 (Fri) | C-0129 | Case study #7 — date/value extraction: the validate-in-code story, receipts already on disk | SRC:TRACK-C;SRC:CARRY-4 | TODO |
| 2027-01-30 (Sat) | C-0130 | Month close (docs): v0.3 tag, January retro written FROM the ledger, February rows armed verbatim — the 11-30 close's shape | SRC:CLOSE | TODO |
| 2027-01-31 (Sun) | C-0131 | Light: day-90 streak ledger — the train's 90th calendar day re-derived from origin/main; February preview | SRC:CARRY-2 | TODO |

*Armed by C-1231 on 2026-12-31 (day 59). Nothing here is lit; lighting is what
origin/main says, in `docs/COMMIT-TRAIN-C.md`, one push at a time.*
