const path = require('path');
const { spawnSync } = require('child_process');
const { writeArtifact } = require('./regressionArtifact');

const projectRoot = path.resolve(__dirname, '..', '..', '..');
const backendRoot = path.join(projectRoot, 'backend');

function runCommand(command, cwd) {
  const startedAt = Date.now();
  const res = spawnSync(command, {
    cwd,
    shell: true,
    encoding: 'utf8',
  });
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  return {
    command,
    ok: res.status === 0,
    exitCode: res.status,
    durationMs: Date.now() - startedAt,
  };
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function checkHealth(url, maxAttempts = 12) {
  for (let i = 1; i <= maxAttempts; i += 1) {
    try {
      const res = await fetch(url);
      const json = await res.json();
      if (res.ok && json.status === 'ok') {
        return { ok: true, attempts: i, response: json };
      }
    } catch (_err) {
      // Ignore and retry
    }
    await wait(2000);
  }
  return { ok: false, attempts: maxAttempts };
}

async function main() {
  const startedAt = Date.now();
  const steps = [];

  const step1 = runCommand('docker-compose build backend frontend', projectRoot);
  steps.push({ step: 'docker-build', ...step1 });
  if (!step1.ok) throw new Error('docker build failed');

  const step2 = runCommand('docker-compose up -d --no-deps backend frontend', projectRoot);
  steps.push({ step: 'docker-up', ...step2 });
  if (!step2.ok) throw new Error('docker up failed');

  const npmCmd = process.platform === 'win32' ? 'npm.cmd run test:regression:all' : 'npm run test:regression:all';
  const step3 = runCommand(npmCmd, backendRoot);
  steps.push({ step: 'regression-all', ...step3 });
  if (!step3.ok) throw new Error('regression suite failed');

  const health = await checkHealth('http://localhost:3000/api/health');
  steps.push({ step: 'health-check', ok: health.ok, attempts: health.attempts, response: health.response || null });
  if (!health.ok) throw new Error('health check failed');

  const { latestPath } = writeArtifact('preReleaseCheck', {
    status: 'pass',
    durationMs: Date.now() - startedAt,
    steps,
  });

  console.log('PASS preReleaseCheck');
  console.log(`Artifact written: ${latestPath}`);
}

main().catch((err) => {
  writeArtifact('preReleaseCheck', {
    status: 'fail',
    error: err.message || String(err),
  });
  console.error('FAIL preReleaseCheck:', err.message || err);
  process.exit(1);
});
