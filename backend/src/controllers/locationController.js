const { Location } = require('../models');

exports.list = async (req, res) => {
  try {
    const locations = await Location.findAll({ order: [['name', 'ASC']] });
    res.json(locations);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.create = async (req, res) => {
  try {
    const { name, address, active } = req.body;
    if (!name) return res.status(400).json({ message: 'name is required' });
    const loc = await Location.create({ name, address, active });
    res.status(201).json(loc);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.update = async (req, res) => {
  try {
    const loc = await Location.findByPk(req.params.id);
    if (!loc) return res.status(404).json({ message: 'Location not found' });
    const { name, address, active } = req.body;
    await loc.update({ name, address, active });
    res.json(loc);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.remove = async (req, res) => {
  try {
    const loc = await Location.findByPk(req.params.id);
    if (!loc) return res.status(404).json({ message: 'Location not found' });
    await loc.destroy();
    res.json({ message: 'Deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};
