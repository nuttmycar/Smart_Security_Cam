const sequelize      = require('../config/db');
const Camera         = require('./Camera');
const LprEvent       = require('./LprEvent');
const FaceEvent      = require('./FaceEvent');
const DetectionEvent = require('./DetectionEvent');
const Person         = require('./Person');
const AppSetting     = require('./AppSetting');
const User           = require('./User');
const AuditLog       = require('./AuditLog');
const Location       = require('./Location');
const PlateRegistry  = require('./PlateRegistry');
const AlertRule      = require('./AlertRule');
const AlertLog       = require('./AlertLog');

Camera.hasMany(LprEvent,  { foreignKey: 'camera_id', as: 'lprEvents' });
Camera.hasMany(FaceEvent, { foreignKey: 'camera_id', as: 'faceEvents' });
Camera.hasMany(DetectionEvent, { foreignKey: 'camera_id', as: 'detectionEvents' });
LprEvent.belongsTo(Camera,  { foreignKey: 'camera_id', as: 'camera' });
FaceEvent.belongsTo(Camera, { foreignKey: 'camera_id', as: 'camera' });
DetectionEvent.belongsTo(Camera, { foreignKey: 'camera_id', as: 'camera' });
FaceEvent.belongsTo(Person, { foreignKey: 'person_id', as: 'person' });
DetectionEvent.belongsTo(Person, { foreignKey: 'person_id', as: 'person' });
Person.hasMany(FaceEvent,   { foreignKey: 'person_id', as: 'faceEvents' });
Person.hasMany(DetectionEvent, { foreignKey: 'person_id', as: 'detectionEvents' });
Camera.belongsTo(Location, { foreignKey: 'location_id', as: 'locationObj' });
Location.hasMany(Camera,   { foreignKey: 'location_id', as: 'cameras' });
AlertLog.belongsTo(AlertRule, { foreignKey: 'rule_id', as: 'rule' });
AlertRule.hasMany(AlertLog,   { foreignKey: 'rule_id', as: 'logs' });

module.exports = {
  sequelize, Camera, LprEvent, FaceEvent, DetectionEvent,
  Person, AppSetting, User, AuditLog,
  Location, PlateRegistry, AlertRule, AlertLog,
};
