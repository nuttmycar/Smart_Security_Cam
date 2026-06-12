/**
 * imageStorage.js
 * Save face/scene images from base64 or Buffer to disk.
 * Returns the public URL path (relative to /ssc_image/).
 */
const fs   = require('fs');
const path = require('path');

const UPLOAD_ROOT = path.join(__dirname, '..', '..', 'ssc_image');

/** Ensure upload subdirectory exists */
function ensureDir(subdir) {
  const dir = path.join(UPLOAD_ROOT, subdir);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Save a base64-encoded image string to disk.
 * @param {string} base64  - raw base64 (no data URI prefix required)
 * @param {string} subdir  - folder under /ssc_image/  e.g. 'face/2026-04'
 * @param {string} name    - filename without extension
 * @returns {string|null}  - public path like '/ssc_image/face/2026-04/abc123.jpg', or null on error
 */
exports.saveBase64 = (base64, subdir, name) => {
  try {
    if (!base64) return null;
    // Strip data URI prefix if present
    const data = base64.replace(/^data:image\/\w+;base64,/, '');
    const buf  = Buffer.from(data, 'base64');
    const dir  = ensureDir(subdir);
    const filename = `${name}.jpg`;
    fs.writeFileSync(path.join(dir, filename), buf);
    return `/ssc_image/${subdir}/${filename}`;
  } catch (err) {
    console.error('[imageStorage] saveBase64 error:', err.message);
    return null;
  }
};

/**
 * Save a Buffer directly to disk.
 */
exports.saveBuffer = (buffer, subdir, name) => {
  try {
    if (!buffer) return null;
    const dir  = ensureDir(subdir);
    const filename = `${name}.jpg`;
    fs.writeFileSync(path.join(dir, filename), buffer);
    return `/ssc_image/${subdir}/${filename}`;
  } catch (err) {
    console.error('[imageStorage] saveBuffer error:', err.message);
    return null;
  }
};

/**
 * Delete an image file by its public path.
 */
exports.deleteFile = (publicPath) => {
  try {
    if (!publicPath) return;
    const abs = path.join(UPLOAD_ROOT, '..', publicPath);
    if (fs.existsSync(abs)) fs.unlinkSync(abs);
  } catch (err) {
    console.error('[imageStorage] deleteFile error:', err.message);
  }
};
