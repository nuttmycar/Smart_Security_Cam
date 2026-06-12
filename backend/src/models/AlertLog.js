const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

const AlertLog = sequelize.define('AlertLog', {
  id:              { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
  rule_id:         { type: DataTypes.INTEGER.UNSIGNED },
  event_type:      { type: DataTypes.STRING(30), allowNull: false },
  event_id:        { type: DataTypes.BIGINT.UNSIGNED },
  severity:        { type: DataTypes.ENUM('info', 'warning', 'critical'), defaultValue: 'warning' },
  message:         { type: DataTypes.TEXT, allowNull: false },
  detail:          { type: DataTypes.JSON },
  notified:        { type: DataTypes.BOOLEAN, defaultValue: false },
  acknowledged:    { type: DataTypes.BOOLEAN, defaultValue: false },
  acknowledged_by: { type: DataTypes.INTEGER.UNSIGNED },
  acknowledged_at: { type: DataTypes.DATE },
}, { tableName: 'alert_logs', timestamps: true, createdAt: 'created_at', updatedAt: false });

module.exports = AlertLog;
