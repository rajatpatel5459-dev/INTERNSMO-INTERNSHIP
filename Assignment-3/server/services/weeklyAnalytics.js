const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function buildWeeklyActivity(spaces, now = Date.now()) {
  const weeks = Array.from({ length: 4 }, (_, index) => ({
    label: `Week ${index + 1}`,
    sessions: 0,
    participants: 0,
    chatMessages: 0
  }));

  for (const space of spaces || []) {
    const createdAt = new Date(space.startedAt || space.createdAt || now).getTime();
    const age = now - createdAt;
    if (age >= 0 && age < 4 * WEEK_MS) {
      const index = 3 - Math.floor(age / WEEK_MS);
      weeks[index].sessions += 1;
      weeks[index].participants += space.analytics?.peakParticipants || 0;
    }

    for (const message of space.chatMessages || []) {
      if (message.isAi) continue;
      const messageAt = new Date(message.timestamp || space.createdAt || now).getTime();
      const messageAge = now - messageAt;
      if (messageAge >= 0 && messageAge < 4 * WEEK_MS) {
        const index = 3 - Math.floor(messageAge / WEEK_MS);
        weeks[index].chatMessages += 1;
      }
    }
  }

  return weeks;
}

module.exports = { buildWeeklyActivity };
