const bcrypt = require('bcryptjs');
const { User } = require('../models');

// Only super_admin / admin may manage users
const MANAGE_ROLES = ['super_admin', 'admin'];

function canManage(req) {
  return MANAGE_ROLES.includes(req.user?.role);
}

exports.list = async (req, res) => {
  try {
    if (!canManage(req)) return res.status(403).json({ message: 'Forbidden' });
    const users = await User.findAll({
      attributes: ['id', 'username', 'full_name', 'role', 'active', 'created_at'],
      order: [['username', 'ASC']],
    });
    res.json(users);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.create = async (req, res) => {
  try {
    if (!canManage(req)) return res.status(403).json({ message: 'Forbidden' });
    const { username, password, full_name, role, active } = req.body;
    if (!username || !password) return res.status(400).json({ message: 'username and password are required' });

    const exists = await User.findOne({ where: { username } });
    if (exists) return res.status(409).json({ message: 'Username already exists' });

    const hash = await bcrypt.hash(password, 12);
    const user = await User.create({
      username,
      password: hash,
      full_name: full_name || null,
      role: role || 'viewer',
      active: active !== false,
    });
    res.status(201).json({
      id: user.id, username: user.username, full_name: user.full_name,
      role: user.role, active: user.active,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.update = async (req, res) => {
  try {
    if (!canManage(req)) return res.status(403).json({ message: 'Forbidden' });
    const user = await User.findByPk(req.params.id);
    if (!user) return res.status(404).json({ message: 'User not found' });

    const { full_name, role, active, password } = req.body;
    const updates = {};
    if (full_name !== undefined) updates.full_name = full_name;
    if (role      !== undefined) updates.role      = role;
    if (active    !== undefined) updates.active    = active;
    if (password) updates.password = await bcrypt.hash(password, 12);

    await user.update(updates);
    res.json({
      id: user.id, username: user.username, full_name: user.full_name,
      role: user.role, active: user.active,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.remove = async (req, res) => {
  try {
    if (!canManage(req)) return res.status(403).json({ message: 'Forbidden' });
    // Prevent self-delete
    if (Number(req.params.id) === req.user.id) {
      return res.status(400).json({ message: 'Cannot delete your own account' });
    }
    const user = await User.findByPk(req.params.id);
    if (!user) return res.status(404).json({ message: 'User not found' });
    await user.destroy();
    res.json({ message: 'Deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};
