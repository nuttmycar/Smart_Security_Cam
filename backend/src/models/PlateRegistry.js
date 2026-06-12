const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

const PlateRegistry = sequelize.define('PlateRegistry', {
  id:           { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
  plate_number: { type: DataTypes.STRING(20), allowNull: false, unique: true },
  status:       { type: DataTypes.ENUM('whitelist', 'blacklist', 'vip'), defaultValue: 'whitelist' },
  owner_name:   { type: DataTypes.STRING(120) },
  notes:        { type: DataTypes.STRING(500) },
  active:       { type: DataTypes.BOOLEAN, defaultValue: true },
}, { tableName: 'plate_registry', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' });

module.exports = PlateRegistry;
