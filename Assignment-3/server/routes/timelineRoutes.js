// routes/timelineRoutes.js
// Timeline Metadata & Admin Management Routes (Screen 17)
const express = require('express');
const multer = require('multer');
const fs = require('fs/promises');
const crypto = require('crypto');
const path = require('path');
const YAML = require('yaml');
const router = express.Router();
const TimelineEvent = require('../models/TimelineEvent');
const Movie = require('../models/Movie');
const { protect, adminOnly } = require('../middleware/auth');
const {
  TimelineValidationError,
  validateTimelineEvents
} = require('../utils/timelineValidation');
const {
  SUBTITLE_DIRECTORY,
  SUBTITLE_URL_PREFIX,
  isApprovedSubtitleUrl,
  isValidWebVtt
} = require('../utils/subtitleAssets');

const subtitleUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (pathExtension(file.originalname) !== '.vtt') {
      return callback(new Error('Subtitle uploads must use the .vtt file extension.'));
    }
    callback(null, true);
  }
});

const timelineUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 1024 * 1024, files: 1, fields: 1, fieldSize: 200 },
  fileFilter: (_req, file, callback) => {
    if (!['.json', '.yaml', '.yml'].includes(pathExtension(file.originalname))) {
      const error = new Error('Timeline uploads must use .json, .yaml, or .yml.');
      error.code = 'UNSUPPORTED_FILE_TYPE';
      return callback(error);
    }
    callback(null, true);
  }
});

function pathExtension(filename) {
  return path.extname(filename).toLowerCase();
}

