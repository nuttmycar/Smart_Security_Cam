# 📋 Smart Security Cam - Deployment Checklist

## ✅ Phase 0: Regression Gate (Required Before Release)

- [ ] Run backend regression suite
  ```bash
  cd backend
  npm run test:regression:all
  ```
- [ ] Confirm all checks pass:
  - [ ] `PASS regressionFaceDeepLink`
  - [ ] `PASS regressionFaceSearch`
  - [ ] `PASS regressionDetectionSearch`
- [ ] If any regression fails: stop deployment and fix before continuing

## ✅ Phase 1: Infrastructure Readiness

### Backend & Services
- [ ] Docker installed and running
- [ ] All Docker containers building successfully
  ```bash
  docker compose build backend sdk-bridge frontend
  ```
- [ ] Services running and healthy
  ```bash
  docker compose up -d backend sdk-bridge frontend qdrant redis
  docker compose ps  # Verify all containers "Running" or "Healthy"
  ```
- [ ] Backend health check passing
  ```bash
  curl http://localhost:3000/api/health
  # Expected: {"status":"ok","timestamp":"..."}
  ```

### Database
- [ ] MySQL initialized with detection_events table
  ```bash
  docker exec ssc-db mysql -u sec_user -p -e "SELECT * FROM detection_events LIMIT 1;"
  ```
- [ ] Camera registered in cameras table
  ```bash
  docker exec ssc-db mysql -u sec_user -p -e "SELECT id, name, type, ip, port FROM cameras;"
  ```

---

## ✅ Phase 2: SDK Bridge Deployment

### Build & Start
- [ ] SDK Bridge built with detection_handler.py
  ```bash
  docker compose build sdk-bridge
  ```
- [ ] SDK Bridge container running (STUB mode = no Hikvision SDK required)
  ```bash
  docker ps --filter "name=sdk-bridge"
  # STATUS should be "Up X seconds"
  ```
- [ ] SDK Bridge initialized successfully
  ```bash
  docker logs ssc-sdk-bridge | grep -i "stub\|running"
  ```

### Test SDK Bridge
- [ ] Detection ingest endpoint accessible
  ```bash
  curl -X POST http://localhost:3000/api/detections/ingest \
    -H "X-Bridge-Secret: SSC_Bridge_S3cret_2026!" \
    -H "Content-Type: application/json" \
    -d '{"camera_id":1,"object_type":"human","confidence":85,"captured_at":"2026-04-29T12:00:00Z"}'
  ```
- [ ] Test payloads successfully ingested (3 types)
  ```bash
  # Check: human, animal, vehicle events created
  # Stats: total should increase
  ```

---

## ✅ Phase 3: Camera Configuration (DS-2CD1027G3-LIU)

### Network Setup
- [ ] Camera IP set and accessible
  ```bash
  ping <CAMERA_IP>
  curl -u admin:12345 http://<CAMERA_IP>/ISAPI/System/deviceInfo
  # Expected: 200 OK with device info XML
  ```
- [ ] DNS/hostname resolving (if applicable)
- [ ] Camera on same network or routable to SDK Bridge

### Camera Web UI Configuration

#### Face Detection
- [ ] Access camera Web UI: `http://<CAMERA_IP>:80`
- [ ] Login with credentials (default: admin/12345)
- [ ] Navigate: **Settings → Image → VCA → Face Detection**
  - [ ] ✓ Enable Face Detection (checkbox enabled)
  - [ ] Face Detection Level: **High** (3)
  - [ ] Face Size: **10-300 pixels** (default)
  - [ ] Detection Interval: **5 seconds**
  - [ ] Save changes

#### VCA (Vehicle/Human/Animal Detection)
- [ ] Navigate: **Settings → Image → VCA**
  - [ ] ✓ Enable VCA
  - [ ] ✓ Enable Intrusion Detection
  - [ ] ✓ Enable Line Crossing
  - [ ] Detection Mode: Select **Human**, **Animal**, **Vehicle**
  - [ ] Sensitivity: **0.6-0.8** (medium-high)
  - [ ] Save changes

