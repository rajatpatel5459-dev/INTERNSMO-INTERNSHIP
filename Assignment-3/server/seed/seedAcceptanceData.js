const fs = require('node:fs/promises');
const path = require('node:path');
const dotenv = require('dotenv');
const mongoose = require('mongoose');

dotenv.config({ path: path.join(__dirname, '..', '.env') });

const dataset = require('../fixtures/acceptanceDataset.json');
const timelineFixture = require('../fixtures/acceptance-orbit-timeline.json');
const timelineEvents = timelineFixture.events;
const User = require('../models/User');
const Movie = require('../models/Movie');
const TimelineEvent = require('../models/TimelineEvent');
const WatchSpace = require('../models/WatchSpace');
const Interaction = require('../models/Interaction');
const { SUBTITLE_DIRECTORY, isApprovedSubtitleUrl } = require('../utils/subtitleAssets');

const DATASET_KEY = 'watchspace_acceptance';
const FIXTURE_CATEGORY = 'Acceptance Test';
const FIXTURE_ROOM_CODE = dataset.room.code;
const fixtureDirectory = path.join(__dirname, '..', 'fixtures');

function assertSafeDatabase(uri) {
  if (!uri || process.env.ALLOW_ACCEPTANCE_SEED !== 'true' ||
      process.env.ACCEPTANCE_SEED_CONFIRM !== DATASET_KEY) {
    throw new Error(
      'Set ACCEPTANCE_MONGO_URI, ALLOW_ACCEPTANCE_SEED=true, and ' +
      `ACCEPTANCE_SEED_CONFIRM=${DATASET_KEY} to opt in. MONGO_URI is never used.`
    );
  }

  let parsed;
  try {
    parsed = new URL(uri);
  } catch {
    throw new Error('ACCEPTANCE_MONGO_URI must be a valid local MongoDB URI.');
  }
  if (!['mongodb:', 'mongodb+srv:'].includes(parsed.protocol) ||
      !['localhost', '127.0.0.1', '[::1]', '::1'].includes(parsed.hostname)) {
    throw new Error('Acceptance seeding is restricted to a loopback MongoDB server.');
  }
  if (decodeURIComponent(parsed.pathname.replace(/^\/+/, '')) !== DATASET_KEY) {
    throw new Error(`Acceptance seeding is restricted to the ${DATASET_KEY} database.`);
  }
}

function requiredPasswords() {
  const passwords = dataset.users.map(user => process.env[user.passwordEnv]);
  if (passwords.some(password => typeof password !== 'string' || password.length < 12)) {
    throw new Error('Set all ACCEPTANCE_*_PASSWORD values to private passwords of at least 12 characters.');
  }
  if (new Set(passwords).size !== passwords.length) {
    throw new Error('Use different passwords for each acceptance account.');
  }
  return new Map(dataset.users.map(user => [user.key, process.env[user.passwordEnv]]));
}

