/**
 * runMigrations.js
 * Safe idempotent schema migrations for v2 features.
 * Avoids MySQL-version-specific ALTER TABLE syntax by checking information_schema first.
 */
const { sequelize } = require('../models');

async function tableHasColumn(tableName, columnName) {
  const sql = `
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = DATABASE()
      AND table_name = :tableName
      AND column_name = :columnName
    LIMIT 1
  `;
  const [rows] = await sequelize.query(sql, { replacements: { tableName, columnName } });
  return Array.isArray(rows) && rows.length > 0;
}

const migrations = [
  // ── Priority 7: Locations ─────────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS locations (
    id          INT UNSIGNED   AUTO_INCREMENT PRIMARY KEY,
    name        VARCHAR(120)   NOT NULL,
    address     VARCHAR(500),
    active      TINYINT(1)     NOT NULL DEFAULT 1,
    created_at  DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at  DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // ── Priority 2: Plate Registry ────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS plate_registry (
    id           INT UNSIGNED   AUTO_INCREMENT PRIMARY KEY,
    plate_number VARCHAR(20)    NOT NULL,
    status       ENUM('whitelist','blacklist','vip') NOT NULL DEFAULT 'whitelist',
    owner_name   VARCHAR(120),
    notes        VARCHAR(500),
    active       TINYINT(1)     NOT NULL DEFAULT 1,
    created_at   DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at   DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_plate (plate_number)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // ── Priority 1: Alert Rules ───────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS alert_rules (
    id             INT UNSIGNED   AUTO_INCREMENT PRIMARY KEY,
    name           VARCHAR(120)   NOT NULL,
    event_type     ENUM('face','lpr','detection','system') NOT NULL DEFAULT 'face',
    condition_type ENUM('blacklist_detected','watchlist_detected','plate_blacklist',
                        'confidence_above','camera_offline') NOT NULL,
    condition_value JSON,
    channels        JSON COMMENT 'Array of: webhook, email, browser',
    active          TINYINT(1)   NOT NULL DEFAULT 1,
    created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS alert_logs (
    id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    rule_id         INT UNSIGNED,
    event_type      VARCHAR(30)   NOT NULL,
    event_id        BIGINT UNSIGNED,
    severity        ENUM('info','warning','critical') NOT NULL DEFAULT 'warning',
    message         TEXT          NOT NULL,
    detail          JSON,
    notified        TINYINT(1)    NOT NULL DEFAULT 0,
    acknowledged    TINYINT(1)    NOT NULL DEFAULT 0,
    acknowledged_by INT UNSIGNED,
    acknowledged_at DATETIME,
    created_at      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_created_at (created_at),
    INDEX idx_acknowledged (acknowledged)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];

async function runMigrations() {
  let applied = 0;
  let skipped = 0;

  // MySQL < 8.0.29 does not support ADD COLUMN IF NOT EXISTS.
  // Check first, then ALTER to stay idempotent across versions.
  if (!(await tableHasColumn('persons', 'status'))) {
    try {
      await sequelize.query(`
        ALTER TABLE persons
        ADD COLUMN status ENUM('normal','vip','staff','blacklist','watchlist') NOT NULL DEFAULT 'normal'
        AFTER notes
      `);
      applied++;
    } catch (err) {
      console.warn(`[Migration] Warning: ${(err.message || '').substring(0, 120)}`);
      skipped++;
    }
  } else {
    skipped++;
  }

  if (!(await tableHasColumn('cameras', 'location_id'))) {
    try {
      await sequelize.query('ALTER TABLE cameras ADD COLUMN location_id INT UNSIGNED NULL');
      applied++;
    } catch (err) {
      console.warn(`[Migration] Warning: ${(err.message || '').substring(0, 120)}`);
      skipped++;
    }
  } else {
    skipped++;
  }

  for (const sql of migrations) {
    try {
      await sequelize.query(sql);
      applied++;
    } catch (err) {
      const msg = err.message || '';
      // Swallow expected "already exists" conditions
      if (
        msg.includes('Duplicate column') ||
        msg.includes('already exists') ||
        msg.includes("Column 'status' already exists")
      ) {
        skipped++;
      } else {
        console.warn(`[Migration] Warning: ${msg.substring(0, 120)}`);
        skipped++;
      }
    }
  }
  console.log(`[Migration] v2 done — ${applied} applied, ${skipped} skipped`);
}

module.exports = runMigrations;
