const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

const LprEvent = sequelize.define('LprEvent', {
  id:           { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
  camera_id:    { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
  plate_number: { type: DataTypes.STRING(20), allowNull: false },
  province:     { type: DataTypes.STRING(60) },
  confidence:   { type: DataTypes.TINYINT.UNSIGNED, defaultValue: 0 },
  direction:    { type: DataTypes.ENUM('entry', 'exit', 'unknown'), defaultValue: 'unknown' },
  image_plate:  { type: DataTypes.STRING(255) },
  image_scene:  { type: DataTypes.STRING(255) },
  raw_payload:  { type: DataTypes.JSON },
  search_caption: { type: DataTypes.STRING(500) },
  search_tags:   { type: DataTypes.JSON },
  search_indexed_at: { type: DataTypes.DATE(3) },
  captured_at:  { type: DataTypes.DATE(3), allowNull: false },
}, { tableName: 'lpr_events', timestamps: true, updatedAt: false });

module.exports = LprEvent;
