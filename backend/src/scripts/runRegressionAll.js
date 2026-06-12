const path = require('path');
const { spawnSync } = require('child_process');
const { writeArtifact } = require('./regressionArtifact');

const checks = [
  { name: 'regressionFaceDeepLink', file: 'regressionFaceDeepLink.js' },
  { name: 'regressionFaceSearch', file: 'regressionFaceSearch.js' },
  { name: 'regressionDetectionSearch', file: 'regressionDetectionSearch.js' },
];

function runCheck(check) {
  const startedAt = Date.now();
  const scriptPath = path.join(__dirname, check.file);
  const res = spawnSync(process.execPath, [scriptPath], { encoding: 'utf8' });

  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);

  return {
    name: check.name,
    ok: res.status === 0,
    exitCode: res.status,
    durationMs: Date.now() - startedAt,
  };
}

function main() {
  const startedAt = Date.now();
  const results = checks.map(runCheck);
  const allPassed = results.every((r) => r.ok);

  const { latestPath } = writeArtifact('regressionAll', {
    status: allPassed ? 'pass' : 'fail',
    durationMs: Date.now() - startedAt,
    results,
  });

  console.log('Regression summary:', JSON.stringify({ allPassed, results }, null, 2));
  console.log(`Artifact written: ${latestPath}`);

  if (!allPassed) {
    process.exit(1);
  }
}

main();