function formatTimestamp(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remaining = Math.floor(seconds % 60);
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(remaining).padStart(2, '0')}`;
}

async function ensureSubtitleAssets() {
  await fs.mkdir(SUBTITLE_DIRECTORY, { recursive: true });
  for (const name of ['a11ce001-2026.vtt', 'a11ce002-2026.vtt']) {
    const source = path.join(fixtureDirectory, 'subtitles', name);
    const destination = path.join(SUBTITLE_DIRECTORY, name);
    const expected = await fs.readFile(source);
    try {
      const existing = await fs.readFile(destination);
      if (!existing.equals(expected)) {
        throw new Error(`Refusing to overwrite a different subtitle at ${destination}.`);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await fs.writeFile(destination, expected, { flag: 'wx' });
    }
  }
  for (const event of timelineEvents.filter(item => item.type === 'Variation Point')) {
    for (const option of event.metadata.variationOptions) {
      if (option.subtitleUrl && !isApprovedSubtitleUrl(option.subtitleUrl)) {
        throw new Error(`Subtitle fixture is missing or invalid: ${option.subtitleUrl}`);
      }
    }
  }
}

async function ensureUser(userFixture, passwords) {
  const existing = await User.findOne({ email: userFixture.email });
  if (existing) {
    if (existing.role !== userFixture.role) {
      throw new Error(`Acceptance account ${userFixture.email} exists with an unexpected role.`);
    }
    return existing;
  }
  return User.create({
    name: userFixture.name,
    email: userFixture.email,
    role: userFixture.role,
    password: passwords.get(userFixture.key)
  });
}

async function ensureMovies() {
  for (const title of dataset.titles) {
    const existing = await Movie.findOne({ slug: title.slug });
    if (existing && existing.category !== FIXTURE_CATEGORY) {
      throw new Error(`Refusing to overwrite non-fixture movie with slug ${title.slug}.`);
    }
    await Movie.findOneAndUpdate(
      { slug: title.slug },
      { $set: title },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    );
  }
}

async function ensureTimeline() {
  const primarySlug = dataset.primaryTitleSlug;
  for (const event of timelineEvents) {
    const existing = await TimelineEvent.findOne({ sourceId: event.sourceId });
    if (existing && existing.movieId !== primarySlug) {
      throw new Error(`Refusing to overwrite non-fixture event ${event.sourceId}.`);
    }
    const metadata = { ...event.metadata };
    if (event.type === 'Variation Point') {
      metadata.variationOptions = metadata.variationOptions.map(option => (
        option.subtitleUrl
          ? {
              ...option,
              approved: true,
              approvedBy: 'acceptance-fixture',
              approvedAt: new Date('2026-01-01T00:00:00.000Z')
            }
          : option
      ));
    }
    await TimelineEvent.findOneAndUpdate(
      { sourceId: event.sourceId },
      {
        $set: {
          movieId: primarySlug,
          timestampSeconds: event.timestampSeconds,
          timeFormatted: formatTimestamp(event.timestampSeconds),
          type: event.type,
          content: event.content,
          metadata
        }
      },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    );
  }
}

async function ensureRoom(users) {
  const existing = await WatchSpace.findOne({ code: FIXTURE_ROOM_CODE });
  if (existing) {
    if (existing.movie?.slug !== dataset.primaryTitleSlug ||
        String(existing.host?.userId || '') !== String(users.host._id)) {
      throw new Error(`Refusing to overwrite non-fixture Watch Space ${FIXTURE_ROOM_CODE}.`);
    }
    return existing;
  }
  return WatchSpace.create({
    code: FIXTURE_ROOM_CODE,
    title: dataset.room.title,
    movie: {
      slug: dataset.primaryTitleSlug,
      title: dataset.titles.find(title => title.slug === dataset.primaryTitleSlug).title,
      poster: dataset.titles[0].poster,
      duration: dataset.titles[0].duration,
      durationSeconds: dataset.titles[0].durationSeconds
    },
    host: { userId: users.host._id, name: users.host.name, avatar: users.host.avatar },
    participants: [
      {
        userId: users.host._id,
        name: users.host.name,
        role: 'Host',
        isReady: true,
        isOnline: false
      },
      {
        userId: users.viewer._id,
        name: users.viewer.name,
        role: 'Viewer',
        isReady: false,
        isOnline: false
      }
    ],
    maxParticipants: dataset.room.maxParticipants,
    status: 'lobby'
  });
}

async function resetOwnedFixtures() {
  const emails = dataset.users.map(user => user.email);
  const slugs = dataset.titles.map(title => title.slug);
  const sourceIds = timelineEvents.map(event => event.sourceId);
  await WatchSpace.deleteOne({ code: FIXTURE_ROOM_CODE, 'movie.slug': dataset.primaryTitleSlug });
  await TimelineEvent.deleteMany({ sourceId: { $in: sourceIds }, movieId: dataset.primaryTitleSlug });
  await Interaction.deleteMany({ titleId: { $in: slugs }, userId: { $in: await User.find({ email: { $in: emails } }).distinct('_id') } });
  await Movie.deleteMany({ slug: { $in: slugs }, category: FIXTURE_CATEGORY });
  await User.deleteMany({ email: { $in: emails }, role: { $in: ['host', 'viewer', 'admin'] } });
  for (const name of ['a11ce001-2026.vtt', 'a11ce002-2026.vtt']) {
    const destination = path.join(SUBTITLE_DIRECTORY, name);
    const source = path.join(fixtureDirectory, 'subtitles', name);
    try {
      const [existing, expected] = await Promise.all([fs.readFile(destination), fs.readFile(source)]);
      if (existing.equals(expected)) await fs.unlink(destination);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  console.log('Removed only records owned by the WatchSpace acceptance fixture.');
}

async function run() {
  const uri = process.env.ACCEPTANCE_MONGO_URI;
  assertSafeDatabase(uri);
  const resetting = process.argv.includes('--reset');
  const passwords = resetting ? null : requiredPasswords();

  await mongoose.connect(uri);
  try {
    if (mongoose.connection.name !== DATASET_KEY) {
      throw new Error(`Connected to unexpected database ${mongoose.connection.name}.`);
    }
    if (resetting) {
      if (process.env.ACCEPTANCE_RESET_CONFIRM !== DATASET_KEY) {
        throw new Error(`Set ACCEPTANCE_RESET_CONFIRM=${DATASET_KEY} to remove only acceptance-owned fixture records.`);
      }
      await resetOwnedFixtures();
      return;
    }

    await ensureSubtitleAssets();
    const users = {};
    for (const userFixture of dataset.users) {
      users[userFixture.key] = await ensureUser(userFixture, passwords);
    }
    await ensureMovies();
    await ensureTimeline();
    await ensureRoom(users);

    console.log(JSON.stringify({
      database: mongoose.connection.name,
      titleCount: dataset.titles.length,
      primaryTitleSlug: dataset.primaryTitleSlug,
      timelineEventCount: timelineEvents.length,
      roomCode: FIXTURE_ROOM_CODE,
      seededUserRoles: dataset.users.map(user => user.role)
    }, null, 2));
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  run().catch(error => {
    console.error(`Acceptance seed failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { run, assertSafeDatabase };
