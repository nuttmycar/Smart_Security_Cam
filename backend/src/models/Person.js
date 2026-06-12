const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

/**
 * Registered persons for Face Recognition.
 * face_feature_data: optional — store feature vector from SDK (JSON/base64 blob).
 */
const Person = sequelize.define('Person', {
  id:               { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
  name:             { type: DataTypes.STRING(120), allowNull: false },
  employee_id:      { type: DataTypes.STRING(60) },
  department:       { type: DataTypes.STRING(120) },
  photo_path:       { type: DataTypes.STRING(255) },
  face_feature_data:{ type: DataTypes.TEXT('medium') },  // base64 or JSON from SDK
  active:           { type: DataTypes.BOOLEAN, defaultValue: true },
  notes:            { type: DataTypes.STRING(500) },
  status:           { type: DataTypes.ENUM('normal', 'vip', 'staff', 'blacklist', 'watchlist'), defaultValue: 'normal' },
}, {
  tableName: 'persons',
  timestamps: false,
});

module.exports = Person;
