# Deploying the hub on Vercel — one-click (C-1201)

Prepared 2026-12-01. The VPS at `:8094` stays the **durable** deployment; this
document is about the disposable, shareable one.

## The button

[Deploy with Vercel](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Flecharles%2Ftypesafe-classifier-dashboard&project-name=typesafe-classifier-dashboard&env=AI_GATEWAY_API_KEY%2CTYPESAFE_API_BASE%2CTYPESAFE_API_KEY%2CJEV_MODEL%2CCLASSIFIER_PROVIDER%2CCLASSIFIER_MODEL%2CYOUTUBE_API_KEY%2CRESULTS_DB_PATH&envDescription=One%20key%20covers%20both%20backends%20(AI%20Gateway).%20Everything%20else%20is%20optional%3B%20without%20keys%20the%20hub%20still%20builds%20and%20every%20lane%20refuses%20honestly.&envLink=https%3A%2F%2Fgithub.com%2Flecharles%2Ftypesafe-classifier-dashboard%2Fblob%2Fmain%2F.env.example)

Flow: GitHub → Vercel import → the button pre-fills the repo and the env-var
names → paste values → deploy. `vercel.json` pins framework/build commands;
`package.json` `engines.node = "22.x"` selects the Node 22 runtime (the
`node:sqlite` results store needs it, and it is a Node builtin — zero native
deps to compile).

## Environment variables (source of truth: `.env.example`)

| Var | Required? | What it unlocks |
|-----|-----------|-----------------|
| `AI_GATEWAY_API_KEY` | one key for everything | Real Jev via the gateway route AND the emulated fallback |
| `TYPESAFE_API_BASE` | with the gateway key | Set to `https://ai-gateway.vercel.sh/typesafe` for the `jev` provider |
| `TYPESAFE_API_KEY` | alternative | Direct typesafe.ai key; takes precedence over the gateway route |
| `JEV_MODEL` | no | Pin a Jev version (default auto: `jev` gateway / `jev-latest` direct) |
| `CLASSIFIER_PROVIDER` | no | Force `jev` or `gateway` as the default backend |
| `CLASSIFIER_MODEL` | no | Emulated-path model (default `anthropic/claude-3-haiku`) |
| `YOUTUBE_API_KEY` | no | Live YouTube Data API v3 pulls; without it the official-pull lane REFUSES and says why |
| `RESULTS_DB_PATH` | no | Move the SQLite store off the default (see persistence below) |

Keys are **secrets**: they live in Vercel project env, never in git, never in
the client bundle. Every call to a key-holding route is server-side (App
Router route handlers); the browser only ever sees answers. The suite fails if
any `process.env.*` used in `lib/`/`app/` stops being documented in
`.env.example` (see `lib/__tests__/deploy.test.ts`).

## Persistence, honestly

The SQLite store (`UC#10-persist`) writes batch reports. Serverless filesystems
are read-only outside `/tmp`, so when the runtime announces itself (`VERCEL`,
which Vercel sets to `1` at build AND invoke)
`resultsDbPath()` flips its default to `$TMPDIR/jev-results.db`. Consequences,
decided in code and stated here:

- the store survives **requests**, not **instances**: a cold-started function
  comes back empty-handed;
- pages handle that already: the "Restored-from-SQLite" banner simply doesn't
  fire, and a persist miss rides the visible `persistError` badge — never a
  silent swallow;
- the VPS keeps `data/results.db` on disk — it remains the deployment the
  ledger, the cost lane, and the regression receipts trust.

## Function duration

Batch lanes export `runtime = "nodejs"` + `maxDuration` (120–300 s) per route
segment. Vercel Hobby caps functions at 60 s — a Hobby deploy **builds and
runs fine** for single classifications and ladder rungs 5/10 on most lanes,
but the big `All` ladder runs need a Pro project (or the VPS). The 5→10→All
ladder exists precisely so a partial run is a first-class result, never a dead
spinner.

## Post-deploy checks (the SEC-MANDATE "verify externally" rule)

1. `curl -s -o /dev/null -w '%{http_code}' https://<app>.vercel.app/` → 200.
2. Home HTML carries all 17 gallery cards (`curl … | grep -c home-cards`).
3. `POST /api/bs-batch {"limit":5}` against the shipped corpus → verdicts,
   no `persistError` lies (a `/tmp` store miss is visible, not swallowed).
4. No key material in any response body, log line, or error message.

## Rollback

Vercel keeps every deployment; "Promote to Production" on the previous one is
instant. The VPS is untouched by any of this — its cycle stays
kill-session → `rm -rf .next` → build → `launch-8094.sh`.
