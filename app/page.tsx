import Link from "next/link";

const cards = [
  {
    href: "/playground",
    num: "Level 1",
    title: "Playground",
    body: "Paste any text and run Choice / Score / Noul classification live. See the raw gateway request and response.",
  },
  {
    href: "/emails",
    num: "Level 2",
    title: "Email triage",
    body: "Batch-classify a set of support emails into categories, urgency, and priority. Donut, histograms, sortable table.",
  },
  {
    href: "/youtube",
    num: "Level 3",
    title: "YouTube analyzer",
    body: "Classify ~150 videos by topic, clickbait, sentiment, and more. Topic donut, sentiment histogram, gauges, timeline.",
  },
  {
    href: "/dispatch",
    num: "Level 4",
    title: "Tool dispatcher",
    body: "UC#1 scaffold: a 5-function registry where every argument is a Jev Choice. Plan side-effect-free tool calls from any state.",
  },
  {
    href: "/router",
    num: "Level 5",
    title: "Model router",
    body: "UC#2: intent (Choice) + difficulty (Score) + risk (Noul) decide cheap vs frontier model in code, with batch discipline and estimated cost savings.",
  },
  {
    href: "/guardrails",
    num: "Level 6",
    title: "LLM guardrails",
    body: "UC#3: screen messages in and out of any LLM app — category (Choice) + severity (Score) + risk Noul decide pass / review / block in code.",
  },
  {
    href: "/citations",
    num: "Level 7",
    title: "Citation checker",
    body: "UC#4: does the quote support the claim? support (Choice) + specificity (Score) + fabrication Noul decide pass / review / flag in code.",
  },
  {
    href: "/rerank",
    num: "Level 8",
    title: "RAG re-ranker",
    body: "UC#5: relevance (Score) + grounding (Choice) + conflict Noul pick, in code, which retrieved passages reach the answering model — ship / bench / drop with a top-k cut.",
  },
  {
    href: "/harness",
    num: "Level 9",
    title: "Emulated vs Jev harness",
    body: "Harness v2: the same state through the real Jev API and the emulated gateway, side by side — per-question agreement AND per-dataset calibration (agreement-as-correctness) decided in code across all seven shipped corpora: email, YouTube, BS, chat, entity, memory, and extraction.",
  },
  {
    href: "/memory",
    num: "Level 10",
    title: "Memory curator",
    body: "UC#6 live: which requests/answers are worth remembering? reuse (Score) + durability & PII (Noul) decide keep / review / forget in code — batch ladder 5 → 10 → All, private data never persisted.",
  },
  {
    href: "/bs",
    num: "Level 11",
    title: "Internet BS detector",
    body: "UC#7: email spam + YouTube clickbait unified into ONE pipeline — intensity (Score) + malice & payoff (Noul) decide clean / suspicious / bs in code, batched 5 → 10 → All over the merged 90-item corpus with per-source tallies, plus a ranked worst-first leaderboard exported through the D8 CSV/JSON pipeline.",
  },
  {
    href: "/extract",
    num: "Level 12",
    title: "Date/value extractor",
    body: "UC#8: messy dates and amounts in, canonical values out — CODE detects, validates, and normalizes every token (no Feb 30 ever ships; validator v2 also refuses impossible clock times, bad UTC offsets, mixed-separator typos, and fractional yen), while kind (Choice) + precision (Score) + ambiguity (Noul) decide resolved / guessed / vague / rejected in code, batched 5 → 10 → All over the messy-snippet corpus.",
  },
  {
    href: "/chat",
    num: "Level 13",
    title: "Live chat filter",
    body: "UC#9: Twitch-style chat moderation — insults, spam & spoilers out; toxicity (Score) + promo & spoiler (Noul) decide allow / hold / block in CODE (a friendly-voiced scam link is still spam; a spoiler never passes silently but is hidden, not punished), batched 5 → 10 → All over a 28-message stream scroll with a per-user offender rollup exported through the D8 pipeline, folded batch-to-batch into a repeat-offender strike ledger (watch → timeout → ban decided in code; tempo alone never bans).",
  },
  {
    href: "/entities",
    num: "Level 14",
    title: "Entity alignment / dedup",
    body: "UC#10: are these two marketplace records the same product? similarity (Score) + conflict & generic-name (Noul) decide distinct / review / merge in CODE — merge is the destructive lane: a hard identifier contradiction forces the pair apart, a generic name never merges alone, doubt never enters the join lane; merge edges fold into contradiction-safe clusters (a chain never overrules a called separation), batched 5 → 10 → All over a 25-pair market audit with D8 CSV/JSON export. SQLite spike: finished reports persist server-side — a run survives a restart and reloads itself, and the store never trusts a payload its shape guard does not recognize.",
  },
  {
    href: "/upload",
    num: "Level 15",
    title: "Real-corpora upload",
    body: "Bring your OWN data in: paste or CSV/JSON files parsed in CODE — refused rows ride the receipt with row numbers, duplicates are dropped and counted, caps are visible — then screened through the UC#7 BS ladder, batch 5 → 10 → All, exported through D8 and persisted in SQLite. Live pulls ride official APIs only: https + exact-host allowlist + pinned path; with no key the lane refuses instead of pretending the synthetic sample is real — provenance never lies.",
  },
  {
    href: "/calibration",
    num: "Level 16",
    title: "Calibration view",
    body: "Confidence vs correctness, decided in CODE: ten fixed 0.1-wide bins grade every stated confidence against the D14 harness's agreement column (agreement-as-correctness, labeled as such — a dead side is excluded and counted, never guessed at). Empty bins stay visible, ECE is weighted so one loud bin cannot drown forty quiet ones, gaps past the warn threshold earn a loud label, and snapshots persist in SQLite — the receipt survives the restart.",
  },
  {
    href: "/cost",
    num: "Level 17",
    title: "Cost / token dashboard",
    body: "Jev $/Mtok tracking, priced in CODE: the D14 harness books two receipts per run (Jev vs emulated, same states — a dead side is skipped and counted, never a $0 spend story), the SQLite store books finished batch runs off disk so a day's spend survives the restart, and manual receipts walk the never-trusts-a-payload intake. Effective $/Mtok is weighted (Σcost ÷ Σtokens), rates travel with every snapshot so history never re-prices itself, and a ledger that disagrees with its own receipts never reloads.",
  },
  {
    href: "/hierarchy",
    num: "Level 18",
    title: "Hierarchical classifier",
    body: "C-1207 experiment: the flat email categories grown into a TREE where every node asks its own Jev Choice — and CODE walks it twice: greedy follows the model's stated pick step by step, beam keeps the top paths by JOINT probability (log p summed over the descent). An option with no probability is unpriced and the beam NEVER walks it (no invented mass); where the two walks disagree, the FLIP is counted, never smoothed over; a top-vs-runner-up gap under the ambiguity gate HELDS the label instead of committing one; a choice priced at zero stalls the greedy walk on the spot. Batch 5 → 10 → All over the email corpus with per-item error isolation, D8 export, and the finished experiment persisted to SQLite behind the never-trusts-a-payload guard.",
  },
  {
    href: "/skills",
    num: "Level 19",
    title: "Skill suggester (agent catalogs)",
    body: "UC#11: an agent shop's question one level above the dispatcher — WHICH skills should the toolkit contain for THIS job? Installing is arming, so the model never installs: per (job, skill) pair the hub asks fit (Score, noise→bullseye) + risk & solo (Noul), and CODE decides adopt / bench / skip by the ladder — a risky skill never earns adopt on a score's word (the floor caps it to the human lane; it routes, never separates), uncertain never arms a toolkit (doubt moves only adopt→bench — it can neither install nor exclude), and the solo Noul rides the per-job fold instead of the pair: coverage comes out solo, stack, thin, or GAP — the catalog cannot staff this job, which skill to build next. 36-pair corpus, batch 5 → 10 → All, the store guard REPLAYS the ladder on every row and RECOMPUTES the whole fold — a liar cannot reload.",
  },
  {
    href: "/iprompter",
    num: "Level 20",
    title: "Intelliprompter (live tick-off)",
    body: "C-1209 prototype: a live feed meets a checklist — per (session, question) pair the hub asks answered (Score, silent→verbatim) + contradicted (Noul), and CODE decides tick / probe / park by the ladder. A contradicted record never closes a box on a score's word (the floor caps the tick to probe — routes, never separates); uncertain never ticks a line (doubt moves tick→probe and NOTHING else — a park is an exclusion and exclusions need evidence); and the fold answers the product question: what do I ask NEXT? The ladder walks the FEED itself — rung 5 ticks against turns 1–5, All against the whole transcript — so a question can be silent at rung 5 and TICKED at rung 10; the tick-off ledger folds each rung exactly once and remembers WHEN each box closed and how many times a contradiction reopened it. 12 pairs over 4 synthetic sessions, the store guard REPLAYS the ladder and RECOMPUTES every board — a liar cannot reload.",
  },
  {
    href: "/analytics",
    num: "Level 21",
    title: "Usage analytics",
    body: "C-1218: which use-cases get clicked — an anonymous lane-click beacon feeds the store, and CODE rolls it up: a balanced intake receipt (seen = kept + pruned + refused by construction), a visits-desc → lane-asc ranking, per-UTC-day series from derived (never sent) buckets, and a guard that recomputes every column from its own events — a log that lies about its own traffic cannot reload and cannot be written. No user ids, no cookies, no third parties; an empty store answers zero, never invented traffic.",
  },
];

export default function Home() {
  return (
    <div>
      <h1>TypeSafe Classifier Dashboard</h1>
      <p className="subtitle">
        Structured classification modeled on typesafe.ai&apos;s Choice / Score / Noul primitives,
        powered by the Vercel AI Gateway.
      </p>
      {/* 11-29 a11y pass: the gallery is a REAL list of LEVEL sections —
          screen readers get a count and an in-page heading, keyboard users
          get every card as one clean link (no nested focus traps).
          ul/li, not role="listitem" on the anchor: an explicit listitem
          role would STEAL the link role from the card — a list must wrap
          its links, never replace them. */}
      <h2 id="gallery-heading" className="sr-only">Dashboard gallery — 21 levels</h2>
      <ul className="home-cards" aria-labelledby="gallery-heading">
        {cards.map((c) => (
          <li key={c.href}>
            <Link
              href={c.href}
              className="card"
              aria-label={`${c.num}: ${c.title} — open`}
            >
              <div className="num" aria-hidden="true">{c.num}</div>
              <h3 aria-hidden="true">{c.title}</h3>
              <p className="muted" aria-hidden="true" style={{ margin: 0, fontSize: 14 }}>{c.body}</p>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
