const { Camera } = require('../models');
const { Op, fn, col, where } = require('sequelize');
const http   = require('http');
const https  = require('https');
const crypto = require('crypto');
const { buildRtspUrl, ensureCameraStream, stopCameraStream } = require('../utils/streamManager');
const { ensureMpegWsStream, stopMpegWsStream } = require('../utils/wsStreamManager');
const { logAudit } = require('../utils/audit');

// ─── Digest Auth helper ────────────────────────────────────────────────────
function md5(s) { return crypto.createHash('md5').update(s).digest('hex'); }

function buildDigestHeader(cam, path, authHeader, method = 'GET') {
  const realm  = (authHeader.match(/realm="([^"]+)"/) || [])[1] || '';
  const nonce  = (authHeader.match(/nonce="([^"]+)"/) || [])[1] || '';
  const opaque = (authHeader.match(/opaque="([^"]+)"/) || [])[1] || '';
  if (!nonce) return null;

  const ha1  = md5(`${cam.username}:${realm}:${cam.password}`);
  const ha2  = md5(`${method}:${path}`);
  const nc   = '00000001';
  const cnonce = 'ssc1234x';
  const resp = md5(`${ha1}:${nonce}:${nc}:${cnonce}:auth:${ha2}`);

  return `Digest username="${cam.username}",realm="${realm}",nonce="${nonce}",uri="${path}",qop=auth,nc=${nc},cnonce="${cnonce}",response="${resp}"` +
    (opaque ? `,opaque="${opaque}"` : '');
}

function isapiRequest(cam, path, timeoutMs = 6000, asBinary = false) {
  return new Promise((resolve) => {
    const useHttps = Number(cam.port) === 443;
    const mod  = useHttps ? https : http;
    const opts = { hostname: cam.ip, port: cam.port, path, method: 'GET', rejectUnauthorized: false };

    const r1 = mod.request(opts, (res1) => {
      const auth   = res1.headers['www-authenticate'] || '';

      const hdr = buildDigestHeader(cam, path, auth);
      if (!hdr) {
        return resolve({ ok: res1.statusCode < 400, status: res1.statusCode, body: '', headers: res1.headers });
      }

      const r2 = mod.request({ ...opts, headers: { Authorization: hdr } }, (res2) => {
        const chunks = [];
        res2.on('data', c => chunks.push(c));
        res2.on('end', () => {
          const buffer = Buffer.concat(chunks);
          resolve({
            ok: res2.statusCode < 400,
            status: res2.statusCode,
            headers: res2.headers,
            body: asBinary ? buffer : buffer.toString('utf8'),
          });
        });
      });
      r2.setTimeout(timeoutMs, () => { r2.destroy(); resolve({ ok: false, status: 0, body: 'timeout', headers: {} }); });
      r2.on('error', e => resolve({ ok: false, status: 0, body: e.message, headers: {} }));
      r2.end();
    });
    r1.setTimeout(timeoutMs, () => { r1.destroy(); resolve({ ok: false, status: 0, body: 'timeout', headers: {} }); });
    r1.on('error', e => resolve({ ok: false, status: 0, body: e.message, headers: {} }));
    r1.end();
  });
}

function openDigestStream(cam, path, timeoutMs = 6000) {
  return new Promise((resolve) => {
    const useHttps = Number(cam.port) === 443;
    const mod = useHttps ? https : http;
    const opts = { hostname: cam.ip, port: cam.port, path, method: 'GET', rejectUnauthorized: false };

    const unauth = mod.request(opts, (res1) => {
      if (res1.statusCode < 400 && String(res1.headers['content-type'] || '').includes('multipart')) {
        return resolve({ ok: true, upstream: res1, cleanup: () => res1.destroy() });
      }

      const hdr = buildDigestHeader(cam, path, res1.headers['www-authenticate'] || '');
      if (!hdr) {
        res1.resume();
        return resolve({ ok: false, status: res1.statusCode || 0, body: 'stream auth challenge not provided' });
      }

      const authReq = mod.request({ ...opts, headers: { Authorization: hdr } }, (res2) => {
        const contentType = String(res2.headers['content-type'] || '').toLowerCase();
        if (res2.statusCode < 400 && (contentType.includes('multipart') || contentType.includes('image'))) {
          return resolve({
            ok: true,
            upstream: res2,
            cleanup: () => {
              res2.destroy();
              authReq.destroy();
            },
          });
        }

        const chunks = [];
        res2.on('data', (chunk) => chunks.push(chunk));
        res2.on('end', () => resolve({
          ok: false,
          status: res2.statusCode || 0,
          body: Buffer.concat(chunks).toString('utf8').slice(0, 200),
        }));
      });

      authReq.setTimeout(timeoutMs, () => {
        authReq.destroy();
        resolve({ ok: false, status: 0, body: 'timeout' });
      });
      authReq.on('error', (err) => resolve({ ok: false, status: 0, body: err.message }));
      authReq.end();
      res1.resume();
    });

    unauth.setTimeout(timeoutMs, () => {
      unauth.destroy();
      resolve({ ok: false, status: 0, body: 'timeout' });
    });
    unauth.on('error', (err) => resolve({ ok: false, status: 0, body: err.message }));
    unauth.end();
  });
}

