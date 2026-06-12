/**
 * notificationService.js
 * Sends alert notifications to configured channels (webhook, browser push).
 * Settings are stored in app_settings under key 'notification_settings' as JSON.
 */
const axios = require('axios');
const { AppSetting } = require('../models');

let _cache = null;
let _cachedAt = 0;
const CACHE_TTL = 30_000; // 30s

async function getSettings() {
  if (_cache && Date.now() - _cachedAt < CACHE_TTL) return _cache;
  try {
    const row = await AppSetting.findByPk('notification_settings');
    _cache = row ? (typeof row.value === 'string' ? JSON.parse(row.value) : row.value) : {};
  } catch {
    _cache = {};
  }
  _cachedAt = Date.now();
  return _cache;
}

function invalidateCache() {
  _cache = null;
  _cachedAt = 0;
}

/**
 * Send alert to all configured channels.
 * @param {{ severity: string, event_type: string, message: string, detail: object }} alert
 */
async function notify(alert) {
  const settings = await getSettings();

  // ── Generic Webhook ───────────────────────────────────────────────────────
  if (settings.webhook_url) {
    try {
      await axios.post(
        settings.webhook_url,
        {
          type: 'ssc_alert',
          severity: alert.severity,
          event_type: alert.event_type,
          message: alert.message,
          detail: alert.detail || {},
          timestamp: new Date().toISOString(),
        },
        { timeout: 8000 }
      );
    } catch (err) {
      console.warn(`[Notify] Webhook failed: ${err.message}`);
    }
  }

  // ── LINE Messaging API (Bot) via webhook ──────────────────────────────────
  if (settings.line_webhook_url) {
    try {
      await axios.post(
        settings.line_webhook_url,
        {
          type: 'ssc_alert',
          message: `[SSC ${alert.severity?.toUpperCase()}] ${alert.message}`,
          severity: alert.severity,
          timestamp: new Date().toISOString(),
        },
        { timeout: 8000 }
      );
    } catch (err) {
      console.warn(`[Notify] LINE webhook failed: ${err.message}`);
    }
  }
}

module.exports = { notify, invalidateCache };
