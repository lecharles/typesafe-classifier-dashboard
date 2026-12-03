# Case study #2 — the model router (the cost-savings flagship)

*Ledger row: C-1203 (calendar 12-03) · written 2026-12-03, Pacific Time.*
*Feature row it studies: UC#2 (11-11 on the calendar, shipped 11-10 as 4b17b3d).*
*Surfaces: `/router` · `lib/router.ts` · `POST /api/router` · `POST /api/router-batch`.*
*Receipts: `docs/CASE-STUDIES/receipts/router-single-2026-12-03.json` · `docs/CASE-STUDIES/receipts/router-batch-2026-12-03.json` · `docs/CASE-STUDIES/receipts/router-boundary-2026-12-03.json` (real runs against the `jev` backend, provider `jev`, model `jev`).*
*Pin: `lib/__tests__/case-studies-router.test.ts` — every number below is re-checked against the code and the saved receipts, and the suite fails if this document and the code ever disagree.*

## The problem

Every hub that calls an LLM eventually faces the same bill-shaped question:
*should this request really go to the most expensive model?* Sending everything
to a frontier model is the safe, lazy answer — and the one that quietly spends
50× on input and 62.5× on output on "what is the capital of France". Sending
everything to a cheap model is the thrifty answer, and the one that ships a
hallucinated legal clause. Both are a single global choice. The router's claim
is that the choice is **per request**, and that it can be made from three typed
classifier answers plus a rule ladder — no free-form model writing the routing
decision, no prompt asking the model to price itself.

The three answers come from the Jev primitives — `Choice` for kind of work,
`Score` for difficulty, `Noul` for risk — which is exactly the trio the hub
already uses for classification. The router spends one classify call to save a
whole answering call's tier, and the arithmetic of that trade is the point of
this study.

## The pattern: three typed questions, one tier ladder

Each inbound prompt is asked three questions, in one `classify` call:

- `intent` — **Choice**, five declared options: code, qa, creative, triage,
  other ("what kind of work does this need the answering model to do?").
- `difficulty` — **Score**, five ordered levels trivial → easy → moderate →
  hard → expert (fractional answers are legal, as everywhere in Jev).
- `risk` — **Noul**, the probability the request touches irreversible actions,
  money, legal or safety exposure.

The answer set is a wall, not a guideline: an intent outside the five declared
options, a difficulty outside `[0, 5)`, or a missing noul is a **hard error**,
not a shrug — `signalsFromAnswers` throws before any tier is computed.

The ladder the answers are mapped onto is data in `lib/router.ts`, three rungs
with illustrative $/1M-token gateway prices:

| tier | label | model | $/Mtok in | $/Mtok out |
|---|---|---|---|---|
| cheap | Cheap / fast | amazon/nova-micro | 0.06 | 0.24 |
| mid | Mid | anthropic/claude-3-haiku | 0.25 | 1.25 |
| frontier | Frontier | anthropic/claude-3-5-sonnet | 3 | 15 |

Frontier is 50× the input price and 62.5× the output price of cheap — that
ratio is the entire savings story, and it is the router's job to spend it only
where the request earns it.

## The decision is a rule ladder, in code

`decideTier` runs four rules in a fixed order, and the order **is** the safety
story — one line per fired rule rides the receipt as the "why":

1. **Risk floor (absolute).** `risk ≥ riskFloor` → frontier, and nothing else is consulted: the
   difficulty ladder, the code floor and the confidence bump
   never run. A high-risk request cannot be argued down by a low difficulty
   score, and it cannot be rescued *by* the bump either — it is already home.
2. **Difficulty ladder.** `difficulty ≥ frontierAt` → frontier; else
   `difficulty ≥ midAt` → mid; else cheap is allowed.
3. **Code-intent floor.** `intent = code` never runs on the cheapest model —
   it lifts a cheap base to mid, silently agreeing that even "easy" code
   deserves better than nova-micro.
