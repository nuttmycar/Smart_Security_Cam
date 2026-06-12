/**
 * Detection Indexer Service
 *
 * Analyses detection images to extract:
 *  - dominant color  (via Jimp pixel sampling – pure JS, no native deps)
 *  - clothing color  (humans)
 *  - vehicle color   (vehicles)
 *
 * Writes search_caption, search_tags, search_indexed_at to detection_events.
 * Runs a one-off back-fill on startup, then polls every 5 minutes for new records.
 */

'use strict';

const path   = require('path');
const fs     = require('fs');
const Jimp   = require('jimp');
const { Op } = require('sequelize');
const logger = require('../utils/logger');

const IMAGE_BASE   = path.join(__dirname, '..', '..', 'ssc_image');
const BATCH_SIZE   = 100;
const INTERVAL_MS  = 5 * 60 * 1000;   // 5 minutes

// ─── Colour helpers ────────────────────────────────────────────────────────────

function _hue(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d === 0) return 0;
  let h;
  if (max === r)      h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else                h = (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

/**
 * Map an RGB triplet to a human-readable colour name.
 */
function rgbToColorName(r, g, b) {
  // Perceived brightness (luma)
  const luma       = (r * 299 + g * 587 + b * 114) / 1000;
  const max        = Math.max(r, g, b);
  const min        = Math.min(r, g, b);
  const saturation = max === 0 ? 0 : (max - min) / max;

  if (luma > 210 && saturation < 0.15) return 'white';
  if (luma <  40)                       return 'black';
  if (saturation < 0.20)                return luma > 140 ? 'silver' : 'gray';

  const h = _hue(r, g, b);
  if (h <  15 || h >= 345) return 'red';
  if (h <  40) return 'orange';
  if (h <  70) return 'yellow';
  if (h < 150) return 'green';
  if (h < 260) return 'blue';
  if (h < 290) return 'purple';
  if (h < 345) return luma > 150 ? 'pink' : 'purple';
  return 'red';
}

/**
 * Analyse an image file and return the dominant colour name,
 * or null if the image cannot be read / has no pixels.
 *
 * @param {string} relPath  - relative path stored in DB  (e.g. "detections/2026-04/crop_abc.jpg")
 * @param {'human'|'vehicle'|'animal'} objectType
 * @returns {Promise<string|null>}
 */
async function extractDominantColor(relPath, objectType) {
  try {
    // DB stores paths like "/ssc_image/detections/..." — strip the leading /ssc_image prefix
    const normalised = relPath.replace(/^\/ssc_image\/?/, '');
    const fullPath = path.join(IMAGE_BASE, normalised);
    if (!fs.existsSync(fullPath)) return null;

    const image = await Jimp.read(fullPath);
    const w = image.getWidth();
    const h = image.getHeight();
    if (w < 4 || h < 4) return null;

    // ── Sampling region ──────────────────────────────────────────────────────
    // For humans  : centre strip (avoid head at top, background at edges)
    // For vehicles: centre block
    // For animals : wider centre
    let x0, y0, bw, bh;
    if (objectType === 'human') {
      // Focus lower torso area to reduce face/skin dominance in colour extraction.
      x0 = Math.floor(w * 0.18); y0 = Math.floor(h * 0.35);
      bw = Math.floor(w * 0.64); bh = Math.floor(h * 0.55);
    } else if (objectType === 'vehicle') {
      x0 = Math.floor(w * 0.10); y0 = Math.floor(h * 0.10);
      bw = Math.floor(w * 0.80); bh = Math.floor(h * 0.80);
    } else {
      x0 = Math.floor(w * 0.10); y0 = Math.floor(h * 0.10);
      bw = Math.floor(w * 0.80); bh = Math.floor(h * 0.80);
    }
    // Guard bounds
    if (bw < 2) { x0 = 0; bw = w; }
    if (bh < 2) { y0 = 0; bh = h; }

    // ── Pixel sampling (sparse grid) ─────────────────────────────────────────
    const step = Math.max(1, Math.floor(Math.min(bw, bh) / 20));
    const colorCounts = {};

    image.scan(x0, y0, bw, bh, function (x, y, idx) {
      if ((x - x0) % step !== 0 || (y - y0) % step !== 0) return;
      const r = this.bitmap.data[idx];
      const g = this.bitmap.data[idx + 1];
      const b = this.bitmap.data[idx + 2];
      const a = this.bitmap.data[idx + 3];
      if (a < 128) return;
      const name = rgbToColorName(r, g, b);
      colorCounts[name] = (colorCounts[name] || 0) + 1;
    });

    if (Object.keys(colorCounts).length === 0) return null;

    // Sort by frequency.
    // If top colour is neutral (white/black/gray/silver), only switch to
    // non-neutral when it is competitive, otherwise keep neutral to support
    // queries like "white shirt".
    const entries = Object.entries(colorCounts).sort((a, b) => b[1] - a[1]);
    const neutralSet = new Set(['white', 'black', 'gray', 'silver']);
    const [topColor, topCount] = entries[0];
    const nonNeutral = entries.find(([c]) => !neutralSet.has(c));

    if (!neutralSet.has(topColor)) {
      return topColor;
    }

    if (nonNeutral) {
      const nonNeutralCount = nonNeutral[1];
      if (nonNeutralCount / topCount >= 0.7) {
        return nonNeutral[0];
      }
    }

    return topColor;
  } catch (err) {
    logger.warn(`[Indexer] Colour extraction failed for "${relPath}": ${err.message}`);
    return null;
  }
}

// ─── Caption & tag builders ────────────────────────────────────────────────────

/**
 * Build a short English search caption from detection metadata + colour.
 * The caption is stored in search_caption and queried via LIKE.
 */
function buildCaption(detection, color) {
  const { object_type, object_subtype, display_label } = detection;

  switch (object_type) {
    case 'human': {
      if (color) return `person detected, wearing ${color} clothing, ${color} shirt`;
      return 'person detected';
    }
    case 'vehicle': {
      const sub = (object_subtype || 'vehicle').toLowerCase();
      if (color) return `${sub} detected, ${color} colored ${sub}, ${color} vehicle`;
      return `${sub} detected`;
    }
    case 'animal': {
      if (color) return `animal detected, ${color} animal`;
      return 'animal detected';
    }
    default:
      return (display_label || `${object_type} detected`).toLowerCase();
  }
}

/**
 * Build a JSON tags object for structured filtering.
 */
function buildTags(detection, color) {
  const tags = {
    object_type:      detection.object_type,
    confidence:       detection.confidence,
    camera_id:        detection.camera_id,
    indexed_version:  2,
  };
  if (detection.object_subtype) tags.subtype = detection.object_subtype;

  if (color) {
    tags.color = color;
    if (detection.object_type === 'human')   tags.clothing_color = color;
    if (detection.object_type === 'vehicle') tags.vehicle_color  = color;
    if (detection.object_type === 'animal')  tags.animal_color   = color;
  }
  return tags;
}

// ─── Single detection indexer ──────────────────────────────────────────────────

async function indexDetection(models, detection) {
  try {
    const imagePath = detection.image_crop || detection.image_scene;
    const color     = imagePath
      ? await extractDominantColor(imagePath, detection.object_type)
      : null;

    const caption = buildCaption(detection, color);
    const tags    = buildTags(detection, color);

    await models.DetectionEvent.update(
      {
        search_caption:    caption,
        search_tags:       tags,
        search_indexed_at: new Date(),
      },
      { where: { id: detection.id } }
    );

    return true;
  } catch (err) {
    logger.error(`[Indexer] Failed to index detection ${detection.id}: ${err.message}`);
    return false;
  }
}

// ─── Batch indexer ─────────────────────────────────────────────────────────────

/**
 * Index up to `limit` unindexed detections.
 * @param {object} models   Sequelize models (must contain DetectionEvent)
 * @param {number} limit
 * @returns {{ processed: number, success: number }}
 */
async function batchIndex(models, limit = BATCH_SIZE) {
  try {
    const rows = await models.DetectionEvent.findAll({
      where: {
        [Op.or]: [
          { search_indexed_at: null },
          { search_caption:    null },
        ],
      },
      order: [['captured_at', 'DESC']],
      limit,
    });

    if (rows.length === 0) return { processed: 0, success: 0 };

    logger.info(`[Indexer] Processing ${rows.length} unindexed detection(s)...`);

    let success = 0;
    for (const row of rows) {
      if (await indexDetection(models, row)) success++;
    }

    logger.info(`[Indexer] Indexed ${success}/${rows.length} detections.`);
    return { processed: rows.length, success };
  } catch (err) {
    logger.error('[Indexer] Batch index error:', err.message);
    return { processed: 0, success: 0, error: err.message };
  }
}

// ─── Startup & polling ──────────────────────────────────────────────────────────

let _timer = null;

/**
 * Start the background indexer.
 * Runs an initial back-fill immediately, then polls every INTERVAL_MS.
 *
 * @param {object} models  Sequelize models bundle
 */
async function start(models) {
  try {
    // Back-fill all existing unindexed records (up to 2 000)
    await batchIndex(models, 2000);

    // Poll for newly ingested detections that arrive without a caption
    _timer = setInterval(() => batchIndex(models, BATCH_SIZE), INTERVAL_MS);
    logger.info('[Indexer] Detection indexer running (interval: 5 min).');
  } catch (err) {
    logger.warn('[Indexer] Could not start detection indexer:', err.message);
  }
}

function stop() {
  if (_timer) { clearInterval(_timer); _timer = null; }
}

module.exports = { start, stop, batchIndex, indexDetection, extractDominantColor };