function validateAssetUrl(value, extensions) {
  if (value === undefined || value === '') return '';
  if (typeof value !== 'string' || value.length > 2000) {
    throw new Error('Variation asset URLs must be strings under 2000 characters.');
  }
  if (value.startsWith('/') && !value.startsWith('//')) {
    const path = value.split(/[?#]/, 1)[0].toLowerCase();
    if (extensions.some(extension => path.endsWith(extension))) return value;
    throw new Error(`Variation asset URL must end with ${extensions.join(' or ')}.`);
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch (_err) {
    throw new Error('Variation assets must use a valid HTTP(S) URL or a local absolute path.');
  }
  if (!['http:', 'https:'].includes(parsed.protocol) ||
      !extensions.some(extension => parsed.pathname.toLowerCase().endsWith(extension))) {
    throw new Error(`Variation asset URL must use HTTP(S) and end with ${extensions.join(' or ')}.`);
  }
  return value;
}

function validateUploadedSubtitleUrl(value) {
  if (value === undefined || value === '') return '';
  if (!isApprovedSubtitleUrl(value)) {
    throw new Error('Subtitle options must reference a valid VTT uploaded by an admin.');
  }
  return value;
}

function normalizeMetadata(type, metadata, adminUser) {
  const cleanMetadata = metadata && typeof metadata === 'object' && !Array.isArray(metadata)
    ? { ...metadata }
    : {};
  if (type !== 'Variation Point') return cleanMetadata;
  if (!Array.isArray(cleanMetadata.variationOptions) ||
      cleanMetadata.variationOptions.length < 2 ||
      cleanMetadata.variationOptions.length > 4) {
    throw new Error('Variation Points require between 2 and 4 pre-authored options.');
  }
  cleanMetadata.variationOptions = cleanMetadata.variationOptions.map((option, index) => {
    if (typeof option === 'string') {
      const label = option.trim().slice(0, 120);
      if (!label) throw new Error('Variation option labels cannot be empty.');
      return label;
    }
    if (!option || typeof option !== 'object' || Array.isArray(option)) {
      throw new Error('Variation options must be labels or asset configuration objects.');
    }
    const label = typeof option.label === 'string' ? option.label.trim().slice(0, 120) : '';
    if (!label) throw new Error('Each variation option requires a label.');
    const normalizedOption = {
      id: typeof option.id === 'string' ? option.id.trim().slice(0, 80) || `opt-${index + 1}` : `opt-${index + 1}`,
      label,
      youtubeCaptionLanguage: typeof option.youtubeCaptionLanguage === 'string'
        ? option.youtubeCaptionLanguage.trim().slice(0, 20)
        : '',
      assetType: option.youtubeCaptionLanguage
        ? 'youtube-caption'
        : option.subtitleUrl ? 'subtitle' : option.audioUrl ? 'audio' : option.videoUrl ? 'video' : '',
      videoUrl: validateAssetUrl(option.videoUrl, ['.mp4', '.webm', '.mkv', '.ogv']),
      audioUrl: validateAssetUrl(option.audioUrl, ['.mp3', '.m4a', '.aac', '.ogg', '.wav']),
      subtitleUrl: validateUploadedSubtitleUrl(option.subtitleUrl),
      language: typeof option.language === 'string' ? option.language.trim().slice(0, 20) : ''
    };
    if (normalizedOption.youtubeCaptionLanguage &&
        !/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(normalizedOption.youtubeCaptionLanguage)) {
      throw new Error('YouTube caption language must be a language code such as en or es.');
    }
    if (normalizedOption.videoUrl || normalizedOption.audioUrl || normalizedOption.subtitleUrl) {
      normalizedOption.approved = true;
      normalizedOption.approvedBy = String(adminUser?._id || '');
      normalizedOption.approvedAt = new Date();
    }
    return normalizedOption;
  });
  return cleanMetadata;
}

function parseTimelineFile(file) {
  const extension = pathExtension(file.originalname);
  const text = file.buffer.toString('utf8').replace(/^\uFEFF/, '');
  if (!text.trim()) throw new TimelineValidationError('Timeline file is empty.');

  if (extension === '.json') {
    try {
      return JSON.parse(text);
    } catch (error) {
      throw new TimelineValidationError(`Invalid JSON: ${error.message}`);
    }
  }

  const document = YAML.parseDocument(text, { uniqueKeys: true, version: '1.2', maxAliasCount: 50 });
  if (document.errors.length) {
    throw new TimelineValidationError(
      `Invalid YAML: ${document.errors.map(error => error.message).join('; ')}`
    );
  }
  try {
    return document.toJS({ maxAliasCount: 50 });
  } catch (error) {
    throw new TimelineValidationError(`Invalid YAML: ${error.message}`);
  }
}

function unwrapTimelineDocument(parsed, requestedMovieId) {
  if (Array.isArray(parsed)) return { movieId: requestedMovieId, events: parsed };
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new TimelineValidationError('Timeline file must contain an event array or an object with movieId and events.');
  }
  const movieId = typeof parsed.movieId === 'string' ? parsed.movieId.trim() : requestedMovieId;
  if (movieId !== requestedMovieId) {
    throw new TimelineValidationError('The timeline file title does not match the selected title.');
  }
  return { movieId, events: parsed.events };
}

async function validateForTitle(movieId, events, user) {
  if (typeof movieId !== 'string' || !/^[a-z0-9][a-z0-9-]{0,99}$/i.test(movieId.trim())) {
    throw new TimelineValidationError('Provide a valid catalogue title slug.');
  }
  const movie = await Movie.findOne({ slug: movieId.trim() }).lean();
  if (!movie) {
    const error = new TimelineValidationError('Catalogue title was not found.', [], 404);
    throw error;
  }
  const normalized = validateTimelineEvents(events, movie, user, normalizeMetadata);
  await assertNoExistingEvents(movie.slug, normalized);
  return { movie, events: normalized };
}

async function assertNoExistingEvents(movieId, events) {
  const sourceIds = events.map(event => event.sourceId);
  const existingIds = await TimelineEvent.find({ sourceId: { $in: sourceIds } })
    .select('sourceId')
    .lean();
  if (existingIds.length) {
    const duplicates = new Set(existingIds.map(event => event.sourceId));
    const details = events.flatMap((event, index) => (
      duplicates.has(event.sourceId)
        ? [{ event: index + 1, field: 'sourceId', message: 'Already exists in this title timeline.' }]
        : []
    ));
    throw new TimelineValidationError(
      'Timeline contains event IDs that already exist; no events were imported.',
      details,
      409
    );
  }

  const candidates = await TimelineEvent.find({
    movieId,
    timestampSeconds: { $in: [...new Set(events.map(event => event.timestampSeconds))] },
    type: { $in: [...new Set(events.map(event => event.type))] }
  }).select('timestampSeconds type content').lean();
  const existingKeys = new Set(candidates.map(event => (
    `${event.timestampSeconds}\u0000${event.type}\u0000${String(event.content || '').trim().toLowerCase()}`
  )));
  const details = events.flatMap((event, index) => {
    const key = `${event.timestampSeconds}\u0000${event.type}\u0000${event.content.toLowerCase()}`;
    return existingKeys.has(key)
      ? [{ event: index + 1, field: 'event', message: 'An identical marker already exists in this title timeline.' }]
      : [];
  });
  if (details.length) {
    throw new TimelineValidationError(
      'Timeline contains duplicate markers; no events were imported.',
      details,
      409
    );
  }
}

function sendTimelineError(res, error) {
  if (error instanceof TimelineValidationError) {
    return res.status(error.status).json({
      success: false,
      message: error.message,
      errors: error.details
    });
  }
  if (error instanceof multer.MulterError) {
    return res.status(400).json({ success: false, message: `Timeline upload rejected: ${error.message}` });
  }
  if (error.code === 'UNSUPPORTED_FILE_TYPE') {
    return res.status(400).json({ success: false, message: error.message });
  }
  console.error('[Timeline Route Error]:', error.message);
  return res.status(500).json({ success: false, message: 'The timeline operation could not be completed.' });
}

router.post('/subtitle-assets', protect, adminOnly, (req, res) => {
  subtitleUpload.single('subtitle')(req, res, async (uploadError) => {
    if (uploadError) {
      return res.status(400).json({ success: false, message: uploadError.message });
    }
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Choose a .vtt subtitle file to upload.' });
    }
    const language = typeof req.body.language === 'string' ? req.body.language.trim() : '';
    if (!/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(language)) {
      return res.status(400).json({ success: false, message: 'Enter a valid language code, such as en or hi.' });
    }
    const content = req.file.buffer.toString('utf8');
    if (!isValidWebVtt(content)) {
      return res.status(400).json({
        success: false,
        message: 'The file must be valid WebVTT with a WEBVTT header and at least one timed cue.'
      });
    }
    const filename = `${crypto.randomUUID()}.vtt`;
    try {
      await fs.mkdir(SUBTITLE_DIRECTORY, { recursive: true });
      await fs.writeFile(path.join(SUBTITLE_DIRECTORY, filename), req.file.buffer, { flag: 'wx' });
      return res.status(201).json({
        success: true,
        asset: {
          url: `${SUBTITLE_URL_PREFIX}${filename}`,
          filename,
          originalName: req.file.originalname,
          language
        }
      });
    } catch (error) {
      console.error('[Subtitle Upload Error]:', error.message);
      return res.status(500).json({ success: false, message: 'Could not save the subtitle file.' });
    }
  });
});

// @desc    Get all timeline events for a movie
// @route   GET /api/timeline/:movieId
// @access  Public
router.get('/:movieId', async (req, res) => {
  try {
    const { movieId } = req.params;
    const events = await TimelineEvent.find({ movieId }).sort({ timestampSeconds: 1 });
    res.json({ success: true, count: events.length, events });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// @desc    Add a single timeline event
// @route   POST /api/timeline
// @access  Private / Admin
router.post('/', protect, adminOnly, async (req, res) => {
  try {
    const { movieId, ...eventPayload } = req.body;
    const { movie, events } = await validateForTitle(movieId, [eventPayload], req.user);
    const [newEvent] = await TimelineEvent.create(events.map(event => ({ ...event, movieId: movie.slug })));

    const io = req.app.get('io');
    if (io) {
      io.emit('timeline-events-updated', { movieId: movie.slug, event: newEvent, action: 'create' });
    }

    res.status(201).json({ success: true, event: newEvent });
  } catch (err) {
    sendTimelineError(res, err);
  }
});

// @desc    Delete a timeline event
// @route   DELETE /api/timeline/:id
// @access  Private / Admin
router.delete('/:id', protect, adminOnly, async (req, res) => {
  try {
    const event = await TimelineEvent.findByIdAndDelete(req.params.id);
    if (!event) {
      return res.status(404).json({ success: false, message: 'Timeline event not found' });
    }
    const io = req.app.get('io');
    if (io) {
      io.emit('timeline-events-updated', { movieId: event.movieId, eventId: req.params.id, action: 'delete' });
    }
    res.json({ success: true, message: 'Timeline event removed' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// @desc    Validate a JSON/YAML timeline file without importing it
// @route   POST /api/timeline/preview-upload
// @access  Private / Admin
router.post('/preview-upload', protect, adminOnly, (req, res) => {
  timelineUpload.single('timeline')(req, res, async uploadError => {
    if (uploadError) return sendTimelineError(res, uploadError);
    try {
      if (!req.file) throw new TimelineValidationError('Choose a .json, .yaml, or .yml timeline file.');
      const parsed = parseTimelineFile(req.file);
      const selectedMovieId = typeof req.body.movieId === 'string' ? req.body.movieId.trim() : '';
      const { movieId, events } = unwrapTimelineDocument(parsed, selectedMovieId);
      const result = await validateForTitle(movieId, events, req.user);
      return res.json({
        success: true,
        movieId: result.movie.slug,
        count: result.events.length,
        events: result.events
      });
    } catch (error) {
      return sendTimelineError(res, error);
    }
  });
});

// @desc    Bulk import validated timeline events via JSON
// @route   POST /api/timeline/upload-json
// @access  Private / Admin
router.post('/upload-json', protect, adminOnly, async (req, res) => {
  try {
    const { movieId } = req.body;
    const { movie, events } = await validateForTitle(movieId, req.body.events, req.user);
    const inserted = await TimelineEvent.insertMany(
      events.map(event => ({ ...event, movieId: movie.slug })),
      { ordered: true }
    );

    const io = req.app.get('io');
    if (io) {
      io.emit('timeline-events-updated', { movieId: movie.slug, count: inserted.length, action: 'bulk-import' });
    }

    res.status(201).json({
      success: true,
      message: `Successfully imported ${inserted.length} timeline events`,
      count: inserted.length,
      events: inserted
    });
  } catch (err) {
    sendTimelineError(res, err);
  }
});

module.exports = router;
module.exports.normalizeMetadata = normalizeMetadata;
module.exports.validateTimelineEvents = validateTimelineEvents;
module.exports.TimelineValidationError = TimelineValidationError;