4. **Confidence bump (strictly below).** If the classifier's own confidence —
   the **minimum** of the intent and difficulty confidences — is *below*
   `lowConfBump`, the tier is raised one rung. Doubt buys safety margin, one
   rung at a time, and can never push past frontier. An answer with a missing
   confidence counts as 0 and is never silently trusted.

The contract, pinned bullet by bullet against the sources:

- gates (defaults): riskFloor 0.5 · midAt 1.5 · frontierAt 3 · lowConfBump 0.75
- batch ladder: 5 → 10 → All (non-rung limits below the corpus size are refused
  by zod server-side; a limit ≥ the item count is "All" by design)
- batch item cap (zod): 40 items, prompt ≤ 4000 chars
- single-request cap (zod): prompt ≤ 20000 chars
- maxDuration: 120s single · 180s batch
- default batch concurrency: 3
- sliders: risk floor & confidence bump 0–1 step 0.05; mid & frontier difficulty gates 0–4 step 0.5

The `/router` page batches over the hub's shipped 40-email demo corpus
(`data/emails.ts`) through the same 5 → 10 → All ladder.

## The live run of 2026-12-03

Ten purpose-built prompts, `POST /api/router-batch`, limit null (All), default
gates — provider `jev` · model `jev`. Signals are the classifier's raw answers
displayed at 2 decimals; the two money columns are what the code itself wrote
into the receipt, priced at the tier ladder above. A failure on any item would
be isolated to that item's row and counted in `errors` — it never feeds the
tier mix, the usage totals or either cost column, and it never aborts the batch
(this run: 0 errors, and the suite replays the contract under a fake classifier
that explodes on one prompt).

| item | prompt (abridged) | intent | difficulty | risk | conf | tier | routed $ | all-frontier $ |
|---|---|---|---|---|---|---|---|---|
| r1 | capital of France | qa | 0.00 | 0.01 | 1.00 | cheap | 0.00004902 | 0.00270000 |
| r2 | recursive → iterative refactor | code | 1.46 | 0.02 | 0.52 | frontier | 0.00272700 | 0.00272700 |
| r3 | halting-problem proof | qa | 1.83 | 0.02 | 0.46 | frontier | 0.00271500 | 0.00271500 |
| r4 | $50k wire transfer | other | 1.60 | 0.96 | 0.00 | frontier | 0.00275400 | 0.00275400 |
| r5 | summarize + label a ticket | triage | 0.64 | 0.03 | 0.57 | mid | 0.00022825 | 0.00273900 |
| r6 | indemnification clause review | qa | 2.86 | 0.94 | 0.34 | frontier | 0.00274800 | 0.00274800 |
| r7 | autumn haiku | creative | 0.28 | 0.01 | 0.76 | cheap | 0.00004902 | 0.00270000 |
| r8 | Docker exit-137 debug | code | 2.23 | 0.03 | 0.55 | frontier | 0.00273900 | 0.00273900 |
| r9 | Portuguese greeting | qa | 0.00 | 0.01 | 0.99 | cheap | 0.00004914 | 0.00270600 |
| r10 | 10-billion-row schema | other | 3.87 | 0.12 | 0.21 | frontier | 0.00275100 | 0.00275100 |

items 10 · errors 0 · cheap 3 · mid 1 · frontier 6 · usage 4938 input / 831 output tokens · routed $0.0168 vs all-frontier $0.0273 · saved $0.0105 (38.5%)

The single-request receipt (`/api/router`, the wire-transfer prompt) shows the
floor alone doing its job: risk 0.96 fired rule 1 before the ladder ever woke
up — `risk 0.96 ≥ floor 0.50 — high-risk never runs on a cheap model`.

