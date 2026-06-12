const { VECTOR_SIZE } = require('./faceEmbeddingService');

const QDRANT_URL = process.env.QDRANT_URL || 'http://qdrant:6333';
const COLLECTION = process.env.FACE_VECTOR_COLLECTION || 'face_events';
const SCORE_THRESHOLD = parseFloat(process.env.FACE_SEARCH_SCORE_THRESHOLD || '0.45');

let ready = false;
let collectionVectorSize = VECTOR_SIZE;

function qdrantUrl(path) {
  return `${QDRANT_URL.replace(/\/$/, '')}${path}`;
}

async function parseJsonSafe(resp) {
  try {
    return await resp.json();
  } catch {
    return null;
  }
}

function fitVectorSize(values, targetSize) {
  if (!Array.isArray(values) || !values.length) return [];
  if (values.length === targetSize) return values;

  if (values.length > targetSize) {
    const out = new Array(targetSize).fill(0);
    for (let i = 0; i < values.length; i += 1) {
      const idx = Math.floor((i * targetSize) / values.length);
      out[idx] += Number(values[i]) || 0;
    }
    return out;
  }

  const padded = values.map((v) => Number(v) || 0);
  return padded.concat(new Array(targetSize - values.length).fill(0));
}

async function ensureCollection() {
  if (ready) return;

  const collectionsResp = await fetch(qdrantUrl('/collections'));
  if (!collectionsResp.ok) {
    throw new Error(`Qdrant collections check failed: ${collectionsResp.status}`);
  }

  const collectionsBody = await parseJsonSafe(collectionsResp);
  const list = collectionsBody?.result?.collections || [];
  const exists = list.some((c) => c.name === COLLECTION);

  if (!exists) {
    const createResp = await fetch(qdrantUrl(`/collections/${COLLECTION}`), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
      vectors: {
        size: VECTOR_SIZE,
        distance: 'Cosine',
      },
      }),
    });

    if (!createResp.ok) {
      const errText = await createResp.text().catch(() => '');
      throw new Error(errText || `Qdrant create collection failed: ${createResp.status}`);
    }
    collectionVectorSize = VECTOR_SIZE;
  } else {
    const infoResp = await fetch(qdrantUrl(`/collections/${COLLECTION}`));
    if (infoResp.ok) {
      const infoBody = await parseJsonSafe(infoResp);
      const existingSize = Number(infoBody?.result?.config?.params?.vectors?.size);
      if (Number.isFinite(existingSize) && existingSize > 0) {
        collectionVectorSize = existingSize;
      }
    }
  }

  ready = true;
}

async function upsertEventVector({ eventId, vector, payload }) {
  if (!vector?.length || !eventId) return;
  await ensureCollection();
  const sizedVector = fitVectorSize(vector, collectionVectorSize);

  const upsertResp = await fetch(qdrantUrl(`/collections/${COLLECTION}/points?wait=false`), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      points: [
        {
          id: Number(eventId),
          vector: sizedVector,
          payload,
        },
      ],
    }),
  });

  if (!upsertResp.ok) {
    const errText = await upsertResp.text().catch(() => '');
    throw new Error(errText || `Qdrant upsert failed: ${upsertResp.status}`);
  }
}

function buildFilter({ cameraId, from, to }) {
  const must = [];

  if (cameraId) {
    must.push({ key: 'camera_id', match: { value: Number(cameraId) } });
  }

  if (from || to) {
    must.push({
      key: 'captured_ts',
      range: {
        gte: from ? new Date(from).getTime() : undefined,
        lte: to ? new Date(to).getTime() : undefined,
      },
    });
  }

  return must.length ? { must } : undefined;
}

async function searchSimilar(vector, { topK = 20, page = 1, cameraId, from, to, minScore } = {}) {
  await ensureCollection();
  const sizedVector = fitVectorSize(vector, collectionVectorSize);

  const limit = Math.min(Math.max(parseInt(topK, 10) || 20, 1), 100);
  const pageNum = Math.max(parseInt(page, 10) || 1, 1);
  const offset = (pageNum - 1) * limit;
  const searchBody = {
    vector: sizedVector,
    with_payload: true,
    limit,
    offset,
    score_threshold: Number.isFinite(minScore) ? minScore : SCORE_THRESHOLD,
    filter: buildFilter({ cameraId, from, to }),
  };

  // Use direct REST search for broad compatibility with older Qdrant server versions.
  const resp = await fetch(`${QDRANT_URL.replace(/\/$/, '')}/collections/${COLLECTION}/points/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(searchBody),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(errText || `Qdrant search failed: ${resp.status}`);
  }

  const body = await resp.json();
  return Array.isArray(body?.result) ? body.result : [];
}

module.exports = {
  ensureCollection,
  upsertEventVector,
  searchSimilar,
};
