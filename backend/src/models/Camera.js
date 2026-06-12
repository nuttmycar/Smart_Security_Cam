const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

const Camera = sequelize.define('Camera', {
  id:         { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
  name:       { type: DataTypes.STRING(120), allowNull: false },
  ip:         { type: DataTypes.STRING(45), allowNull: false },
  port:       { type: DataTypes.SMALLINT.UNSIGNED, defaultValue: 80 },
  username:   { type: DataTypes.STRING(60), allowNull: false },
  password:   { type: DataTypes.STRING(255), allowNull: false },
  channel:    { type: DataTypes.TINYINT.UNSIGNED, defaultValue: 1 },
  type:       { type: DataTypes.ENUM('lpr', 'face', 'both'), defaultValue: 'both' },
  location:   { type: DataTypes.STRING(200) },
  active:     { type: DataTypes.TINYINT(1), defaultValue: 1 },
  last_seen:  { type: DataTypes.DATE },
  deleted_at: { type: DataTypes.DATE, allowNull: true, defaultValue: null },
  person_match_threshold: { type: DataTypes.FLOAT, defaultValue: 0.5, comment: 'Min similarity score for auto person-matching (0.0-1.0)' },
}, { tableName: 'cameras', timestamps: true });

module.exports = Camera;
