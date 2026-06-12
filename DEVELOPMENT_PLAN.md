# Smart Security Cam — Development Plan

> Last updated: 2026-05-03 · **Current Version: v2.0.0** (Phase 3 complete + Priority 1–7 all done)

---

## 🏷️ Version Stack

| Component     | Version  | Runtime / Base Image                              |
|---------------|----------|---------------------------------------------------|
| **Project**   | `v2.0.0` | —                                                 |
| **Backend**   | `v2.0.0` | Node.js · Express `4.19` · Sequelize `6.37`       |
| **Frontend**  | `v2.0.0` | React `18.3` · Vite `5.3` · Tailwind CSS `3.4` · Recharts `2.12` |
| **SDK Bridge**| `v1.1.0` | Python 3 · requests `2.31` · redis `5.0`          |
| **Database**  | —        | MySQL `8.0`                                       |
| **Cache**     | —        | Redis `7-alpine`                                  |
| **Vector DB** | —        | Qdrant `v1.11.3`                                  |
| **WebSocket** | —        | Socket.IO `4.7`                                   |

---

## ✅ Implemented Features (v1.0.0)

### 🔐 Authentication & Authorization
- [x] Login ด้วย Username / Password → JWT Token (8h expiry)
- [x] Role-based access: `super_admin`, `admin`, `operator`, `viewer`
- [x] Protected routes ทุก API ด้วย `authMiddleware`
- [x] `GET /api/auth/me` — ดู profile ตัวเอง
- [x] Rate limiting: auth 30 req/15min, API 600 req/min

### 📷 Camera Management
- [x] CRUD กล้อง (Create, Read, Update, Delete)
- [x] ประเภทกล้อง: `face`, `lpr`, `both`
- [x] Test connection พร้อม snapshot preview (Digest Auth)
- [x] Live stream — MJPEG proxy ผ่าน ISAPI
- [x] Live stream — MPEG-1 over WebSocket (JSMpeg player)
- [x] Live stream — HLS ผ่าน FFmpeg RTSP transcoding
- [x] รองรับ main/sub stream, fps, bitrate ปรับได้
- [x] Internal API สำหรับ SDK Bridge (`X-Bridge-Secret` header)
- [x] บันทึก `last_seen` อัปเดตอัตโนมัติ

### 🚗 LPR (License Plate Recognition)
- [x] รับ Event จาก SDK Bridge: `POST /api/lpr/ingest`
- [x] Deduplication — กรองซ้ำใน window 3 วินาที (configurable)
- [x] Confidence threshold กรองความแม่นยำขั้นต่ำ
- [x] บันทึก: plate, province, confidence, direction (entry/exit/unknown), ภาพป้าย
- [x] History ดูย้อนหลัง (paginated, filter by plate/camera/วันที่)
- [x] Real-time broadcast ผ่าน WebSocket → `lpr:new`
- [x] Stats 24 ชั่วโมง (`GET /api/lpr/stats`)

### 😊 Face Detection & Recognition
- [x] รับ Event จาก SDK Bridge: `POST /api/face/ingest`
- [x] Deduplication — กรองซ้ำในช่วงเวลา
- [x] บันทึก: confidence, ภาพใบหน้า, ภาพฉากหลัง, person_id (optional)
- [x] History ดูย้อนหลัง (paginated, filter by camera/person/วันที่/confidence)
- [x] Real-time broadcast ผ่าน WebSocket → `face:new`
- [x] Stats: total / identified / unidentified (`GET /api/face/stats`)

### 👤 Person Registry (Face Enrollment)
- [x] CRUD บุคคล (ชื่อ, employee_id, department, รูปถ่าย)
- [x] อัปโหลดรูปด้วย Base64
- [x] Auto-increment employee_id helper (`GET /api/face/persons/next-id`)
- [x] เชื่อมกับ `face_events` ผ่าน `person_id`
- [x] Filter/Search ชื่อ, department (paginated)

