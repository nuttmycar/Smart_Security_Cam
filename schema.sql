CREATE DATABASE IF NOT EXISTS smart_security CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE smart_security;

-- Users (admin/operators)
CREATE TABLE IF NOT EXISTS users (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  username    VARCHAR(60)  NOT NULL UNIQUE,
  password    VARCHAR(255) NOT NULL,
  role        ENUM('super_admin','admin','operator','viewer') NOT NULL DEFAULT 'viewer',
  full_name   VARCHAR(120),
  active      TINYINT(1) NOT NULL DEFAULT 1,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- Cameras
CREATE TABLE IF NOT EXISTS cameras (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name        VARCHAR(120) NOT NULL,
  ip          VARCHAR(45)  NOT NULL,
  port        SMALLINT UNSIGNED NOT NULL DEFAULT 80,
  username    VARCHAR(60)  NOT NULL,
  password    VARCHAR(255) NOT NULL,
  channel     TINYINT UNSIGNED NOT NULL DEFAULT 1,
  type        ENUM('lpr','face','both') NOT NULL DEFAULT 'both',
  location    VARCHAR(200),
  active      TINYINT(1)   NOT NULL DEFAULT 1,
  last_seen   DATETIME,
  deleted_at  DATETIME     NULL DEFAULT NULL,
  person_match_threshold FLOAT NOT NULL DEFAULT 0.5 COMMENT 'Min similarity score for auto person-matching (0.0-1.0)',
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- LPR Events
CREATE TABLE IF NOT EXISTS lpr_events (
  id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  camera_id       INT UNSIGNED NOT NULL,
  plate_number    VARCHAR(20)  NOT NULL,
  province        VARCHAR(60),
  confidence      TINYINT UNSIGNED NOT NULL DEFAULT 0,
  direction       ENUM('entry','exit','unknown') NOT NULL DEFAULT 'unknown',
  image_plate     VARCHAR(255),   -- path to cropped plate image
  image_scene     VARCHAR(255),   -- path to full scene image
  raw_payload     JSON,
  captured_at     DATETIME(3) NOT NULL,
  created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_plate     (plate_number),
  INDEX idx_cam_time  (camera_id, captured_at),
  INDEX idx_captured  (captured_at),
  FOREIGN KEY (camera_id) REFERENCES cameras(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Face Events
CREATE TABLE IF NOT EXISTS face_events (
  id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  camera_id       INT UNSIGNED NOT NULL,
  person_id       INT UNSIGNED,              -- nullable; link to person if recognized
  confidence      TINYINT UNSIGNED NOT NULL DEFAULT 0,
  image_face      VARCHAR(255),   -- path to face snap image
  image_scene     VARCHAR(255),   -- path to full scene image
  raw_payload     JSON,
  captured_at     DATETIME(3) NOT NULL,
  created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_cam_time  (camera_id, captured_at),
  INDEX idx_captured  (captured_at),
  FOREIGN KEY (camera_id) REFERENCES cameras(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Known Persons (Face Recognition Registry)
CREATE TABLE IF NOT EXISTS persons (
  id                  INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name                VARCHAR(120) NOT NULL,
  employee_id         VARCHAR(60),
  department          VARCHAR(120),
  photo_path          VARCHAR(255),
  face_feature_data   MEDIUMTEXT,
  notes               VARCHAR(500),
    status              ENUM('normal','vip','staff','blacklist','watchlist') NOT NULL DEFAULT 'normal',
  active              TINYINT(1)   NOT NULL DEFAULT 1,
  createdAt           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_name      (name),
  INDEX idx_active    (active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- App Settings
CREATE TABLE IF NOT EXISTS app_settings (
  `key`       VARCHAR(80) PRIMARY KEY,
  `value`     JSON NOT NULL,
  createdAt   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Audit Log
CREATE TABLE IF NOT EXISTS audit_logs (
  id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id     INT UNSIGNED,
  action      VARCHAR(80)  NOT NULL,
  entity_type VARCHAR(60),
  entity_id   VARCHAR(60),
  detail      JSON,
  ip_address  VARCHAR(45),
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_created (created_at)
) ENGINE=InnoDB;

-- Settings (key/value)
CREATE TABLE IF NOT EXISTS settings (
  setting_key   VARCHAR(80)  NOT NULL PRIMARY KEY,
  setting_value TEXT,
  updated_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- ─────────────────────────────────────────────────────────────────────────────
-- v2: Locations (Priority 7 – Multi-site support)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS locations (
  id          INT UNSIGNED   AUTO_INCREMENT PRIMARY KEY,
  name        VARCHAR(120)   NOT NULL,
  address     VARCHAR(500),
  active      TINYINT(1)     NOT NULL DEFAULT 1,
  created_at  DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ─────────────────────────────────────────────────────────────────────────────
-- v2: Plate Registry (Priority 2 – Watchlist/Blacklist)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS plate_registry (
  id           INT UNSIGNED   AUTO_INCREMENT PRIMARY KEY,
  plate_number VARCHAR(20)    NOT NULL,
  status       ENUM('whitelist','blacklist','vip') NOT NULL DEFAULT 'whitelist',
  owner_name   VARCHAR(120),
  notes        VARCHAR(500),
  active       TINYINT(1)     NOT NULL DEFAULT 1,
  created_at   DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_plate (plate_number)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ─────────────────────────────────────────────────────────────────────────────
-- v2: Alert Rules & Logs (Priority 1 – Alerts)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS alert_rules (
  id             INT UNSIGNED   AUTO_INCREMENT PRIMARY KEY,
  name           VARCHAR(120)   NOT NULL,
  event_type     ENUM('face','lpr','detection','system') NOT NULL DEFAULT 'face',
  condition_type ENUM('blacklist_detected','watchlist_detected','plate_blacklist',
                      'confidence_above','camera_offline') NOT NULL,
  condition_value JSON,
  channels        JSON,
  active          TINYINT(1)   NOT NULL DEFAULT 1,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS alert_logs (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Default admin (password: Admin@1234 — CHANGE IMMEDIATELY)
INSERT IGNORE INTO users (username, password, role, full_name)
VALUES ('admin', '$2a$12$mC/8nSvctPhRaTM3nkkkGetEeEc40u5.hWkqR.nXibh1xTQalzMNy', 'super_admin', 'System Administrator');
