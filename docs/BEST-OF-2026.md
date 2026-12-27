# Best of 2026 — the gallery, curated

*Row C-1227 (calendar 12-27) — "Best-of-2026 gallery curation." This page spends nothing:
no screenshots taken, no model calls made, no gateway cents. The AI Gateway answered
`402 Payment Required` again when probed the morning of this write (2026-12-27), so the
honest December move is curation — pick what the year already earned, and pin every claim
to bytes on disk and objects in git. The teeth live in
[`lib/__tests__/best-of.test.ts`](lib/__tests__/best-of.test.ts): every shot cited must
exist as a real capture, every receipt named must sit on the shelf with the label the
prose gives it, every commit hash must resolve, every law name must match the README
verbatim, and the dark days named here must match `git log` exactly. A best-of that quietly
embellishes is a brochure; this one cannot.*

## The five picks

One shot per claim the hub makes about itself. The full wall is the README gallery (22
shots); these are the five a first-time visitor should be shown first.

| Shot | Lane | Why this one made the cut |
|------|------|---------------------------|
| ![BS detector](screenshots/11-bs.png) | `/bs` | The band-dominance flagship: the leaderboard ranks 49 bs items above 33 suspicious above 8 clean BY CONSTRUCTION (`score = BS_RANK×10 + intensity`, bands 10 apart), and the merged 90-stream walk books it in receipts — `918c7a1`, `6f0aa87`. |
| ![Tool dispatcher](screenshots/04-dispatch.png) | `/dispatch` | The agentic flagship: two code-side gates (plan 0.5, execute 0.85), a registry wall no model can talk past, and the live receipt that showed a held action never emitting — `15d21bb`, `a1520c3`, case study 01. |
| ![Emulated vs Jev harness](screenshots/09-harness.png) | `/harness` | The reason any of this is measurable: the same states through System One and the emulated gateway, agreement-as-correctness across all seven lanes, 263 items, one registry — `41ccdba`, `ffb49d6`. |
| ![Calibration](screenshots/16-calibration.png) | `/calibration` | The honesty surface: ten fixed bins, weighted ECE, empty bins SHOWN not skipped, and the Restored-from-SQLite banner earned by a real reload — `30e40a1`, deep dive `cd3a13a`. |
| ![Usage analytics](screenshots/21-analytics.png) | `/analytics` | Level 21, the year's last new lane: an anonymous click ledger whose guard re-derives every bucket from its own rows — `4a904b8`, with the timezone fix `fe129ec` underneath it. |

## The five receipts — one per case study

The case-study discipline (receipts before prose, digits pinned suite-side) produced fifteen
receipt files; these are the five that best show the range — three from live Jev runs in the
days credits existed, two labeled emulated walks from the days they didn't:

| Receipt | Label | The one line it buys |
|---------|-------|----------------------|
| `docs/CASE-STUDIES/receipts/dispatch-batch-2026-12-02.json` | LIVE jev | 11 planned / 7 executed / 4 held — the gates held in the wild. |
| `docs/CASE-STUDIES/receipts/router-batch-2026-12-03.json` | LIVE jev | $0.0105 saved on $0.0273 all-frontier (38.5%) — routing with a real ledger, not a vibes pie chart. |
| `docs/CASE-STUDIES/receipts/guardrails-boundary-2026-12-04.json` | LIVE jev | b1: the category floor ALONE forcing a review at severity 0.16 — floors don't negotiate. |
| `docs/CASE-STUDIES/receipts/memory-emulated-all-2026-12-24.json` | EMULATED | 9 of 14 rows wear the PII floor, five of them overriding a KEEP base — the destructive lane is unreachable by doubt. |
| `docs/CASE-STUDIES/receipts/bs-emulated-leaderboard-2026-12-24.json` | EMULATED | 49 rows ranked worst-first with the 24-club sorted by malice — dominance proven as arithmetic. |

Every one of these names resolves on the shelf
(`docs/CASE-STUDIES/receipts/`), and the LIVE/EMULATED labels are not decoration: a receipt
whose filename says `emulated` may never be described as live, and the suite enforces that
in both directions.

## The eight laws, each with its best demonstration

The README's laws section is the contract; this is the year's evidence for each:

1. **Verdicts in code** — UC#10's merge lane, structurally unreachable except by the clean
   ladder: floor + cap + doubt stacked still yields review, never merge (`e531cb1`).
