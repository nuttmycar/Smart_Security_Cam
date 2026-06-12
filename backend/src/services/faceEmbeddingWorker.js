const { FaceEvent } = require('../models');
const { getEmbeddingFromPublicPath } = require('./faceEmbeddingService');
const vectorStore = require('./faceVectorStore');

const queue = [];
let processing = false;

function buildPayload(ev) {
  const ts = new Date(ev.captured_at || new Date()).getTime();
  return {
    event_id: Number(ev.id),
    camera_id: Number(ev.camera_id),
    person_id: ev.person_id ? Number(ev.person_id) : null,
    confidence: Number(ev.confidence || 0),
    captured_at: new Date(ev.captured_at || new Date()).toISOString(),
    captured_ts: ts,
  };
}

async function processQueue() {
  if (processing) return;
  processing = true;

  try {
    while (queue.length > 0) {
      const job = queue.shift();
      const vector = await getEmbeddingFromPublicPath(job.image_face);
      if (!vector) continue;

      await vectorStore.upsertEventVector({
        eventId: job.id,
        vector,
        payload: buildPayload(job),
      });
    }
  } catch (err) {
    console.error('[FaceEmbeddingWorker] process error:', err.message);
  } finally {
    processing = false;
  }
}

function enqueueEvent(event) {
  if (!event?.id || !event?.image_face) return;
  queue.push({
    id: event.id,
    image_face: event.image_face,
    camera_id: event.camera_id,
    person_id: event.person_id,
    captured_at: event.captured_at,
    confidence: event.confidence,
  });
  setImmediate(processQueue);
}

async function backfillRecentEvents() {
  const limit = Math.min(parseInt(process.env.FACE_INDEX_BACKFILL_LIMIT || '500', 10), 5000);
  const rows = await FaceEvent.findAll({
    where: { image_face: { [require('sequelize').Op.ne]: null } },
    order: [['captured_at', 'DESC']],
    limit,
    attributes: ['id', 'camera_id', 'person_id', 'captured_at', 'confidence', 'image_face'],
  });

  for (const row of rows) enqueueEvent(row.toJSON());
}

async function start() {
  try {
    await vectorStore.ensureCollection();
    await backfillRecentEvents();
    console.log('[FaceEmbeddingWorker] Ready');
  } catch (err) {
    console.warn('[FaceEmbeddingWorker] Disabled:', err.message);
  }
}

module.exports = {
  start,
  enqueueEvent,
};