#### Event Notification (ISAPI Callbacks)
- [ ] Navigate: **Settings → Event Notification → ISAPI/SDK**
  - [ ] Event Server Address: `<SDK_BRIDGE_IP>` (e.g., 192.168.1.10)
  - [ ] Event Server Port: **7681** (or configured port)
  - [ ] ✓ Enable Face Snap Upload
  - [ ] ✓ Enable VCA Event Upload
  - [ ] ✓ Enable Line Crossing Event
  - [ ] Retry: **Yes**
  - [ ] Save changes

#### Region of Interest (ROI) - Optional
- [ ] Navigate: **Settings → Image → ROI**
  - [ ] ✓ Enable ROI
  - [ ] Draw detection area in preview (optional - improves performance)
  - [ ] Exclude shadows/reflections (optional)
  - [ ] Save changes

#### Image Quality
- [ ] Navigate: **Settings → Image → Picture → Face Snap**
  - [ ] Picture Size: **2688×1920** (max resolution)
  - [ ] Quality: **Highest**
  - [ ] Brightness: **Auto**
  - [ ] Save changes

### Verify Camera Configuration
- [ ] Camera logs show ISAPI events
  - [ ] Navigate: **Settings → System → Log → Event**
  - [ ] Look for "Face Snap Upload" entries
  - [ ] Look for "VCA Event Upload" entries
  - [ ] Look for "SDK Server Connected" status

---

## ✅ Phase 4: Backend Database Setup

### Register Camera
- [ ] Camera inserted into cameras table
  ```sql
  INSERT INTO cameras (
    name, type, rtsp_url, model, 
    face_detection_enabled, active
  ) VALUES (
    'Front Gate - DS-2CD1027G3-LIU',
    'both',
    'rtsp://admin:12345@192.168.1.100:554/stream1',
    'DS-2CD1027G3-LIU',
    1, 1
  );
  ```
- [ ] Query cameras to confirm
  ```bash
  curl -u admin:12345 http://localhost:3000/api/cameras
  ```

### Configure Detection Settings
- [ ] Navigate to Settings page on frontend
- [ ] **Face Detection Settings**:
  - [ ] Dedup Window: **3** seconds (configurable)
  - [ ] Confidence Threshold: **0.5** (default)
  - [ ] Person Match Threshold: **0.5** (face embedding match)
- [ ] Save settings

---

## ✅ Phase 5: Integration Testing

### Manual Face Trigger
- [ ] Approach face to camera
- [ ] Check backend logs for detection event
  ```bash
  docker logs ssc-backend | grep -i "detection\|ingest"
  ```
- [ ] Verify event in detection_events table
  ```bash
  docker exec ssc-db mysql -u sec_user -p -e "SELECT id, object_type, display_label FROM detection_events ORDER BY created_at DESC LIMIT 5;"
  ```

### Frontend Verification
- [ ] Open frontend: `http://localhost:8888`
- [ ] Navigate to **Detections** page
  - [ ] See real-time detection events
  - [ ] Events update live via Socket.IO
  - [ ] Stats panel shows counts
  - [ ] Images display correctly

### Test All Detection Types

#### Human Detection
- [ ] Approach face to camera
- [ ] Event appears in Detections page with object_type: **human**
- [ ] If face known: display_label shows person name
- [ ] If face unknown: display_label shows **Human_N**

#### Animal Detection
- [ ] Place animal (pet/wildlife) in camera view
- [ ] Event appears with object_type: **animal**
- [ ] display_label shows **Animal_N**

#### Vehicle Detection  
- [ ] Drive/push vehicle into camera view
- [ ] Event appears with object_type: **vehicle**
- [ ] display_label shows **Vehicle_N**

---

## ✅ Phase 6: Real-Time Monitoring

### Dashboard
- [ ] Dashboard page loads without errors
- [ ] Stats cards display:
  - [ ] **Cameras Online**: Shows connected cameras
  - [ ] **LPR Events (24h)**: Shows license plate events
  - [ ] **Face Events (24h)**: Shows face detection events
  - [ ] **Detections (24h)**: Shows breakdown (humans/animals/vehicles)
  - [ ] **Identified (24h)**: Shows face identification count

### Detection Stream
- [ ] Open **Face History** page
- [ ] **Live View Panel**: Shows camera RTSP stream
  - [ ] 16:9 aspect ratio
  - [ ] Fullscreen toggle working
  - [ ] Capture button captures frame
