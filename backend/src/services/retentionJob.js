/**
 * retentionJob.js
 * Deletes face_events older than RETENTION_DAYS (default 30)
 * and removes their associated image files from disk.
 * Runs once per day (configurable via RETENTION_INTERVAL_HOURS).
 */
const { Op } = require('sequelize');
const fs   = require('fs');
const path = require('path');
const { FaceEvent } = require('../models');

const RETENTION_DAYS   = parseInt(process.env.RETENTION_DAYS, 10)   || 30;
const INTERVAL_HOURS   = parseInt(process.env.RETENTION_INTERVAL_HOURS, 10) || 24;
const UPLOADS_ROOT     = path.join(__dirname, '..', '..', 'ssc_image');

async function runRetention() {
  const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000);
  console.log(`[Retention] Deleting face events older than ${RETENTION_DAYS} days (before ${cutoff.toISOString()})`);
  try {
    const old = await FaceEvent.findAll({
      where: { captured_at: { [Op.lt]: cutoff } },
      attributes: ['id', 'image_face', 'image_scene'],
    });

    // Delete image files
    for (const ev of old) {
      for (const field of ['image_face', 'image_scene']) {
        const rel = ev[field];
        if (!rel) continue;
        const normalizedRel = String(rel).replace(/^\/(uploads|ssc_image)\//, '');
        const abs = path.join(UPLOADS_ROOT, normalizedRel);
        try {
          if (fs.existsSync(abs)) fs.unlinkSync(abs);
        } catch (_) {}
      }
    }

    const deleted = await FaceEvent.destroy({
      where: { captured_at: { [Op.lt]: cutoff } },
    });

    console.log(`[Retention] Removed ${deleted} events and associated images.`);
  } catch (err) {
    console.error('[Retention] Error:', err.message);
  }
}

exports.start = () => {
  // Run immediately on startup, then on interval
  runRetention();
  setInterval(runRetention, INTERVAL_HOURS * 60 * 60 * 1000);
  console.log(`[Retention] Scheduled every ${INTERVAL_HOURS}h, keeping last ${RETENTION_DAYS} days.`);
};
