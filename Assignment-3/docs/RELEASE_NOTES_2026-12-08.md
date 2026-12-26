# WatchSpace AI — UI and Integration Revision (2026-12-08)

## Design target

The supplied `docs/reference/WatchSpace_AI_UI_Reference.jpeg` is the visual source of truth. The redesign uses the same black/cinematic surfaces, Netflix-red accent, left navigation, compact top bar, image-led content cards, and the four primary page compositions: Home, Live Watch Room, Content Studio, and Analytics.

## Changes in this revision

- Home hero now leads with **AI Watch Spaces** and the intended Create Watch Space / Explore Content actions, followed by Continue Watching and Upcoming Watch Spaces.
- Live room chat and participant lists hydrate from the server's initial room state and update from Socket.IO events; seeded chat messages and random drift values were removed.
- The host emits playback heartbeats while media is playing. Drift is displayed only after comparing a heartbeat with the local media clock.
- Playback controls are disabled when the title has no playable media asset or the current user is not the room host.
- AI Co-Pilot uses the current playback timestamp from the player and the actual title timeline; sample timeline facts and invented insight counts were removed.
- Trivia broadcast and variation voting use the existing Socket.IO events when the title has authored trivia or an active vote.
- Analytics now aggregates real room sessions, peak participants, chat messages, watch time, and AI question counts over the most recent four weeks.
- User role changes and room termination call the existing admin APIs.
- Profile language updates use the backend's `subtitleLanguage` property.
- REST and Socket.IO CORS now use the `CORS_ORIGINS` allowlist instead of wildcard origins with credentials.

## Verification

- All 25 client JavaScript/JSX files passed syntax transpilation using the system TypeScript parser.
- Backend JavaScript files passed `node --check`.
- Playback state machine, recommendation scoring, AI timeline grounding, session analytics, and weekly analytics unit tests passed.
- Client/server package manifests parsed as valid JSON.
- Dependency installation timed out while accessing the npm registry. Consequently, the Vite production build and dependency-backed automated suites could not be rerun in this environment.
- Live MongoDB, authenticated REST, multi-browser Socket.IO, actual video drift, external AI provider, and recommendation-quality tests remain to be run with configured services.

## Required setup before claiming production readiness

1. Install dependencies in `server/` and `client/` using the lockfiles.
2. Configure `server/.env` with MongoDB, distinct JWT and refresh secrets, and the exact `CORS_ORIGINS` value(s).
3. Configure `client/.env` with `VITE_API_URL` pointing to the backend `/api` origin.
4. Configure an OpenAI-compatible provider if generative AI answers are required; timeline-only grounded answers remain available without it.
5. Run the backend test scripts, build the client, and execute authenticated two-browser scenarios using a title whose uploaded video and authored timeline actually match.
6. Record measured playback drift, AI provider P95, and recommendation Precision@5 using a representative labeled dataset before assigning a final score.
