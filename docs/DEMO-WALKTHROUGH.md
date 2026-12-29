# Demo walkthrough — the film, the track, and the narration

**Artifact:** `screenshots/demo/demo-current.webm` (2,517,903 bytes, VP8/WEBM, 1280×800, ≈22 s)
**Chapter track:** `screenshots/demo/chapters.json` — emitted by the capture session itself
(`scripts/demo.mjs`), never typed from memory afterwards. This narration is pinned to
those timestamps by `lib/__tests__/demo.test.ts`: if the film is re-recorded, the doc must
be re-pinned in the same commit or the suite goes red. That is the receipts-before-prose
law applied to a video.

**Freshness note (C-1218, shipped 12-21):** the analytics slice behind `/analytics` — the
Level-21 card this film now walks — was drafted on the dark 12-20 run (which pushed nothing;
the work survived only in the worktree) and committed + pushed 12-21. **Re-recorded 12-29
(C-1229, year-end demo day):** the walk is now FULL — every store-restorable surface rides
the film (skills, hierarchy, iprompter, calibration, entities, analytics, cost), so artifact
and narration match the 21-surface hub of the year's last week, still at zero replay spend.

The hub is shown **as it is, on the wire it actually paid for**. Every receipt on screen is
real: the restored lanes replay live runs persisted to the SQLite store (the law: *the run
survives a restart*), and the playground beat films the hub **degrading honestly** — gateway
credit is dry (402, re-probed at this run's start: "API key budget exceeded. Current spend:
$20.03, limit: $20.00"), the hub surfaces the 402 rather than inventing an answer. No mocked
data ever enters the film; the capture script talks only to `BASE` (the running hub) and
imports nothing from `lib/`.

## Narration (beat sheet, timings from chapters.json)

Run time ≈ 22 s; read the spoken lines over the film at the cited marks.

- **home** — t+2.3 — front door first: twenty-one surfaces, Levels 1–21, one codebase.
  "This is the Jev Expertise Hub: twenty-one type-safe classifier lanes, every verdict
  decided in code, every number with a receipt behind it."
- **playground-open** — t+4.3 — the raw contract on screen: state text, a Choice, a Score,
  a Noul question, pre-filled. "The playground is where the three primitive answer types
  meet the two backends — you see the exact payload before anything is hidden."
- **playground-honest-402** — t+4.5 — Classify is clicked, the gateway says credit is dry —
  and the hub **shows it**. "Watch what happens with zero balance: a 402, surfaced, word
  for word. The hub never fakes an answer to look alive. That error is the demo."
- **skills-restored** — t+6.6 — the /skills board is populated with no click: run
  `skills-f3ff7915-06eb-4bee-9fd4-705ce523e639` rode here off SQLite. "This catalog run
  happened days ago, cost real tokens then, and replays for free — persisted results,
  not screenshots of results."
- **hierarchy-restored** — t+8.7 — beam vs greedy over the label tree, same restore law:
  run `hierarchy-5cf43803-b061-46b9-80e3-536c43d6906c`. "The experiment lane keeps its
  receipts across restarts — the flips between greedy and beam are the answers the model
  actually gave."
- **iprompter-restored** — t+10.7 — the tick-off boards over a persisted batch, run
  `iprompter-fbdb31f0-7fdf-40ee-aca4-48855e75762c`. "The intelliprompter closes a line
  only when the ladder saw it ticked — and the whole board survives a server kill."
- **calibration-restored** — t+12.8 — the calibration table re-earned from the store, run
  `calibration-8390bcdf-db2b-4296-82b2-b293687e9e20`. "Confidence versus correctness, and
  the guard re-reads its own snapshot — a table that lies about its bins cannot reload."
- **entities-restored** — t+14.8 — the dedup clusters ride run `entities-5bac6ac3-be7b-4f36-8e18-f788cf6bbcb2`.
  "This is the destructive lane: merges rewrite records, so it only ever runs on paid
  evidence — the clusters you see were folded by code from real answers, off disk."
- **analytics-restored** — t+16.9 — the year's last new lane, the usage rollup from the
  store, run `analytics-6f6e975e-974a-4245-9e06-78cc171c267d`. "Which lanes get clicked —
  no user ids, no cookies; the guard recomputes every column from its own events, so a
  log that lies about its own traffic cannot reload and cannot be written."
- **cost-ledger** — t+19.0 — the money card names its snapshot
  `cost-0db272ed-1882-4541-af5c-089306773127`: 54 rows seen, 40 skipped/refused, priced
  off the store with zero replay spend. "Every dollar here was earned by a real call; the
  ledger recomputes from its own receipts and refuses to reload a lie."
- **home-close** — t+21.2 — back to the gallery to seal it. "Twenty-one surfaces, one
  commit train — committed daily means pushed daily."

## Re-recording (the capture skill)

```
   BASE=http://127.0.0.1:8094 node scripts/demo.mjs          # honest-replay film (zero spend)
   BASE=http://127.0.0.1:8094 node scripts/demo.mjs --live   # fresh rung-5 receipts on the wire
```

The script requires the production build already running (it never builds or starts
anything), writes `demo-current.webm` + `chapters.json` into `screenshots/demo/`, and
**throws** (`honesty wall`) if any restored lane's banner fails to name a real run id —
a chapter that cannot cite its receipt is a fiction, so it never ships. `--live` re-earns
every rung-5 receipt on the wire (needs gateway credit); the playground beat then records
`playground-answered` instead of `playground-honest-402` — whatever the hub actually does,
never what the script hopes to see.

After any re-record: re-pin the beat sheet above to the new `chapters.json` (the test
enforces it both ways — no cited timestamp the film lacks, no filmed beat left
unnarrated, no orphan `unknown` receipts, and the film's EBML duration must cover the track).