### 🔍 AI Face Search (Vector Similarity)
- [x] อัปโหลดรูปใบหน้า → แปลงเป็น Embedding Vector
- [x] ค้นหา Top-K ใน Qdrant (Cosine similarity)
- [x] Filter ได้: camera, วันที่, min score threshold (default 0.45)
- [x] Embedding worker queue (async, non-blocking)
- [x] Backfill ข้อมูลเก่าตอน startup (default 500 events)
- [x] Fallback: ถ้า embedding provider ไม่มี → ใช้ hash-based

### 📦 Image Management
- [x] บันทึกรูปเป็นไฟล์ .jpg บน disk (ไม่เก็บ BLOB ใน DB)
- [x] จัดโครงสร้างโฟลเดอร์ตามเดือน เช่น `uploads/face/2026-04/`
- [x] Serve ภาพผ่าน `/uploads/...` (static)
- [x] Retention Policy: ลบ event + ไฟล์เก่า > 30 วัน อัตโนมัติ (ทุก 24h)

### ⚙️ Settings
- [x] จัดการรายการ Department ผ่าน key-value store
- [x] Normalize & deduplicate departments
- [x] `GET /api/settings/departments`, `PUT /api/settings/departments`

### 🖥️ Frontend UI — 7 หน้า

| หน้า           | Route          | ฟีเจอร์หลัก                                              |
|----------------|----------------|----------------------------------------------------------|
| Login          | `/login`       | Form เข้าสู่ระบบ, JWT storage                            |
| Dashboard      | `/`            | สถิติ 4 ตัว, live feed LPR/Face, สถานะกล้อง online      |
| LPR History    | `/lpr`         | ตาราง paginated, search by plate, กรองวันที่              |
| Face History   | `/face`        | ตาราง paginated, filter camera/person/confidence         |
| AI Face Search | `/face-search` | อัปโหลดรูป, crop editor, ค้น similarity, Top-K results  |
| Cameras        | `/cameras`     | CRUD, test connection + snapshot, live stream player     |
| Settings       | `/settings`    | จัดการ departments (textarea + badge preview)            |

### 🐍 SDK Bridge (Python)
- [x] Stub mode — ทำงานได้โดยไม่มี SDK จริง
- [x] Auto-poll camera list จาก backend ทุก 30 วินาที
- [x] Detect config change → reconnect อัตโนมัติ
- [x] ctypes wrapper: HCNetSDK (Windows DLL / Linux SO)
- [x] LPR handler: parse `NET_VCA_PLATE_RESULT`
- [x] Face handler: parse `NET_VCA_FACESNAP_RESULT`
- [x] Publish events ผ่าน Redis channel `ssc:events`
- [x] Graceful shutdown (SIGINT/SIGTERM)

### 🗄️ Database Schema
- [x] `users` — บัญชีผู้ใช้ + roles
- [x] `cameras` — ข้อมูลกล้อง + credentials
- [x] `lpr_events` — ประวัติป้ายทะเบียน
- [x] `face_events` — ประวัติใบหน้า
- [x] `persons` — ทะเบียนบุคคล + face_feature_data
- [x] `app_settings` / `settings` — key-value config
- [x] `audit_logs` — โครงสร้างพร้อม (ยังไม่ใช้งาน)
- [x] Indexes บน `captured_at`, `plate_number`, `person_id`, `camera_id`
- [x] CASCADE delete: ลบกล้อง → ลบ events ที่เกี่ยวข้อง

---

## ✅ Completed Phases

### Phase 2 — Security & Stability (v1.1.0) ✅ **DONE**

| # | รายการ | ไฟล์ที่เกี่ยวข้อง | Status |
|---|--------|------------------|--------|
| 1 | **เพิ่ม Bridge Secret auth ให้ `/api/lpr/ingest` และ `/api/face/ingest`** | `lprRoutes.js`, `faceRoutes.js`, `bridgeMiddleware.js` | ✅ Done |
| 2 | **Startup validation** — ตรวจ required env vars ตอน boot | `server.js` | ✅ Done |
| 3 | **Audit log middleware** — บันทึก user action ทุก write | `AuditLog.js`, `audit.js`, controllers | ✅ Done |
| 4 | **Soft delete cameras** — เก็บประวัติแม้ลบกล้อง | `schema.sql`, `Camera.js`, `cameraController.js` | ✅ Done |