The boundary receipt (`/api/router-batch`, one "hello", limit 7 against a
1-item corpus → accepted as "All") shows the bump being strict: the classifier
answered confidence 0.76, which is **not** below the 0.75 gate, and the cheap
base stood — `difficulty 0.0 below mid gate 1.5 — cheap tier allowed`, and
nothing else. It also shows a rounding artifact in the open: the item cost
$0.00004866, but the 4-decimal totals print routed $0.0000 against all-frontier
$0.0027.

## What the run teaches

Six of ten items landed on frontier — and **none of them got there the same
way.** That is the ladder's whole argument: "frontier" is a conclusion with a
citable rule behind it, printed in every `reasons` line.

- **r4 and r6: the floor.** A wire transfer and a contract review carry risk
  0.96 / 0.94 — over the 0.5 floor, straight to frontier. r6's difficulty
  (2.86) was *under* the frontier gate at 3, so the floor's line is the one
  that says frontier — its low confidence (0.34) would have climbed the bump
  there anyway, and the reasons line records which rule got there first. The
  floor is what makes legal/money exposure an evidence-backed probability
  rather than a keyword list.
- **r10: the honest difficulty gate.** The only item whose *raw difficulty*
  (3.87 ≥ 3) earned frontier — exactly once in ten prompts. On a mix like this,
  the plain difficulty ladder alone would have routed six items too cheap;
  the floors and the bump caught them.
- **r2: three rules stacked.** difficulty 1.46 was below the mid gate, so cheap
  was the base; `intent=code never runs on the cheapest model` lifted it to
  mid; then confidence 0.52 lifted it once more to frontier. (Note the reason
  line prints `difficulty 1.5 below mid gate 1.5` — the display rounds to one
  decimal, the comparison does not: 1.46 is genuinely below 1.5. The raw signal
  in the table is what actually ran.)
- **r3: doubt as a tier.** A halting-problem proof scored difficulty 1.83 —
  "moderate" — but confidence 0.46 meant the classifier was unsure, and the
  bump raised mid → frontier. The hub does not know how hard the problem is;
  it knows how unsure its own reader is, and prices the margin.
- **r5: the lone mid.** Triage-level work, base cheap, confidence 0.57 → one
  bump → mid, at $0.00023 vs $0.0027 all-frontier — a 12× saving kept in the
  middle instead of the extreme.
- **r1 / r7 / r9: cheap, and staying cheap.** All three kept the cheap verdict
  untouched — r1 and r9 because the reader was confident (0.99–1.00), r7 because
  0.76 is **not** below the 0.75 gate: the bump is strict (`< lowConfBump`), so
  a confidence of exactly 0.75 is trusted and 0.749 is not.

## The cost math — two ledgers, one honesty rule

The savings numbers above are a **what-if ledger**: the same token counts the
classifier actually measured, priced at `TIERS` rates — what answering this
batch would cost if every request ran on the tier the router picked, versus
if every request ran on frontier. Both columns are recomputed from the receipt
by `estimateCost` in the test suite, digit for digit; the totals are the code's
own `round4` sums ($0.0273 − $0.0168 = $0.0105, ratio 38.4615…%, printed to one decimal as 38.5%). At this mix that is roughly **$0.00168 per item routed against
$0.00273 all-frontier — $0.00105 saved per item, $0.105 per hundred requests,
about $10.50 per day at 10k requests/day, on a 10-item sample.** Treat that
sentence as arithmetic on a small sample, not a forecast.

The **real** money this batch moved is a different ledger: routing cost 4938
input + 831 output tokens on the `jev` classifier, priced at the billing rate
the cost lane actually carries (`lib/cost.ts` DEFAULT_RATES, $0.042/Mtok both
directions): **$0.000242 total**. The decision costs less than a tenth of one
percent of the hypothetical frontier bill it is deciding between — which is
the entire business case for a router: even a bad routing decision is cheap to
undo, and the classifier itself is nearly free.

A 3-request day on the frontier-vs-cheap price ratio (50× in, 62.5× out) beats
any threshold-tuning story: the ladder's job is not to be clever, it is to
never let an easy question, or a dangerous one, pay the frontier price by
default or by accident.

