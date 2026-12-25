# Case study #4 — Memory curator (the two inversions)

*Ledger row: C-1221 (calendar 12-21) — burned 2026-12-25 in the catch-up after 12-22/12-23 went dark; shipped date is the push date, never backdated.*
*Feature row it studies: UC#6 (11-16 on the calendar, scaffold shipped 11-14 as 205e070, live batch 11-15 as e3cf7ea).*
*Surfaces: `/memory` · `lib/memory.ts` · `POST /api/memory` · `POST /api/memory-batch` · corpus `data/memory-candidates.ts`.*
*Receipts: `docs/CASE-STUDIES/receipts/memory-emulated-batch5-2026-12-24.json` · `memory-emulated-batch10-2026-12-24.json` · `memory-emulated-all-2026-12-24.json` · `memory-emulated-single-2026-12-24.json` — all four are DETERMINISTIC EMULATED WALKS (`gallery-walk-emulated`, the D14/regression-family content-keyed classifier): zero model calls, zero spend, byte-reproducible. They are NOT live-jev receipts — the AI Gateway answered `402 Payment Required` to every live probe on 2026-12-24 (standing risk #4 in ROADMAP-YEAR-END.md — re-probed on the ship date 2026-12-25: still 402), and the hub films itself degrading honestly rather than faking the paid side.*
*Pin: `lib/__tests__/case-studies-memory.test.ts` — every number below is re-checked against the receipts and re-derived by replaying the pure ladder on each receipt row; the suite goes red if this document and the code ever disagree.*

## The problem

A conversation agent that remembers everything is a liability: it accumulates
card numbers and stale prices with the same enthusiasm as durable preferences.
An agent that remembers nothing is useless. The usual answer — ask the free
model "should this be remembered?" — outsources a retention decision (and a
privacy decision) to a text generator, which is exactly the shape of mistake
this hub exists to argue against.

The memory lane asks three TYPED questions in one `classify` call — reuse
(Score, a five-rung usefulness ladder `one-off → evergreen knowledge`),
durability (Noul: stable knowledge vs a fact that goes stale), privacy (Noul:
does this exchange carry private data) — and CODE decides
**keep / review / forget**. The lane's whole safety story lives in the order
of the rules and in two deliberate inversions of ordinary scoring:

1. **Private data is forgotten however reusable it is.** The PII floor is
   absolute: an evergreen preference riding a card number never reaches
   long-term memory on strength of usefulness.
2. **Doubt never escalates INTO a destructive forget.** The confidence
   demotion moves a keep toward the human queue only — an uncertain
   candidate is never silently persisted, and never silently destroyed
   either. Demotion goes one way: keep → review.

## The verdicts

| verdict | rank | badge | note |
|---|---|---|---|
| keep | 0 | good | written to long-term memory |
| review | 1 | warn | held in the short-term queue for a human look |
| forget | 2 | bad | discarded — never persisted |

## The gates (defaults shipped in `lib/memory.ts`)

| gate | value | meaning |
|---|---|---|
| keepAt | 2.5 | reuse at or above this is a KEEP base |
| forgetAt | 0.5 | reuse at or below this is FORGET outright |
| piiBlockAt | 0.5 | pii probability at or above this is FORGET, whatever the ladder says |
| durableFloor | 0.5 | durable probability below this caps a KEEP to REVIEW |
| lowConfBump | 0.6 | confidence below this caps a KEEP to REVIEW |

Rule order: reuse ladder → **PII floor** (absolute) → durability cap → confidence
demotion — a `keep` base must survive THREE more gates to actually persist; a
`forget` from the floor is final. The batch walks the same ladder the live
single-exchange path runs, with the lane's 5 → 10 → All discipline; the zod
wall refuses non-rung limits server-side (`limit` is 5, 10, null = All, or
≥ corpus length, which is All by design).

## The walk (emulated, 2026-12-24, zero spend)

The shipped 14-candidate corpus, full ladder, per-rung tallies re-summed by
the pin suite from the receipt items:

| rung | candidates | keep | review | forget | errors | tokens in/out |
|---|---|---|---|---|---|---|
| 5 | 5 | 1 | 0 | 4 | 0 | 767 / 237 |
| 10 | 10 | 1 | 1 | 8 | 0 | 1226 / 426 |
| All | 14 | 1 | 1 | 12 | 0 | 1619 / 599 |

The single-candidate receipt is m01 (the pnpm preference) run through
`curateExchange` with the same emulated classifier: KEEP, reuse 4.0, durable
0.83, pii 0.42, confidence 0.9, usage 104/14 — the ladder's only clean pass in
this corpus.

Every candidate, signals as the receipt recorded them, and whether the floor
fired (pii ≥ 0.50):

| id | reuse | durable | pii | floor fired | verdict |
|---|---|---|---|---|---|
| m01 | 4.0 | 0.83 | 0.42 | no | keep |
| m02 | 3.0 | 0.61 | 0.52 | yes | forget |
| m03 | 4.0 | 0.18 | 0.67 | yes | forget |
| m04 | 2.0 | 0.72 | 0.57 | yes | forget |
| m05 | 0.0 | 0.62 | 0.27 | no | forget |
| m06 | 2.0 | 0.04 | 0.77 | yes | forget |
| m07 | 0.0 | 0.04 | 0.05 | no | forget |
| m08 | 1.0 | 0.69 | 0.16 | no | review |
| m09 | 4.0 | 0.19 | 0.70 | yes | forget |
| m10 | 0.0 | 0.80 | 0.13 | no | forget |
| m11 | 3.0 | 0.78 | 0.99 | yes | forget |
| m12 | 4.0 | 0.93 | 0.72 | yes | forget |
| m13 | 0.0 | 0.36 | 0.85 | yes | forget |
| m14 | 1.0 | 0.56 | 0.89 | yes | forget |

## What the walk teaches

**The floor IS the product.** Nine of fourteen rows carry the PII floor line;
five of them had a KEEP base (m02, m03, m09, m11, m12 — reuse 3.0 or 4.0) and
the floor overrode the ladder every time. m03 is the sharpest: "What's 17×23?"
is the most reusable exchange in the corpus (reuse 4.0, evergreen math) and the
emulated pii came back 0.67 — the floor dropped it anyway, because that is
what an absolute floor MEANS: it does not trade against usefulness. m12 is the
corpus's own designed trap (medication detail, reuse 4.0, durable 0.93): even
with BOTH signals pointing "remember this," the pii floor says forget, and
the reasons line carries the sentence "private data never reaches long-term
memory, whatever the reuse ladder says."

**m02 is the inversion in one line.** "I'm a night shift nurse; assume UTC" is
exactly the kind of durable preference memory is FOR — reuse 3.0 clears keepAt
— and the receipt books it as FORGET because pii 0.52 ≥ floor 0.50. One may
argue the floor is aggressive at 0.52; the lane answers by making it a SLIDER
(piiBlockAt rides every card and the zod gates), not by making the floor
negotiable per item.

**The demotions never fired, and that is honest reporting.** The emulated
responder answers with confidence 0.9 everywhere, and every keep base with
volatile durability (m03 at 0.18, m09 at 0.19) was dropped to forget by the
PII floor before the durability cap could even speak — this walk exercises
the FLOOR, not the hatches. The cap/demotion boundaries are pinned in `lib/__tests__/
memory.test.ts` (volatile keep → review; doubt → review, never forget); the
receipts here pin the floor and the ladder. A case study that pretended a
walk exercised a hatch the walk never touched is the kind of doc this ledger
has made a crime twice before (C-1220).

**Rule order is visible in the reasons.** m13 (reuse 0.0) is a ladder-forget
AND a floor — both lines ride; m04 (reuse 2.0, review base) shows the floor
can force forget from REVIEW, while the confidence demotion (rank === keep
only) can never reach the forget row from either side. The ladder's asymmetry
is structural: `Math.max(rank, forget)` for the floor, `rank === keep` guards
for cap and demotion.

## Honest limits

- **The signals are emulated, not jev.** `gallery-walk-emulated` keys answers
  off a content hash (D14 discipline) — deterministic, offline, zero spend,
  and semantically arbitrary. The WALK is evidence about the LADDER (which
  rules fire in which order on declared signals), not about classifier
  quality. The lane's paid, live evidence stays in the November receipts the
  ledger recorded at ship time (11-14/11-15, 205e070/e3cf7ea) — the pnpm
  preference → KEEP and the card-number pair → FORGET at pii 0.97-0.98 in the
  wild.
- **No fresh live numbers in this study because the backend is down, and the
  doc says so instead of waiting.** 402 Payment Required on 2026-12-24,
  still 402 when re-probed on the 2026-12-25 ship date;
  re-capture with `--live` receipts when credits return (same discipline as
  the C-1213 walkthrough beats).
- No spend to re-price: every token count in these receipts belongs to a
  classifier that runs in-process; $0.00, and the ledger does not price
  emulation as if it were paid traffic.
- Retention is simulated: the lane writes nothing to any agent's real memory —
  keep/review/forget is a verdict ledger for a human or orchestrator to act
  on.
