# PRD Gap Closure Plan

Audit date: 2026-12-25. The original requirement source is
`M_Indu_Netflix_Project_Requirement.docx`. Statuses below describe evidence
available in this workspace and the current local API; they do not imply that
implementation alone meets acceptance.

## Verified baseline

- Current API catalogue: one title (`interstellar`); its timeline has two
  events. `GET /api/timeline/dune` returns zero events.
- At audit start, `server/seed/seedData.js` deleted every User document and
  created one admin. It has since been replaced with the guarded,
  fixture-scoped acceptance seed; the configured application database was not
  seeded or reset.
- Historical playback snapshot: 108 samples, P95 385.53 ms, 62/108 samples
  below 250 ms; client count and network conditions were not recorded.
- Historical recommendation evaluation: Precision@5 0.20 for one judgment,
  not a representative held-out dataset.
- Provider-backed AI has no successful measured response in the existing
  report; the prior attempt was rejected with HTTP 429.
- Baseline on 2026-12-25: 11 backend unit/service suites passed; 4 client
  WebVTT tests passed; Vite production build passed; public/protected API
  smoke checks passed. Authenticated API workflow was skipped because test
  credentials were not configured.
- The workspace is not a Git repository. No status, branch, history, or remote
  can be verified. No pre-existing application database data was reset; the
  isolated acceptance database was seeded for verification and explicitly reset.

## Requirement matrix