// ─── CRUD ──────────────────────────────────────────────────────────────────

exports.list = async (req, res) => {
  try {
    const cameras = await Camera.findAll({
      where: { deleted_at: null },
      attributes: { exclude: ['password'] },
    });
    res.json(cameras);
  } catch (err) { res.status(500).json({ message: err.message }); }
};

exports.get = async (req, res) => {
  try {
    const cam = await Camera.findByPk(req.params.id, { attributes: { exclude: ['password'] } });
    if (!cam) return res.status(404).json({ message: 'Not found' });
    res.json(cam);
  } catch (err) { res.status(500).json({ message: err.message }); }
};

exports.create = async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const ip = String(req.body.ip || '').trim();
    if (!name || !ip) {
      return res.status(400).json({ message: 'name and ip are required' });
    }

    const byName = await Camera.findOne({
      where: {
        deleted_at: null,
        [Op.and]: [where(fn('LOWER', col('name')), name.toLowerCase())],
      },
    });
    if (byName) {
      return res.status(409).json({ message: 'Camera name already exists' });
    }

    const byIp = await Camera.findOne({ where: { deleted_at: null, ip } });
    if (byIp) {
      return res.status(409).json({ message: 'Camera IP already exists' });
    }

    const cam = await Camera.create({ ...req.body, name, ip });
    const { password: _, ...safe } = cam.toJSON();
    logAudit(req, 'camera.create', 'camera', cam.id, { name: cam.name, ip: cam.ip });
    res.status(201).json(safe);
  } catch (err) { res.status(400).json({ message: err.message }); }
};

exports.update = async (req, res) => {
  try {
    const cam = await Camera.findByPk(req.params.id);
    if (!cam) return res.status(404).json({ message: 'Not found' });

    const nextName = String(req.body.name ?? cam.name).trim();
    const nextIp = String(req.body.ip ?? cam.ip).trim();
    if (!nextName || !nextIp) {
      return res.status(400).json({ message: 'name and ip are required' });
    }

    const byName = await Camera.findOne({
      where: {
        id: { [Op.ne]: cam.id },
        deleted_at: null,
        [Op.and]: [where(fn('LOWER', col('name')), nextName.toLowerCase())],
      },
    });
    if (byName) {
      return res.status(409).json({ message: 'Camera name already exists' });
    }

    const byIp = await Camera.findOne({
      where: {
        id: { [Op.ne]: cam.id },
        deleted_at: null,
        ip: nextIp,
      },
    });
    if (byIp) {
      return res.status(409).json({ message: 'Camera IP already exists' });
    }

    req.body.name = nextName;
    req.body.ip = nextIp;

    // Preserve existing password if field is blank
    if (!req.body.password) delete req.body.password;
    const changedFields = Object.keys(req.body).filter((k) => k !== 'password');
    await cam.update(req.body);
    if (changedFields.some((key) => ['ip', 'port', 'username', 'password', 'channel', 'active'].includes(key))) {
      stopCameraStream(cam.id);
      stopMpegWsStream(cam.id);
    }
    logAudit(req, 'camera.update', 'camera', cam.id, { fields: changedFields });
    const { password: _, ...safe } = cam.toJSON();
    res.json(safe);
  } catch (err) { res.status(400).json({ message: err.message }); }
};

exports.remove = async (req, res) => {
  try {
    const cam = await Camera.findByPk(req.params.id);
    if (!cam) return res.status(404).json({ message: 'Not found' });
    stopCameraStream(cam.id);
    stopMpegWsStream(cam.id);
    await cam.update({ active: 0, deleted_at: new Date() });
    logAudit(req, 'camera.delete', 'camera', cam.id, { name: cam.name });
    res.json({ message: 'Deleted' });
  } catch (err) { res.status(500).json({ message: err.message }); }
};

// ─── Test connection ───────────────────────────────────────────────────────

