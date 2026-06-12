/* eslint-disable no-console */
const { execSync } = require('child_process');
const { writeArtifact } = require('./regressionArtifact');

const API_BASE = process.env.API_BASE || 'http://localhost:3000/api';
const BACKEND_CONTAINER = process.env.BACKEND_CONTAINER || 'ssc-backend';

function getAuthTokenFromContainer() {
  const cmd = `docker exec -i ${BACKEND_CONTAINER} node -e \"const jwt=require('jsonwebtoken'); process.stdout.write(jwt.sign({id:1,username:'admin',role:'super_admin'}, process.env.JWT_SECRET,{expiresIn:'15m'}));\"`;
  return execSync(cmd, { encoding: 'utf8' }).trim();
}

async function toSearchBase64(imageFace, apiBase) {
  if (!imageFace) return null;

  if (imageFace.startsWith('data:image')) {
    const idx = imageFace.indexOf(',');
    return idx >= 0 ? imageFace.slice(idx + 1) : imageFace;
  }

  const baseOrigin = apiBase.replace(/\/api\/?$/, '');
  const imageUrl = imageFace.startsWith('http') ? imageFace : `${baseOrigin}${imageFace.startsWith('/') ? '' : '/'}${imageFace}`;
  const imgRes = await fetch(imageUrl);
  if (!imgRes.ok) {
    throw new Error(`failed to fetch face image: ${imgRes.status}`);
  }
  const arr = await imgRes.arrayBuffer();
  return Buffer.from(arr).toString('base64');
}

async function run() {
  const token = getAuthTokenFromContainer();
  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };

  const listRes = await fetch(`${API_BASE}/face?limit=20&include_detection=1`, { headers });
  if (!listRes.ok) {
    throw new Error(`face list failed: ${listRes.status}`);
  }
  const listJson = await listRes.json();
  const rows = Array.isArray(listJson.data) ? listJson.data : [];
  const candidate = rows.find((r) => r && r.image_face);
  if (!candidate) {
    throw new Error('no face row with image_face found for regression test');
  }

  const imageBase64 = await toSearchBase64(candidate.image_face, API_BASE);
  if (!imageBase64) {
    throw new Error('unable to build query image_base64');
  }

  const searchRes = await fetch(`${API_BASE}/face/search/by-image`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      image_base64: imageBase64,
      top_k: 5,
      page: 1,
      min_score: 0.3,
    }),
  });

  if (!searchRes.ok) {
    const text = await searchRes.text();
    throw new Error(`face search failed: ${searchRes.status} ${text}`);
  }

  const searchJson = await searchRes.json();
  const data = Array.isArray(searchJson.data) ? searchJson.data : [];
  if (!data.length) {
    throw new Error('search returned no matches');
  }

  for (const row of data) {
    if (typeof row.similarity !== 'number' || Number.isNaN(row.similarity)) {
      throw new Error('row similarity is missing or invalid');
    }
    if (row.similarity < -1e-6 || row.similarity > 1 + 1e-6) {
      throw new Error(`row similarity out of range: ${row.similarity}`);
    }
  }

  for (let i = 1; i < data.length; i += 1) {
    if (data[i].similarity > data[i - 1].similarity) {
      throw new Error('search results are not sorted by similarity desc');
    }
  }

  writeArtifact('regressionFaceSearch', {
    status: 'pass',
    total: searchJson.total,
    firstId: data[0].id,
    firstSimilarity: data[0].similarity,
  });

  console.log('PASS regressionFaceSearch', {
    total: searchJson.total,
    firstId: data[0].id,
    firstSimilarity: data[0].similarity,
  });
}

run().catch((err) => {
  writeArtifact('regressionFaceSearch', {
    status: 'fail',
    error: err.message || String(err),
  });
  console.error('FAIL regressionFaceSearch:', err.message || err);
  process.exit(1);
});
