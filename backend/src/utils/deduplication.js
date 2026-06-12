/**
 * In-memory deduplication to suppress repeated events within HIK_DEDUP_SECONDS.
 * Key: `${type}:${cameraId}:${subject}`  Value: expiry timestamp
 *
 * The default TTL is read from HIK_DEDUP_SECONDS env var on startup.
 * Callers can override per-call by passing ttlMs to mark().
 */
let defaultDedupMs = (parseInt(process.env.HIK_DEDUP_SECONDS, 10) || 5) * 1000;
const cache = new Map();

const key = (type, cameraId, subject) => `${type}:${cameraId}:${subject}`;

/** Update the module-level default (called when settings change). */
exports.setDedupSeconds = (seconds) => {
  const n = parseInt(seconds, 10);
  if (!isNaN(n) && n >= 0) defaultDedupMs = n * 1000;
};

exports.isDuplicate = (type, cameraId, subject) => {
  const k = key(type, cameraId, subject);
  const expiry = cache.get(k);
  return expiry && expiry > Date.now();
};

/**
 * @param {string} type
 * @param {string|number} cameraId
 * @param {string} subject
 * @param {number} [ttlMs]  optional override; uses module default if omitted
 */
exports.mark = (type, cameraId, subject, ttlMs) => {
  const ms = (ttlMs !== undefined) ? ttlMs : defaultDedupMs;
  const k = key(type, cameraId, subject);
  cache.set(k, Date.now() + ms);
  // Clean stale entries periodically
  if (cache.size > 5000) {
    const now = Date.now();
    for (const [k2, exp] of cache.entries()) if (exp <= now) cache.delete(k2);
  }
};
