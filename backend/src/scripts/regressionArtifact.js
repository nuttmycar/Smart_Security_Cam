const fs = require('fs');
const path = require('path');

const ARTIFACT_DIR = path.resolve(__dirname, '..', '..', 'artifacts', 'regression');

function ensureDir() {
  fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
}

function nowStamp() {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${yyyy}${mm}${dd}-${hh}${mi}${ss}`;
}

function writeArtifact(name, payload) {
  ensureDir();
  const record = {
    name,
    created_at: new Date().toISOString(),
    ...payload,
  };

  const latestPath = path.join(ARTIFACT_DIR, `${name}-latest.json`);
  const stampedPath = path.join(ARTIFACT_DIR, `${name}-${nowStamp()}.json`);
  const historyPath = path.join(ARTIFACT_DIR, 'history.ndjson');

  fs.writeFileSync(latestPath, JSON.stringify(record, null, 2), 'utf8');
  fs.writeFileSync(stampedPath, JSON.stringify(record, null, 2), 'utf8');
  fs.appendFileSync(historyPath, `${JSON.stringify(record)}\n`, 'utf8');

  return { record, latestPath, stampedPath };
}

module.exports = { writeArtifact, ARTIFACT_DIR };
