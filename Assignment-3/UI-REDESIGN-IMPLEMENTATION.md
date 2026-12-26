# WatchSpace AI — React UI Redesign

## Included pages

- Authentication: sign in and registration
- Home dashboard: featured title, continue watching, live rooms, recommendations
- Discover: catalogue search and genre filters
- Title details
- Watch Spaces: list, create, invite-code join
- Live Watch Room: HTML5 video when `videoAssetUrl` exists, Socket.IO room join, chat, playback events, trivia/poll/scene tabs
- AI Co-Pilot: grounded Q&A and title timeline view
- My List & History
- For You recommendations (recommendation API)
- Admin Content Studio: movie upload, single timeline event authoring, bulk JSON timeline import, WebVTT subtitle upload
- Analytics dashboard, user management, profile and settings

## Backend integration

The client uses the existing `client/src/services/api.js` service layer. Configure `VITE_API_URL` (include `/api`) in `client/.env`. Socket.IO connects to the API origin derived from that URL. Server-side authorization remains authoritative; admin operations require an admin account.

## Local preview behavior

When catalogue requests fail, the home/discover UI falls back to sample catalogue artwork so the layout can still be reviewed. Sample rooms and metrics are visual fallbacks only; room creation, joining, authentication, AI answers, timeline writes, subtitle uploads and analytics require the backend and valid account permissions.

## Verification note

JSX syntax was checked with the installed TypeScript compiler. A full Vite production build could not be run in this environment because `npm ci` failed with an npm registry/exit-handler error before dependencies were installed. Run `npm install` and `npm run build` in `client/` in a network-enabled environment before deployment.

## 2026-12-08 implementation refinement

The current UI refinement uses the supplied four-panel WatchSpace AI reference as
its design target: the home page leads with the AI Watch Spaces hero and the
Continue Watching / Upcoming Watch Spaces rails; the live room uses live room
state instead of seeded chat messages and random drift values; Content Studio
retains title upload, timeline JSON, event authoring, and WebVTT upload; the
admin navigation includes Analytics, User Management, and Room Management.

The room client now hydrates its chat and participant list from the server's
`initial-sync-state`, reacts to `participants-updated`, and emits host playback
heartbeats while the host is playing. Viewer drift is displayed only after a
heartbeat can be compared with the local media clock. Playback controls are
disabled when no playable title asset exists, and the UI does not pretend a
poster image is a video. Trivia and variation-vote controls are connected to
the existing Socket.IO events where an authored timeline event or active vote
exists.

The analytics screen now displays the actual dashboard summary fields returned
by `/api/analytics/dashboard/summary`. Weekly activity charts are now aggregated from persisted Watch Space creation
dates, peak-participant counts, and chat-message timestamps. User role changes and room termination call the existing admin
endpoints. Profile language updates use the backend's `subtitleLanguage` field.

The backend now uses an explicit `CORS_ORIGINS` allowlist for REST and Socket.IO
instead of wildcard origins with credentials. Add the exact frontend origin(s)
to `server/.env` before running locally or deploying.

## Verification status for this revision

- React JSX syntax transpilation: PASS using the system TypeScript JSX parser.
- Backend JavaScript syntax checks: PASS using `node --check`.
- Dependency installation: NOT VERIFIED; npm registry installation timed out in
  this execution environment.
- Vite production build: NOT VERIFIED; the required Vite dependency was not
  installed after the npm timeout.
- Live MongoDB/API/Socket.IO workflows: NOT VERIFIED in this environment; no
  configured database, application secrets, or provider credentials were
  supplied.

A 9.5/10 production-readiness rating is not claimed until the production build,
all backend suites, authenticated end-to-end flows, two-browser playback drift,
provider-backed AI, and real recommendation evaluation have been executed with
configured services and recorded evidence.
