const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

const AppSetting = sequelize.define('AppSetting', {
  key: {
    type: DataTypes.STRING(80),
    primaryKey: true,
    allowNull: false,
    field: 'setting_key',
  },
  value: {
    type: DataTypes.TEXT,
    allowNull: true,
    field: 'setting_value',
  },
}, {
  tableName: 'settings',
  timestamps: false,
});

module.exports = AppSetting;
