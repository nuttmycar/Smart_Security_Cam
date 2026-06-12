const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

const FaceEvent = sequelize.define('FaceEvent', {
  id:          { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
  camera_id:   { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
  person_id:   { type: DataTypes.INTEGER.UNSIGNED },
  confidence:  { type: DataTypes.TINYINT.UNSIGNED, defaultValue: 0 },
  image_face:  { type: DataTypes.STRING(255) },
  image_scene: { type: DataTypes.STRING(255) },
  raw_payload: { type: DataTypes.JSON },
  captured_at: { type: DataTypes.DATE(3), allowNull: false },
}, { tableName: 'face_events', timestamps: true, updatedAt: false });

module.exports = FaceEvent;
