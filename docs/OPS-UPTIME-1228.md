# OPS-UPTIME-1228 — the year-end audit: are the lanes up, is the deploy current, did GitHub see it?

**Row:** C-1228 (12-28) — Uptime + deploy check, all three lanes. **Zero spend** by
construction: loopback curls, local git reads, and ONE AI Gateway probe the budget wall
answers before any model runs. Raw evidence: `docs/OPS/receipts/uptime-2026-12-28.json`,
collected by `scripts/uptime.mjs`; every verdict below is decided in code by
`lib/uptime.ts` and re-read from the receipt bytes by `lib/__tests__/uptime.test.ts`
(receipts-before-prose, the C-1202 law, turned on the audit itself).

## The three lanes, probed

Window: Mon 2026-12-28, Pacific Time. All six probes answered HTTP 200 —
3 lanes up, 6 of 6 probes up, 0 degraded, 0 down. Worst-of fold per lane
(one slow route cannot average away a dead one; one dead route cannot
average away a lane).

| Lane | Probe (receipt label) | Target | Answer |
|---|---|---|---|
| C — Jev Expertise Hub (`:8094`) | `C home` | `/` | 200 · 63 ms |
| C | `C /bs` | `/bs` | 200 · 24 ms |
| C | `C /analytics` | `/analytics` | 200 · 8 ms |
| C | `C GET /api/analytics` | `/api/analytics` | 200 · 187 ms |
| T — LLM Tuner (`:8090`) | `T root` | `/` | 200 · 4 ms |
| S — Signal-ops (`:8091`) | `S root` | `/` | 200 · 3 ms |

Slowest answer of the run: 187 ms against the 4000 ms budget. The latency budget,
the expected status, and the worst-of fold are pinned constants in `lib/uptime.ts` —
the receipt stores only what the wire said; the code owns the ladder.

## Deploy checks (this repo) — 3 pass, 2 warn, 0 fail

1. **head-on-remote — PASS.** At collection, `git rev-parse HEAD` and
   `git ls-remote origin main` both read `c0979da`. Committed daily = PUSHED to
   GitHub; today that is measured, not remembered.
2. **tmux-classifier — PASS.** The `classifier` session is alive.
3. **csp-on-served-root — PASS.** The live root still ships its CSP (256 chars,
   `frame-ancestors` present) — the C-1212 law rides the deployed server, not just
   the source.
4. **build-freshness — WARN, and the warn is an ordering fact, not a lie.** The
   running build's `.next/BUILD_ID` predates the last build-relevant commit by 30
   seconds because a run builds its worktree BEFORE committing it. The server runs
   the committed code; the flag only says no rebuild has happened since.
5. **gateway-budget — WARN: still the 402 wall.** Re-probed 2026-12-28 (fourth
   consecutive day): `HTTP 402`, *"API key budget exceeded. Current spend: $20.03,
   limit: $20.00."* This keeps **C-1226 BLOCKED** (the 18 live rung-5 gallery shots
   are unbuyable; standing risk #4, Carlos unblock). The probe is zero-spend because
   the wall answers before any model runs — it is a `warn`, not a `fail`: the hub
   itself serves jev and every C-lane probe is green.

## The visibility audit — the year's ledger of days, derived not remembered

Window 12-01 → 12-27, partitioned by what the REMOTE's log (`git log origin/main`)
actually shows: **20 lit days, 7 dark days: 07, 09, 11, 16, 20, 22, 23** — the same
seven the year journal and the Best-of page name, re-derived here a fourth way. The
guard `isUptimeReport` recomputes the partition from the receipt's own date list, and
`visibleDaysMatchLog` refuses any report that disagrees with git: a dark day cannot be
relit here, and the C-1220 verb-window ban runs over this page in the suite (no
ship/land/push/visible claim may light a dark day).

**12-28 lit itself with this row's own push — never backdated.** The audit was
collected while 12-28 was still young; the day it books is `origin/main == HEAD` at
collection time (`c0979da`), and this row's commit is what makes 12-28 itself visible.

## What the audit changes going forward

- `node scripts/uptime.mjs` is re-runnable at zero cost by any future run — the same
  discipline the screenshot script (`scripts/screenshots.mjs`) follows: collect raw,
  decide in code, never trust the payload at the guard.
- The receipt name is dated (`docs/OPS/receipts/uptime-2026-12-28.json` pattern);
  a new run writes a new file, and history stays append-only. If credits return,
  `gateway-budget` flips to PASS and C-1226's unblock is proven by the receipt,
  not by hope.
