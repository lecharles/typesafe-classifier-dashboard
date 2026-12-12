# SPIKE — Box questions (images / danger-zone header)

Row: **C-1210** (calendar 12-10, shipped 2026-12-12 — recovered dark-day catch-up,
never backdated). Theme source: `docs/ROADMAP-V2.md` — "Later: … Box questions
(images, danger-zone header)." A spike: the deliverable is a WORKING PROTOTYPE +
FINDINGS, and the findings decide whether a `/boxq` gallery surface is armed as a
future row. The prototype is `lib/boxq.ts`; every claim below is pinned by
`lib/__tests__/boxq.test.ts` (32 tests) — this doc cites only code that exists.

## The question

The hub's whole catalogue asks about TEXT (emails, titles, transcripts, records).
A box — a shipping carton whose evidence is photographs — breaks the premise: Jev
as shipped reads text, never pixels. Can the three typed primitives (Choice /
Score / Noul) honestly answer questions about a box?

## The answer: declare the images, never claim to see them

The prototype represents each photo as a **caption slot** — a string describing
what the photographer states the image shows. The classifier judges the
DECLARATION. Two new question shapes fell out, and both are exactly the hub's
house pattern:

1. **THE IMAGE PRESENCE floor** (`imagesLabeled`, a Choice): an unphotographed
   box is not a box with a bad score — it is a box nobody may JUDGE. `refuse`
   fires at intake, before any ladder runs. *Absence of evidence is an intake
   decision, never a number.* This is the hub's never-trusts-a-payload law
   wearing a physical-world costume: a claim with no evidence behind it cannot
   be scored into circulation.
2. **THE DANGER-ZONE HEADER** (`dangerZone`, a Noul, floor 0.6): a suspected
   hazard (declared set as DATA — lithium battery, aerosol, flammable liquid,
   glass-fragile, magnetic media) never rides the quality ladder at all. The
   header FORCES the `quarantine` lane. It ROUTES, it never separates: danger
   outranks a weak match score, and clean images cannot talk the floor down.
   The same one-way-floor DNA as guardrails' category floors and skills' risk
   floor — but with a NEW twist: the header also rides the CARD (a named hazard
   class printed above the verdict), which is where "danger-zone HEADER" pays
   rent: the floor's output isn't only a verdict, it's UI chrome decided in code.

The third question (`contentsMatch`, a 5-level Score) is the ordinary ladder:
accept ≥ 3.5, recheck otherwise. Two caps then guard it: **partial images cap
accept→recheck** (an unseen face proves nothing), and **doubt moves
accept→recheck and nothing else** — doubt can neither clear a quarantine nor
lift a refuse, the same exclusion-needs-evidence law as every lane.

## What the walk showed (all under the deterministic fake — no backend in a spike)

The six-box synthetic corpus (`SPIKE_BOXES`) fires every door in ONE All-walk:
{refuse 1, quarantine 2, recheck 2, accept 1, errors 0}. Witnesses worth naming:

- **b1 (mugs, glass-fragile declared, danger 0.1) ACCEPTS.** The header is a
  PROBABILITY floor, not a membership list: declaring a hazard class doesn't
  force quarantine — the model's danger noul does. That separation is the
  spike's best finding: the DECLARATION (data) names the header, the NOUL
  (evidence) fires it.
- **b3 (power bank) QUARANTINES with a NAMED header** (`lithium-battery`) —
  the class comes from the declared set, and an undeclared label never invents
  one (the test pins `header === null` for a made-up class).
- **b4 (boots, clean match 3.8, images partial) is CAPPED to recheck** —
  missing evidence never upgrades a call.
- **b6 (conf 0.2) is demoted** — uncertain never ships a box.

## Verdicts, honestly

- **Feasible today, as a declaration lane.** The hub can run box intake NOW
  against captioned evidence — useful for marketplaces that require photo
  protocols, and the refuse floor is a genuinely new pattern worth a surface.
- **What is NOT feasible:** pixel judgments. The state builder says
  `(no photographs declared)` OUT LOUD — the prototype refuses, structurally,
  to pretend it saw anything. Any future /boxq page must keep that in its
  copy (and its tests).
- **Open tension recorded, not airbrushed:** `quarantine` ranks BELOW
  `recheck` in `BOX_RANK` — a lane, not a rung. A box can therefore never be
  "demoted out of" quarantine by the ladder (the header short-circuits), but
  the rank order means the hub's shared `worstVerdict`-style folds cannot
  treat the hazard lane as heavier than quality. If /boxq ships as a real
  row, split the fold into TWO lanes rather than bend the rank.

## If armed as a surface, the row would need

The full house kit: `/boxq` page + `/api/boxq[-batch]` with zod walls, SQLite
store guard that REPLAYS the header and RECOMPUTES tallies (a liar cannot
reload), nav==cards==README pinning, a Level-21 card, regression probe, a
rung-5 screenshot. None of that is built by a spike — by design.
