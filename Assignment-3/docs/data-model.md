# Data model and sample data

MongoDB is accessed through Mongoose. ObjectId references are noted below;
several room and timeline relationships intentionally use stable title slugs
and room codes in addition to document IDs.

## Collections

| Model / collection | Key fields | Purpose and links |
|---|---|---|
| `User` / `users` | `name`, unique lowercase `email`, hashed `password`, `role`, avatar, stats, genres, subtitle language | Authenticated identities. `role` is `viewer`, `host`, or `admin`; password is bcrypt-hashed before save. |
| `Movie` / `movies` | unique `slug`, title, year, genres, duration, rating, cast/director, description, poster/backdrop, `videoAssetUrl` | Catalogue title used by slug from WatchSpace, TimelineEvent, and Interaction. Default video URL is remote sample media. |
| `WatchSpace` / `watchspaces` | unique room `code`, title, embedded movie and host, participant subdocuments, playback state, visibility/capacity/lock, chat, variation state, status, analytics counters/samples, session questions | Current room and session state. Host/participants reference User IDs; movie title is copied into the room for stable display. |
| `TimelineEvent` / `timelineevents` | `movieId` (title slug), unique `sourceId`, `timestampSeconds`, `timeFormatted`, type, content, metadata | Authored retrieval context, trivia, characters, glossary, and variation points. Indexed by title and timestamp. |
| `Interaction` / `interactions` | `userId`, `titleId` (slug), watched seconds, completion, optional rating, co-watch IDs, room code, genre snapshot | Personalized recommendation signals. |
| `Analytics` / `analytics` | room code, title, duration, peak participants, AI/trivia/chat counts, top questions, sync sample summary | Archived analytics summary. Live room analytics are also held on the WatchSpace document. |

## Relationships

```text
User 1 ──< Interaction >── 1 Movie (titleId uses Movie.slug)
User 1 ──< WatchSpace host / participants
Movie 1 ──< TimelineEvent (movieId uses Movie.slug)
Movie 1 ──< WatchSpace.movie (embedded snapshot)
WatchSpace 1 ──< chat / participants / questions / sync samples (embedded)
WatchSpace.code ──> Analytics.spaceCode
```

## Enumerations and bounds

- User roles: `viewer`, `host`, `admin`.
- Room status: `lobby`, `active`, `ended`; visibility: `Private`, `Public`.
- Room capacity: 2–50; AI co-pilot level: `Minimal`, `Normal`, `Chatty`.
- Timeline types: `Trivia`, `Character`, `Glossary`, `Variation Point`.
- A variation point accepts 2–4 pre-authored options. Asset metadata can
  include `id`, `label`, `assetType`, `videoUrl`, `audioUrl`, `subtitleUrl`,
  `youtubeCaptionLanguage`, and `language`. A YouTube caption variation
  identifies the poll's preferred existing YouTube track by language code.
  Viewers manually select that language in the YouTube CC menu; the app does
  not switch native captions or store/inject an external VTT file.
  Media URLs are accepted only through admin-protected timeline authoring and
  receive server-side `approved`, `approvedBy`, and `approvedAt` metadata.
  Socket voting strips media URLs without that approval stamp. Legacy labels
  remain voteable but cannot switch media.
- A room's `currentVariation` records the selected track URLs and their
  approval metadata so newly joined viewers can apply the same variation.
- Stored room question history is capped at 500 and sync samples at 1,000.

## Acceptance dataset

The reproducible local acceptance fixture is defined by
[`server/fixtures/acceptanceDataset.json`](../server/fixtures/acceptanceDataset.json)
and
[`server/fixtures/acceptance-orbit-timeline.json`](../server/fixtures/acceptance-orbit-timeline.json).
It contains six catalogue titles, three role-specific test accounts, the
`ORBIT1` room, and 12 timestamped events across the full 20-second primary
title: Plot, Trivia, Character, Glossary, and Variation Point. The other five
titles are recommendation/catalogue fixtures and intentionally have no
playable asset.

`Orbit Signal` and its vector cover are original acceptance-test content. The
20-second WebM was generated from an original canvas animation for this
project; the two WebVTT subtitle tracks are original test text. No third-party
movie footage or canonical movie facts are included. Verify the WebM, timeline,
and both VTT files before seeding with:

```powershell
npm run verify:acceptance-data --prefix server
```

Seed only the dedicated loopback `watchspace_acceptance` database. Set
`ACCEPTANCE_MONGO_URI`, `ALLOW_ACCEPTANCE_SEED=true`,
`ACCEPTANCE_SEED_CONFIRM=watchspace_acceptance`, and distinct private
`ACCEPTANCE_HOST_PASSWORD`, `ACCEPTANCE_VIEWER_PASSWORD`, and
`ACCEPTANCE_ADMIN_PASSWORD` values of at least 12 characters in `server/.env`,
then run:

```powershell
npm run seed:acceptance --prefix server
```

The script does not read `MONGO_URI`, rejects non-loopback hosts and database
names other than `watchspace_acceptance`, and additively upserts only
acceptance-namespaced titles/events. It never clears collections. The
compatibility `npm run seed --prefix server` uses the same guarded script.
Running it twice is safe. To remove only records owned by this fixture, set
`ACCEPTANCE_RESET_CONFIRM=watchspace_acceptance` and explicitly run
`npm run seed:acceptance:reset --prefix server`. The reset is still restricted
to the dedicated loopback database and fixture identifiers.

The current local app database is not the acceptance database. Do not point
these commands at shared or production data.
