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

  const feedData = await fetchJson(
    `${apiBase}/face?include_detection=1&limit=50&page=1&sort_order=DESC`
  );

  const feedRows = feedData?.data || [];
  assert(Array.isArray(feedRows) && feedRows.length > 0, 'No face feed rows available for regression test');

  const target = feedRows.find((r) => r?.source_type === 'detection' || r?.source_type === 'face') || feedRows[0];
  const sourceType = target.source_type || (String(target.id || '').startsWith('d-') ? 'detection' : 'face');
  const sourceId = Number(target.source_id || String(target.id || '').replace(/^d-/, ''));

  assert(Number.isInteger(sourceId), `Invalid source_id resolved from row: ${JSON.stringify({ id: target.id, source_id: target.source_id })}`);

  const qs = new URLSearchParams({
    include_detection: '1',
    source_type: sourceType,
    event_id: String(sourceId),
    limit: '50',
    page: '1',
  });
  if (target.camera_id) qs.set('camera_id', String(target.camera_id));
  if (target.person_id) qs.set('person_id', String(target.person_id));

  const exactData = await fetchJson(`${apiBase}/face?${qs.toString()}`);
  const exactRows = exactData?.data || [];

  assert.strictEqual(exactData?.total, 1, `Expected total=1, got ${exactData?.total}`);
  assert.strictEqual(exactRows.length, 1, `Expected rows length=1, got ${exactRows.length}`);
  assert.strictEqual(exactRows[0].source_type, sourceType, `Expected source_type=${sourceType}, got ${exactRows[0].source_type}`);
  assert.strictEqual(Number(exactRows[0].source_id), sourceId, `Expected source_id=${sourceId}, got ${exactRows[0].source_id}`);

  writeArtifact('regressionFaceDeepLink', {
    status: 'pass',
    apiBase,
    checked: { sourceType, sourceId, cameraId: target.camera_id || null, personId: target.person_id || null },
  });

  console.log('PASS regressionFaceDeepLink');
  console.log(JSON.stringify({
    apiBase,
    checked: { sourceType, sourceId, cameraId: target.camera_id || null, personId: target.person_id || null },
  }, null, 2));
}

main().catch((err) => {
  writeArtifact('regressionFaceDeepLink', {
    status: 'fail',
    error: err?.message || String(err),
  });
  console.error('FAIL regressionFaceDeepLink');
  console.error(err?.stack || err?.message || err);
  process.exit(1);
});