---

## 🗺️ Upcoming Development Phases

### Phase 3 — AI & Face Matching (v1.2.0) 🔄 **IN PROGRESS**

| # | รายการ | ไฟล์ที่เกี่ยวข้อง | Status |
|---|--------|------------------|--------|
| 1 | **Deploy InsightFace embedding service** (Docker container แยก) | `docker-compose.yml`, `embedding-service/` | ✅ Done — fixed `libgl1-mesa-glx`, `libglib2.0-0`, `opencv-python-headless==4.9.0.80` |
| 2 | **Auto person-matching** — face ingest → embed → ค้น Qdrant persons collection → update `person_id` | `faceController.js`, `personVectorStore.js` | ✅ Done |
| 3 | **Person vector index** — สร้าง Qdrant collection แยกสำหรับ persons | `personVectorStore.js` | ✅ Done |
| 4 | **Configurable score threshold per camera** — ปรับ threshold รายกล้อง | `Camera.js`, `cameraController.js` | ✅ Done |

### Phase 4 — SDK Integration (v1.3.0)

| # | รายการ | ไฟล์ที่เกี่ยวข้อง | Priority |
|---|--------|------------------|----------|
| 9  | **ติดตั้ง Hikvision SDK จริง** — วาง DLL/SO ใน `sdk-bridge/sdk/` | `main.py`, `sdk_wrapper.py` | 🔴 High |
| 10 | **Face handler: ดึงรูปใบหน้าจาก SDK callback buffer** (binary → base64) | `face_handler.py` | 🔴 High |
| 11 | **LPR handler: ดึงรูปป้ายทะเบียนจาก SDK callback** | `lpr_handler.py` | 🟡 Medium |
| 12 | **Raw payload logging** — บันทึก full SDK response สำหรับ debug | `face_handler.py`, `lpr_handler.py` | 🟢 Low |

### Phase 5 — Performance & UX (v1.4.0)

| # | รายการ | ไฟล์ที่เกี่ยวข้อง | Priority |
|---|--------|------------------|----------|
| 13 | **Embedding worker: parallel processing** — รับ concurrent jobs | `faceEmbeddingWorker.js` | 🟡 Medium |
| 14 | **Vector search pagination** — รองรับ offset/page | `faceVectorStore.js`, `faceController.js`, `FaceSearchPage.jsx` | 🟡 Medium |
| 15 | **Backfill limit เพิ่ม** — เพิ่ม default FACE_INDEX_BACKFILL_LIMIT | `.env`, `faceEmbeddingWorker.js` | 🟢 Low |
| 16 | **Stream port dynamic allocation** — ไม่ hardcode 10000-10200 | `wsStreamManager.js`, `docker-compose.yml` | 🟢 Low |
| 17 | **Dashboard: chart รายชั่วโมง** — Grafana หรือ recharts built-in | `Dashboard.jsx` | ✅ Done (v2.0) |

---

## ✅ v2.0.0 — Priority Features (Completed 2026-05-03)

### Priority 1 — Alert & Notification System
- Backend: `alert_rules` + `alert_logs` tables (auto-migration via `runMigrations.js`)
- Backend: `AlertRule.js`, `AlertLog.js` Sequelize models
- Backend: `notificationService.js` — Generic Webhook + LINE Bot Webhook
- Backend: `alertService.js` — `checkFaceAlert()` blacklist/watchlist + `checkLprAlert()` plate blacklist
- Backend: `alertController.js` — logs list/ack, rules CRUD + unacked count
- Backend: `alertRoutes.js` at `/api/alerts` + notification settings in `/api/settings/notifications`
- Frontend: `AlertsPage.jsx` — alert log table, severity filter, ack/ack-all
- Frontend: Sidebar alert badge (polls unack count every 30s)
- Frontend: Notification channel settings in `SettingsPage.jsx`