2. **Never trust a payload** — the SQLite spike's law "THE STORE NEVER TRUSTS A PAYLOAD":
   liars refused at write AND counted at read, proven by killing and relaunching the
   server (`cf5b040`).
3. **Balanced receipts** — paste intake where `seen = kept + rejected + dupes + blanks +
   capDropped` holds by construction and refusals ride the receipt with row numbers
   (`d677bb0`).
4. **Batch ladder 5 → 10 → All** — the memory batch card where a non-rung limit is refused
   server-side and one boom never aborts the run (`e3cf7ea`).
5. **One export primitive** — the BS leaderboard through `lib/export.ts`: stable columns,
   3dp numbers, RFC quoting, rank riding the fold (`6f0aa87`).
6. **Agreement-as-correctness** — the calibration view graded against the harness, labeled
   honestly for what it is, never pretending agreement is ground truth (`30e40a1`).
7. **Ledger-not-vibes** — the cost dashboard re-pricing every run from receipts that carry
   their own rate sheet; history never re-prices itself under an edited sheet (`371baaf`).
8. **Committed daily = PUSHED to GitHub** — the C-1205 commit that sat unpushed overnight
   and was caught by step 2 of this very routine: dark days are often just unpushed work
   (`7d55030`).

## Three saves — when the laws caught the lies

- **The scanner ate its own canary.** The C-1212 security suite shipped with HEAD red:
  the secret scanner matched its own canary literal. Fixed by splitting the literal
  (`7be2061`), then made unforgivable with a bite-check proving all six live-key shapes are
  caught from synthetic-assembled keys (`c688f7e`). The never-weaken rule held: the test was
  right; the scanner was wrong.
- **The timezone fiction.** Analytics derived UTC day buckets by slicing the raw timestamp
  string, so `2026-12-22T01:00:00+05:30` booked a visit into a UTC day that never happened —
  and the store guard rubber-stamped it because the row was self-consistent against the raw
  text. Proven by probe first, then fixed: intake canonicalizes the instant before deriving
  anything, and the guard refuses non-canonical clocks as a fourth liar flavor (`fe129ec`).
- **The ghost ship date.** The recovered case-study draft claimed "burned 2026-12-24" —
  a date GitHub never saw for that pair. The law the docs enforce on themselves (C-1220's
  verb-window ban) turned on its own authors: the claim was corrected to the true push day
  BEFORE the commit (`586dc85`), and pinned so it cannot be restored quietly.

## Gallery provenance, shot by shot

The README gallery is 22 shots and its dates are facts, not vibes:

- Four shots — `00-home.png`, `16-calibration.png`, `17-cost.png`, `21-analytics.png` — were
  re-earned 2026-12-26 from that day's production rebuild, zero spend (store restores and a
  prerendered home; no mocked data).
- `/analytics` was shot 2026-12-20 with its slice SHIPPED 2026-12-21 — a capture date is a
  fact about the screen, a ship date is a claim about the remote.
- The other eighteen live rung-5 shots date to 2026-12-12.
- The full refresh (row C-1226) stays **BLOCKED**: the 402 was re-probed 2026-12-26 and
  again 2026-12-27. When credits return, re-capture is one `--live` flag away and the ledger
  will say which shots are paid.

## The year in floors

Claims here are floors (≥), pinned against the tree and git so they cannot rot upward
into fiction:

- **21 surfaces** — counted off the home cards (`app/page.tsx`), same count the README
  carries.
- **22 gallery shots**, **15 receipts on the shelf**, **five case studies** — counted off
  disk.
- **100+ visible commits** on trunk; the December ledger alone walks C-1201 through C-1227.
- **1,540+ green tests** (the raw `it()` census backs the floor; the executed suite runs
  higher).
- **Seven December dark days**, named: 12-07, 12-09, 12-11, 12-16, 12-20, 12-22, 12-23.
  The suite re-derives that set from `git log`, so this list — like every best-of pick above
  — is checked against the only court that matters: the remote.

## What this page is not

Not new work dressed as curation: nothing here ships a surface, a route, or a pixel. And
not a brochure: the five picks, the five receipts, the eight laws, and the three saves all
predate this page and survive tests that predate it too. The curation's only new artifact
is the pinning itself — which is, per this lane's own tradition, the point.
