# The streak, told by git — day 61 (2027-01-02)

Struck by **C-0102** (the 01-02 (Sat) row of the armed January train,
`docs/COMMIT-TRAIN-JANUARY.md`). The rule it counts against is Carlos',
verbatim: **committed daily = PUSHED to GitHub** — a local commit is worth
zero, and the only proof of any lit day is `git ls-remote origin main`
equaling HEAD, never a claim. Until today the streak lived as a paragraph
struck once per row (`docs/ROADMAP-2027.md`'s day-59 section,
`docs/COMMIT-TRAIN-JANUARY.md`'s day-60 section) — prose re-typed daily is
how numbers drift into memory. This page is the counter made STANDING: the
arithmetic is decided in code by `lib/streak.ts` and RE-DERIVED from
`git log origin/main` by `lib/__tests__/streak.test.ts` at every run, so
the numbers below are checked daily, not remembered.

## The day numbers — pinned arithmetic

2026-11-03 opened the train's calendar window — day 1, the arming run that
followed the 11-02 break. From there it is pure UTC calendar math, frozen
in `lib/streak.ts` and re-asserted by the suite each run:

| Calendar day | Train day | Lit by |
|---|---|---|
| 2026-11-03 | 1 | the arming run |
| 2026-12-31 | 59 | pushed+lit at 9753ab1 (year's last) |
| 2027-01-01 | 60 | pushed+lit at 03b17da (2027's first) |
| 2027-01-02 | 61 | lights with this run's push — origin/main decides, `git ls-remote` proves |
| 2027-01-31 | 90 | the month close's target (`docs/COMMIT-TRAIN-JANUARY.md` row C-0131) |

## The 2026 fact — a CLOSED window, twelve days named

Re-derived from the remote's own log over the fixed 11-03 → 12-31 window:
**47 lit / 12 dark**. November's five: 11-04, 11-05, 11-07, 11-24, 11-27.
December's seven: 12-07, 12-09, 12-11, 12-16, 12-20, 12-22, 12-23. The
window is closed: every January push lands in January, so this census is a
FIXED-WINDOW FACT — stable as the streak grows, never re-lit, never
relabeled. `lib/streak.ts` freezes the twelve in `DARK_2026` and the guard
in `isStreakLedger` refuses any ledger whose 2026 partition disagrees, so a
fiction that "relights" 11-24 fails like broken code, not like a typo.

## 2027, re-derived daily

The open ledger, counted the same way over the remote's dates:
**1 lit / 0 dark** through 2027-01-01 — the year opened lit and has not
looked back. Today (01-02) is PENDING, not lit: this module refuses to
count a closed-less day, and lighting belongs to `git ls-remote`, printed
after the push, never before. The unbroken run of lit closed days through
yesterday is **9** (12-24 onward; 12-23 stays dark, named, unforgiven). If
any closed 2027 day ever goes dark, `streak.test.ts` says so on every
subsequent run — dark days are caught, not curated.

## The debts that ride here

- **C-1226 stays BLOCKED.** The gateway wall was RE-PROBED at the start of
  this run — the ninth consecutive named day (12-26 → 01-02) — the same
  wall verbatim: `API key budget exceeded. Current spend: $20.03, limit:
  $20.00.` (receipt `docs/OPS/receipts/uptime-2026-12-28.json`, quoted by
  `docs/COMMIT-TRAIN-JANUARY.md`). Credits unblock it; relabeling never
  does. The retry row is armed as C-0107.
- The dead PAT is C-0106; the sourced-env flake is paid on C-0104 — the
  map puts them, this page only counts their train.

Statuses and hashes live in `docs/COMMIT-TRAIN-C.md` (January extension);
this page is arithmetic told by git, and the suite re-tells it daily.