### Priority 2 — Watchlist / Blacklist
- DB: `persons.status` ENUM (normal/vip/staff/blacklist/watchlist) via migration
- DB: `plate_registry` table (plate, status: whitelist/blacklist/vip, owner_name)
- Backend: `PlateRegistry.js`, `plateController.js`, `plateRoutes.js` at `/api/plates`
- Backend: Alert triggers on blacklist face or plate detection
- Frontend: `PlateRegistryPage.jsx` — CRUD + status badges + search/filter
- Frontend: Person status badge in `FaceHistoryPage.jsx` (red=blacklist, orange=watchlist)
- Frontend: Plate registry badge in `LprHistoryPage.jsx`

### Priority 3 — Analytics Dashboard
- Backend: `analyticsController.js` — hourly bins (24h), by_type totals, top cameras, alert counts
- Backend: `analyticsRoutes.js` at `/api/analytics/summary`
- Frontend: `recharts ^2.12.7` added to `package.json`
- Frontend: `AnalyticsChart` AreaChart component in `Dashboard.jsx`

### Priority 4 — User Management UI
- Backend: `userController.js` — CRUD (admin/super_admin only, prevent self-delete)
- Backend: `userRoutes.js` at `/api/users`
- Frontend: `UsersPage.jsx` — list + create/edit/delete users + role color badges

### Priority 5 — Export CSV
- Frontend: `exportCSV()` client-side Blob export in `LprHistoryPage.jsx`
- Frontend: `exportFaceCSV()` client-side Blob export in `FaceHistoryPage.jsx`

### Priority 6 — Mobile PWA
- `frontend/public/manifest.json` — name, icons placeholder, theme_color, display:standalone
- `frontend/index.html` — manifest link + apple-mobile-web-app meta tags + theme-color

### Priority 7 — Multi-site / Locations
- DB: `locations` table + `cameras.location_id` FK column via migration
- Backend: `Location.js`, `locationController.js`, `locationRoutes.js` at `/api/locations`
- Backend: `Camera ↔ Location` association in `models/index.js`
- Frontend: `LocationsPage.jsx` — CRUD locations

### New Sidebar Navigation Items
- Alerts (with unack badge)
- Plate Registry
- Locations
- Users

---

## 🔑 Environment Variables Reference

```bash
# Database
DB_HOST=db
DB_PORT=3306
DB_NAME=smart_security_cam
DB_USER=ssc_user
DB_PASS=your_password
DB_ROOT_PASSWORD=your_root_password

# Auth
JWT_SECRET=your_jwt_secret
JWT_EXPIRE=8h

# Ports
API_PORT=3000
APP_PORT=8888

# Redis
REDIS_HOST=redis
REDIS_PORT=6379

# SDK Bridge
BACKEND_URL=http://backend:3000
BRIDGE_SECRET=your_bridge_secret
POLL_INTERVAL=30
HIKVISION_SDK_PATH=/app/sdk

# Face AI
FACE_EMBEDDING_PROVIDER_URL=http://insightface:5000/embed
FACE_EMBEDDING_PROVIDER_KEY=
FACE_EMBEDDING_MODEL=face-v1
FACE_VECTOR_SIZE=256
FACE_SEARCH_SCORE_THRESHOLD=0.45
FACE_INDEX_BACKFILL_LIMIT=500

# Retention & Dedup
RETENTION_DAYS=30
RETENTION_INTERVAL_HOURS=24
HIK_DEDUP_SECONDS=3
HIK_CONFIDENCE_MIN=80
```

---

## 📁 Project Structure

