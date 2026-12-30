# 2026 retro — C lane (Jev Expertise Hub)

*Row C-1230 (calendar 12-30) — "2026 retro (C)". Written 2026-12-30 (Pacific)
FROM `docs/COMMIT-TRAIN-C.md`, `git log origin/main`, and the artifacts on disk —
never from memory. The pin suite (`lib/__tests__/retro-2026.test.ts`) re-derives
every digit below; a claim the suite cannot recompute does not belong on this page.*

## The numbers — 11-02 → 12-29, re-derived from the remote

| Metric | Open | Close (through the 12-29 build) |
|---|---|---|
| Visible commits on trunk | repo born 2026-09-23 (12 commits), October silent, train rolls 11-02 | **117** — 12 in Sept, 62 in Nov, 43 in Dec |
| Green tests | **36** | **1,614** on the 12-29 build (36 → 719 by the November close → 1,614 by 12-29); **1,600+** as a floor under the raw it() census |
| Home gallery surfaces | **4** | **21** (Level-1 playground → Level-21 analytics) |
| API route groups under `app/api/` | **5** | **37** |
| Case studies / receipts on the shelf / gallery shots | 0 / 0 / stale gallery | **5 / 15 / 22** — three studies LIVE, two EMULATED, labeled as such |
| Demo film | a 20-surface era artifact | **11 beats, 2,517,903 bytes**, every filmed run id lane-matched against the live SQLite store |
| Release | the three-dashboard demo | **v0.2.0**, tagged on the 11-30 month close |
| Lit / dark days, train window 11-02 → 12-29 | streak broken 11-02 | **46 lit / 12 dark** — every dark day named below |

Not one existing assertion was weakened anywhere on the climb. Where a test went
red, the fix was the code or the doc — C-1223 matched a draft test to the bin
math, C-1222 corrected the DOC's misquote of `BS_NOTE.clean`, and C-1212's own
follow-up caught a scanner eating its canary literal.

## What December shipped, row by row

Thirty-one rows were armed 11-30 verbatim from the calendar. Through the 12-29
build, twenty-nine had been reached: **28 SHIPPED, 1 BLOCKED** — and the blocked
one is recorded blocked, not relabeled. Status and hash below are diffed
cell-for-cell against the ledger by the pin suite; every hash resolves in git.

| Row | Slice | Status | Commit | Ship day (PT) |
|---|---|---|---|---|
| C-1201 | Vercel one-click deploy prep — the env contract scan + the /tmp store flip | SHIPPED | f0cc528 | 12-01 |
| C-1202 | Case study #1 — tool-call dispatcher, live receipts before prose | SHIPPED | 70f1887 | 12-02 |
| C-1203 | Case study #2 — model router, the 38.5% savings pinned digit-for-digit | SHIPPED | aee5388 | 12-03 |
| C-1204 | Case study #3 — guardrails, the floors flagship | SHIPPED | f41753c | 12-04 |
| C-1205 | Comparison harness v2 — agreement + calibration across all seven lanes | SHIPPED | ffb49d6 | 12-05 |
| C-1206 | README rewritten as a contract; 18 fresh live-hub captures | SHIPPED | 7d55030 | 12-06 |
| C-1207 | Hierarchical classification — beam over Choice probs (Level-18) | SHIPPED | 04cba40 | 12-08 |
| C-1208 | UC#11 skill-suggestion for agent catalogs (Level-19) | SHIPPED | 144c29d | 12-10 |
| C-1209 | Intelliprompter prototype — live transcript tick-off (Level-20) | SHIPPED | 74c4786 | 12-12 |
| C-1210 | Box-questions spike — intake floor + routing header, no surface armed | SHIPPED | 6a5855a | 12-12 |
| C-1211 | Perf pass — p50/p95 receipts, the cache honesty rule, bundle floors | SHIPPED | 06f28a1 | 12-13 |
| C-1212 | Security review — canary-proven keys, CSP on the served root, dep audit | SHIPPED | ff485d9 | 12-13 |
| C-1213 | Demo video walkthrough — recorded off the running hub, chapters from the film | SHIPPED | 663411b | 12-15 |
| C-1214 | Test coverage push — ≥90% on `lib/`, all four metrics, gate made durable | SHIPPED | 5df8a38 | 12-17 |
| C-1215 | Paste-in "bring your own data" on every paste gallery | SHIPPED | d677bb0 | 12-18 |
| C-1216 | Live YouTube via the official API — strict refusal lane, never a sample in disguise | SHIPPED | 53b044b | 12-19 |
| C-1217 | Public landing page — honest-static, zero client JS, zero digit claims that can rot | SHIPPED | cf7e5b0 | 12-19 |
| C-1218 | Usage analytics — Level-21, the year's last new lane | SHIPPED | 4a904b8 | 12-21 |
| C-1219 | Bug bash #1 — live sweeps + the timezone-fiction fix | SHIPPED | fe129ec | 12-21 |
| C-1220 | Bug bash #2 — the docs' ghost ship date caught by the lane's own law | SHIPPED | 3e19841 | 12-21 |
| C-1221 | Case study #4 — memory curator, byte-reproducible promoted to theorem | SHIPPED | 586dc85 | 12-25 |
| C-1222 | Case study #5 — Internet-BS detector, band dominance as arithmetic | SHIPPED | a4cc3f2 | 12-25 |
| C-1223 | Calibration deep-dive — the Brier identity completed in code | SHIPPED | cd3a13a | 12-24 |
| C-1224 | Docs + tests — the no-orphan-docs law earns its teeth | SHIPPED | 7819c72 | 12-26 |
| C-1225 | Year journal — lit/dark partitions re-derived from git itself | SHIPPED | 39d02e9 | 12-25 |
| C-1226 | Screenshot refresh — four zero-spend surfaces re-earned; full gallery stuck at the wall | BLOCKED | 1c39ee4 | 12-26 |
| C-1227 | Best-of-2026 curation — every digit re-read from the receipt bytes | SHIPPED | 16b10f1 | 12-27 |
| C-1228 | Uptime + deploy audit — all three lanes, decided IN CODE | SHIPPED | 983c165 | 12-28 |
| C-1229 | Year-end demo re-record — the film matches the 21-surface hub, 7 restored lanes in frame | SHIPPED | 17e5f00 | 12-29 |

