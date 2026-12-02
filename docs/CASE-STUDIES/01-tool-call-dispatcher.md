# Case study #1 — the tool-call dispatcher (the agentic flagship)

*Ledger row: C-1202 (calendar 12-02) · written 2026-12-02, Pacific Time.*
*Feature rows it studies: UC#1 (11-09 scaffold) + UC#1-live (11-10 gated execution + batches).*
*Surfaces: `/dispatch` · `lib/dispatch.ts` · `POST /api/dispatch` · `POST /api/dispatch-batch`.*
*Receipts: `docs/CASE-STUDIES/receipts/dispatch-single-2026-12-02.json` · `docs/CASE-STUDIES/receipts/dispatch-batch-2026-12-02.json` (real runs against the `jev` backend, provider `jev`, model `jev`).*
*Pin: `lib/__tests__/case-studies.test.ts` — every number below is re-checked against the code and the saved receipts, and the suite fails if this document and the code ever disagree.*

## The problem

Every agent framework eventually asks the same question: *"given this state, which
function should I call, and with what arguments?"* The mainstream answer is a
free-form write — the model emits JSON like `send_reply(template="ack_now_quick",
tone="warm-ish")` and a validator prays. That validator becomes a bouncer: it can
reject, but every rejection is a retry, every retry is latency and spend, and a
name that *almost* matches ("billing_review" vs "billing-review") is a live wire
in production. The TypeSafe trading-API cookbook frames the fix as a pattern —
`plot_price(symbol='AAPL', resolution='1d') @ 0.75` — the call is not generated,
it is **selected**: an answer, not an essay.

The dispatcher is that pattern taken end-to-end on this hub: a natural-language
email becomes a set of tool calls whose **function names and every argument
value come from a declared closed set**, each pick carrying a probability, with
two independent confidence gates deciding — in code — what actually runs.

## The pattern: closed-set tools

The registry is five functions, email-triage flavored. Every argument is a
`ToolArgSpec`: a description plus the complete list of legal values. There are
no required-and-freeform parameters; there is no "string" argument anywhere.

| Function | Argument | Declared options |
|---|---|---|
| tag_email | label | billing, bug, feature, spam, praise |
| set_priority | level | trivial, low, medium, high, critical |
| send_reply | template | ack, eta, fix, refund, no_reply |
| send_reply | tone | formal, friendly, apologetic |
| escalate | queue | support, eng, billing_review, legal |
| schedule_demo | slot | 15min, 30min, 60min |

`questionsFor()` turns one registry entry into exactly the question set Jev
answers: one `noul` — *should the agent invoke this function at all?* — plus one
`choice` per argument, whose criteria are the declared options verbatim. Five
functions therefore mean five classify calls per state and **11 questions total**
(5 gates + 6 arg choices). The model is never asked to invent; it is asked to
discriminate, which is what a typed classifier is for. The `/dispatch` page
batches over the hub's shipped 40-email demo corpus (`data/emails.ts`) — the
live-run receipts below were taken through the same routes with five purpose-built
subjects so each row tells a distinct story.

## Two gates, one law: the verdict is decided in code

This is the part an LLM-call-based dispatcher cannot copy: **the plan and the
execution are gated separately, and the execution gate lives in TypeScript, not
in the model's good intentions.**

- `planDispatch` keeps a call only when its `should_call` noul clears the plan
  gate. A call's confidence is the **minimum** of its argument confidences — one
  shaky argument demotes the whole call. Calls sort confidence-descending. And if
  a classify answer ever names an option outside the declared set, planning
  **throws** (`returned an option outside the declared set`) — an enum member
  that cannot be hallucinated into existence, because the escape hatch is a
  loud failure, not a silent pass.
