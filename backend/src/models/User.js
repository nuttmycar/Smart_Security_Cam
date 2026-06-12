const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

const User = sequelize.define('User', {
  id:        { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
  username:  { type: DataTypes.STRING(60), allowNull: false, unique: true },
  password:  { type: DataTypes.STRING(255), allowNull: false },
  role:      { type: DataTypes.ENUM('super_admin', 'admin', 'operator', 'viewer'), defaultValue: 'viewer' },
  full_name: { type: DataTypes.STRING(120) },
  active:    { type: DataTypes.TINYINT(1), defaultValue: 1 },
}, { tableName: 'users', timestamps: true });

module.exports = User;
