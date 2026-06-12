const { sequelize, Camera, AlertLog } = require('../models');
const { Op } = require('sequelize');

exports.summary = async (req, res) => {
  try {
    const hours = Math.min(168, Math.max(1, parseInt(req.query.hours, 10) || 24));
    const since = new Date(Date.now() - hours * 3600 * 1000);

    // ── Hourly bins for face + lpr + detection ──────────────────────────────
    const [faceRows, lprRows, detRows] = await Promise.all([
      sequelize.query(
        `SELECT FLOOR(UNIX_TIMESTAMP(captured_at) / 3600) * 3600 AS slot, COUNT(*) AS cnt
           FROM face_events WHERE captured_at >= :since GROUP BY slot`,
        { replacements: { since }, type: sequelize.QueryTypes.SELECT }
      ),
      sequelize.query(
        `SELECT FLOOR(UNIX_TIMESTAMP(captured_at) / 3600) * 3600 AS slot, COUNT(*) AS cnt
           FROM lpr_events WHERE captured_at >= :since GROUP BY slot`,
        { replacements: { since }, type: sequelize.QueryTypes.SELECT }
      ),
      sequelize.query(
        `SELECT FLOOR(UNIX_TIMESTAMP(captured_at) / 3600) * 3600 AS slot, COUNT(*) AS cnt
           FROM detection_events WHERE captured_at >= :since GROUP BY slot`,
        { replacements: { since }, type: sequelize.QueryTypes.SELECT }
      ),
    ]);

    // Build hourly map keyed by slot (unix seconds)
    const map = {};
    const nowSlot = Math.floor(Date.now() / 3600000) * 3600;
    for (let i = hours - 1; i >= 0; i--) {
      const slot = nowSlot - i * 3600;
      map[slot] = { slot, ts: new Date(slot * 1000).toISOString(), face: 0, lpr: 0, detection: 0 };
    }
    faceRows.forEach(r => { if (map[r.slot]) map[r.slot].face = Number(r.cnt); });
    lprRows.forEach(r => { if (map[r.slot]) map[r.slot].lpr = Number(r.cnt); });
    detRows.forEach(r => { if (map[r.slot]) map[r.slot].detection = Number(r.cnt); });

    const hourly = Object.values(map);

    // ── Totals ──────────────────────────────────────────────────────────────
    const byType = {
      face:      faceRows.reduce((s, r) => s + Number(r.cnt), 0),
      lpr:       lprRows.reduce((s, r) => s + Number(r.cnt), 0),
      detection: detRows.reduce((s, r) => s + Number(r.cnt), 0),
    };

    // ── Top cameras ─────────────────────────────────────────────────────────
    const topRows = await sequelize.query(
      `SELECT camera_id, SUM(cnt) AS total FROM (
         SELECT camera_id, COUNT(*) cnt FROM face_events WHERE captured_at >= :since GROUP BY camera_id
         UNION ALL
         SELECT camera_id, COUNT(*) cnt FROM lpr_events WHERE captured_at >= :since GROUP BY camera_id
         UNION ALL
         SELECT camera_id, COUNT(*) cnt FROM detection_events WHERE captured_at >= :since GROUP BY camera_id
       ) u GROUP BY camera_id ORDER BY total DESC LIMIT 6`,
      { replacements: { since }, type: sequelize.QueryTypes.SELECT }
    );
    const camIds = topRows.map(r => r.camera_id);
    const cams   = camIds.length
      ? await Camera.findAll({ where: { id: camIds }, attributes: ['id', 'name'] })
      : [];
    const camMap = Object.fromEntries(cams.map(c => [c.id, c.name]));
    const byCamera = topRows.map(r => ({
      camera_id: r.camera_id,
      name:  camMap[r.camera_id] || `Camera ${r.camera_id}`,
      count: Number(r.total),
    }));

    // ── Alerts today ────────────────────────────────────────────────────────
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const [alertsToday, unackCount] = await Promise.all([
      AlertLog.count({ where: { created_at: { [Op.gte]: today } } }),
      AlertLog.count({ where: { acknowledged: false } }),
    ]);

    res.json({ hourly, by_type: byType, by_camera: byCamera, alerts_today: alertsToday, unack_alerts: unackCount });
  } catch (err) {
    console.error('[Analytics]', err.message);
    res.status(500).json({ message: err.message });
  }
};
