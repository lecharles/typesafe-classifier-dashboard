# November 2026 retro — C lane (Jev Expertise Hub)

Month close per the 11-30 row: **v0.2 tag, retro from THIS ledger, December armed.**
Written 2026-11-30 (PT) from docs/COMMIT-TRAIN-C.md — every claim below traces to a
ledger row or a commit hash.

## The numbers

| Metric | 11-03 (start) | 11-30 (close) |
|---|---|---|
| Visible commits on GitHub (Nov) | — | 51 (in-train window; 60 calendar-month commits incl. the 11-02 bootstraps) |
| Test floor | 36 | 719 (+683, none weakened) |
| Home gallery surfaces | 4 | 17 (Level-1 → Level-17) |
| API route groups | 5 | 29 |
| Ledger rows shipped | — | 27 slices + this close |
| Dark days | streak broken 11-02 | 5 (see below) |

Test-count climb, as recorded in the ledger notes:
36 → 86 → 124 → 154 → 198 → 225 → 251 → 262 → 303 → 314 → 365 → 379 → 425 → 440 →
495 → 573 → 613 → 664 → 694 → 719. Every bump was additive: no existing test was ever
edited to make a day green.

## What shipped (by row — every ledger id in docs/COMMIT-TRAIN-C.md)

- **Experience upgrades** — D4 click-to-filter + drill-over (665b3ec), D5 provider
  toggle + ask-both (aaedb91), D6 confidence-gated routing (6c27106), D7 `?dev=1`
  dev view (1ff4719), D8 CSV/JSON export + run persistence (1ff4719).
- **The use-case gallery** — UC#1 tool-call dispatcher scaffold (15d21bb), UC#1-live
  dispatcher batch + exec gate (a1520c3), UC#2 model router (4b17b3d), UC#3
  guardrails (8f684b1), UC#4 citation checker (6d7c2c3), UC#5 RAG re-ranker
  (6d7c2c3), UC#6-scaffold memory curator (205e070), UC#6-live memory batch
  (e3cf7ea), UC#7 internet-BS unified (918c7a1), UC#7-leaderboard ranked BS +
  export (6f0aa87), UC#8 date/value extraction (9932317), UC#8-validator v2
  (b7bae54), UC#9 Twitch-style chat filter (52af4d6), UC#9-batch strike ledger
  (50c8526), UC#10 entity alignment / dedup (e531cb1).
- **The comparison harness** — D14 emulated-vs-Jev agreement page (41ccdba).
- **The data spine** — UC#10-persist SQLite results spike (cf5b040, the 11-23 row
  shipped 11-24's dark day; row id 11-24 in the ledger backfill note), the 11-25
  real-corpora upload with the official-API allowlist wall (37b7d64), the 11-26
  calibration view + ECE (30e40a1), the 11-27 cost/token dashboard (371baaf).
- **Hardening** — the 11-28 regression walk over all 17 surfaces (173e341), the
  11-29 accessibility / keyboard-nav pass (4849c84).

## The patterns that emerged (the lane's design DNA)

1. **Verdicts decided IN CODE.** Every lane is a rule ladder — absolute floors first
   (PII, conflict, malice), then the score ladder, then caps (weak evidence ROUTES,
   never punishes), then confidence demotion. Doubt always escapes toward review,
   never into a destructive action. The model proposes; the code decides.
2. **The store never trusts a payload.** Every persisted snapshot is re-derived by its
   own guard from its own rows; a report that lies about its own math is refused AT
   WRITE and cannot reload. Corrupt rows are COUNTED, never dropped.
3. **Batch discipline 5→10→All.** Non-rung limits are refused server-side; per-item
   error isolation means one boom never kills a batch; re-runs never double-count.
4. **Receipts balance by construction.** seen = kept + rejected + skipped + dropped,
   with 1-based row numbers on refusals. If the arithmetic can't lie, the UI can't
   lie through it.
5. **Exports ride the D8 pipeline.** One export primitive (toCSV/toJSON +
   ExportButtons), stable column order, totals on row 0 — every new surface inherits
   it instead of reinventing it.
6. **The ledger is the release note.** Commit-train notes carry test counts, live
   smoke results, shipped-chunk checks, and dark-day records. The retro writes itself
   from the ledger — that is by design.

## What went wrong (honest ledger)

- **5 dark days in the 11-03 → 11-30 window: 11-04, 11-05, 11-07, 11-24, 11-27.**
  - 11-04/11-05: D4/D5 were assumed to be "docs-only days" and never landed; burned
    as catch-up on 11-08.
  - 11-07: a run gap around the D7/D8 batch.
  - 11-24: **the exact failure mode the rule exists for** — the upload slice was
    staged in the worktree and never committed/pushed. Recovered same-day by burning
    two rows (37b7d64 + 30e40a1), one commit each, no backdating.
  - 11-27: unrecorded at the time (the queue was one day ahead and 11-28 shipped on
    schedule, but 11-27 itself never lit). Recorded here so the number is true.
- **Ledger rows went missing twice** (11-24 cf5b040, 11-28 173e341) even when the
  commits shipped — a commit with no ledger row is a half-shipped day. Fixed by
  backfilling rows dated by ACTUAL ship day, never backdated.
- **Unfinished drafts found in the worktree** (11-29): kept and finished rather than
  discarded — two real defects were fixed on the way (role="listitem" stealing the
  link role; an early-return defeating the focus re-entry law).
- **Dead PAT since 10-25** — GitHub API sync stayed dark all month; SSH pushes worked,
  so the streak survived on push, but issue/milestone sync is owed.

## Rules carried into December

1. Push is the commit. Every run ends with `git ls-remote origin main` == HEAD.
2. A run that burns ahead must still light its OWN calendar day (the 11-27 lesson:
   a one-day-ahead queue is not a substitute for today's push).
3. The ledger row lands in the same run as its commit — no half-shipped days.
4. Docs rows (case studies, retro, arming) are slice-grade work: they ship end-to-end
   WITH contract tests, like everything else on this lane.
5. Never backdate; never weaken a test; never build while the server is up.

## Tag

- **v0.2.0** — package 0.1.0 → 0.2.0 at month close, tagged on the release commit
  (this row), pushed to origin. v0.1 was the three-dashboard demo; v0.2 is the
  17-surface Jev Expertise Hub: gallery, data spine, and hardening, all decided in
  code, all exported, all persisted, all guarded.

December rows are armed in docs/COMMIT-TRAIN-DECEMBER.md; the train starts 12-01.