- `executePlan` applies its own, stricter gate **in code**: `confidence >=
  execGate` executes; below it the call is `held` — never run, never dropped,
  its reason recorded (`... below exec gate 0.85 — routed to human review`).
  Before any effect is applied the call is **re-checked against the registry**
  (name declared, arg count exact, every value in the declared set) even though
  `planDispatch` already validated it — defense in depth, the same "the store
  never trusts a payload" law the SQLite lanes ship with. A hand-crafted plan
  naming `delete_everything` is refused — the thrown message is literally
  `refusing to execute — not a declared registry call`.
- The executed effect is a deterministic audit line (`applied tag_email(label=billing)`),
  emitted to an injectable sink. Demo-safe by construction; wiring a real effect
  handler touches exactly one function, `applyEffect`.

The contracts this document claims, in machine-checkable form:

- plan gate (default): 0.5
- exec gate (default): 0.85
- batch ladder: 5 → 10 → All
- batch item cap (zod): 40
- single-request state cap (zod): 20000 characters
- batch-request state cap (zod): 4000 characters
- maxDuration: 120s single · 180s batch
- default batch concurrency: 3

## The live run of 2026-12-02

The hub was up at `:8094` and the dispatcher was driven through its real API
against the real `jev` backend — not a fake, not a fixture first: the fixtures
came *after*, copied from what the server answered. Five emails went through
`POST /api/dispatch-batch` with `limit: 5` (the first ladder rung) and the
default exec gate.

| Item | Subject | Calls | Executed | Held |
|---|---|---|---|---|
| t1 | double charged on my invoice | 3 | 2 | 1 |
| t2 | winner winner free casino | 2 | 1 | 1 |
| t3 | love the new dashboard | 1 | 0 | 1 |
| t4 | can you demo for our ops team | 2 | 1 | 1 |
| t5 | crash on upload | 3 | 3 | 0 |
| All | totals | 11 | 7 | 4 |

Totals: items 5 · planned 11 · executed 7 · held 4 · errors 0 · usage 11275 input / 1878 output tokens · execGate 0.85 · provider `jev` · model `jev`.

The interesting parts are the holds, because the holds are the design:

- **t2, the casino spam:** `tag_email(label=spam)` hit confidence 1.0 and
  executed; `escalate(queue=legal)` scored 0.37 and was held. The model saw
  fraud-flavored mail, wanted legal involved, and *was not sure* — so the code
  refused to involve legal on that evidence. A free-form agent would have sent
  the escalation.
- **t3, the praise mail:** `send_reply(template=ack, tone=friendly)` scored
  0.75 — clear of the plan gate, under the exec gate. A reply to a real customer
  is a side effect; uncertain kindness queues for a human instead of mailing.
- **t5, the launch-blocking crash:** all three calls executed (1.0 / 0.99 / 0.89)
  — `bug`, `escalate(eng)`, `critical`. When the evidence is clean the agent
  acts without a human in the loop, which is the point of the whole lane.
- **The single-state run** (`/api/dispatch`, the checkout-failure email) is the
  lesson distilled: three calls cleared the plan gate (0.59 / 0.39 / 0.37 —
  remember, a call's confidence is the min across its args, so a call can clear
  the plan gate on its `should_call` noul and still be a weak call), and
  **all three were held** — the plan gate is not the execution gate, and clearing
  one says nothing about the other. Receipt: 3 planned · 0 executed · 3 held ·
  2259 input / 377 output tokens.

One honest wrinkle, recorded rather than airbrushed: the batch was run twice
that morning and the second run — the one kept as the receipt — planned *fewer*
calls than the first (t4's `send_reply` cleared the plan gate on attempt one and
answered under 0.5 on attempt two). Live-model confidence drifts; that is
exactly why the receipts are files on disk and the tests pin *this* run, not a
vibe about a run.

## What the dispatcher teaches about Jev

Three things, and they generalize past email triage:

1. **Jev is the decision layer, not the text layer.** The agentic question
   "which tool, with which arguments" is a *discrimination* question, and
   discrimination is what Choice/Noul questions answer natively — with a
   probability per option, not a temperature roll.
