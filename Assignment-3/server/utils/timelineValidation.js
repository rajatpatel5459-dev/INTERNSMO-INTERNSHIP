const crypto = require('node:crypto');

const TIMELINE_TYPES = new Set(['Trivia', 'Character', 'Glossary', 'Plot', 'Variation Point']);
const EVENT_KEYS = new Set(['sourceId', 'timestampSeconds', 'timeFormatted', 'type', 'content', 'metadata']);
const METADATA_KEYS = new Set(['characterName', 'actorName', 'term', 'variationOptions', 'tags']);
const OPTION_KEYS = new Set([
  'id', 'label', 'assetType', 'videoUrl', 'audioUrl',
  'subtitleUrl', 'youtubeCaptionLanguage', 'language', 'approved', 'approvedBy', 'approvedAt'
]);
const MAX_EVENTS = 1000;
const MAX_CONTENT_LENGTH = 2000;

class TimelineValidationError extends Error {
  constructor(message, details = [], status = 400) {
    super(message);
    this.name = 'TimelineValidationError';
    this.details = details;
    this.status = status;
  }
}

function formatTimestamp(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = Math.floor(seconds % 60);
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(remainingSeconds).padStart(2, '0')}`;
}

function addIssue(issues, event, field, message) {
  issues.push({ event, field, message });
}

function validateOptionalMetadata(metadata, type, eventNumber, issues) {
  if (metadata === undefined) return;
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    addIssue(issues, eventNumber, 'metadata', 'Must be an object.');
    return;
  }
  for (const key of Object.keys(metadata)) {
    if (!METADATA_KEYS.has(key)) {
      addIssue(issues, eventNumber, `metadata.${key}`, 'Unsupported metadata field.');
    }
  }
  for (const key of ['characterName', 'actorName', 'term']) {
    if (metadata[key] !== undefined &&
        (typeof metadata[key] !== 'string' || !metadata[key].trim() || metadata[key].length > 120)) {
      addIssue(issues, eventNumber, `metadata.${key}`, 'Must be a non-empty string of at most 120 characters.');
    }
  }
  if (metadata.tags !== undefined &&
      (!Array.isArray(metadata.tags) || metadata.tags.length > 20 ||
       metadata.tags.some(tag => typeof tag !== 'string' || !tag.trim() || tag.length > 50))) {
    addIssue(issues, eventNumber, 'metadata.tags', 'Must contain at most 20 non-empty strings of at most 50 characters.');
  }

  if (type !== 'Variation Point' && metadata.variationOptions !== undefined) {
    addIssue(issues, eventNumber, 'metadata.variationOptions', 'Is only valid for Variation Point events.');
  }
  if (metadata.variationOptions !== undefined && Array.isArray(metadata.variationOptions)) {
    if (type === 'Variation Point' &&
        (metadata.variationOptions.length < 2 || metadata.variationOptions.length > 4)) {
      addIssue(issues, eventNumber, 'metadata.variationOptions', 'Must contain between 2 and 4 options.');
    }
    metadata.variationOptions.forEach((option, index) => {
      if (typeof option === 'string') {
        if (!option.trim() || option.length > 120) {
          addIssue(issues, eventNumber, `metadata.variationOptions[${index}]`, 'Must be a non-empty label of at most 120 characters.');
        }
        return;
      }
      if (!option || typeof option !== 'object' || Array.isArray(option)) {
        addIssue(issues, eventNumber, `metadata.variationOptions[${index}]`, 'Must be a label or an option object.');
        return;
      }
      for (const key of Object.keys(option)) {
        if (!OPTION_KEYS.has(key)) {
          addIssue(issues, eventNumber, `metadata.variationOptions[${index}].${key}`, 'Unsupported option field.');
        }
      }
      if (typeof option.label !== 'string' || !option.label.trim() || option.label.length > 120) {
        addIssue(issues, eventNumber, `metadata.variationOptions[${index}].label`, 'Must be a non-empty string of at most 120 characters.');
      }
      if (option.id !== undefined &&
          (typeof option.id !== 'string' || !option.id.trim() || option.id.length > 80)) {
        addIssue(issues, eventNumber, `metadata.variationOptions[${index}].id`, 'Must be a non-empty string of at most 80 characters.');
      }
      if (option.language !== undefined &&
          (typeof option.language !== 'string' || option.language.length > 20 ||
           (option.language.trim() && !/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(option.language.trim())))) {
        addIssue(issues, eventNumber, `metadata.variationOptions[${index}].language`, 'Must be a valid language code of at most 20 characters.');
      }
      if (option.youtubeCaptionLanguage !== undefined &&
          (typeof option.youtubeCaptionLanguage !== 'string' || option.youtubeCaptionLanguage.length > 20 ||
           (option.youtubeCaptionLanguage.trim() &&
            !/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(option.youtubeCaptionLanguage.trim())))) {
        addIssue(issues, eventNumber, `metadata.variationOptions[${index}].youtubeCaptionLanguage`, 'Must be a valid language code of at most 20 characters.');
      }
    });
  }
}

function validateTimelineEvents(events, movie, adminUser, normalizeMetadata) {
  if (!Array.isArray(events) || events.length === 0) {
    throw new TimelineValidationError('Provide a non-empty array of timeline events.');
  }
  if (events.length > MAX_EVENTS) {
    throw new TimelineValidationError(`A timeline import cannot contain more than ${MAX_EVENTS} events.`);
  }
  if (typeof normalizeMetadata !== 'function') {
    throw new Error('Timeline metadata normalizer is required.');
  }

  const issues = [];
  const normalized = [];
  const seenSourceIds = new Set();
  const seenEventKeys = new Set();

  events.forEach((event, index) => {
    const eventNumber = index + 1;
    if (!event || typeof event !== 'object' || Array.isArray(event)) {
      addIssue(issues, eventNumber, 'event', 'Must be an object.');
      return;
    }
    for (const key of Object.keys(event)) {
      if (!EVENT_KEYS.has(key)) addIssue(issues, eventNumber, key, 'Unsupported event field.');
    }

    const timestamp = event.timestampSeconds;
    if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp < 0) {
      addIssue(issues, eventNumber, 'timestampSeconds', 'Must be a finite, non-negative number.');
    } else if (Number.isFinite(movie.durationSeconds) && timestamp >= movie.durationSeconds) {
      addIssue(issues, eventNumber, 'timestampSeconds', 'Must be less than the title duration.');
    }

    if (typeof event.type !== 'string' || !TIMELINE_TYPES.has(event.type)) {
      addIssue(issues, eventNumber, 'type', `Must be one of: ${[...TIMELINE_TYPES].join(', ')}.`);
    }
    if (typeof event.content !== 'string' || !event.content.trim() || event.content.length > MAX_CONTENT_LENGTH) {
      addIssue(issues, eventNumber, 'content', `Must be a non-empty string of at most ${MAX_CONTENT_LENGTH} characters.`);
    }

    if (event.sourceId !== undefined &&
        (typeof event.sourceId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(event.sourceId))) {
      addIssue(issues, eventNumber, 'sourceId', 'Must use 1-80 letters, numbers, underscores, or hyphens.');
    }
    const sourceId = event.sourceId || `evt_${crypto.randomUUID()}`;
    if (seenSourceIds.has(sourceId)) addIssue(issues, eventNumber, 'sourceId', 'Duplicates another event in this upload.');
    seenSourceIds.add(sourceId);

    if (event.timeFormatted !== undefined) {
      if (typeof event.timeFormatted !== 'string' || !/^\d{2,}:[0-5]\d:[0-5]\d$/.test(event.timeFormatted)) {
        addIssue(issues, eventNumber, 'timeFormatted', 'Must use HH:MM:SS with minutes and seconds from 00 to 59.');
      } else if (typeof timestamp === 'number' && event.timeFormatted !== formatTimestamp(timestamp)) {
        addIssue(issues, eventNumber, 'timeFormatted', 'Must match timestampSeconds.');
      }
    }

    validateOptionalMetadata(event.metadata, event.type, eventNumber, issues);
    const eventKey = typeof timestamp === 'number' && typeof event.type === 'string' && typeof event.content === 'string'
      ? `${timestamp}\u0000${event.type}\u0000${event.content.trim().toLowerCase()}`
      : null;
    if (eventKey && seenEventKeys.has(eventKey)) {
      addIssue(issues, eventNumber, 'event', 'Duplicates another event at the same timestamp with the same type and content.');
    }
    if (eventKey) seenEventKeys.add(eventKey);

    let metadata = {};
    try {
      metadata = normalizeMetadata(event.type, event.metadata, adminUser);
    } catch (error) {
      addIssue(issues, eventNumber, 'metadata', error.message);
    }
    normalized.push({
      sourceId,
      timestampSeconds: timestamp,
      timeFormatted: typeof timestamp === 'number' ? formatTimestamp(timestamp) : undefined,
      type: event.type,
      content: typeof event.content === 'string' ? event.content.trim() : event.content,
      metadata
    });
  });

  if (issues.length) {
    throw new TimelineValidationError(
      `Timeline validation failed: ${issues.map(issue => `event ${issue.event} ${issue.field}: ${issue.message}`).join('; ')}`,
      issues
    );
  }
  return normalized;
}

module.exports = {
  MAX_EVENTS,
  TimelineValidationError,
  formatTimestamp,
  validateTimelineEvents
};
