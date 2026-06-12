const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

const Location = sequelize.define('Location', {
  id:      { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
  name:    { type: DataTypes.STRING(120), allowNull: false },
  address: { type: DataTypes.STRING(500) },
  active:  { type: DataTypes.BOOLEAN, defaultValue: true },
}, { tableName: 'locations', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' });

module.exports = Location;
