const fs = require('fs');
const path = require('path');

const PROVIDER_URL = process.env.FACE_EMBEDDING_PROVIDER_URL || '';
const PROVIDER_KEY = process.env.FACE_EMBEDDING_PROVIDER_KEY || '';
const MODEL = process.env.FACE_EMBEDDING_MODEL || 'face-v1';
const VECTOR_SIZE = Math.max(parseInt(process.env.FACE_VECTOR_SIZE || '256', 10), 32);

const UPLOAD_ROOT = path.join(__dirname, '..', '..', 'ssc_image');

function normalizeVector(values) {
  const norm = Math.sqrt(values.reduce((sum, v) => sum + (v * v), 0)) || 1;
  return values.map((v) => v / norm);
}

function resizeVector(values, targetSize) {
  if (!Array.isArray(values) || !values.length) return [];
  if (values.length === targetSize) return values;

  // Downsample by aggregating source bins into target bins to preserve shape.
  if (values.length > targetSize) {
    const out = new Array(targetSize).fill(0);
    for (let i = 0; i < values.length; i += 1) {
      const idx = Math.floor((i * targetSize) / values.length);
      out[idx] += values[i];
    }
    return out;
  }

  // Upsample by right-padding zeros when provider returns smaller vectors.
  return values.concat(new Array(targetSize - values.length).fill(0));
}

function fallbackEmbedding(base64) {
  const raw = Buffer.from((base64 || '').replace(/^data:image\/\w+;base64,/, ''), 'base64');
  if (!raw.length) return null;

  const bins = new Array(VECTOR_SIZE).fill(0);
  for (let i = 0; i < raw.length; i += 1) {
    const idx = i % VECTOR_SIZE;
    bins[idx] += raw[i] / 255;
  }
  return normalizeVector(bins);
}

async function providerEmbedding(base64) {
  const headers = { 'Content-Type': 'application/json' };
  if (PROVIDER_KEY) headers.Authorization = `Bearer ${PROVIDER_KEY}`;

  const resp = await fetch(`${PROVIDER_URL.replace(/\/$/, '')}/embed`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ image_base64: base64, model: MODEL }),
  });

  if (!resp.ok) {
    throw new Error(`Embedding provider error: ${resp.status}`);
  }

  const body = await resp.json();
  if (!Array.isArray(body.embedding) || body.embedding.length < 8) {
    throw new Error('Invalid embedding payload');
  }

  const numeric = body.embedding.map((v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  });
  const sized = resizeVector(numeric, VECTOR_SIZE);
  return normalizeVector(sized);
}

async function getEmbeddingFromBase64(base64) {
  const clean = (base64 || '').replace(/^data:image\/\w+;base64,/, '');
  if (!clean) return null;

  if (PROVIDER_URL) {
    try {
      return await providerEmbedding(clean);
    } catch (err) {
      console.warn('[FaceEmbedding] Provider failed, fallback embedding will be used:', err.message);
    }
  }

  return fallbackEmbedding(clean);
}

async function getEmbeddingFromPublicPath(publicPath) {
  if (!publicPath) return null;
  const rel = publicPath.replace(/^\/(uploads|ssc_image)\//, '');
  const abs = path.join(UPLOAD_ROOT, rel);
  if (!fs.existsSync(abs)) return null;
  const base64 = fs.readFileSync(abs).toString('base64');
  return getEmbeddingFromBase64(base64);
}

module.exports = {
  VECTOR_SIZE,
  getEmbeddingFromBase64,
  getEmbeddingFromPublicPath,
};
