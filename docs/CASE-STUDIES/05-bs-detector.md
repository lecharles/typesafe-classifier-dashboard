# Case study #5 — Internet-BS detector (the band-dominance flagship)

*Ledger row: C-1222 (calendar 12-22) — burned 2026-12-25 in the catch-up (12-22/12-23 days went dark; shipped date is the push date, never backdated).*
*Feature row it studies: UC#7 (11-18 on the calendar, unified detector shipped 11-16 as 918c7a1, leaderboard 11-17 as 6f0aa87).*
*Surfaces: `/bs` · `lib/bs.ts` · `POST /api/bs` · `POST /api/bs-batch` · corpora `data/emails.ts` + `data/youtube.ts` (the SAME states the two live dashboards classify, merged).*
*Receipts: `docs/CASE-STUDIES/receipts/bs-emulated-batch5-2026-12-24.json` · `bs-emulated-all-2026-12-24.json` · `bs-emulated-leaderboard-2026-12-24.json` — DETERMINISTIC EMULATED WALKS (`gallery-walk-emulated`, zero model calls, zero spend, byte-reproducible). NOT live-jev receipts: the AI Gateway answered `402 Payment Required` to every live probe on 2026-12-24 (standing risk #4 — re-probed on the ship date 2026-12-25: still 402), so the study documents the LADDER — which rules fire on which declared signals — and says out loud that classifier quality is not on trial here.*
*Pin: `lib/__tests__/case-studies-bs.test.ts` — every number below is re-summed from the receipt items and every reasons line is re-derived by replaying `decideBsVerdict` per row; if the prose and the code ever disagree, the suite goes red.*

## The problem

Spam screening and clickbait detection were two dashboards asking the same
question of two media. The unified lane welds them into ONE detector over the
merged 90-item stream (40 email subjects+bodies + 50 video titles+descriptions),
because the question is not "is this an email" — it is "is this content lying
at me." Three typed primitives answer it in one classify call — intensity
(Score, `straight talk → blatant BS`), deceptive intent (Noul), and DELIVERY
(Noul: does the content actually pay off its promise) — and CODE decides
**clean / suspicious / bs**.

The leaderboard row (6f0aa87) added the other half of the claim: rank the
stream WORST FIRST with one number, and make it so a clean can NEVER outrank
bait BY CONSTRUCTION — score = verdict rank ×10 + intensity, bands 10 apart,
intensity in [0, 5). No weight to tune, no model write to exploit.

## The verdicts

| verdict | rank | badge | note |
|---|---|---|---|
| clean | 0 | good | reads straight — nothing to squash |
| suspicious | 1 | warn | bait-adjacent; worth a human squint before amplifying |
| bs | 2 | bad | flagged internet junk — squash it |

## The gates (defaults shipped in `lib/bs.ts`)

| gate | value | meaning |
|---|---|---|
| bsAt | 3.5 | intensity at or above this is BS outright |
| cleanAt | 1.0 | intensity at or below this CAN be clean |
| maliceBlockAt | 0.6 | malice probability at or above this is BS, whatever the ladder says |
| payoffFloor | 0.5 | payoff probability below this caps CLEAN to SUSPICIOUS |
| lowConfBump | 0.6 | confidence below this caps CLEAN to SUSPICIOUS |

Rule order: intensity ladder → **malice floor** (absolute) → payoff cap →
confidence demotion. Both cap and demotion move CLEAN toward suspicious ONLY —
doubt never escalates an item INTO bs, and a bs base is already squashed so
the cap leaves it alone. Same one-way-hatch discipline as memory, mirrored.

## The walk (emulated, 2026-12-24, zero spend)

| rung | screened | clean | suspicious | bs | errors | tokens in/out |
|---|---|---|---|---|---|---|
| 5 | 5 | 0 | 2 | 3 | 0 | 730 / 200 |
| All | 90 | 8 | 33 | 49 | 0 | 11928 / 3508 |

Rung 5 is the first five of the MERGED stream — all email (e01–e05): clean 0,
suspicious 2, bs 3; the video tallies are exactly zero because the ladder has
not reached the video block yet — per-source tallies that ride the receipt
make the stream's own order visible instead of pretending the sample is
mixed. All = the full 90: per-source, email {clean 3, suspicious 14, bs 23},
video {clean 5, suspicious 19, bs 26}.

## The leaderboard (worst first, all 90 rows on disk)

The receipt holds the full ranking; its structural claims:

| claim | what the receipt shows |
|---|---|
| band dominance | rows 1–49 are all `bs` (scores 20–24); row 50 is the top suspicious at score 13 — a bs at intensity 0 (score 20) still outranks a suspicious at full tilt (14.99 impossible: levels are 0–4, so 10+4 = 14) |
| worst-band size | 49 bs · 33 suspicious · 8 clean = 90, `failed 0` — nothing dropped silently |
| top row | rank 1 = e15 "Notifications are broken", intensity 4, malice 0.96, score 24 |
| malice tiebreak | all twelve rows 1–12 sit at score 24 and sort by malice DESC: 0.96 → 0.51, ids never deciding until malice ties |
| bottom row | rank 90 = v01 "I Built an AI Agent That Codes For Me (INSANE Results)", clean, intensity 0, score 0 — the bait-shaped TITLE loses to its own declared signals; the ladder reads signals, not vibes |

## What the walk teaches

**The floor is loud in the reasons.** e10 "URGENT: production is down" is the
cleanest single row: intensity 0.0 clears the CLEAN gate ("reads straight"),
malice 0.60 hits the floor at EXACTLY `0.60 ≥ 0.60` — and the item books bs.
A support-mail subject line is not intuitively bait; the point is not that the
EMULATED malice is right (it is a content hash), the point is that WHENEVER a
declared malice probability reaches the floor, the code does not negotiate —
and the reasons line carries the sentence proving the override fired.

**The cap and the near-miss, side by side.** v09 "Election Results Live"
comes in at intensity 1.0 (clean base) with payoff 0.10 — under-delivering
headline, capped to suspicious. v48 "Quantum Computing Explained for
Beginners" carries malice 0.59, missing the 0.60 floor by 0.01 — the floor
stays SILENT — but payoff 0.09 caps it to suspicious anyway. Two honest walls
nearly swapped this item's story: had malice been 0.60, the reasons would
read floor-BS, not cap-suspicious. Boundaries are where rule ladders are
made of; the pin suite walks them (see below).

**Uncertain cleans never pass silently — in the direction that matters.**
Every demotion in this lane moves clean → suspicious. There is no code path
from a low-confidence read to `bs`: `rank === clean` guards cap and demotion,
the floor can only RAISE rank from declared probability, never from doubt.
Doubt queues; it does not destroy. (The live 11-16 smokes booked the
confidence demotion firing in the wild: intensity 0.7 clean but confidence
0.57 < 0.60 → suspicious, ledger UC#7.)

**The unified question, answered in data.** bySource tallies ride every
receipt, so "which half of the internet is worse" is a read-off, not an
opinion: in this walk email books 23/40 bs, video 26/50. And the export
(6f0aa87) routes the whole wall through the one D8 primitive — 3dp numbers,
stable columns, worst-first preserved through CSV.

## Honest limits

- **Emulated signals, again: this walk is evidence about the LADDER, not
  about the classifier.** `gallery-walk-emulated` hashes content to answers;
  v01's clean verdict and e15's top rank say the ladder fired in order, NOT
  that the title is honest. The lane's live-jev receipts stay in the
  November ledger record (918c7a1: ladder, floor, and demotion each observed
  firing in the wild); the 402 wall of 12-24 — still answering 402 when
  re-probed on ship day 12-25 — means no fresh paid receipts
  accompany this study, and the doc states that instead of dressing
  emulation up.
- Intensity lands on whole levels 0–4 in emulation, so the score gap at the
  band boundary is 20 vs 14 here; the theoretical 20 vs 14.99 dominance claim
  is a property of the arithmetic (`BS_RANK × 10 + intensity`), pinned
  behaviorally in `lib/__tests__/bs.test.ts`.
- Zero spend: no tokens were bought to write this study; the token columns
  are the emulated responder's synthetic counters, kept because the receipt
  shape (balanced totals, isolated errors, gates echo) is what the store
  guard re-verifies on reload.
- The leaderboard `failed 0` here means the walk hit no per-item classifier
  errors; the isolation contract (boom → counted, never dropped) is pinned
  with throwing fakes in the unit suite, not needed by these receipts.