```
Smart_Security_Cam/
├── docker-compose.yml
├── schema.sql
├── .env                        (not in git)
├── DEVELOPMENT_PLAN.md         (this file)
│
├── backend/
│   ├── src/
│   │   ├── app.js
│   │   ├── server.js
│   │   ├── config/db.js
│   │   ├── controllers/        authController, cameraController,
│   │   │                       faceController, lprController, settingsController
│   │   ├── middleware/         authMiddleware, bridgeMiddleware
│   │   ├── models/             User, Camera, FaceEvent, LprEvent, Person, AppSetting
│   │   ├── routes/             auth, camera, face, lpr, settings, internal
│   │   ├── services/           faceEmbeddingService, faceEmbeddingWorker,
│   │   │                       faceVectorStore, redisService, retentionJob, socketService
│   │   └── utils/              deduplication, imageStorage, streamManager, wsStreamManager
│   └── Dockerfile
│
├── frontend/
│   ├── src/
│   │   ├── App.jsx
│   │   ├── components/         Dashboard, FaceFeed, LprFeed, Sidebar
│   │   ├── hooks/              useSocket
│   │   ├── pages/              LoginPage, DashboardPage, CamerasPage,
│   │   │                       FaceHistoryPage, FaceSearchPage, LprHistoryPage, SettingsPage
│   │   └── utils/              api.js
│   └── Dockerfile
│
└── sdk-bridge/
    ├── main.py
    ├── requirements.txt
    ├── hikvision/              __init__, face_handler, lpr_handler, sdk_wrapper
    └── sdk/                    (วาง Hikvision SDK DLL/SO ที่นี่)
```

---

## 🚧 LPR Real-Camera Development Notes (2026-05-08)

### 1) Define MVP scope first
- Start with 1 real camera and 1 lane only.
- Decide plate format target explicitly (Thai only or Thai + English mixed).
- Store one event per vehicle pass (dedup window 5-10s recommended).
- Persist plate crop image, timestamp, confidence, camera_id, and lane/direction.

### 2) Camera setup baseline (critical for OCR)
- Keep horizontal angle under 30 degrees and vertical angle under 15 degrees.
- Use fast shutter (around 1/500 or faster for moving vehicles).
- Minimize motion blur and lock focus at expected plate distance.
- Night scene should have sufficient plate illumination and WDR tuning.

### 3) Processing pipeline order
- RTSP ingest from camera.
- Vehicle/plate detection.
- OCR on plate ROI only.
- Text normalization and confusion fixes (for example O/0, B/8 by rule set).
- Dedup and event persistence.
- Notification/alert dispatch after persistence.

### 4) KPI targets for go-live decision
- Plate-level accuracy.
- Character-level accuracy.
- False positive rate.
- P95 end-to-end event latency.
- Separate metrics for day/night/rain/backlight.

### 5) Field test matrix
- Stationary vehicle, slow speed, high speed.
- Day and night conditions.
- Reflective/dirty/tilted plates.
- Multi-lane simultaneous traffic.

### 6) Safe rollout strategy
- Start in shadow mode (record and observe only).
- Human-verified review period (1-2 weeks).
- Tune thresholds from real logs (raw frame + plate crop + OCR text).
- Enable auto-actions only after KPI pass.

### หมายเหตุภาษาไทย (Thai Note)

#### 1) กำหนดขอบเขต MVP ให้ชัดก่อน
- เริ่มจากกล้องจริง 1 ตัว และ 1 เลนก่อน
- กำหนดรูปแบบป้ายที่รองรับให้ชัด (ไทยอย่างเดียว หรือ ไทย+อังกฤษ)
- 1 คันรถควรได้ 1 event ต่อการผ่าน 1 ครั้ง (แนะนำ dedup window 5-10 วินาที)
- เก็บข้อมูลอย่างน้อย: ภาพครอปป้าย, เวลา, confidence, camera_id และ lane/direction

#### 2) ตั้งค่ากล้องให้เหมาะกับ OCR
- มุมกล้องแนวนอนไม่ควรเกิน 30 องศา และแนวตั้งไม่ควรเกิน 15 องศา
- ใช้ชัตเตอร์เร็ว (ประมาณ 1/500 หรือเร็วกว่าเมื่อรถวิ่งเร็ว)
- ลด motion blur และล็อกโฟกัสที่ระยะผ่านรถ
- กลางคืนต้องมีแสงป้ายเพียงพอ และปรับ WDR ให้เหมาะกับหน้างาน

