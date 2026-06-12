const AuditLog = require('../models/AuditLog');

/**
 * Write an audit log entry.
 * Safe to call without await — errors are swallowed to avoid breaking request flow.
 *
 * @param {object} req        - Express request (for user/IP extraction)
 * @param {string} action     - e.g. 'camera.create', 'person.delete'
 * @param {string} entityType - e.g. 'camera', 'person', 'user'
 * @param {string|number} entityId
 * @param {object} [detail]   - extra JSON data to record
 */
function logAudit(req, action, entityType, entityId, detail = null) {
  const user = req?.user;
  const ip   = req?.ip || req?.connection?.remoteAddress || null;

  AuditLog.create({
    user_id:     user?.id    || null,
    username:    user?.username || null,
    action,
    entity_type: entityType  || null,
    entity_id:   entityId != null ? String(entityId) : null,
    detail:      detail      || null,
    ip_address:  ip,
  }).catch((err) => {
    console.warn('[Audit] Write failed:', err.message);
  });
}

module.exports = { logAudit };
