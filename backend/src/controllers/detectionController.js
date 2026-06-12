const { Op } = require('sequelize');
const { v4: uuidv4 } = require('uuid');
const { DetectionEvent, FaceEvent, Camera, Person } = require('../models');
const dedup = require('../utils/deduplication');
const img = require('../utils/imageStorage');
const { broadcastEvent } = require('../services/socketService');
const { getEmbeddingFromBase64 } = require('../services/faceEmbeddingService');
const personVectorStore = require('../services/personVectorStore');
const { indexDetection } = require('../services/detectionIndexer');
const embeddingWorker = require('../services/faceEmbeddingWorker');
const alertService = require('../services/alertService');

const MIN_CONFIDENCE = parseInt(process.env.HIK_CONFIDENCE_MIN, 10) || 0;
const DETECTION_MATCH_THRESHOLD = parseFloat(process.env.DETECTION_PERSON_MATCH_THRESHOLD) || 0.15;

function monthDir() {
  const d = new Date();
  return `detections/${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function normalizeObjectType(value) {
  const normalized = String(value || '').trim().toLowerCase();
  if (['human', 'person'].includes(normalized)) return 'human';
  if (['animal'].includes(normalized)) return 'animal';
  if (['vehicle', 'car', 'truck', 'motorcycle', 'bike', 'bus'].includes(normalized)) return 'vehicle';
  return '';
}

function buildFallbackLabel(objectType, eventId) {
  if (objectType === 'human') return `Human_${eventId}`;
  if (objectType === 'animal') return `Animal_${eventId}`;
  return `Vehicle_${eventId}`;
}

exports.ingest = async (req, res) => {
  try {
    const {
      camera_id,
      object_type,
      object_subtype,
      person_id,
      display_label,
      confidence = 0,
      track_id,
      image_crop,
      image_scene,
      raw_payload,
      captured_at,
    } = req.body || {};

    const normalizedType = normalizeObjectType(object_type);
    if (!camera_id || !normalizedType) {
      return res.status(400).json({ message: 'camera_id and valid object_type required' });
    }
    if (confidence < MIN_CONFIDENCE) {
      return res.status(200).json({ message: 'Below confidence threshold — ignored' });
    }

    const subjectKey = track_id || person_id || display_label || `${normalizedType}_${camera_id}`;
    if (dedup.isDuplicate('detection', camera_id, subjectKey)) {
      return res.status(200).json({ message: 'Duplicate — skipped' });
    }
    dedup.mark('detection', camera_id, subjectKey);

    const uid = uuidv4().slice(0, 12);
    const dir = monthDir();
    const cropPath = image_crop ? img.saveBase64(image_crop, dir, `crop_${uid}`) : null;
    const scenePath = image_scene ? img.saveBase64(image_scene, dir, `scene_${uid}`) : null;

    let matchedPersonId = person_id || null;
    let resolvedLabel = display_label || '';

    if (normalizedType === 'human' && !matchedPersonId && image_crop) {
      try {
        // Use detection-specific threshold (body bounding box has lower similarity than face crop)
        const threshold = DETECTION_MATCH_THRESHOLD;
        const queryVector = await getEmbeddingFromBase64(image_crop);
        if (queryVector) {
          const hits = await personVectorStore.searchSimilarPersons(queryVector, {
            topK: 1,
            minScore: threshold,
          });
          if (hits.length > 0) {
            matchedPersonId = Number(hits[0].id);
          }
        }
      } catch (err) {
        console.warn(`[Detection] Auto-match failed: ${err.message}`);
      }
    }

    if (matchedPersonId) {
      const person = await Person.findByPk(matchedPersonId, { attributes: ['id', 'name', 'employee_id', 'department', 'photo_path'] });
      if (person) resolvedLabel = person.name;
      else matchedPersonId = null;
    }

    const event = await DetectionEvent.create({
      camera_id,
      person_id: matchedPersonId,
      object_type: normalizedType,
      object_subtype: object_subtype || null,
      display_label: resolvedLabel || 'pending',
      confidence,
      track_id: track_id || null,
      image_crop: cropPath,
      image_scene: scenePath,
      raw_payload: raw_payload || null,
      captured_at: captured_at ? new Date(captured_at) : new Date(),
    });

    if (!resolvedLabel) {
      resolvedLabel = buildFallbackLabel(normalizedType, event.id);
      await event.update({ display_label: resolvedLabel });
    }

    const hydrated = await DetectionEvent.findByPk(event.id, {
      include: [
        { model: Camera, as: 'camera', attributes: ['id', 'name', 'location'] },
        { model: Person, as: 'person', attributes: ['id', 'name', 'employee_id', 'department', 'photo_path'] },
      ],
    });

    Camera.update({ last_seen: new Date() }, { where: { id: camera_id } }).catch(() => {});

    // Analyse image immediately so search_caption / search_tags are ready for AI Search
    indexDetection({ DetectionEvent }, event).catch(err =>
      console.warn('[Detection] Inline index error:', err.message)
    );

    // Path 2: If detection matched a person, mirror it into face_events for Face History timeline.
    if (normalizedType === 'human' && matchedPersonId) {
      const mirroredFaceEvent = await FaceEvent.create({
        camera_id,
        person_id: matchedPersonId,
        confidence,
        image_face: cropPath,
        image_scene: scenePath,
        raw_payload: {
          source: 'detection',
          detection_event_id: event.id,
          ...(raw_payload || {}),
        },
        captured_at: captured_at ? new Date(captured_at) : new Date(),
      });

      const hydratedFace = await FaceEvent.findByPk(mirroredFaceEvent.id, {
        include: [
          { model: Camera, as: 'camera', attributes: ['id', 'name', 'location'] },
          { model: Person, as: 'person', attributes: ['id', 'name', 'employee_id', 'department', 'photo_path', 'status'] },
        ],
      });

      broadcastEvent('face:new', hydratedFace ? hydratedFace.toJSON() : mirroredFaceEvent.toJSON());
      embeddingWorker.enqueueEvent(mirroredFaceEvent.toJSON());
      alertService.checkFaceAlert(mirroredFaceEvent).catch(() => {});
    }

    broadcastEvent('detection:new', hydrated.toJSON());
    res.status(201).json(hydrated);
  } catch (err) {
    console.error('[Detection] Ingest error:', err.message);
    res.status(500).json({ message: err.message });
  }
};

exports.list = async (req, res) => {
  try {
    const { page = 1, limit = 50, camera_id, object_type, person_id, from, to } = req.query;
    const where = {};
    if (camera_id) where.camera_id = camera_id;
    if (person_id) where.person_id = person_id;
    if (object_type) where.object_type = normalizeObjectType(object_type);
    if (from || to) {
      where.captured_at = {};
      if (from) where.captured_at[Op.gte] = new Date(from);
      if (to) where.captured_at[Op.lte] = new Date(to);
    }

    const pageNum = parseInt(page, 10);
    const limitNum = Math.min(parseInt(limit, 10), 200);
    const { rows, count } = await DetectionEvent.findAndCountAll({
      where,
      include: [
        { model: Camera, as: 'camera', attributes: ['id', 'name', 'location'] },
        { model: Person, as: 'person', attributes: ['id', 'name', 'employee_id', 'department', 'photo_path'] },
      ],
      order: [['captured_at', 'DESC']],
      limit: limitNum,
      offset: (pageNum - 1) * limitNum,
    });
    res.json({ total: count, page: pageNum, data: rows });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.get = async (req, res) => {
  try {
    const event = await DetectionEvent.findByPk(req.params.id, {
      include: [
        { model: Camera, as: 'camera', attributes: ['id', 'name', 'location'] },
        { model: Person, as: 'person', attributes: ['id', 'name', 'employee_id', 'department', 'photo_path'] },
      ],
    });
    if (!event) return res.status(404).json({ message: 'Not found' });
    res.json(event);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.update = async (req, res) => {
  try {
    const { display_label, object_subtype, object_type } = req.body;
    const event = await DetectionEvent.findByPk(req.params.id);
    if (!event) return res.status(404).json({ message: 'Not found' });

    const updates = {};
    if (display_label !== undefined) updates.display_label = String(display_label).trim().slice(0, 120);
    if (object_subtype !== undefined) {
      const value = String(object_subtype || '').trim();
      updates.object_subtype = value ? value.slice(0, 60) : null;
    }
    if (object_type !== undefined) {
      const normalizedType = normalizeObjectType(object_type);
      if (!normalizedType) {
        return res.status(400).json({ message: 'valid object_type required' });
      }
      updates.object_type = normalizedType;
    }

    await event.update(updates);
    const hydrated = await DetectionEvent.findByPk(event.id, {
      include: [
        { model: Camera, as: 'camera', attributes: ['id', 'name', 'location'] },
        { model: Person, as: 'person', attributes: ['id', 'name', 'employee_id', 'department', 'photo_path'] },
      ],
    });
    res.json(hydrated);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.remove = async (req, res) => {
  try {
    const event = await DetectionEvent.findByPk(req.params.id);
    if (!event) return res.status(404).json({ message: 'Not found' });
    if (event.image_crop) img.deleteFile(event.image_crop);
    if (event.image_scene) img.deleteFile(event.image_scene);
    await event.destroy();
    res.json({ message: 'Deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.bulkDelete = async (req, res) => {
  try {
    const { ids } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ message: 'ids array required' });
    }
    const events = await DetectionEvent.findAll({ where: { id: ids } });
    for (const ev of events) {
      if (ev.image_crop) img.deleteFile(ev.image_crop);
      if (ev.image_scene) img.deleteFile(ev.image_scene);
    }
    const count = await DetectionEvent.destroy({ where: { id: ids } });
    res.json({ deleted: count });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.stats = async (req, res) => {
  try {
    const { from, to, camera_id } = req.query;
    const where = {};
    if (camera_id) where.camera_id = camera_id;
    const start = from ? new Date(from) : new Date(Date.now() - 24 * 60 * 60 * 1000);
    const end = to ? new Date(to) : new Date();
    where.captured_at = { [Op.between]: [start, end] };

    const [total, humans, animals, vehicles] = await Promise.all([
      DetectionEvent.count({ where }),
      DetectionEvent.count({ where: { ...where, object_type: 'human' } }),
      DetectionEvent.count({ where: { ...where, object_type: 'animal' } }),
      DetectionEvent.count({ where: { ...where, object_type: 'vehicle' } }),
    ]);

    res.json({ total, humans, animals, vehicles, from: start, to: end });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};