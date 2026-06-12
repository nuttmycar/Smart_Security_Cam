const bcrypt = require('bcryptjs');
const jwt    = require('jsonwebtoken');
const { Op, fn, col, where } = require('sequelize');
const { User } = require('../models');

exports.login = async (req, res) => {
  const { username, password } = req.body;
  const normalizedUsername = String(username || '').trim();
  if (!normalizedUsername || !password) {
    return res.status(400).json({ message: 'Username and password required' });
  }

  const user = await User.findOne({
    where: {
      active: 1,
      [Op.and]: [
        where(fn('LOWER', col('username')), normalizedUsername.toLowerCase()),
      ],
    },
  });
  if (!user || !(await bcrypt.compare(password, user.password))) {
    return res.status(401).json({ message: 'Invalid credentials' });
  }

  const token = jwt.sign(
    { id: user.id, username: user.username, role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRE || '8h' }
  );

  res.json({ token, user: { id: user.id, username: user.username, role: user.role, full_name: user.full_name } });
};

exports.me = (req, res) => res.json(req.user);
