const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

const AuditLog = sequelize.define('AuditLog', {
  id:          { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
  user_id:     { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
  username:    { type: DataTypes.STRING(60), allowNull: true },
  action:      { type: DataTypes.STRING(80), allowNull: false },
  entity_type: { type: DataTypes.STRING(60), allowNull: true },
  entity_id:   { type: DataTypes.STRING(60), allowNull: true },
  detail:      { type: DataTypes.JSON, allowNull: true },
  ip_address:  { type: DataTypes.STRING(45), allowNull: true },
}, {
  tableName: 'audit_logs',
  timestamps: true,
  updatedAt: false,
  createdAt: 'created_at',
});

module.exports = AuditLog;