- [ ] **Capture Preview Panel**: Displays captured images

### Real-Time Updates
- [ ] Trigger detection (approach face to camera)
- [ ] Frontend updates within **2-3 seconds** (Socket.IO broadcast)
- [ ] New detection appears at top of Detections page
- [ ] Stats update automatically

---

## ✅ Phase 7: Performance & Stability

### Load Testing
- [ ] Generate 10 rapid detection events
  ```bash
  # Run test payload script 10 times
  ```
- [ ] System handles without lag
- [ ] All events recorded in database
- [ ] Frontend responsive

### Long-Term Stability
- [ ] SDK Bridge continues polling backend every 30s
- [ ] No dropped events over 1 hour
- [ ] Container memory usage stable
  ```bash
  docker stats ssc-sdk-bridge ssc-backend --no-stream
  ```

### Error Handling
- [ ] Disconnect camera temporarily
  - [ ] SDK Bridge detects disconnect
  - [ ] Logs retry attempts
  - [ ] Reconnects when camera back online
- [ ] Backend API responds with 500 error
  - [ ] SDK Bridge queues retries
  - [ ] Events not lost

---

## ✅ Phase 8: Security Verification

### Authentication
- [ ] Login required for camera/detection access
  ```bash
  curl http://localhost:3000/api/cameras
  # Expected: 401 Unauthorized
  ```
- [ ] Valid token grants access
  ```bash
  curl -H "Authorization: Bearer <TOKEN>" http://localhost:3000/api/cameras
  # Expected: 200 OK with cameras list
  ```

### Bridge Secret
- [ ] `/api/detections/ingest` requires X-Bridge-Secret header
  ```bash
  curl -X POST http://localhost:3000/api/detections/ingest \
    -H "Content-Type: application/json" \
    -d '...'
  # Expected: 401 (missing header)
  ```
- [ ] Correct secret: `SSC_Bridge_S3cret_2026!`

### Data Validation
- [ ] Malformed JSON rejected
- [ ] Missing required fields rejected
- [ ] Invalid confidence values (> 100) handled gracefully

---

## 🔧 Troubleshooting Quick Reference

| Issue | Check |
|-------|-------|
| SDK Bridge not starting | `docker logs ssc-sdk-bridge` - look for Python errors |
| Camera not connecting | Verify camera IP accessible, check network routing |
| No face detection events | Camera settings → Face Detection enabled? ROI configured? |
| Events not appearing in frontend | WebSocket connection working? Redis running? |
| Low confidence detections | Improve lighting, increase Face Detection Level, adjust ROI |
| Database connection error | Verify MySQL running, credentials correct, network accessible |

---

## 📊 Quick Status Commands

```bash
# Check all services
docker compose ps

# View backend logs
docker logs ssc-backend --tail 50 -f

# View SDK Bridge logs  
docker logs ssc-sdk-bridge --tail 50 -f

# Check database
docker exec ssc-db mysql -u sec_user -p -e "SELECT COUNT(*) as events FROM detection_events;"

# Test API health
curl http://localhost:3000/api/health

# Check camera list
curl -u admin:12345 http://localhost:3000/api/cameras

# List recent detections
curl -u admin:12345 http://localhost:3000/api/detections?limit=10
```

---

## ✨ Post-Deployment Optimization

- [ ] Set up person database with known faces for auto-matching
- [ ] Configure region of interest (ROI) in camera for relevant areas only
- [ ] Adjust confidence thresholds based on lighting conditions
- [ ] Enable email/webhook notifications for important events
- [ ] Set up retention policy to clean old events (e.g., keep 30 days)

---

## 📝 Notes

**Date**: April 29, 2026  
**Camera Model**: DS-2CD1027G3-LIU  
**System Version**: 1.0.0 (Phase 3 - AI Face Matching + Generic Detection)  
**Estimated Setup Time**: 30-45 minutes

**Support Resources**:
- Hikvision Setup: [HIKVISION_SETUP.md](HIKVISION_SETUP.md)
- Testing Plan: [TESTING_PLAN.md](TESTING_PLAN.md)
- Architecture: README.md
