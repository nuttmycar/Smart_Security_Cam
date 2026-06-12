/**
 * alertService.js
 * Evaluates events against alert rules and creates alert logs.
 * Also broadcasts new alerts over Socket.IO for real-time browser notifications.
 */
const { AlertLog, Person, PlateRegistry } = require('../models');
const notificationService = require('./notificationService');

/**
 * Create an alert log entry, send notifications, and broadcast to clients.
 */
async function createAlert({ event_type, event_id, severity, message, detail }) {
  let alert;
  try {
    alert = await AlertLog.create({
      event_type,
      event_id: event_id || null,
      severity,
      message,
      detail: detail || null,
    });

    // Non-blocking notification
    notificationService.notify({ severity, event_type, message, detail }).catch(() => {});

    // Broadcast to all Socket.IO clients
    try {
      const socketSvc = require('./socketService');
      socketSvc.broadcastEvent('alert:new', alert.toJSON());
    } catch { /* socket not yet initialised */ }
  } catch (err) {
    console.warn('[AlertService] createAlert error:', err.message);
  }
  return alert;
}

/**
 * Called after a FaceEvent is ingested. Checks if the matched person is on watchlist/blacklist.
 */
async function checkFaceAlert(faceEvent) {
  if (!faceEvent.person_id) return;
  try {
    const person = await Person.findByPk(faceEvent.person_id, { attributes: ['id', 'name', 'status'] });
    if (!person) return;

    if (person.status === 'blacklist') {
      await createAlert({
        event_type: 'face',
        event_id: faceEvent.id,
        severity: 'critical',
        message: `Blacklisted person detected: ${person.name}`,
        detail: { person_id: person.id, name: person.name, camera_id: faceEvent.camera_id },
      });
    } else if (person.status === 'watchlist') {
      await createAlert({
        event_type: 'face',
        event_id: faceEvent.id,
        severity: 'warning',
        message: `Watchlist person detected: ${person.name}`,
        detail: { person_id: person.id, name: person.name, camera_id: faceEvent.camera_id },
      });
    }
  } catch (err) {
    console.warn('[AlertService] checkFaceAlert error:', err.message);
  }
}

/**
 * Called after an LprEvent is ingested. Checks if the plate is in the blacklist registry.
 */
async function checkLprAlert(lprEvent) {
  try {
    const registry = await PlateRegistry.findOne({
      where: { plate_number: lprEvent.plate_number, active: true },
      attributes: ['id', 'plate_number', 'status', 'owner_name'],
    });
    if (!registry) return;

    if (registry.status === 'blacklist') {
      await createAlert({
        event_type: 'lpr',
        event_id: lprEvent.id,
        severity: 'critical',
        message: `Blacklisted plate detected: ${lprEvent.plate_number}`,
        detail: {
          plate: lprEvent.plate_number,
          owner: registry.owner_name,
          camera_id: lprEvent.camera_id,
        },
      });
    } else if (registry.status === 'vip') {
      await createAlert({
        event_type: 'lpr',
        event_id: lprEvent.id,
        severity: 'info',
        message: `VIP vehicle detected: ${lprEvent.plate_number}`,
        detail: {
          plate: lprEvent.plate_number,
          owner: registry.owner_name,
          camera_id: lprEvent.camera_id,
        },
      });
    }
  } catch (err) {
    console.warn('[AlertService] checkLprAlert error:', err.message);
  }
}

module.exports = { createAlert, checkFaceAlert, checkLprAlert };
