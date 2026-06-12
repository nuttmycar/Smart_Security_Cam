const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

const AlertRule = sequelize.define('AlertRule', {
  id:             { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
  name:           { type: DataTypes.STRING(120), allowNull: false },
  event_type:     { type: DataTypes.ENUM('face', 'lpr', 'detection', 'system'), defaultValue: 'face' },
  condition_type: {
    type: DataTypes.ENUM(
      'blacklist_detected',
      'watchlist_detected',
      'plate_blacklist',
      'confidence_above',
      'camera_offline'
    ),
    allowNull: false,
  },
  condition_value: { type: DataTypes.JSON },
  channels:        { type: DataTypes.JSON, comment: 'Array of: webhook, browser' },
  active:          { type: DataTypes.BOOLEAN, defaultValue: true },
}, { tableName: 'alert_rules', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' });

module.exports = AlertRule;