#### 3) ลำดับ pipeline ที่แนะนำ
- รับสตรีม RTSP จากกล้อง
- ตรวจจับรถ/ป้ายทะเบียน
- ทำ OCR เฉพาะกรอบป้าย (ROI)
- Normalize ข้อความและแก้ตัวอักษรที่สับสน เช่น O/0, B/8
- ทำ dedup และบันทึก event
- ค่อยส่งแจ้งเตือน/alert หลังบันทึกสำเร็จ

#### 4) KPI ก่อนตัดสินใจ go-live
- Plate-level accuracy (ถูกทั้งป้าย)
- Character-level accuracy (ถูกเป็นรายตัวอักษร)
- False positive rate (อ่านผิดเป็นป้ายที่ไม่มีจริง)
- P95 end-to-end latency ต่อ event
- แยกผลตามสภาพแวดล้อม: กลางวัน/กลางคืน/ฝน/ย้อนแสง

#### 5) ชุดทดสอบภาคสนาม
- รถจอดนิ่ง, รถวิ่งช้า, รถวิ่งเร็ว
- กลางวันและกลางคืน
- ป้ายสะท้อนแสง, ป้ายสกปรก, ป้ายเอียง
- หลายเลนพร้อมกัน

#### 6) กลยุทธ์เปิดใช้งานอย่างปลอดภัย
- เริ่มแบบ shadow mode (บันทึกและสังเกตผลก่อน)
- ให้คนตรวจทานผล 1-2 สัปดาห์แรก
- ปรับ threshold จาก log จริง (ภาพเต็ม + crop ป้าย + OCR text)
- เปิด auto-action เมื่อ KPI ผ่านตามเกณฑ์

### MVP Phase-1 Camera Readiness (from current DB)

ข้อมูลอ้างอิงจากตาราง `cameras` ณ วันที่ 2026-05-08

| Camera ID | Name | Type | Active | Last Seen | MVP Readiness | Note |
|---|---|---|---|---|---|---|
| 1 | C01_Test_CAM | both | 1 | 2026-05-07 19:03:59 | ✅ Candidate | กล้องเดียวที่ active และมี last_seen พร้อมเริ่ม shadow mode |
| 2 | C01_Test_1 | both | 0 | NULL | ❌ Not Ready | ยังไม่ active |
| 3 | C01_Test_1 | both | 0 | NULL | ❌ Not Ready | ยังไม่ active และชื่อซ้ำ ควร cleanup |
| 4 | TMP_CAM_ADD_TEST | both | 0 | NULL | ❌ Not Ready | test camera ยังไม่ active |
| 5 | TMP_CAM_FINAL_TEST | both | 0 | NULL | ❌ Not Ready | test camera ยังไม่ active |
| 6 | UNI_CAM_A | both | 0 | NULL | ❌ Not Ready | ยังไม่ active |

#### ข้อสรุปเริ่มงานทันที
- ใช้กล้อง ID 1 (`C01_Test_CAM`) เป็นกล้องนำร่อง MVP เฟสแรกได้
- เปิดโหมด shadow mode และเก็บผล 3-7 วันก่อนเปิด auto-action
- ก่อน go-live ให้ยืนยันหน้างานเพิ่ม: มุมกล้อง, ความคมป้ายตอนรถวิ่ง, และคุณภาพกลางคืน

### 1) Shadow Mode Checklist (7 วัน)

#### Day 1: Baseline และความพร้อมระบบ
- [ ] ยืนยันสถานะกล้องนำร่อง online และมี last_seen อัปเดต
- [ ] ตรวจว่า ingest เข้าได้ต่อเนื่องอย่างน้อย 2 ชั่วโมง
- [ ] บันทึกค่าตั้งต้น: confidence threshold, dedup window, FPS
- [ ] เก็บตัวอย่างเหตุการณ์อย่างน้อย 50 event (กลางวัน)

#### Day 2: คุณภาพภาพและตำแหน่งกล้อง
- [ ] ตรวจความคมป้ายช่วงรถวิ่งช้า/รถวิ่งเร็ว
- [ ] ตรวจมุมกล้องเทียบเกณฑ์ (แนวนอน < 30 องศา, แนวตั้ง < 15 องศา)
- [ ] ตรวจป้ายที่สะท้อนแสงและป้ายสกปรก
- [ ] จดปัญหาหลักพร้อมภาพตัวอย่าง