| ID | PRD requirement | Current implementation / status | Verified gap | Required change | Acceptance / test strategy | Dependencies | Priority | Evidence |
|---|---|---|---|---|---|---|---|---|
| DATA-01 | Reproducible, fully authored test-title dataset | **VERIFIED** as an isolated, idempotent acceptance fixture | Independent playback/interaction acceptance still uses separate metrics and is not implied by fixture verification | Preserve the loopback/database opt-in guard and fixture ownership checks | Seed twice; compare counts; verify fixture references; reset only the explicitly confirmed acceptance namespace | None | P0 | `server/seed/`, `server/fixtures/`, `evidence/dataset/README.md` |
| SYNC-01 | Join/playback drift below 250 ms (100 ms target), command reflection within 1 s, reconnect | State machine, heartbeat and client correction exist; **PARTIAL / TARGET NOT DEMONSTRATED** | Historical P95 385.53 ms exceeds 250 ms; independent-client conditions and percentile methodology are absent | Inspect clock/state/media-ready paths, fix measured causes, add reproducible independent-client benchmark; preserve actual PRD metric | Two isolated clients; play/pause/seek/rapid seek/late join/reconnect/host loss; report P50/P95/P99/max and samples within threshold | DATA-01 | P0 | `evidence/playback-sync/`, `docs/performance-report.md` |
| ROOM-01 | >99% local/staging join success; capacity up to 50; room isolation | Capacity validation and room-scoped sockets exist; **IMPLEMENTED BUT UNVERIFIED** | No join-success-rate or design-capacity evidence | Add safe repeatable room/join test and preserve room isolation | Document attempts/successes/failures and run multi-room isolation checks; do not claim 50-client capacity without measuring it | DATA-01 | P1 | `evidence/regression/` |
| AI-01 | Grounded answer, valid source IDs, abstention, <3 s P95; spoiler/context isolation | Retrieval, source IDs, abstention, optional provider and mock contract tests exist; **PARTIAL** | No successful provider latency sample; current live timeline is sparse; prompt/provider failures need more coverage | Add deterministic failure/concurrency/title-isolation/spoiler tests; improve bounded 429 behavior only if justified; retain explicit timeline-only provider mode | Mock tests plus real provider only if credentials/quota exist; report provider mode and P50/P95 separately | DATA-01 | P1 | `evidence/ai-qa/`, `docs/performance-report.md` |
| TRIVIA-01 | At least 95% of authored markers shown within 1 s | Client marker trigger and server deduplication exist; **PARTIAL** | No timing measurement; dataset does not provide meaningful marker coverage | Add marker scheduling/deduplication tests and playback-clock benchmark; fix failures from observed evidence | Measure expected/missing/duplicate markers, delay percentiles, and percentage within 1 s over the acceptance title | DATA-01, SYNC-01 | P1 | `evidence/trivia/` |
| TIMELINE-01 | Admin upload validates documented JSON/YAML schema and clearly rejects invalid data | **IMPLEMENTED; focused route validation verified** | Real-credential role flow and independent admin UI acceptance remain outstanding | Keep shared strict validation, preview-before-import, and authoring schema documented | Valid JSON/YAML, malformed, mixed, duplicate, invalid timestamp/type/payload, unauthorized and oversized cases | DATA-01 | P0 | `evidence/timeline-upload/README.md`, `docs/timeline-authoring.md` |
| DASH-01 | History, recommendations, quick rejoin, upcoming scheduled spaces | History and active/lobby rooms exist; **PARTIAL** | No persisted scheduled start/timezone or real upcoming-room workflow | Add scheduled time in UTC, authorized edit/cancel and dashboard section, only if confirmed required by original PRD | API/UI tests for future/past, ordering, timezone, cancellation, authorization and empty state | None | P1 | `evidence/scheduling/` |
| REC-01 | Hybrid, interaction-driven recommendations; held-out Precision@5 >=0.6 | Hybrid scorer now has an offline synthetic fixture evaluator; **PARTIAL / TARGET NOT VERIFIED** | Historical live result is 0.20 on one judgment; synthetic 0.6667 is not independent or representative | Keep synthetic evidence clearly labeled; obtain independently judged held-out interactions before accepting quality or tuning the model | Reproducible three-case offline run; report denominator and candidate count; later repeat on independent live-user split | DATA-01 | P0 | `evidence/recommendations/README.md`, `precision-at-5-synthetic-2026-12-25.json` |
| VAR-01 | Approved vote applies the same asset for all clients and reconnects | Approval, voting, subtitle assets, and currentVariation recovery exist; **IMPLEMENTED BUT UNVERIFIED** | No current independent-client proof of visible application/reconnect; tie behavior needs explicit definition | Test actual selected approved asset across separate authenticated sessions and late/reconnecting viewer; fix any observed mismatch | Verify options, deterministic resolution/tie rule, applied URL/content, and restored state across clients | DATA-01, SYNC-01 | P1 | `evidence/variation-voting/` |
| ANALYTICS-01 | Session metrics reconcile exactly with a manually verified event log | Counters, per-room analytics, and mock reconciliation tests exist; **PARTIAL** | No genuine controlled session/event-log reconciliation; reconnect/duplicate accounting needs checking | Define metric semantics and authoritative events; add event-based reconciliation test and avoid repeated aggregation | Known activity session; compare event-log calculation, API result, and UI values | DATA-01, ROOM-01 | P1 | `evidence/analytics/` |
| OBS-01 | API/realtime readiness, structured logs and request/session correlation | One `/api/health` route and plain console logs exist; **PARTIAL** | No dependency readiness or explicit Socket.IO handshake check; no correlation ID across room/AI events | Add safe liveness/readiness and realtime handshake verification; structured correlation-aware logs without sensitive fields | Health tests for DB/socket status; log-shape/correlation tests and redaction checks | None | P1 | `evidence/reliability/` |
| SEC-01 | JWT/RBAC, server-side input validation, no committed secrets | Auth/RBAC plus strict timeline input validation; **PARTLY VERIFIED** | Full upload/input abuse matrix and repo secret/history scan unavailable without Git history | Continue focused input tests; preserve env-only secrets and do not expose provider keys in logs | Unauthorized HTTP/socket cases, malicious/oversized inputs, secret-safe logging/config checks | TIMELINE-01 | P1 | `evidence/regression/`, `evidence/timeline-upload/README.md` |
| DOC-01 | Accurate setup, architecture, API, data model, limitations, retrospective | Documentation exists; **PARTIAL** | Seed and current runtime claims conflict; retrospective requires owner input | Reconcile every doc against actual implementation and verified evidence; don't invent personal reflections | Re-run documented commands from a clean disposable setup and compare docs to code | DATA-01, all verified phases | P1 | `docs/`, `evidence/README.md` |
| SUB-01 | Git repository with incremental history and remote | Workspace is not a Git repository; **BLOCKED** | Git status/history/remotes unavailable | Do not initialize or invent a remote; project owner must reconnect intended repository | Verify status/history/remote after owner supplies correct repository context | Owner action | P2 | Owner repository |

## Safe execution constraints

- The acceptance seed is restricted to loopback MongoDB database
  `watchspace_acceptance` and requires explicit opt-in and reset confirmations.
- Do not overwrite or purge the configured application database. The seed
  never falls back to `MONGO_URI`.
- Do not claim sync, recommendation, provider AI, analytics reconciliation,
  or variation acceptance without the measurements described above.
- The workspace is not Git-backed; preserve files without committing and report
  Git history as blocked until the owner reconnects the intended repository.
