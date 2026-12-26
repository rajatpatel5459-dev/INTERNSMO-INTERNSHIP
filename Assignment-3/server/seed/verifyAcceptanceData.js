const fs = require('node:fs');
const path = require('node:path');
const dataset = require('../fixtures/acceptanceDataset.json');
const timelineFixture = require('../fixtures/acceptance-orbit-timeline.json');
const timelineEvents = timelineFixture.events;
const { isValidWebVtt } = require('../utils/subtitleAssets');

const errors = [];
const slugs = new Set();
const sourceIds = new Set();
const allowedTypes = new Set(['Trivia', 'Character', 'Glossary', 'Plot', 'Variation Point']);
const primaryTitle = dataset.titles.find(title => title.slug === dataset.primaryTitleSlug);

function fail(message) {
  errors.push(message);
}

if (dataset.titles.length < 6) fail('Expected at least six acceptance catalogue titles.');
if (!primaryTitle) fail('Primary acceptance title is not in the catalogue.');
if (primaryTitle?.durationSeconds !== 20) fail('Primary title duration must match the 20-second generated clip.');
if (!fs.existsSync(path.join(__dirname, '..', 'fixtures', 'media', 'acceptance-orbit.webm'))) {
  fail('Generated original acceptance WebM is missing.');
}
if (!fs.existsSync(path.join(__dirname, '..', 'fixtures', 'media', 'acceptance-cover.svg'))) {
  fail('Original acceptance cover artwork is missing.');
}

for (const title of dataset.titles) {
  if (slugs.has(title.slug)) fail(`Duplicate title slug: ${title.slug}`);
  slugs.add(title.slug);
  if (!title.slug.startsWith('acceptance-') || title.category !== 'Acceptance Test') {
    fail(`Title is outside the acceptance-fixture namespace: ${title.slug}`);
  }
  if (!Number.isFinite(title.durationSeconds) || title.durationSeconds <= 0) {
    fail(`Invalid duration for ${title.slug}`);
  }
}

const seenTypes = new Set();
let previousTimestamp = -1;
if (timelineFixture.movieId !== dataset.primaryTitleSlug) {
  fail('Timeline fixture title does not match the primary acceptance title.');
}

for (const event of timelineEvents) {
  if (sourceIds.has(event.sourceId)) fail(`Duplicate timeline sourceId: ${event.sourceId}`);
  sourceIds.add(event.sourceId);
  if (!allowedTypes.has(event.type)) fail(`Unsupported event type: ${event.type}`);
  if (typeof event.content !== 'string' || !event.content.trim()) fail(`Missing content: ${event.sourceId}`);
  if (!Number.isFinite(event.timestampSeconds) ||
      event.timestampSeconds < 0 ||
      event.timestampSeconds >= primaryTitle.durationSeconds) {
    fail(`Timestamp is outside the title duration: ${event.sourceId}`);
  }
  if (event.timestampSeconds < previousTimestamp) fail('Timeline events are not in chronological order.');
  previousTimestamp = event.timestampSeconds;
  seenTypes.add(event.type);
}

for (const type of ['Plot', 'Trivia', 'Character', 'Glossary', 'Variation Point']) {
  if (!seenTypes.has(type)) fail(`Primary timeline is missing event type ${type}.`);
}

for (const name of ['a11ce001-2026.vtt', 'a11ce002-2026.vtt']) {
  const contents = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'subtitles', name), 'utf8');
  if (!isValidWebVtt(contents)) fail(`Invalid WebVTT fixture: ${name}`);
}

const variation = timelineEvents.find(event => event.type === 'Variation Point');
if ((variation?.metadata?.variationOptions || []).length < 2) {
  fail('Variation point must have at least two options.');
}
for (const option of variation?.metadata?.variationOptions || []) {
  if (option.subtitleUrl && !/^\/uploads\/subtitles\/a11ce00[12]-2026\.vtt$/.test(option.subtitleUrl)) {
    fail(`Unexpected subtitle asset reference: ${option.subtitleUrl}`);
  }
}

const roles = new Set(dataset.users.map(user => user.role));
for (const role of ['host', 'viewer', 'admin']) {
  if (!roles.has(role)) fail(`Acceptance accounts are missing role ${role}.`);
}
if (new Set(dataset.users.map(user => user.email)).size !== dataset.users.length) {
  fail('Acceptance account emails must be unique.');
}

if (errors.length) {
  console.error(`Acceptance dataset verification failed:\n- ${errors.join('\n- ')}`);
  process.exitCode = 1;
} else {
  console.log(JSON.stringify({
    status: 'verified',
    titleCount: dataset.titles.length,
    primaryTitle: dataset.primaryTitleSlug,
    timelineEventCount: timelineEvents.length,
    eventTypes: [...seenTypes],
    subtitleAssets: 2,
    users: dataset.users.map(user => user.role)
  }, null, 2));
}
