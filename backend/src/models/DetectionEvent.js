const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

const DetectionEvent = sequelize.define('DetectionEvent', {
  id:            { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
  camera_id:     { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
  person_id:     { type: DataTypes.INTEGER.UNSIGNED },
  object_type:   { type: DataTypes.ENUM('human', 'animal', 'vehicle'), allowNull: false },
  object_subtype:{ type: DataTypes.STRING(60) },
  display_label: { type: DataTypes.STRING(120), allowNull: false },
  confidence:    { type: DataTypes.TINYINT.UNSIGNED, defaultValue: 0 },
  track_id:      { type: DataTypes.STRING(80) },
  image_crop:    { type: DataTypes.STRING(255) },
  image_scene:   { type: DataTypes.STRING(255) },
  raw_payload:   { type: DataTypes.JSON },
  search_caption: { type: DataTypes.STRING(500) },
  search_tags:   { type: DataTypes.JSON },
  search_indexed_at: { type: DataTypes.DATE(3) },
  captured_at:   { type: DataTypes.DATE(3), allowNull: false },
}, { tableName: 'detection_events', timestamps: true, updatedAt: false });

module.exports = DetectionEvent;