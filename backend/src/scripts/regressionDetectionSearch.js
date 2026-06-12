const assert = require('assert');
const { execSync } = require('child_process');
const { writeArtifact } = require('./regressionArtifact');

async function main() {
  const apiBase = process.env.API_BASE_URL || 'http://localhost:3000/api';
  const token = execSync(
    "docker exec -i ssc-backend node -e \"const jwt=require('jsonwebtoken'); process.stdout.write(jwt.sign({id:1,username:'admin',role:'super_admin'}, process.env.JWT_SECRET,{expiresIn:'15m'}));\"",
    { encoding: 'utf8' }
  ).trim();

  assert(token, 'Unable to build JWT token from backend container');

  const fetchJson = async (url) => {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const json = await res.json();
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} for ${url}: ${JSON.stringify(json)}`);
    }
    return json;
  };

  const det = await fetchJson(`${apiBase}/detections?limit=50&page=1`);
  const rows = Array.isArray(det.data) ? det.data : [];
  assert(rows.length > 0, 'No detections available for regression test');

  const sample = rows.find((r) => r && (r.display_label || r.object_type || r.object_subtype)) || rows[0];
  const qCandidates = [
    String(sample.display_label || '').trim(),
    String(sample.object_subtype || '').trim(),
    String(sample.object_type || '').trim(),
    'person',
    'vehicle',
    'animal',
  ].filter(Boolean);

  const uniqueQueries = [...new Set(qCandidates)];
  let pickedQuery = null;
  let pickedResponse = null;

  for (const q of uniqueQueries) {
    const qs = new URLSearchParams({ query: q });
    if (sample.camera_id) qs.set('camera_id', String(sample.camera_id));
    const response = await fetchJson(`${apiBase}/search/ai?${qs.toString()}`);
    const results = Array.isArray(response.results) ? response.results : [];
    if (results.length > 0) {
      pickedQuery = q;
      pickedResponse = response;
      break;
    }
  }

  assert(pickedResponse, `AI detection search returned 0 results for all candidate queries: ${JSON.stringify(uniqueQueries)}`);

  const results = pickedResponse.results;
  for (const row of results) {
    assert(typeof row.score === 'number', 'result score is missing or invalid');
    assert(row.score >= -1e-6 && row.score <= 1 + 1e-6, `result score out of range: ${row.score}`);
    assert(row.detection_id, 'result detection_id is missing');
    assert(row.detection && row.detection.id, 'result detection object is missing');
  }

  for (let i = 1; i < results.length; i += 1) {
    assert(
      results[i].score <= results[i - 1].score + 1e-6,
      'AI detection search results are not sorted by score desc'
    );
  }

  writeArtifact('regressionDetectionSearch', {
    status: 'pass',
    apiBase,
    query: pickedQuery,
    total: pickedResponse.total,
    firstDetectionId: results[0].detection_id,
    firstScore: results[0].score,
  });

  console.log('PASS regressionDetectionSearch');
  console.log(JSON.stringify({
    apiBase,
    query: pickedQuery,
    total: pickedResponse.total,
    firstDetectionId: results[0].detection_id,
    firstScore: results[0].score,
  }, null, 2));
}

main().catch((err) => {
  writeArtifact('regressionDetectionSearch', {
    status: 'fail',
    error: err?.message || String(err),
  });
  console.error('FAIL regressionDetectionSearch');
  console.error(err?.stack || err?.message || err);
  process.exit(1);
});
