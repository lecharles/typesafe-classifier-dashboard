# C-lane December train — ARMED 2026-11-30 (month close, 11-30 row)

Source: docs/ROADMAP-YEAR-END.md, December table, column **C — Jev Expertise Hub**.
Armed DRAFT → **TODO** by the 11-30 month-close row, alongside the v0.2 tag and the
November retro (docs/RETRO-NOVEMBER.md). Oldest-first, one visible push per calendar
day, no backdating — the November rules (retro §"Rules carried into December") ride.

Statuses: TODO → SHIPPED (with hash + PT date in docs/COMMIT-TRAIN-C.md's December
extension). Gate reminders from the calendar: RN prototype and Swift rows belong to
the T lane; the gateway-credit watch (standing risk #4) applies to every harness-
laddering row.

| Date | Row | Slice | Status |
|------|-----|-------|--------|
| 12-01 | C-1201 | Arm December train + one-click deploy prep (Vercel) | TODO |
| 12-02 | C-1202 | Case study #1 write-up: tool-call dispatcher (the agentic flagship) | TODO |
| 12-03 | C-1203 | Case study #2 write-up: model router (with cost-savings numbers) | TODO |
| 12-04 | C-1204 | Case study #3 write-up: guardrails | TODO |
| 12-05 (Sat) | C-1205 | Comparison harness v2: agreement + calibration across all datasets | TODO |
| 12-06 (Sun) | C-1206 | README + docs overhaul, fresh screenshot gallery | TODO |
| 12-07 | C-1207 | Hierarchical-classification experiment (beam over Choice probs) | TODO |
| 12-08 | C-1208 | UC#11 skill-suggestion for agent catalogs | TODO |
| 12-09 | C-1209 | Intelliprompter prototype (live transcript tick-off) | TODO |
| 12-10 | C-1210 | Box-questions spike (images / danger-zone) | TODO |
| 12-11 | C-1211 | Perf pass: batch latency, caching, bundle size | TODO |
| 12-12 (Sat) | C-1212 | Security review: key handling, CSP on :8094, dep audit | TODO |
| 12-13 (Sun) | C-1213 | Demo video walkthrough (capture skill) | TODO |
| 12-14 | C-1214 | Test coverage push: ≥90% on `lib/` | TODO |
| 12-15 | C-1215 | Paste-in "bring your own data" on every gallery | TODO |
| 12-16 | C-1216 | Live YouTube data via official API end-to-end | TODO |
| 12-17 | C-1217 | Public landing page for the hub | TODO |
| 12-18 | C-1218 | Usage analytics: which use-cases get clicked | TODO |
| 12-19 (Sat) | C-1219 | Bug bash + polish | TODO |
| 12-20 (Sun) | C-1220 | Bug bash + polish | TODO |
| 12-21 | C-1221 | Case study bundle #4: memory curator | TODO |
| 12-22 | C-1222 | Case study bundle #5: BS detector | TODO |
| 12-23 | C-1223 | Calibration deep-dive page | TODO |
| 12-24 | C-1224 | Light: docs + tests | TODO |
| 12-25 | C-1225 | Light: year-journal entry | TODO |
| 12-26 (Sat) | C-1226 | Light: screenshot refresh | TODO |
| 12-27 | C-1227 | Best-of-2026 gallery curation | TODO |
| 12-28 | C-1228 | Uptime + deploy check, all three lanes | TODO |
| 12-29 | C-1229 | Year-end demo day: full walkthrough script recorded | TODO |
| 12-30 | C-1230 | 2026 retro (C) · S: year-of-signal wrapup ships | TODO |
| 12-31 | C-1231 | **January roadmap + day-59 streak commit** | TODO |

## Notes for the runner

- 12-02/03/04 + 12-21/22 are WRITE-UP rows: they end-to-end means real prose in
  `docs/CASE-STUDIES/` + the code claims in them pinned by tests (the lane ships
  docs with teeth — see lib/__tests__/train-close.test.ts for the precedent).
- 12-06 README overhaul: the README still describes the v0.1 three-dashboard era
  (21 tests, 3 charts) — the 12-06 row owes it the 17-surface truth. Flagged in the
  November retro; do not let it slide.
- 12-12 security row inherits the dead-PAT standing risk (#2) and the secrets rule:
  keys live in `~/secrets/*.env`, never in git.
- Catch-up rule unchanged: missed day → burn up to 3 oldest rows, ONE COMMIT EACH,
  never backdate.
