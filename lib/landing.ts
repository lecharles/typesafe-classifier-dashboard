/**
 * C-1217 (12-17 row): PUBLIC LANDING PAGE for the hub.
 *
 * The home page is a GALLERY — it shows its work to people who already
 * know what the hub is. The landing page is the FRONT DOOR: what this
 * place is, every lane it ships, and the laws every lane rides, written
 * so a first-time visitor can decide in one scroll whether to walk in.
 *
 * The data lives HERE, not in the page, so the contract suite can diff
 * it against the real nav (lib/__tests__/landing.test.ts): the landing
 * page may only promise lanes that EXIST, in the order the nav ships
 * them. A new gallery lane edits this module too or the suite goes red —
 * the same "docs ride the truth" discipline the README has carried
 * since C-1206.
 *
 * No numbers are invented here: lane counts come from the array length,
 * the laws are the eight tested laws the README pins. The page is fully
 * static (server-rendered, zero client JS, zero API calls) — a landing
 * page that phones home before you click anything is an ad, not a door.
 */

export type LandingLane = {
  /** MUST equal the nav href (contract-tested); no leading slash. */
  href: string;
  title: string;
  /** one honest sentence — what the lane DECIDES, not what it sells. */
  blurb: string;
};

/** The eight laws, in the README's order. Landing ↔ README is pinned. */
export const LANDING_LAWS: { name: string; line: string }[] = [
  {
    name: "verdicts in code",
    line: "every lane asks typed questions (Choice / Score / Noul) and decides the verdict with its OWN rule ladder — floors, caps, demotions. The model scores; the code judges.",
  },
  {
    name: "never trust a payload",
    line: "intake parsers and the SQLite store recompute every total from their own rows. A report that lies about its own numbers is refused at the write wall AND the read wall.",
  },
  {
    name: "balanced receipts",
    line: "seen = kept + refused + dropped + counted, by construction. Junk is never silently swallowed — it rides the receipt with row numbers.",
  },
  {
    name: "ladder 5 → 10 → All",
    line: "batch discipline everywhere: rungs, non-rung limits refused by name, per-item error isolation — one boom never aborts a batch.",
  },
  {
    name: "one export primitive",
    line: "every table ships through lib/export.ts toCSV/toJSON: stable column order, 3dp numbers, RFC-style escaping. Same rows, both formats.",
  },
  {
    name: "agreement-as-correctness",
    line: "the harness grades confidence against whether Jev and the emulated side AGREE — labeled as such, never presented as ground truth.",
  },
  {
    name: "ledger-not-vibes",
    line: "cost is priced from receipts that travel with every snapshot; case studies are written around raw API receipts saved to disk. No remembered numbers.",
  },
  {
    name: "committed daily = pushed",
    line: "the C-lane train ships one visible commit to GitHub per day — a local commit is worth zero. The ledger in docs/COMMIT-TRAIN-C.md is the release note.",
  },
];

/**
 * One entry per gallery lane, IN NAV ORDER. C-1218+ rule: adding a nav
 * lane edits THIS list in the same commit — landing.test.ts fails the
 * diff, exactly like the README contract does.
 */
export const LANDING_LANES: LandingLane[] = [
  { href: "playground", title: "Playground", blurb: "Paste any text, run Choice / Score / Noul classification live, and read the raw request and response side by side." },
  { href: "emails", title: "Email triage", blurb: "Support mail in; category, urgency, and priority out — with click-to-filter charts and a raw-payload drill-over." },
  { href: "youtube", title: "YouTube analyzer", blurb: "Topic, clickbait, and sentiment over a video corpus — and the LIVE lane pulls the real official API, refusing loudly instead of faking data." },
  { href: "dispatch", title: "Tool dispatcher", blurb: "UC#1: a five-function registry where every argument is a Jev Choice; plans are executed only past the confidence gates, in code." },
  { href: "router", title: "Model router", blurb: "UC#2: intent + difficulty + risk decide cheap vs frontier per prompt — with the what-if ledger and the day's real spend." },
  { href: "guardrails", title: "LLM guardrails", blurb: "UC#3: screen-in / screen-out over six typed questions; declared floors cannot be talked down by a low severity score." },
  { href: "citations", title: "Citation checker", blurb: "UC#4: does the quote actually support the claim? pass / review / flag decided by support floors and a fabrication floor." },
  { href: "rerank", title: "RAG re-ranker", blurb: "UC#5: relevance ladder → grounding cap → conflict floor → a finite top-k budget — ship, bench, or drop, in code." },
  { href: "harness", title: "Emulated vs Jev harness", blurb: "The same state through the real API and the emulated gateway; per-dataset agreement AND calibration across seven corpora." },
  { href: "memory", title: "Memory curator", blurb: "UC#6: keep / review / forget for conversation memory — private data is forgotten however reusable; doubt never forces a forget." },
  { href: "bs", title: "Internet BS detector", blurb: "UC#7: spam + clickbait in one pipeline, plus a worst-first leaderboard exported through the D8 pipeline." },
  { href: "extract", title: "Date/value extractor", blurb: "UC#8: messy dates and amounts in, canonical values out — no Feb 30, no 25:00, sub-cent money flagged, never fabricated." },
  { href: "chat", title: "Live chat filter", blurb: "UC#9: allow / hold / block per message and a per-user strike ledger (watch → timeout → ban) folded across batches." },
  { href: "entities", title: "Entity dedup", blurb: "UC#10: merge is the DESTRUCTIVE lane — a hard identifier contradiction forces records apart, and doubt never enters the join lane." },
  { href: "upload", title: "Real-corpora upload", blurb: "Bring your own data: paste/CSV/JSON parsed in code, screened through the BS ladder; live pulls ride official APIs only — provenance never lies." },
  { href: "calibration", title: "Calibration view", blurb: "Confidence vs correctness in ten fixed bins with a weighted ECE — empty bins stay visible, one loud bin cannot drown forty quiet ones." },
  { href: "cost", title: "Cost / token dashboard", blurb: "Jev $/Mtok tracking priced from receipts: weighted effective rate, budget verdicts, and a ledger a tampered snapshot cannot reload." },
  { href: "hierarchy", title: "Hierarchical classifier", blurb: "C-1207: a tree where every node asks its own Jev Choice — greedy vs probability-beam walks, the disagreement FLIP counted, never smoothed." },
  { href: "skills", title: "Skill suggester", blurb: "UC#11: adopt / bench / skip for agent catalogs — the model never installs; risk caps adoption and the GAP is the product answer." },
  { href: "iprompter", title: "Intelliprompter", blurb: "C-1209: a live feed meets a checklist — tick / probe / park per question, and the board remembers when it closed and how often it reopened." },
  { href: "analytics", title: "Usage analytics", blurb: "C-1218: which use-cases get clicked — an anonymous visit beacon counted in code, persisted behind the never-trust-a-payload guard, rolled up per lane and per day." },
];