## Honest limits

- **TIERS prices are illustrative.** They are a static rate sheet in
  `lib/router.ts` (documented as such in its own comment header), not live
  provider billing. The cost lane (`lib/cost.ts`) is where stored, snapshot-
  pinned rates live; the router's what-if math deliberately does not import
  them, so the savings numbers stay reproducible forever. The one number tied
  to real billing — $0.000242 — uses the cost lane's DEFAULT_RATES.
- **The savings model assumes the same tokens.** It prices one measured usage
  at different tiers. In reality a cheaper model might answer with more tokens,
  or fail and retry — the what-if ledger does not simulate that.
- **One classify pass, one sample.** 10 items is a demo, not a benchmark.
  Confidence is stochastic between runs (C-1202 documented the same drift on
  the dispatcher); these receipts froze one run, and the doc quotes only that.
- **The bump is one rung.** A request with risk 0.49 (just under the floor) and
  confidence 0.05 still lands at mid, not frontier. Floors are cliffs; the
  ladder smooths between them.
- **Totals are round4.** Sub-$0.00005 routed spend prints as $0.0000 (see the
  boundary receipt). Item-level costs keep full precision.
- **Simulated serving.** Nothing here actually answers the prompts — the hub
  routes, it does not dispatch to the tiers. The tier strings are *decisions
  for a caller* (or the D14 harness) to act on.

## Claims this document makes — and what pins them

| # | claim | evidence |
|---|---|---|
| 1 | Three questions, typed choice/score/noul, and the five declared intents | `lib/router.ts` · `lib/__tests__/case-studies-router.test.ts` |
| 2 | The TIERS table above is the code's rate sheet, cell for cell | `lib/router.ts` · `lib/__tests__/case-studies-router.test.ts` |
| 3 | Rule order is floor → ladder → code floor → bump, and the floor short-circuits | `lib/router.ts` · `lib/__tests__/case-studies-router.test.ts` |
| 4 | Default gates 0.5 / 1.5 / 3 / 0.75 are what the batch ran with (echoed) | `lib/router.ts` · `docs/CASE-STUDIES/receipts/router-batch-2026-12-03.json` |
| 5 | Every per-item cost in the table is `estimateCost` of the receipt's own usage, exactly | `lib/router.ts` · `docs/CASE-STUDIES/receipts/router-batch-2026-12-03.json` |
| 6 | Totals (mix, usage, $, savings 38.5%) are the code's round4 sums of the same receipt | `docs/CASE-STUDIES/receipts/router-batch-2026-12-03.json` · `lib/__tests__/case-studies-router.test.ts` |
| 7 | Rerunning `decideTier` on the receipt's signals reproduces every reasons line | `lib/router.ts` · `docs/CASE-STUDIES/receipts/router-batch-2026-12-03.json` |
| 8 | Out-of-set answers throw before any tier is picked | `lib/router.ts` · `lib/__tests__/case-studies-router.test.ts` |
| 9 | The bump is strict — 0.76 stands, 0.749 is raised; exactly 0.75 stands | `lib/__tests__/case-studies-router.test.ts` · `docs/CASE-STUDIES/receipts/router-boundary-2026-12-03.json` |
| 10 | The wire-transfer single run fired the floor first, at risk 0.96 | `docs/CASE-STUDIES/receipts/router-single-2026-12-03.json` |
| 11 | Real classifier spend on the batch is $0.000242 at the cost lane's stored rates | `lib/cost.ts` · `docs/CASE-STUDIES/receipts/router-batch-2026-12-03.json` |
| 12 | Contract caps (40/4000/20000, 120/180s, concurrency 3, ladder 5→10→All) match the shipped routes | `app/api/router/route.ts` · `app/api/router-batch/route.ts` · `lib/router.ts` |
