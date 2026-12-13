# C-1212 — Security review: key handling, CSP on :8094, dep audit

**Shipped:** 2026-12-13 (the 12-12 (Sat) row, burned in the same-day catch-up
after C-1211 — no backdating). **Teeth:** `lib/__tests__/security.test.ts` ·
**Config:** `next.config.mjs` · **Server:** `:8094`

## 1. Key handling — audited, then pinned by canary tests

The three secrets (`AI_GATEWAY_API_KEY`, `TYPESAFE_API_KEY`,
`YOUTUBE_API_KEY`) are read ONLY server-side:

- `lib/gateway.ts`, `lib/jev.ts` (and the YouTube lane) read
  `process.env.*` in server modules; a full walk of `app/` +
  `components/` proves **no `"use client"` file touches `process.env`**.
- On the VPS the keys are `set -a` sourced from
  `~/secrets/classifier.env` by `launch-8094.sh` — never in git; the script
  itself contains no key assignment and never echoes one.
- `.gitignore` covers `.env`, `.env.local`, `.env*.local`; `git ls-files`
  tracks no env file (only `.env.example`, values-empty); `git log --all
  --diff-filter=A` shows **no `.env`, `classifier.env`, or `secrets/` path
  was EVER added to history**.
- **Dev view integrity (the real risk):** the D7 trace records
  `endpoint` / `request` / `response` / `attempts`. The three canary tests
  set a fake bearer key in env, fire the REAL `classify()` through a mocked
  wire, and assert the canary rides `Authorization: Bearer …` in the
  outgoing call and appears NOWHERE in the traceable surface:
  jev trace ✓ clean, gateway trace ✓ clean, and a 401 thrown path carries
  only the server's `detail` — no key in message or stack.

## 2. CSP on :8094 — from `{ reactStrictMode }` to a real policy

`next.config.mjs` now ships headers() on `/:path*` (verified served on
static pages AND `/api/*`):

```
Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-src 'none'; frame-ancestors 'none'
X-Frame-Options: DENY
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Permissions-Policy: camera=(), microphone=(), geolocation=()
```

Honest engineering notes (all pinned as test assertions):

- `'unsafe-inline'` for script+style is the Next 14.2 RSC reality: the
  payload bootstraps with inline `<script>` blocks. The upgrade path is
  nonce-based CSP via middleware; until then the policy is confined —
  `default-src 'self'` does NOT carry unsafe-inline, and script-src has no
  host allows, so a stored-XSS payload still cannot exfiltrate to an
  external origin (`connect-src 'self'` + no `http:` in script-src).
- `upgrade-insecure-requests` is DELIBERATELY absent: the dogfood surface
  is plain HTTP on the VPS (`:8094`, and `http://76.13.122.86:8094/` is in
  the daily floor) — upgrading subresources there would break the hub it
  protects. **TLS at the edge stays the named open item** (same gap the T
  lane has at S47's certbot recipe); CSP is mitigation, not a TLS claim.
- `img-src data: blob:` is needed by the upload lane's local paste preview.

## 3. Dep audit — fixed what could be, deferred majors WITH reasons

`npm audit` at slice time (npm, this tree):

- critical: 3
- high: 3
- moderate: 3
- **total findings: 9** (post-fix)

Before the fix it was 11 (3 critical / 5 high / 3 moderate):
`npm audit fix` upgraded the non-breaking chain — **ws 8.23.2** (memory-
exhaustion pong DoS) and **source-map-js 1.3.0** (event-loop DoS). No
behavior drift: the full suite (1180+) runs green on the new lock.

Remaining chains need SEMVER-MAJOR bumps — deferred, each with its
exploit-path verdict:

| pkg | resolved | advisory chain | deferral verdict |
|---|---|---|---|
| next | 14.2.35 | Image-optimizer DoS (CRIT) + postcss XSS (HIGH, transitive) | the hub ships **no `next/image`** — zero remote-pattern attack surface; the bump is Next 15/16 = a full app-router migration day, not a Saturday patch |
| vitest | 2.1.9 | mocker path-traversal / UI file-read (CRIT) + tinypool proto-pollution (CRIT) + vite/vite-node/esbuild (HIGH/MOD) | dev-only test tooling; the Vitest UI server is NEVER started on the VPS (runs are `vitest run`); 2→5 is a major with config churn |
| zod | 3.25.76 | oversized-collection memory DoS (HIGH) | the hub's payloads are schema-capped corpora, not attacker-sized; v3→v4 touches EVERY lane's schemas — a dedicated migration row |

Re-open triggers: any route ships an attacker-sized payload (breaks the
zod verdict), any surface renders remote images (breaks the next verdict),
or CI ever exposes the Vitest UI.

## 4. LIVE verification (the ship-day receipts)

```
$ curl -sI http://127.0.0.1:8094/iprompter
HTTP/1.1 200 OK
Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline'; ... frame-ancestors 'none'
X-Frame-Options: DENY
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Permissions-Policy: camera=(), microphone=(), geolocation=()
```

- `curl -s http://127.0.0.1:8094/` → **200**; `/api/models` → 200 WITH the
  CSP headers (headers() covers the API tree too).
- Playwright hydrate check: `/`, `/iprompter`, `/emails` render with **zero
  CSP console violations** (`Refused to …` = none; 10 interactive buttons
  alive on `/playground`).
- The intake walls still answer under the new headers:
  `POST /api/skills-batch {"limit":7}` → **400** (non-rung refusal intact).
- Full suite green post-change: `tsc --noEmit` clean, `npm run test`
  1180 → +security tests all passing, none weakened.
