const { AlertLog, AlertRule } = require('../models');
const { Op } = require('sequelize');

// ── Alert Logs ────────────────────────────────────────────────────────────────
exports.listLogs = async (req, res) => {
  try {
    const page  = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(200, parseInt(req.query.limit, 10) || 50);
    const offset = (page - 1) * limit;

    const where = {};
    if (req.query.severity) where.severity = req.query.severity;
    if (req.query.acknowledged === 'false') where.acknowledged = false;
    if (req.query.acknowledged === 'true')  where.acknowledged = true;

    const { count, rows } = await AlertLog.findAndCountAll({
      where,
      order: [['created_at', 'DESC']],
      limit,
      offset,
    });

    res.json({ total: count, page, limit, rows });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.acknowledge = async (req, res) => {
  try {
    const log = await AlertLog.findByPk(req.params.id);
    if (!log) return res.status(404).json({ message: 'Alert log not found' });

    await log.update({
      acknowledged:    true,
      acknowledged_by: req.user.id,
      acknowledged_at: new Date(),
    });
    res.json(log);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.acknowledgeAll = async (req, res) => {
  try {
    await AlertLog.update(
      { acknowledged: true, acknowledged_by: req.user.id, acknowledged_at: new Date() },
      { where: { acknowledged: false } }
    );
    res.json({ message: 'All alerts acknowledged' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ── Alert Rules ───────────────────────────────────────────────────────────────
exports.listRules = async (req, res) => {
  try {
    const rules = await AlertRule.findAll({ order: [['created_at', 'DESC']] });
    res.json(rules);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.createRule = async (req, res) => {
  try {
    const { name, event_type, condition_type, condition_value, channels, active } = req.body;
    if (!name || !condition_type) {
      return res.status(400).json({ message: 'name and condition_type are required' });
    }
    const rule = await AlertRule.create({ name, event_type, condition_type, condition_value, channels, active });
    res.status(201).json(rule);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.updateRule = async (req, res) => {
  try {
    const rule = await AlertRule.findByPk(req.params.id);
    if (!rule) return res.status(404).json({ message: 'Rule not found' });
    const { name, event_type, condition_type, condition_value, channels, active } = req.body;
    await rule.update({ name, event_type, condition_type, condition_value, channels, active });
    res.json(rule);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.deleteRule = async (req, res) => {
  try {
    const rule = await AlertRule.findByPk(req.params.id);
    if (!rule) return res.status(404).json({ message: 'Rule not found' });
    await rule.destroy();
    res.json({ message: 'Deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.unacknowledgedCount = async (req, res) => {
  try {
    const count = await AlertLog.count({ where: { acknowledged: false } });
    res.json({ count });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};
