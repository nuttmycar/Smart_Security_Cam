const { Op } = require('sequelize');
const { v4: uuidv4 } = require('uuid');
const { FaceEvent, DetectionEvent, Camera, Person } = require('../models');
const dedup  = require('../utils/deduplication');
const img    = require('../utils/imageStorage');
const { logAudit } = require('../utils/audit');
const { broadcastEvent } = require('../services/socketService');
const embeddingWorker = require('../services/faceEmbeddingWorker');
const { getEmbeddingFromBase64 } = require('../services/faceEmbeddingService');
const vectorStore = require('../services/faceVectorStore');
const personVectorStore = require('../services/personVectorStore');
const alertService = require('../services/alertService');

const MIN_CONFIDENCE = parseInt(process.env.HIK_CONFIDENCE_MIN, 10) || 0;

function monthDir() {
  const d = new Date();
  return `face/${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

// ─── ISAPI Ingest (POST /api/face/ingest) ────────────────────────────────────
exports.ingest = async (req, res) => {
  try {
    const {
      camera_id, person_id, confidence = 0,
      image_face, image_scene, raw_payload, captured_at,
    } = req.body;

    if (!camera_id) return res.status(400).json({ message: 'camera_id required' });

    if (confidence < MIN_CONFIDENCE) {
      return res.status(200).json({ message: 'Below confidence threshold — ignored' });
    }

    const dedupKey = person_id ? `person_${person_id}` : `face_${camera_id}`;
    if (dedup.isDuplicate('face', camera_id, dedupKey)) {
      return res.status(200).json({ message: 'Duplicate — skipped' });
    }
    dedup.mark('face', camera_id, dedupKey);

    const uid  = uuidv4().slice(0, 12);
    const dir  = monthDir();
    const face_path  = image_face  ? img.saveBase64(image_face,  dir, `face_${uid}`)  : null;
    const scene_path = image_scene ? img.saveBase64(image_scene, dir, `scene_${uid}`) : null;

    let matched_person_id = person_id || null;

    // Auto-match person if not provided and we have a face image
    if (!person_id && image_face && face_path) {
      try {
        const camera = await Camera.findByPk(camera_id);
        const threshold = camera?.person_match_threshold || 0.5;
        
        const queryVector = await getEmbeddingFromBase64(image_face);
        if (queryVector) {
          const hits = await personVectorStore.searchSimilarPersons(queryVector, {
            topK: 1,
            minScore: threshold,
          });
          
          if (hits.length > 0) {
            matched_person_id = Number(hits[0].id);
            console.log(`[Face] Auto-matched face to person ${matched_person_id} (score: ${hits[0].score.toFixed(3)})`);
          }
        }
      } catch (err) {
        console.warn(`[Face] Auto-matching failed, will ingest without person_id: ${err.message}`);
      }
    }

    const event = await FaceEvent.create({
      camera_id,
      person_id: matched_person_id,
      confidence,
      image_face:  face_path,
      image_scene: scene_path,
      raw_payload: raw_payload || null,
      captured_at: captured_at ? new Date(captured_at) : new Date(),
    });

    Camera.update({ last_seen: new Date() }, { where: { id: camera_id } }).catch(() => {});
    broadcastEvent('face:new', event.toJSON());
    embeddingWorker.enqueueEvent(event.toJSON());
    alertService.checkFaceAlert(event).catch(() => {});
    res.status(201).json(event);
  } catch (err) {
    console.error('[Face] Ingest error:', err.message);
    res.status(500).json({ message: err.message });
  }
};

// ─── List events (GET /api/face) ─────────────────────────────────────────────
exports.list = async (req, res) => {
  try {
    const { page = 1, limit = 50, camera_id, person_id, from, to, min_confidence, sort_order = 'DESC', search, include_detection = '1', source_type, event_id } = req.query;
    const requestedSourceType = ['face', 'detection'].includes(String(source_type || '').toLowerCase())
      ? String(source_type).toLowerCase()
      : null;
    const requestedEventId = event_id !== undefined && event_id !== null && String(event_id).trim() !== ''
      ? Number(event_id)
      : null;
    const where = {};
    if (camera_id) where.camera_id = camera_id;
    if (person_id) where.person_id = person_id;
    if (Number.isInteger(requestedEventId) && requestedSourceType !== 'detection') where.id = requestedEventId;
    if (min_confidence) where.confidence = { [Op.gte]: parseInt(min_confidence, 10) };
    if (from || to) {
      where.captured_at = {};
      if (from) where.captured_at[Op.gte] = new Date(from);
      if (to)   where.captured_at[Op.lte] = new Date(to);
    }
    const pageNum = parseInt(page, 10);
    const limitNum = Math.min(parseInt(limit, 10), 200);
    const sortDir = String(sort_order).toUpperCase() === 'ASC' ? 'ASC' : 'DESC';
    
    // Build options for findAndCountAll
    const options = {
      where,
      include: [
        { model: Camera, as: 'camera', attributes: ['id', 'name', 'location'] },
        { model: Person, as: 'person', attributes: ['id', 'name', 'employee_id', 'department', 'photo_path', 'status'] },
      ],
      order: [['captured_at', sortDir]],
      limit:  limitNum,
      offset: (pageNum - 1) * limitNum,
    };
    
    // If search provided, filter by person name
    if (search) {
      options.include[1].where = { name: { [Op.like]: `%${search}%` } };
      options.include[1].required = true; // INNER JOIN - only return events with matching persons
    }

    const includeDetection = String(include_detection).toLowerCase() !== '0' && String(include_detection).toLowerCase() !== 'false';
    if (!includeDetection) {
      if (requestedSourceType === 'detection') {
        return res.json({ total: 0, page: pageNum, data: [] });
      }
      const { rows, count } = await FaceEvent.findAndCountAll(options);
      return res.json({ total: count, page: pageNum, data: rows });
    }

    // Unified history mode: merge face_events + human detection_events for one timeline.
    const faceRows = await FaceEvent.findAll({
      where,
      include: options.include,
      order: [['captured_at', sortDir]],
      limit: 1000,
    });

    const detectionWhere = { object_type: 'human' };
    if (Number.isInteger(requestedEventId) && requestedSourceType !== 'face') detectionWhere.id = requestedEventId;
    if (camera_id) detectionWhere.camera_id = camera_id;
    if (person_id) detectionWhere.person_id = person_id;
    if (min_confidence) detectionWhere.confidence = { [Op.gte]: parseInt(min_confidence, 10) };
    if (from || to) {
      detectionWhere.captured_at = {};
      if (from) detectionWhere.captured_at[Op.gte] = new Date(from);
      if (to) detectionWhere.captured_at[Op.lte] = new Date(to);
    }

    const detectionInclude = [
      { model: Camera, as: 'camera', attributes: ['id', 'name', 'location'] },
      { model: Person, as: 'person', attributes: ['id', 'name', 'employee_id', 'department', 'photo_path', 'status'] },
    ];
    if (search) {
      detectionInclude[1].where = { name: { [Op.like]: `%${search}%` } };
      detectionInclude[1].required = true;
    }

    const detectionRows = await DetectionEvent.findAll({
      where: detectionWhere,
      include: detectionInclude,
      order: [['captured_at', sortDir]],
      limit: 1000,
    });

    const mirroredDetectionIds = new Set(
      faceRows
        .map((r) => r.raw_payload?.detection_event_id)
        .filter((v) => Number.isInteger(v) || (typeof v === 'string' && /^\d+$/.test(v)))
        .map((v) => Number(v))
    );

    const keepRequestedDetection = (row) => {
      const idNum = Number(row.id);
      if (!mirroredDetectionIds.has(idNum)) return true;
      // If client deep-links to a specific detection event, return it even when mirrored.
      if (requestedSourceType === 'detection' && Number.isInteger(requestedEventId) && idNum === requestedEventId) {
        return true;
      }
      return false;
    };

    let unified = [
      ...faceRows.map((r) => {
        const j = r.toJSON();
        return {
          ...j,
          source_type: 'face',
          source_id: j.id,
        };
      }),
      ...detectionRows
        .filter(keepRequestedDetection)
        .map((r) => {
        const j = r.toJSON();
        return {
          id: `d-${j.id}`,
          source_type: 'detection',
          source_id: j.id,
          camera_id: j.camera_id,
          person_id: j.person_id,
          confidence: j.confidence,
          image_face: j.image_crop,
          image_scene: j.image_scene,
          raw_payload: j.raw_payload,
          captured_at: j.captured_at,
          camera: j.camera,
          person: j.person,
        };
      }),
    ];

    if (requestedSourceType) {
      unified = unified.filter((r) => r.source_type === requestedSourceType);
    }
    if (Number.isInteger(requestedEventId)) {
      unified = unified.filter((r) => Number(r.source_id) === requestedEventId);
    }

    unified.sort((a, b) => {
      const ta = new Date(a.captured_at).getTime();
      const tb = new Date(b.captured_at).getTime();
      return sortDir === 'ASC' ? ta - tb : tb - ta;
    });

    const total = unified.length;
    const start = (pageNum - 1) * limitNum;
    const data = unified.slice(start, start + limitNum);
    res.json({ total, page: pageNum, data });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ─── Get single event ────────────────────────────────────────────────────────
exports.get = async (req, res) => {
  try {
    const event = await FaceEvent.findByPk(req.params.id, {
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

// ─── Stats (GET /api/face/stats) ─────────────────────────────────────────────
exports.stats = async (req, res) => {
  try {
    const { from, to, camera_id } = req.query;
    const where = {};
    if (camera_id) where.camera_id = camera_id;
    const start = from ? new Date(from) : new Date(Date.now() - 24 * 60 * 60 * 1000);
    const end   = to   ? new Date(to)   : new Date();
    where.captured_at = { [Op.between]: [start, end] };
    const total       = await FaceEvent.count({ where });
    const identified  = await FaceEvent.count({ where: { ...where, person_id: { [Op.ne]: null } } });
    res.json({ total, identified, unidentified: total - identified, from: start, to: end });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ─── Chart Data (GET /api/face/chart) ────────────────────────────────────────
exports.chartData = async (req, res) => {
  try {
    const { from, to, camera_id, period = 'day' } = req.query;
    const where = {};
    if (camera_id) where.camera_id = camera_id;
    
    const start = from ? new Date(from) : new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const end   = to   ? new Date(to)   : new Date();
    where.captured_at = { [Op.between]: [start, end] };
    
    // Group by hour or day based on period parameter
    const groupBy = period === 'hour' ? '%Y-%m-%d %H:00:00' : '%Y-%m-%d';
    const sequelize = require('sequelize');
    const { QueryTypes } = sequelize;
    
    const query = `
      SELECT DATE_FORMAT(captured_at, '${groupBy}') as time_bucket, COUNT(*) as count
      FROM face_events
      WHERE captured_at BETWEEN ? AND ?
        ${camera_id ? 'AND camera_id = ?' : ''}
      GROUP BY DATE_FORMAT(captured_at, '${groupBy}')
      ORDER BY time_bucket ASC
    `;
    
    const params = [start, end];
    if (camera_id) params.push(camera_id);
    
    const data = await FaceEvent.sequelize.query(query, {
      replacements: params,
      type: QueryTypes.SELECT
    });
    
    res.json({ period, from: start, to: end, data });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ─── AI Search (POST /api/face/search/by-image) ─────────────────────────────
exports.searchByImage = async (req, res) => {
  try {
    const {
      image_base64,
      top_k = 20,
      page = 1,
      min_score,
      camera_id,
      from,
      to,
    } = req.body || {};

    if (!image_base64) {
      return res.status(400).json({ message: 'image_base64 required' });
    }

    const queryVector = await getEmbeddingFromBase64(image_base64);
    if (!queryVector) {
      return res.status(400).json({ message: 'Unable to build embedding for query image' });
    }

    const hits = await vectorStore.searchSimilar(queryVector, {
      topK: top_k,
      page,
      cameraId: camera_id,
      from,
      to,
      minScore: min_score !== undefined ? Number(min_score) : undefined,
    });

    const ids = hits.map((h) => Number(h.id));
    if (!ids.length) {
      return res.json({ total: 0, data: [] });
    }

    const events = await FaceEvent.findAll({
      where: { id: ids },
      include: [
        { model: Camera, as: 'camera', attributes: ['id', 'name', 'location'] },
        { model: Person, as: 'person', attributes: ['id', 'name', 'employee_id', 'department', 'photo_path'] },
      ],
    });

    const map = new Map(events.map((ev) => [Number(ev.id), ev]));
    const data = hits
      .map((hit) => {
        const ev = map.get(Number(hit.id));
        if (!ev) return null;
        const json = ev.toJSON();
        json.similarity = Number(hit.score);
        return json;
      })
      .filter(Boolean);

    return res.json({ total: data.length, page: Number(page), per_page: Number(top_k), data });
  } catch (err) {
    console.error('[Face] searchByImage error:', err?.message || err);
    return res.status(500).json({ message: err.message });
  }
};

// ─── Person CRUD ─────────────────────────────────────────────────────────────
exports.listPersons = async (req, res) => {
  try {
    const { page = 1, limit = 50, search, active } = req.query;
    const where = {};
    if (active !== undefined) where.active = active === 'true';
    if (search) where.name = { [Op.like]: `%${search}%` };
    const pageNum = parseInt(page, 10);
    const limitNum = Math.min(parseInt(limit, 10), 200);
    const { rows, count } = await Person.findAndCountAll({
      where,
      order: [['name', 'ASC']],
      limit:  limitNum,
      offset: (pageNum - 1) * limitNum,
      attributes: { exclude: ['face_feature_data'] },
    });
    res.json({ total: count, page: pageNum, data: rows });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.nextPersonId = async (_req, res) => {
  try {
    const maxId = await Person.max('id');
    res.json({ nextId: (Number(maxId) || 0) + 1 });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.createPerson = async (req, res) => {
  try {
    const { name, employee_id, department, notes, photo_base64 } = req.body;
    if (!name) return res.status(400).json({ message: 'name required' });
    let photo_path = null;
    if (photo_base64) {
      const uid = uuidv4().slice(0, 12);
      photo_path = img.saveBase64(photo_base64, 'persons', `person_${uid}`);
    }
    const person = await Person.create({ name, employee_id, department, notes, photo_path });
    logAudit(req, 'person.create', 'person', person.id, { name, employee_id, department });
    
    // Embed person for auto-matching
    if (photo_base64) {
      try {
        const embedding = await getEmbeddingFromBase64(photo_base64);
        if (embedding) {
          await personVectorStore.upsertPersonVector({
            personId: person.id,
            vector: embedding,
            payload: {
              person_id: person.id,
              name: person.name,
              employee_id: person.employee_id,
              department: person.department,
            },
          });
          console.log(`[Face] Created person ${person.id} with embedding`);
        }
      } catch (err) {
        console.warn(`[Face] Failed to embed person ${person.id}: ${err.message}`);
      }
    }
    
    res.status(201).json(person);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.bulkCreatePersons = async (req, res) => {
  try {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!items.length) {
      return res.status(400).json({ message: 'items array is required' });
    }
    if (items.length > 500) {
      return res.status(400).json({ message: 'Maximum 500 items per request' });
    }

    const normalized = items.map((row, index) => ({
      index,
      name: String(row?.name || '').trim(),
      employee_id: String(row?.employee_id || '').trim(),
      department: String(row?.department || '').trim(),
      notes: String(row?.notes || '').trim(),
    }));

    const missingName = normalized.filter((row) => !row.name).map((row) => ({
      index: row.index,
      message: 'name is required',
    }));

    const employeeIds = normalized
      .map((row) => row.employee_id)
      .filter(Boolean);

    const existingByEmployeeId = new Set();
    if (employeeIds.length) {
      const existing = await Person.findAll({
        where: { employee_id: { [Op.in]: employeeIds } },
        attributes: ['employee_id'],
      });
      for (const p of existing) {
        if (p.employee_id) existingByEmployeeId.add(p.employee_id);
      }
    }

    const seenEmployeeId = new Set();
    const toCreate = [];
    const skipped = [];

    for (const row of normalized) {
      if (!row.name) continue;

      if (row.employee_id) {
        if (existingByEmployeeId.has(row.employee_id)) {
          skipped.push({ index: row.index, message: `employee_id already exists: ${row.employee_id}` });
          continue;
        }
        if (seenEmployeeId.has(row.employee_id)) {
          skipped.push({ index: row.index, message: `duplicate employee_id in file: ${row.employee_id}` });
          continue;
        }
        seenEmployeeId.add(row.employee_id);
      }

      toCreate.push({
        name: row.name,
        employee_id: row.employee_id || null,
        department: row.department || null,
        notes: row.notes || null,
      });
    }

    const created = toCreate.length ? await Person.bulkCreate(toCreate) : [];
    for (const person of created) {
      logAudit(req, 'person.create.bulk', 'person', person.id, {
        name: person.name,
        employee_id: person.employee_id,
        department: person.department,
      });
    }

    return res.status(201).json({
      total: items.length,
      created: created.length,
      skipped: skipped.length + missingName.length,
      errors: [...missingName, ...skipped],
    });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
};

exports.updatePerson = async (req, res) => {
  try {
    const person = await Person.findByPk(req.params.id);
    if (!person) return res.status(404).json({ message: 'Not found' });
    const { name, employee_id, department, notes, active, photo_base64 } = req.body;
    let photo_path = person.photo_path;
    if (photo_base64) {
      const uid = uuidv4().slice(0, 12);
      photo_path = img.saveBase64(photo_base64, 'persons', `person_${uid}`);
    }
    await person.update({ name, employee_id, department, notes, active, photo_path });
    logAudit(req, 'person.update', 'person', person.id, { name, employee_id, department });
    
    // Re-embed person if photo was updated
    if (photo_base64) {
      try {
        const embedding = await getEmbeddingFromBase64(photo_base64);
        if (embedding) {
          await personVectorStore.upsertPersonVector({
            personId: person.id,
            vector: embedding,
            payload: {
              person_id: person.id,
              name: person.name,
              employee_id: person.employee_id,
              department: person.department,
            },
          });
          console.log(`[Face] Updated person ${person.id} embedding`);
        }
      } catch (err) {
        console.warn(`[Face] Failed to re-embed person ${person.id}: ${err.message}`);
      }
    }
    
    res.json(person);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.deletePerson = async (req, res) => {
  try {
    const person = await Person.findByPk(req.params.id);
    if (!person) return res.status(404).json({ message: 'Not found' });
    logAudit(req, 'person.delete', 'person', person.id, { name: person.name, employee_id: person.employee_id });
    
    // Delete person embedding from Qdrant
    await personVectorStore.deletePersonVector(person.id);
    
    await person.destroy();
    res.json({ message: 'Deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};
