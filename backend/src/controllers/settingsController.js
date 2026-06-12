const { AppSetting } = require('../models');
const dedup = require('../utils/deduplication');
const notificationService = require('../services/notificationService');
const { writeArtifact } = require('../scripts/regressionArtifact');

const DEPARTMENTS_KEY    = 'departments';
const FACE_DEDUP_KEY     = 'face_dedup_seconds';
const FACE_DEDUP_DEFAULT = 5;

function sanitizeDepartments(input) {
  if (!Array.isArray(input)) return [];
  const unique = new Set();
  for (const item of input) {
    if (typeof item !== 'string') continue;
    const val = item.trim();
    if (!val) continue;
    unique.add(val);
  }
  return Array.from(unique).sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
}

function parseStoredDepartments(rawValue) {
  if (!rawValue) return [];
  if (Array.isArray(rawValue)) return sanitizeDepartments(rawValue);
  if (typeof rawValue === 'string') {
    try {
      return sanitizeDepartments(JSON.parse(rawValue));
    } catch (_err) {
      return [];
    }
  }
  return [];
}

exports.getDepartments = async (_req, res) => {
  try {
    const row = await AppSetting.findByPk(DEPARTMENTS_KEY);
    const departments = parseStoredDepartments(row?.value);
    res.json({ departments });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.updateDepartments = async (req, res) => {
  try {
    const departments = sanitizeDepartments(req.body?.departments || []);
    await AppSetting.upsert({
      key: DEPARTMENTS_KEY,
      value: JSON.stringify(departments),
    });

    res.json({ departments });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ─── Face Detection Settings ──────────────────────────────────────────────────
exports.getFaceSettings = async (_req, res) => {
  try {
    const row = await AppSetting.findByPk(FACE_DEDUP_KEY);
    const dedup_seconds = row ? (parseInt(row.value, 10) || FACE_DEDUP_DEFAULT) : FACE_DEDUP_DEFAULT;
    res.json({ dedup_seconds });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.updateFaceSettings = async (req, res) => {
  try {
    const raw = parseInt(req.body?.dedup_seconds, 10);
    if (isNaN(raw) || raw < 0 || raw > 3600) {
      return res.status(400).json({ message: 'dedup_seconds must be 0–3600' });
    }
    await AppSetting.upsert({ key: FACE_DEDUP_KEY, value: String(raw) });
    dedup.setDedupSeconds(raw);
    res.json({ dedup_seconds: raw });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ─── Notification Settings ────────────────────────────────────────────────────
const NOTIFY_KEY = 'notification_settings';

exports.getNotificationSettings = async (_req, res) => {
  try {
    const row = await AppSetting.findByPk(NOTIFY_KEY);
    const settings = row ? (typeof row.value === 'string' ? JSON.parse(row.value) : row.value) : {};
    res.json(settings);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.updateNotificationSettings = async (req, res) => {
  try {
    const { webhook_url, line_webhook_url } = req.body;
    const settings = {};
    if (webhook_url      !== undefined) settings.webhook_url      = webhook_url;
    if (line_webhook_url !== undefined) settings.line_webhook_url = line_webhook_url;
    await AppSetting.upsert({ key: NOTIFY_KEY, value: JSON.stringify(settings) });
    notificationService.invalidateCache();
    res.json(settings);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

async function fetchJsonWithAuth(url, authorization) {
  const res = await fetch(url, {
    headers: {
      Authorization: authorization,
      'Content-Type': 'application/json',
    },
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${JSON.stringify(json)}`);
  }
  return json;
}

function toImageUrl(imageFace, apiBase) {
  if (!imageFace) return null;
  if (String(imageFace).startsWith('http')) return imageFace;
  const origin = apiBase.replace(/\/api\/?$/, '');
  return `${origin}${String(imageFace).startsWith('/') ? '' : '/'}${imageFace}`;
}

async function toSearchBase64(imageFace, apiBase) {
  const imageUrl = toImageUrl(imageFace, apiBase);
  if (!imageUrl) return null;
  const res = await fetch(imageUrl);
  if (!res.ok) throw new Error(`failed to fetch face image: ${res.status}`);
  const arr = await res.arrayBuffer();
  return Buffer.from(arr).toString('base64');
}

exports.runQuickRegression = async (req, res) => {
  const startedAt = Date.now();
  const apiBase = process.env.INTERNAL_API_BASE || 'http://localhost:3000/api';
  const authorization = req.headers.authorization;
  const checks = [];

  const push = (name, ok, detail, error) => {
    checks.push({ name, ok, detail: detail || null, error: error || null });
  };

  try {
    // 1) Deep-link exact match
    try {
      const feed = await fetchJsonWithAuth(`${apiBase}/face?include_detection=1&limit=30&page=1&sort_order=DESC`, authorization);
      const rows = Array.isArray(feed.data) ? feed.data : [];
      if (!rows.length) throw new Error('no face feed rows');

      const target = rows.find((r) => r?.source_type === 'detection' || r?.source_type === 'face') || rows[0];
      const sourceType = target.source_type || (String(target.id || '').startsWith('d-') ? 'detection' : 'face');
      const sourceId = Number(target.source_id || String(target.id || '').replace(/^d-/, ''));
      if (!Number.isInteger(sourceId)) throw new Error('invalid source id');

      const qs = new URLSearchParams({ include_detection: '1', source_type: sourceType, event_id: String(sourceId), limit: '50', page: '1' });
      if (target.camera_id) qs.set('camera_id', String(target.camera_id));
      if (target.person_id) qs.set('person_id', String(target.person_id));

      const exact = await fetchJsonWithAuth(`${apiBase}/face?${qs.toString()}`, authorization);
      const exactRows = Array.isArray(exact.data) ? exact.data : [];
      const ok = exact.total === 1 && exactRows.length === 1 && exactRows[0].source_type === sourceType && Number(exactRows[0].source_id) === sourceId;
      push('face-deeplink', ok, { sourceType, sourceId, total: exact.total }, ok ? null : 'unexpected deeplink result');
    } catch (err) {
      push('face-deeplink', false, null, err.message || String(err));
    }

    // 2) Face search by image
    try {
      const list = await fetchJsonWithAuth(`${apiBase}/face?limit=20&include_detection=1`, authorization);
      const rows = Array.isArray(list.data) ? list.data : [];
      const candidate = rows.find((r) => r && r.image_face);
      if (!candidate) throw new Error('no image_face candidate');

      const imageBase64 = await toSearchBase64(candidate.image_face, apiBase);
      if (!imageBase64) throw new Error('unable to create image_base64');

      const sr = await fetch(`${apiBase}/face/search/by-image`, {
        method: 'POST',
        headers: {
          Authorization: authorization,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ image_base64: imageBase64, top_k: 5, page: 1, min_score: 0.3 }),
      });
      const json = await sr.json();
      if (!sr.ok) throw new Error(`HTTP ${sr.status}: ${JSON.stringify(json)}`);
      const data = Array.isArray(json.data) ? json.data : [];
      const sortedOk = data.every((row, idx) => idx === 0 || Number(row.similarity) <= Number(data[idx - 1].similarity) + 1e-6);
      const rangeOk = data.every((row) => Number(row.similarity) >= -1e-6 && Number(row.similarity) <= 1 + 1e-6);
      const ok = data.length > 0 && sortedOk && rangeOk;
      push('face-search', ok, { total: json.total, firstId: data[0]?.id || null }, ok ? null : 'invalid face search results');
    } catch (err) {
      push('face-search', false, null, err.message || String(err));
    }

    // 3) Detection AI search
    try {
      const det = await fetchJsonWithAuth(`${apiBase}/detections?limit=50&page=1`, authorization);
      const rows = Array.isArray(det.data) ? det.data : [];
      if (!rows.length) throw new Error('no detections rows');
      const sample = rows.find((r) => r && (r.display_label || r.object_type || r.object_subtype)) || rows[0];
      const qCandidates = [
        String(sample.display_label || '').trim(),
        String(sample.object_subtype || '').trim(),
        String(sample.object_type || '').trim(),
        'person',
        'vehicle',
        'animal',
      ].filter(Boolean);

      let pickedQuery = null;
      let pickedResponse = null;
      for (const q of [...new Set(qCandidates)]) {
        const qs = new URLSearchParams({ query: q });
        if (sample.camera_id) qs.set('camera_id', String(sample.camera_id));
        const response = await fetchJsonWithAuth(`${apiBase}/search/ai?${qs.toString()}`, authorization);
        const results = Array.isArray(response.results) ? response.results : [];
        if (results.length > 0) {
          pickedQuery = q;
          pickedResponse = response;
          break;
        }
      }

      if (!pickedResponse) throw new Error('no search results for candidate queries');
      const results = pickedResponse.results;
      const sortedOk = results.every((row, idx) => idx === 0 || Number(row.score) <= Number(results[idx - 1].score) + 1e-6);
      const rangeOk = results.every((row) => Number(row.score) >= -1e-6 && Number(row.score) <= 1 + 1e-6);
      const shapeOk = results.every((row) => row.detection_id && row.detection && row.detection.id);
      const ok = sortedOk && rangeOk && shapeOk;
      push('detection-search', ok, { query: pickedQuery, total: pickedResponse.total }, ok ? null : 'invalid detection search results');
    } catch (err) {
      push('detection-search', false, null, err.message || String(err));
    }

    const overallOk = checks.every((c) => c.ok);
    const payload = {
      status: overallOk ? 'pass' : 'fail',
      durationMs: Date.now() - startedAt,
      checks,
    };
    const { latestPath } = writeArtifact('quickRegression', payload);

    res.status(overallOk ? 200 : 500).json({ ...payload, artifact: latestPath });
  } catch (err) {
    const payload = {
      status: 'fail',
      durationMs: Date.now() - startedAt,
      checks,
      error: err.message || String(err),
    };
    writeArtifact('quickRegression', payload);
    res.status(500).json(payload);
  }
};
