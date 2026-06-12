const { spawn } = require('child_process');
const WebSocket = require('ws');
const { buildRtspUrl } = require('./streamManager');

const streams = new Map();
const basePort = Number(process.env.STREAM_WS_BASE_PORT || 10000);
const maxStreams = Math.max(1, Number(process.env.STREAM_WS_MAX_CAMERAS || 200));

function getStreamKey(cameraId, mode = 'full', source = 'auto') {
  return `camera-${cameraId}-${mode}-${source}`;
}

function getWsPort(cameraId) {
  const idNum = Math.max(1, Number(cameraId) || 1);
  return basePort + idNum;
}

function normalizeMode(modeHint) {
  return String(modeHint || 'full').toLowerCase() === 'mini' ? 'mini' : 'full';
}

function normalizeSource(sourceHint) {
  const source = String(sourceHint || 'auto').toLowerCase();
  if (source === 'main' || source === 'sub') return source;
  return 'auto';
}

function resolveStreamProfile(mode, source) {
  if (source === 'main' || source === 'sub') return source;
  return mode === 'mini' ? 'sub' : 'main';
}

function getProfileSettings(mode) {
  if (mode === 'mini') {
    return { fps: 25, size: '640x360', qv: 8 };
  }
  return { fps: 25, size: '1280x720', qv: 3 };
}

function buildFfmpegArgs(rtspUrl, mode) {
  const settings = getProfileSettings(mode);
  return [
    '-rtsp_transport', 'tcp',
    '-i', rtspUrl,
    '-f', 'mpegts',
    '-codec:v', 'mpeg1video',
    '-r', String(settings.fps),
    '-s', settings.size,
    '-q:v', String(settings.qv),
    '-an',
    '-'
  ];
}

function createJsmpegHeader(size) {
  const [w, h] = String(size).split('x').map((v) => Math.max(1, Number(v) || 1));
  const header = Buffer.alloc(8);
  header.write('jsmp');
  header.writeUInt16BE(w, 4);
  header.writeUInt16BE(h, 6);
  return header;
}

function disposeStream(entry) {
  if (!entry) return;

  try {
    if (entry.ffmpeg && entry.ffmpeg.exitCode === null) {
      entry.ffmpeg.kill('SIGTERM');
    }
  } catch (_err) {
    // best-effort cleanup
  }

  try {
    if (entry.wsServer) {
      for (const client of entry.wsServer.clients) {
        try {
          client.close();
        } catch (_err) {
          // no-op
        }
      }
      entry.wsServer.close();
    }
  } catch (_err) {
    // best-effort cleanup
  }
}

function stopStreamsForCamera(cameraId) {
  const prefix = `camera-${cameraId}-`;
  for (const [key, entry] of streams.entries()) {
    if (!key.startsWith(prefix)) continue;
    disposeStream(entry);
    streams.delete(key);
  }
}

function ensureMpegWsStream(camera, options = {}) {
  const mode = normalizeMode(options.mode);
  const source = normalizeSource(options.source);
  const profile = resolveStreamProfile(mode, source);
  const key = getStreamKey(camera.id, mode, source);
  const existing = streams.get(key);

  if (existing) {
    console.log(`[wsStreamManager] Reusing existing stream for ${key}`);
    existing.lastAccessAt = Date.now();
    return {
      key,
      wsPort: existing.wsPort,
      wsPath: `/ws-live/${existing.wsPort}`,
      rtspUrl: existing.rtspUrl,
      selectedProfile: existing.selectedProfile,
      ffmpegProfile: existing.ffmpegProfile,
    };
  }

  stopStreamsForCamera(camera.id);

  if (streams.size >= maxStreams) {
    throw new Error('Maximum active live streams reached');
  }

  const wsPort = getWsPort(camera.id);
  const rtspUrl = buildRtspUrl(camera, { profile });
  const profileSettings = getProfileSettings(mode);
  const ffmpegArgs = buildFfmpegArgs(rtspUrl, mode);

  console.log(`[wsStreamManager] Creating new stream for ${key} on port ${wsPort}`);
  console.log(`[wsStreamManager] RTSP URL: ${rtspUrl}`);
  console.log(`[wsStreamManager] Stream mode=${mode}, source=${source}, profile=${profile}`);
  console.log(`[wsStreamManager] FFmpeg args: ${ffmpegArgs.join(' ')}`);

  const wsServer = new WebSocket.Server({
    port: wsPort,
    perMessageDeflate: false,
  });

  const jsmpegHeader = createJsmpegHeader(profileSettings.size);

  wsServer.on('connection', (socket) => {
    console.log(`[wsStreamManager] WebSocket client connected for ${key}`);
    socket.send(jsmpegHeader);
  });

  wsServer.on('error', (err) => {
    console.error(`[wsStreamManager] WebSocket server error for ${key}:`, err.message);
  });

  const ffmpeg = spawn('ffmpeg', ffmpegArgs, {
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  ffmpeg.stdout.on('data', (chunk) => {
    for (const client of wsServer.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(chunk);
      }
    }
  });

  ffmpeg.stderr.on('data', (chunk) => {
    const msg = String(chunk || '').trim();
    if (msg) {
      console.log(`[wsStreamManager][ffmpeg:${key}] ${msg.slice(-400)}`);
    }
  });

  ffmpeg.on('exit', (code, signal) => {
    console.warn(`[wsStreamManager] FFmpeg exited for ${key} (code=${code}, signal=${signal})`);
    const current = streams.get(key);
    if (current) {
      streams.delete(key);
      disposeStream(current);
    }
  });

  const entry = {
    key,
    wsPort,
    rtspUrl,
    wsServer,
    ffmpeg,
    selectedProfile: profile,
    ffmpegProfile: mode,
    lastAccessAt: Date.now(),
  };

  streams.set(key, entry);
  console.log(`[wsStreamManager] Stream created successfully. Total active streams: ${streams.size}`);

  return {
    key,
    wsPort,
    wsPath: `/ws-live/${wsPort}`,
    rtspUrl,
    selectedProfile: profile,
    ffmpegProfile: mode,
  };
}

function stopMpegWsStream(cameraId) {
  stopStreamsForCamera(cameraId);
}

module.exports = {
  ensureMpegWsStream,
  stopMpegWsStream,
  getWsPort,
};
