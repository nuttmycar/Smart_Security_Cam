const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const streams = new Map();
const uploadsRoot = path.join(__dirname, '..', '..', 'ssc_image', 'live');
const playlistName = 'index.m3u8';

function getStreamKey(cameraId) {
  return `camera-${cameraId}`;
}

function getStreamDir(cameraId) {
  return path.join(uploadsRoot, getStreamKey(cameraId));
}

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function removeDirContents(dirPath) {
  fs.rmSync(dirPath, { recursive: true, force: true });
  ensureDir(dirPath);
}

function escapeRtspPart(value) {
  return encodeURIComponent(String(value || ''));
}

function resolveRtspProfile(profileHint) {
  const value = String(profileHint || '').toLowerCase();
  if (value === 'main' || value === 'sub') {
    return value;
  }
  return String(process.env.CAMERA_RTSP_PROFILE || 'main').toLowerCase() === 'sub' ? 'sub' : 'main';
}

function buildRtspUrl(camera, options = {}) {
  const protocol = process.env.CAMERA_RTSP_SCHEME || 'rtsp';
  const port = Number(process.env.CAMERA_RTSP_PORT || 554);
  const channel = Math.max(1, Number(camera.channel) || 1);
  const profile = resolveRtspProfile(options.profile);
  const streamSuffix = profile === 'sub' ? '02' : '01';
  const username = escapeRtspPart(camera.username);
  const password = escapeRtspPart(camera.password);

  return `${protocol}://${username}:${password}@${camera.ip}:${port}/Streaming/Channels/${channel}${streamSuffix}`;
}

function buildFfmpegArgs(cameraId, rtspUrl) {
  const outputDir = getStreamDir(cameraId);
  const fps = Math.max(1, Number(process.env.STREAM_FPS || 25));
  const segmentTime = Math.max(1, Number(process.env.STREAM_SEGMENT_SECONDS || 1));
  const playlistSize = Math.max(3, Number(process.env.STREAM_PLAYLIST_SIZE || 4));
  const bitrate = process.env.STREAM_VIDEO_BITRATE || '2500k';

  return [
    '-rtsp_transport', 'tcp',
    '-fflags', 'nobuffer',
    '-flags', 'low_delay',
    '-stimeout', '10000000',
    '-i', rtspUrl,
    '-an',
    '-vf', `fps=${fps}`,
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-tune', 'zerolatency',
    '-pix_fmt', 'yuv420p',
    '-b:v', bitrate,
    '-maxrate', bitrate,
    '-bufsize', String(Number.parseInt(bitrate, 10) * 2 || 5000) + 'k',
    '-g', String(fps * 2),
    '-sc_threshold', '0',
    '-f', 'hls',
    '-hls_time', String(segmentTime),
    '-hls_list_size', String(playlistSize),
    '-hls_flags', 'delete_segments+append_list+omit_endlist+independent_segments',
    '-hls_segment_filename', path.join(outputDir, 'segment-%03d.ts'),
    path.join(outputDir, playlistName),
  ];
}

function waitForPlaylist(cameraId, proc, timeoutMs = 12000) {
  const playlistPath = path.join(getStreamDir(cameraId), playlistName);

  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const timer = setInterval(() => {
      if (fs.existsSync(playlistPath) && fs.statSync(playlistPath).size > 0) {
        clearInterval(timer);
        return resolve(playlistPath);
      }

      if (proc.exitCode !== null) {
        clearInterval(timer);
        return reject(new Error('ffmpeg exited before producing HLS output'));
      }

      if (Date.now() - startedAt >= timeoutMs) {
        clearInterval(timer);
        return reject(new Error('Timed out waiting for HLS playlist'));
      }
    }, 300);
  });
}

async function ensureCameraStream(camera) {
  const key = getStreamKey(camera.id);
  const existing = streams.get(key);
  const playlistPath = path.join(getStreamDir(camera.id), playlistName);

  if (existing && existing.proc.exitCode === null && fs.existsSync(playlistPath)) {
    existing.lastAccessAt = Date.now();
    return {
      key,
      playlistPath,
      playlistUrl: `/ssc_image/live/${key}/${playlistName}`,
      rtspUrl: existing.rtspUrl,
    };
  }

  if (existing && existing.proc.exitCode === null) {
    existing.proc.kill('SIGTERM');
  }

  const outputDir = getStreamDir(camera.id);
  removeDirContents(outputDir);

  const rtspUrl = buildRtspUrl(camera);
  const proc = spawn('ffmpeg', buildFfmpegArgs(camera.id, rtspUrl), {
    stdio: ['ignore', 'ignore', 'pipe'],
  });

  const state = {
    key,
    cameraId: camera.id,
    proc,
    rtspUrl,
    outputDir,
    lastAccessAt: Date.now(),
    lastError: '',
  };

  proc.stderr.on('data', (chunk) => {
    state.lastError = String(chunk).trim().slice(-500);
  });

  proc.on('exit', () => {
    const current = streams.get(key);
    if (current?.proc === proc) {
      streams.delete(key);
    }
  });

  streams.set(key, state);
  await waitForPlaylist(camera.id, proc);

  return {
    key,
    playlistPath,
    playlistUrl: `/ssc_image/live/${key}/${playlistName}`,
    rtspUrl,
  };
}

function stopCameraStream(cameraId) {
  const key = getStreamKey(cameraId);
  const existing = streams.get(key);
  if (existing?.proc && existing.proc.exitCode === null) {
    existing.proc.kill('SIGTERM');
  }
  streams.delete(key);
  removeDirContents(getStreamDir(cameraId));
}

module.exports = {
  buildRtspUrl,
  resolveRtspProfile,
  ensureCameraStream,
  stopCameraStream,
};