/** POST /api/cameras/:id/test */
exports.testConnection = async (req, res) => {
  try {
    const cam = await Camera.findByPk(req.params.id);   // full row incl. password
    if (!cam) return res.status(404).json({ message: 'Not found' });

    const result = await isapiRequest(cam, '/ISAPI/System/deviceInfo');
    if (!result.ok) {
      return res.status(502).json({
        connected: false,
        error: `HTTP ${result.status}: ${result.body.substring(0, 200)}`,
      });
    }

    const pick = (tag) =>
      (result.body.match(new RegExp(`<${tag}>([^<]+)<\\/${tag}>`)) || [])[1] || '';

    const info = {
      deviceName:      pick('deviceName'),
      model:           pick('model'),
      firmwareVersion: pick('firmwareVersion'),
      serialNumber:    pick('serialNumber'),
      macAddress:      pick('macAddress'),
    };

    // Try to fetch live still image from camera for UI preview.
    const channelNo = Number(cam.channel) || 1;
    const snapshotPaths = [
      `/ISAPI/Streaming/channels/${channelNo}01/picture`,
      `/ISAPI/Streaming/channels/${channelNo}/picture`,
    ];

    let snapshotDataUrl = null;
    for (const snapshotPath of snapshotPaths) {
      const snap = await isapiRequest(cam, snapshotPath, 6000, true);
      const contentType = String(snap.headers?.['content-type'] || '').toLowerCase();
      const isImage = contentType.includes('image') || (Buffer.isBuffer(snap.body) && snap.body.length > 128);
      if (snap.ok && isImage && Buffer.isBuffer(snap.body)) {
        const mime = contentType.includes('image/') ? contentType.split(';')[0] : 'image/jpeg';
        snapshotDataUrl = `data:${mime};base64,${snap.body.toString('base64')}`;
        break;
      }
    }

    await cam.update({ last_seen: new Date() });
    res.json({
      connected: true,
      info,
      snapshot: snapshotDataUrl,
      caption: {
        camera: cam.name,
        model: info.model,
        timestamp: new Date().toISOString(),
      },
    });
  } catch (err) { res.status(500).json({ message: err.message }); }
};

/** GET /api/cameras/:id/live?token=JWT  — MJPEG/full live proxy if camera supports httpPreview */
exports.liveStream = async (req, res) => {
  try {
    const cam = await Camera.findByPk(req.params.id);
    if (!cam) return res.status(404).json({ message: 'Not found' });

    const channelNo = Number(cam.channel) || 1;
    const streamPaths = [
      `/ISAPI/Streaming/channels/${channelNo}01/httpPreview`,
      `/ISAPI/Streaming/channels/${channelNo}02/httpPreview`,
      `/ISAPI/Streaming/channels/${channelNo}/httpPreview`,
    ];

    for (const streamPath of streamPaths) {
      const stream = await openDigestStream(cam, streamPath, 8000);
      if (!stream.ok) continue;

      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Connection', 'close');
      res.setHeader('Content-Type', stream.upstream.headers['content-type'] || 'multipart/x-mixed-replace');

      req.on('close', () => stream.cleanup && stream.cleanup());
      stream.upstream.pipe(res);
      return;
    }

    return res.status(502).json({ message: 'Live stream not available on this camera/channel' });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
};

/** GET /api/cameras/:id/browser-stream  - start RTSP transcoding and return HLS URLs */
exports.browserStream = async (req, res) => {
  try {
    const cam = await Camera.findByPk(req.params.id);
    if (!cam) return res.status(404).json({ message: 'Not found' });
    if (!cam.active) return res.status(400).json({ message: 'Camera is disabled' });

    const mode = String(req.query.mode || 'full').toLowerCase() === 'mini' ? 'mini' : 'full';
    const source = ['main', 'sub', 'auto'].includes(String(req.query.source || '').toLowerCase())
      ? String(req.query.source).toLowerCase()
      : 'auto';

    const stream = ensureMpegWsStream(cam, { mode, source });
    res.set('Cache-Control', 'no-store');
    return res.json({
      ok: true,
      mode: 'ws-mpeg1',
      streamMode: mode,
      source,
      selectedProfile: stream.selectedProfile,
      ffmpegProfile: stream.ffmpegProfile,
      wsPath: stream.wsPath,
      wsPort: stream.wsPort,
      rtspUrl: stream.rtspUrl,
    });
  } catch (err) {
    return res.status(502).json({ message: err.message });
  }
};

// ─── Internal endpoint for SDK Bridge (includes password) ─────────────────

/** GET /api/internal/cameras  — protected by BRIDGE_SECRET header */
exports.listInternal = async (req, res) => {
  try {
    const cameras = await Camera.findAll({ where: { active: true, deleted_at: null } });
    res.json(cameras);
  } catch (err) { res.status(500).json({ message: err.message }); }
};