Today's row, C-1230, is this page; tomorrow's, C-1231, arms the January roadmap
with the streak commit. Nothing on this page was lit retroactively.

## The twelve dark days, named

November's five: 11-04, 11-05, 11-07, 11-24, 11-27. December's seven: 12-07,
12-09, 12-11, 12-16, 12-20, 12-22, 12-23. Not one of those twelve days lost
work: every unfinished slice survived as a draft or an unpushed commit, was
completed and verified, and reached the remote on the next lit day. One commit
per row. Never backdated. Every single dark day, both months, had the identical
anatomy: **the roadmap was never the failure — the last mile was.** Work
finished, committed locally, and never pushed (or never even committed). Three
receipts:

- 12-05 was a NEAR miss caught in minutes by the daily routine's step 2 — the
  harness-v2 commit sat unpushed overnight; pushing first made it visible with
  its true author date intact. "Dark days are often just unpushed work."
- The 12-20 gap was the whole analytics slice UNCOMMITTED in the worktree; the
  12-21 run finished it, then burned C-1219 and C-1220 catch-up, one each.
- The 12-22/12-23 gap left the case-study family and the deep-dive as drafts;
  the 12-24 and 12-25 runs recovered them — receipts re-generated
  sha256-identical before a word of prose was trusted.

Also honest about the housekeeping: ledger table lines went missing twice even
when the commits shipped (C-1214…C-1217, C-1223 — backfilled later, dated by
actual ship day), and two docs carried GHOST SHIP DATES naming days the remote
never saw (caught by the lane's own verb-window ban — the law turned on its own
authors and the DOC was fixed both times).

## The wall — re-probed a sixth consecutive named day

The AI Gateway has answered `402` since 12-24. Re-probed at this run's start
(12-30), the wall text verbatim: **"API key budget exceeded. Current spend:
$20.03, limit: $20.00"** — the identical string the 12-28 audit receipted. That
is why C-1226's eighteen live rung-5 shots stay unrefreshed (row recorded
BLOCKED, partial shipped), why the December case-study receipts after 12-21 are
deterministic emulated walks labeled as such, and why the demo's playground beat
films the hub surfacing its own 402 rather than a faked answer. The unblock is
Carlos' — standing risk #4; when credits return the re-capture is one flag away.

## The laws, re-proven

The eight laws this hub runs on (names diffed against the README verbatim):

1. **Verdicts in code.** December added five more rule ladders (hierarchy,
   skills, iprompter, box-questions, analytics) — floors first, doubt never
   escalates into a destructive lane.
2. **Never trust a payload.** Every new store guard RECOMPUTES its own report;
   liars are refused at write AND counted at read — the uptime audit's guard
   refuses eleven liar flavors by name.
3. **Balanced receipts.** Seen = kept + refused + counted, structurally; the
   analytics lane books its intake even when its own clock lies.
4. **Batch ladder 5 → 10 → All.** Non-rung limits refused server-side on every
   December lane, same contract since UC#6.
5. **One export primitive.** Every new table leaves through the D8 pipeline —
   lane by lane, column order pinned.
6. **Agreement-as-correctness.** The calibration lane grades against the real
   Jev API through the harness, and December's deep-dive completed the Brier
   identity IN CODE.
7. **Ledger-not-vibes.** The cost lane re-prices every run from receipts that
   travel with their own rate sheet; the case studies re-price through
   `lib/cost.ts` at stored defaults.
8. **Committed daily = pushed to GitHub.** December's seven dark days were
   violations of this law, not of the roadmap — and the recovery discipline
   (step 2 pushes before it builds) is exactly why nothing LOST shipped dark.

## Carried into 2027

1. Push is the commit: `git ls-remote origin main` == `HEAD`, proven in every
   run's final act — the 12-28 audit turned the rule into a receipt.
2. Light your OWN calendar day before burning ahead — a one-day-ahead queue is
   not a substitute for today's push. November wrote that law; December paid for
   the lesson again in the 12-20 gap.
3. The ledger row lands in the same run as its commit — no half-shipped days.
4. Docs are slice-grade: receipts before prose, every digit re-read by a suite,
   and the verb-window ban now guards the history pages themselves.
5. Blocked stays blocked — C-1226 remains open; credits unblock it, relabeling
   never does.
6. The dead PAT (since 10-25) still owes issue/milestone sync; SSH pushes kept
   the visible streak alive all year.

*December closed its ledger at 28 SHIPPED, 1 BLOCKED, zero days dark since
12-24, and the whole year's history re-derivable from the remote — which is the
only court that matters.*
