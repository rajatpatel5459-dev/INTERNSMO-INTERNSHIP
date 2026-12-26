const assert = require('node:assert/strict');
const { buildWeeklyActivity } = require('./services/weeklyAnalytics');

const now = Date.parse('2026-12-08T12:00:00.000Z');
const weeks = buildWeeklyActivity([
  {
    startedAt: new Date(now - 2 * 24 * 60 * 60 * 1000),
    analytics: { peakParticipants: 8 },
    chatMessages: [
      { timestamp: new Date(now - 1 * 24 * 60 * 60 * 1000), isAi: false },
      { timestamp: new Date(now - 1 * 24 * 60 * 60 * 1000), isAi: true }
    ]
  },
  {
    startedAt: new Date(now - 9 * 24 * 60 * 60 * 1000),
    analytics: { peakParticipants: 5 },
    chatMessages: [{ timestamp: new Date(now - 9 * 24 * 60 * 60 * 1000), isAi: false }]
  },
  {
    startedAt: new Date(now - 40 * 24 * 60 * 60 * 1000),
    analytics: { peakParticipants: 20 },
    chatMessages: []
  }
], now);

assert.equal(weeks.length, 4);
assert.deepEqual(weeks.map(week => week.label), ['Week 1', 'Week 2', 'Week 3', 'Week 4']);
assert.equal(weeks[3].sessions, 1);
assert.equal(weeks[3].participants, 8);
assert.equal(weeks[3].chatMessages, 1, 'AI messages are excluded from human chat activity');
assert.equal(weeks[2].sessions, 1);
assert.equal(weeks[2].chatMessages, 1);
assert.equal(weeks[0].sessions, 0, 'records older than four weeks are excluded');
console.log('Weekly analytics aggregation tests passed.');