#### Day 3: ตรวจ OCR และ normalization
- [ ] ตรวจความถูกต้องข้อความป้ายแบบทั้งป้ายและรายตัวอักษร
- [ ] บันทึกคู่ตัวอักษรที่สับสน (เช่น O/0, B/8) ที่พบจริง
- [ ] ปรับกติกา normalization รอบแรก
- [ ] เก็บผลก่อน/หลังปรับเทียบอย่างน้อย 100 event

#### Day 4: Dedup และ false positive
- [ ] ตรวจ event ซ้ำจากรถคันเดียวกันในช่วงเวลาใกล้กัน
- [ ] ปรับ dedup window เพื่อลด event ซ้ำ โดยไม่ทำให้พลาดรถจริง
- [ ] ตรวจ false positive ที่ไม่ใช่ป้ายทะเบียน
- [ ] บันทึกเหตุการณ์ผิดพลาดสำคัญอย่างน้อย 20 เคส

#### Day 5: ทดสอบกลางคืน
- [ ] เก็บผลในช่วงแสงน้อยอย่างน้อย 100 event
- [ ] ประเมินผลกระทบจากแสงหน้ารถและย้อนแสง
- [ ] ปรับ WDR/แสงเสริม และยืนยันผลหลังปรับ
- [ ] แยก KPI กลางคืนออกจากกลางวัน

#### Day 6: Stress และความเสถียร
- [ ] ทดสอบช่วงรถหนาแน่น/หลายเลน (ถ้ามี)
- [ ] วัด latency ตั้งแต่ ingest ถึงบันทึกเสร็จ
- [ ] ตรวจการใช้ทรัพยากร backend และ queue ค้าง
- [ ] ตรวจว่าระบบไม่หลุดและไม่เกิด data gap

#### Day 7: สรุปผลและตัดสินใจ
- [ ] สรุป KPI ทั้งสัปดาห์เทียบเกณฑ์ go-live
- [ ] สรุปรายการปัญหาที่ยังต้องแก้ก่อนเปิด auto-action
- [ ] ตัดสินใจสถานะ: ผ่าน / ผ่านแบบมีเงื่อนไข / ไม่ผ่าน
- [ ] ลงนามยืนยันการตัดสินใจโดยทีมที่เกี่ยวข้อง

### 2) KPI Go-Live Gate (ผ่าน/ไม่ผ่าน)

| Metric | เกณฑ์ผ่านขั้นต่ำ (แนะนำ MVP) | วิธีวัด | สถานะ |
|---|---|---|---|
| Plate-level accuracy | >= 90% (กลางวัน), >= 80% (กลางคืน) | เทียบกับการตรวจทานมนุษย์แบบสุ่ม | Pass/Fail |
| Character-level accuracy | >= 95% (กลางวัน), >= 90% (กลางคืน) | นับตัวอักษรถูกทั้งหมดต่อจำนวนตัวอักษร | Pass/Fail |
| False positive rate | <= 3% | จำนวนอ่านผิด / จำนวน event ทั้งหมด | Pass/Fail |
| Duplicate event rate | <= 5% | จำนวน event ซ้ำต่อรถคันเดียวกัน | Pass/Fail |
| P95 latency | <= 2.0 วินาที | เวลา ingest -> persist สำเร็จ | Pass/Fail |
| System stability | ไม่มี ingest outage ต่อเนื่องเกิน 5 นาที | ดู log ระบบและ health checks | Pass/Fail |

#### กติกาตัดสินผลรวม
- Go-Live ผ่าน: ทุก metric ต้องผ่านขั้นต่ำ
- Go-Live ผ่านแบบมีเงื่อนไข: ผ่านอย่างน้อย 5/6 metric และไม่มีข้อที่เป็นความเสี่ยงด้านความปลอดภัย
- Go-Live ไม่ผ่าน: ไม่ผ่านมากกว่า 1 metric หรือเกิด outage สำคัญซ้ำ
