const assert = require('node:assert/strict');
const express = require('express');

const movie = { slug: 'test-title', durationSeconds: 120 };
const storedEvents = [];
const Movie = require('./models/Movie');
const TimelineEvent = require('./models/TimelineEvent');
const originalFindOne = Movie.findOne;
const originalFind = TimelineEvent.find;
const originalInsertMany = TimelineEvent.insertMany;

Movie.findOne = query => ({ lean: async () => query.slug === movie.slug ? movie : null });
TimelineEvent.find = query => ({
  select() { return this; },
  lean: async () => {
    if (query.sourceId) {
      return storedEvents.filter(event => query.sourceId.$in.includes(event.sourceId));
    }
    return storedEvents.filter(event => (
      event.movieId === query.movieId &&
      query.timestampSeconds.$in.includes(event.timestampSeconds) &&
      query.type.$in.includes(event.type)
    ));
  }
});
TimelineEvent.insertMany = async events => {
  const inserted = events.map(event => ({ ...event, _id: `test-${storedEvents.length + 1}` }));
  storedEvents.push(...inserted);
  return inserted;
};

const authPath = require.resolve('./middleware/auth');
require.cache[authPath] = {
  id: authPath,
  filename: authPath,
  loaded: true,
  exports: { protect: (_req, _res, next) => next(), adminOnly: (_req, _res, next) => next() }
};
const timelineRouter = require('./routes/timelineRoutes');
const app = express();
app.use(express.json({ limit: '10mb' }));
app.use('/api/timeline', timelineRouter);

function createForm(fileName, content) {
  const form = new FormData();
  form.append('movieId', movie.slug);
  form.append('timeline', new Blob([content]), fileName);
  return form;
}

async function main() {
  const server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/timeline`;
  const postJson = (route, body) => fetch(`${baseUrl}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  try {
    const yaml = [
      '- timestampSeconds: 5',
      '  type: Plot',
      '  content: A valid plot marker.'
    ].join('\n');
    let response = await fetch(`${baseUrl}/preview-upload`, {
      method: 'POST',
      body: createForm('timeline.yaml', yaml)
    });
    let result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(result.count, 1);
    assert.equal(result.events[0].timeFormatted, '00:00:05');
    assert.equal(storedEvents.length, 0, 'Preview must not write timeline events.');

    response = await postJson('/upload-json', { movieId: movie.slug, events: result.events });
    result = await response.json();
    assert.equal(response.status, 201);
    assert.equal(result.count, 1);
    assert.equal(storedEvents.length, 1);

    response = await postJson('/', {
      movieId: movie.slug,
      timestampSeconds: 6,
      timeFormatted: '00:00:07',
      type: 'Trivia',
      content: 'Mismatched display time.'
    });
    result = await response.json();
    assert.equal(response.status, 400);
    assert.match(result.message, /event 1 timeFormatted/);
    assert.equal(storedEvents.length, 1);

    response = await postJson('/upload-json', {
      movieId: movie.slug,
      events: [
        { timestampSeconds: 10, type: 'Trivia', content: 'Would otherwise be valid.' },
        { timestampSeconds: 120, type: 'Trivia', content: 'Outside title duration.' }
      ]
    });
    result = await response.json();
    assert.equal(response.status, 400);
    assert.match(result.message, /event 2 timestampSeconds/);
    assert.equal(storedEvents.length, 1, 'A partially invalid batch must not write valid events.');

    response = await postJson('/upload-json', {
      movieId: movie.slug,
      events: [
        { timestampSeconds: 20, type: 'Trivia', content: 'Duplicate marker.' },
        { timestampSeconds: 20, type: 'Trivia', content: ' duplicate marker. ' }
      ]
    });
    result = await response.json();
    assert.equal(response.status, 400);
    assert.match(result.message, /Duplicates another event/);
    assert.equal(storedEvents.length, 1);

    const variationFile = JSON.stringify([{
      timestampSeconds: 30,
      type: 'Variation Point',
      content: 'Choose a path.',
      metadata: { variationOptions: [{ label: 'Path A' }, { label: 'Path B' }] }
    }]);
    response = await fetch(`${baseUrl}/preview-upload`, {
      method: 'POST',
      body: createForm('variation.json', variationFile)
    });
    result = await response.json();
    assert.equal(response.status, 200);
    response = await postJson('/upload-json', { movieId: movie.slug, events: result.events });
    assert.equal(response.status, 201, 'A normalized variation preview must be importable.');
    assert.equal(storedEvents.length, 2);

    response = await postJson('/upload-json', {
      movieId: movie.slug,
      events: [{
        timestampSeconds: 30,
        type: 'Variation Point',
        content: 'Choose a path.',
        metadata: { variationOptions: [{ label: 'Path A' }, { label: 'Path B' }] }
      }]
    });
    result = await response.json();
    assert.equal(response.status, 409, 'An existing marker must be rejected.');
    assert.equal(storedEvents.length, 2);

    response = await fetch(`${baseUrl}/preview-upload`, {
      method: 'POST',
      body: createForm('timeline.json', '[{"timestampSeconds":1,"type":"Unknown","content":"Bad type"}]')
    });
    result = await response.json();
    assert.equal(response.status, 400);
    assert.match(result.message, /event 1 type/);

    response = await fetch(`${baseUrl}/preview-upload`, {
      method: 'POST',
      body: createForm('timeline.yaml', '- timestampSeconds: [broken')
    });
    result = await response.json();
    assert.equal(response.status, 400);
    assert.match(result.message, /Invalid YAML/);

    response = await fetch(`${baseUrl}/preview-upload`, {
      method: 'POST',
      body: createForm('timeline.txt', 'not a timeline file')
    });
    result = await response.json();
    assert.equal(response.status, 400);
    assert.match(result.message, /must use \.json, \.yaml, or \.yml/);

    response = await fetch(`${baseUrl}/preview-upload`, {
      method: 'POST',
      body: createForm('timeline.yaml', 'x'.repeat(1024 * 1024 + 1))
    });
    result = await response.json();
    assert.equal(response.status, 400);
    assert.match(result.message, /file too large/i);

    console.log('Strict timeline validation and upload tests passed.');
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    Movie.findOne = originalFindOne;
    TimelineEvent.find = originalFind;
    TimelineEvent.insertMany = originalInsertMany;
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