2. **Confidence becomes load-bearing.** Once every answer carries a number, a
   gate in ordinary code turns that number into policy: act ≥ 0.85, ask a human
   below. The model never decides what "safe enough to run" means.
3. **Closed sets turn hallucination into an exception.** An undeclared option is
   a thrown error, not a corrupt row in the database. The failure mode moves
   from "plausible garbage ships" to "loud, local, testable."

## Honest limits

- **Effects are simulated.** `applyEffect` writes an audit line into records; it
  never sends a reply or moves a ticket. The hub is a decision-layer demo with
  real classify calls, not a live inbox.
- **Cost scales with the registry.** Every function is asked independently —
  ~2,255 input tokens per item at 5 functions. Ten functions double that. The
  lane's 5→10→All batch discipline and `maxDuration` caps exist precisely
  because this is the most token-hungry surface in the gallery.
- **The gates are policy defaults, not truths.** 0.5/0.85 ship as defaults; the
  `/dispatch` page exposes both sliders (exec gate 0.50–0.99) so a demo can
  watch a held call become executed by moving a number, and so an operator can
  raise the bar without touching code.
- **Confidence is the min across args** — conservative by design — but it means
  a two-arg function is held more often than a one-arg peer at equal per-arg
  confidence. `send_reply` pays that tax; that is correct for side effects.

## Claims this document makes — and what pins them

| # | Claim | Pinned by |
|---|---|---|
| 1 | The registry has exactly 5 functions and 6 declared args total | `lib/dispatch.ts` `REGISTRY`, via `lib/__tests__/dispatch.test.ts` and `lib/__tests__/case-studies.test.ts` |
| 2 | The arg-options table above matches the shipped options exactly | `lib/__tests__/case-studies.test.ts` (parses this file, diffs against `REGISTRY`) |
| 3 | plan gate 0.5 · exec gate 0.85 · exec gate strictly stricter | `lib/dispatch.ts` `DEFAULT_EXEC_GATE`, pinned in `lib/__tests__/dispatch-exec.test.ts` and the contract bullets above |
| 4 | A call's confidence is the minimum of its argument confidences | `lib/__tests__/case-studies.test.ts` (behavioral, fake classifier) |
| 5 | An option outside the declared set throws during planning | `lib/__tests__/case-studies.test.ts` (behavioral) + `lib/__tests__/dispatch.test.ts` |
| 6 | `executePlan` refuses plans not declared in the registry (defense in depth) | `lib/__tests__/case-studies.test.ts` (behavioral) + `lib/__tests__/dispatch-exec.test.ts` |
| 7 | A held call never reaches the effect sink; an executed one always does | `lib/__tests__/case-studies.test.ts` (behavioral) |
| 8 | A boom on one batch item is isolated and counted, never aborts | `lib/__tests__/case-studies.test.ts` (behavioral) + `lib/__tests__/dispatch-exec.test.ts` |
| 9 | The live-run table matches the receipts on disk, digit for digit | `docs/CASE-STUDIES/receipts/dispatch-batch-2026-12-02.json`, diffed by `lib/__tests__/case-studies.test.ts` |
| 10 | The single-state run: 3 planned · 0 executed · 3 held | `docs/CASE-STUDIES/receipts/dispatch-single-2026-12-02.json`, diffed by `lib/__tests__/case-studies.test.ts` |
| 11 | The zod wall: item cap 40, state caps 20000/4000, ladder-only limits | `app/api/dispatch/route.ts` + `app/api/dispatch-batch/route.ts`, scanned by `lib/__tests__/case-studies.test.ts` |
| 12 | The `/dispatch` page ships plan+execute buttons and an exec-gate slider 0.50–0.99 | `app/dispatch/page.tsx`, scanned by `lib/__tests__/case-studies.test.ts` |

If a future refactor changes any of this, either this document is updated in the
same commit or the suite goes red. Docs with teeth.
