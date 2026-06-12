const { PlateRegistry } = require('../models');
const { Op } = require('sequelize');

exports.list = async (req, res) => {
  try {
    const page  = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(200, parseInt(req.query.limit, 10) || 50);
    const offset = (page - 1) * limit;

    const where = {};
    if (req.query.status) where.status = req.query.status;
    if (req.query.q) {
      where.plate_number = { [Op.like]: `%${req.query.q}%` };
    }

    const { count, rows } = await PlateRegistry.findAndCountAll({
      where,
      order: [['plate_number', 'ASC']],
      limit,
      offset,
    });
    res.json({ total: count, page, limit, rows });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.create = async (req, res) => {
  try {
    const { plate_number, status, owner_name, notes, active } = req.body;
    if (!plate_number) return res.status(400).json({ message: 'plate_number is required' });

    const exists = await PlateRegistry.findOne({ where: { plate_number } });
    if (exists) return res.status(409).json({ message: 'Plate already registered' });

    const entry = await PlateRegistry.create({ plate_number: plate_number.toUpperCase(), status, owner_name, notes, active });
    res.status(201).json(entry);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.update = async (req, res) => {
  try {
    const entry = await PlateRegistry.findByPk(req.params.id);
    if (!entry) return res.status(404).json({ message: 'Plate not found' });
    const { status, owner_name, notes, active } = req.body;
    await entry.update({ status, owner_name, notes, active });
    res.json(entry);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.remove = async (req, res) => {
  try {
    const entry = await PlateRegistry.findByPk(req.params.id);
    if (!entry) return res.status(404).json({ message: 'Plate not found' });
    await entry.destroy();
    res.json({ message: 'Deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// Lookup a single plate (used internally and by LPR ingest)
exports.lookup = async (req, res) => {
  try {
    const entry = await PlateRegistry.findOne({
      where: { plate_number: req.params.plate.toUpperCase(), active: true },
    });
    if (!entry) return res.status(404).json({ message: 'Not registered' });
    res.json(entry);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};
