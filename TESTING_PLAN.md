# Smart Security Cam — Testing Plan v1.2.0

> Updated: 2026-04-28 | Testing Strategy for Phase 3 (AI & Detection)

---

## 📋 Testing Overview

ระบบแบ่งออกเป็น 5 เลเยอร์การทดสอบ:

```
1. Unit Tests        → ตัวฟังก์ชั่นเดี่ยว ๆ
2. Integration Tests → หลาย components ทำงานร่วมกัน
3. End-to-End Tests  → User workflows สมบูรณ์
4. Performance Tests → Load, stress, latency
5. Manual Tests      → Edge cases, UI/UX
```

---

## 🧪 1. Unit Tests (Backend)

### 1.1 Authentication & Authorization

```bash
# ทดสอบ: Token generation, verification, expiry
Test Case: Auth_001_ValidLogin
├─ POST /api/auth/login { username: 'admin', password: 'Admin@1234' }
├─ Expected: { token: '...', expiresIn: 28800 }
└─ Status: 200 ✓

Test Case: Auth_002_InvalidPassword
├─ POST /api/auth/login { username: 'admin', password: 'wrong' }
├─ Expected: { message: 'Invalid credentials' }
└─ Status: 401 ✓

Test Case: Auth_003_ExpiredToken
├─ Use token from (>8h ago)
├─ GET /api/cameras with expired Authorization header
├─ Expected: { message: 'Token expired' }
└─ Status: 401 ✓

Test Case: Auth_004_MissingToken
├─ GET /api/cameras (no Authorization header)
├─ Expected: { message: 'Token required' }
└─ Status: 401 ✓

Test Case: Auth_005_InvalidRole
├─ Login as 'viewer' role
├─ Try: DELETE /api/cameras/:id
├─ Expected: { message: 'Insufficient permissions' }
└─ Status: 403 ✓
```

### 1.2 Camera Management

```bash
Test Case: Camera_001_CreateCamera
├─ POST /api/cameras
├─ Body: { name: 'Entrance', ip: '192.168.1.100', port: 80, ... }
├─ Expected: { id: 1, name: 'Entrance', ... }
└─ Status: 201 ✓

Test Case: Camera_002_DuplicateIP
├─ POST /api/cameras (same IP as existing)
├─ Expected: { message: 'IP already exists' }
└─ Status: 409 ✓

Test Case: Camera_003_InvalidType
├─ POST /api/cameras with type: 'invalid'
├─ Expected: { message: 'Invalid type' }
└─ Status: 400 ✓

Test Case: Camera_004_ListPagination
├─ GET /api/cameras?page=2&limit=10
├─ Expected: { total: 25, data: [...], page: 2, limit: 10 }
└─ Status: 200 ✓

Test Case: Camera_005_SoftDeleteCamera
├─ DELETE /api/cameras/:id
├─ Verify: deleted_at NOT NULL in DB (soft delete)
├─ GET /api/cameras (should NOT show deleted)
└─ Status: 200 ✓
```

### 1.3 Face Event Processing

```bash
Test Case: Face_001_IngestWithImage
├─ POST /api/face/ingest
├─ Body: { camera_id: 1, confidence: 95, 
│         image_face: 'data:image/jpeg;base64,...',
│         image_scene: 'data:image/jpeg;base64,...' }
├─ Expected: { id: 1, camera_id: 1, image_face: '/ssc_image/face/2026-04/...' }
└─ Status: 201 ✓

Test Case: Face_002_Deduplication
├─ Send 3 identical face events within 5 seconds
├─ Expected: Only 1st recorded (2nd/3rd skipped)
├─ DB Check: face_events count = 1
└─ Status: 200 ✓ (all 3 return 200, but only 1 saved)

Test Case: Face_003_BelowConfidenceThreshold
├─ POST /api/face/ingest with confidence: 5 (< 20)
├─ Expected: Ignored, returns 200 with "Below threshold"
├─ DB Check: No record created
└─ Status: 200 ✓

Test Case: Face_004_AutoPersonMatch
├─ Register person with face embedding
├─ POST /api/face/ingest with similar face image
├─ Expected: person_id automatically matched
├─ Check: event.person_id = matched person's id
└─ Status: 201 ✓

Test Case: Face_005_PersonNotFound
├─ POST /api/face/ingest (no similar person)
├─ Expected: person_id = NULL, event still recorded
└─ Status: 201 ✓
```

### 1.4 Detection Event Processing

```bash
Test Case: Detection_001_HumanIngest
├─ POST /api/detections/ingest
├─ Body: { camera_id: 1, object_type: 'human', confidence: 90 }
├─ Expected: { id: 1, object_type: 'human', display_label: 'Human_1' }
└─ Status: 201 ✓

Test Case: Detection_002_ObjectTypeNormalization
├─ POST /api/detections/ingest { object_type: 'PERSON' }
├─ Expected: Normalized to 'human'
├─ POST /api/detections/ingest { object_type: 'Car' }
├─ Expected: Normalized to 'vehicle'
└─ Status: 201 ✓

Test Case: Detection_003_FallbackLabels
├─ Ingest 3 humans without matches
├─ Expected Labels: 'Human_1', 'Human_2', 'Human_3'
└─ Status: 201 ✓

Test Case: Detection_004_AutoPersonMatch
├─ Known person in vector store
├─ Ingest detection with similar face
├─ Expected: display_label = person's name, person_id set
└─ Status: 201 ✓

Test Case: Detection_005_Statistics
├─ Ingest: 2 humans, 1 animal, 1 vehicle
├─ GET /api/detections/stats
├─ Expected: { total: 4, humans: 2, animals: 1, vehicles: 1 }
└─ Status: 200 ✓

Test Case: Detection_006_FilterByType
├─ GET /api/detections?object_type=human
├─ Expected: Only human detections returned
└─ Status: 200 ✓

Test Case: Detection_007_TimeRangeFilter
├─ GET /api/detections?from=2026-04-28T00:00:00Z&to=2026-04-28T12:00:00Z
├─ Expected: Only events in time range
└─ Status: 200 ✓
```

### 1.5 Face Search & Vector Store

```bash
Test Case: Search_001_VectorEmbedding
├─ Upload face image → convert to embedding
├─ Expected: Vector dimension = 512 (InsightFace default)
└─ Status: 200 ✓

Test Case: Search_002_SimilaritySearch
├─ Store person A with embedding [0.1, 0.2, ... 0.9]
├─ Search with similar face [0.11, 0.21, ... 0.89]
├─ Expected: Top result = person A, score ~0.95
└─ Status: 200 ✓

Test Case: Search_003_ThresholdFilter
├─ GET /api/face/search?minScore=0.80
├─ Expected: Only matches with score >= 0.80 returned
└─ Status: 200 ✓

Test Case: Search_004_CameraFilter
├─ GET /api/face/search?camera_id=2
├─ Expected: Results limited to camera 2 only
└─ Status: 200 ✓

Test Case: Search_005_DateRangeFilter
├─ GET /api/face/search?from=2026-04-01&to=2026-04-28
├─ Expected: Results within date range
└─ Status: 200 ✓
```

### 1.6 Settings Management

```bash
Test Case: Settings_001_FaceDedupUpdate
├─ PUT /api/settings/face { dedup_seconds: 10 }
├─ GET /api/settings/face
├─ Expected: dedup_seconds = 10
└─ Status: 200 ✓

Test Case: Settings_002_RuntimeUpdate
├─ Change dedup_seconds via API
├─ Ingest 2 events 8 sec apart (window=10)
├─ Expected: Both recorded (within new window)
└─ Status: 200 ✓

Test Case: Settings_003_PersistAcrossRestart
├─ Update dedup_seconds to 15
├─ Restart backend container
├─ Check: dedup_seconds still = 15 (from DB)
└─ Status: 200 ✓
```

---

## 🔗 2. Integration Tests

### 2.1 Database Layer Integration

```bash
Test Case: DB_001_ImageStorage
├─ Ingest face event with image_face base64
├─ Verify: 
│  ├─ Image saved to disk at /ssc_image/face/2026-04/...
│  ├─ DB stores path: /ssc_image/face/2026-04/...
│  ├─ File size > 0
│  └─ Image viewable in browser
└─ Status: 200 ✓

Test Case: DB_002_PathMigration
├─ Verify old /uploads/... paths converted to /ssc_image/...
├─ Query: SELECT COUNT(*) WHERE photo_path LIKE '/uploads/%'
├─ Expected: Result = 0
└─ Status: 200 ✓

Test Case: DB_003_ForeignKeyIntegrity
├─ Create detection with camera_id = 999 (not exists)
├─ Expected: Foreign key constraint error
├─ DB: No record created
└─ Status: 400 ✓

Test Case: DB_004_SoftDeleteCascade
├─ Delete camera (soft delete)
├─ Query: face_events WHERE camera_id = <deleted>
├─ Expected: Events still exist (only camera.deleted_at set)
└─ Status: 200 ✓

Test Case: DB_005_TimestampAccuracy
├─ Ingest event at 2026-04-28T15:30:45.123Z
├─ DB: Verify captured_at includes milliseconds
├─ Expected: Precision to 3 decimal places
└─ Status: 200 ✓
```

### 2.2 Socket.IO Real-Time Broadcast

```bash
Test Case: Socket_001_FaceEventBroadcast
├─ Connect WebSocket client
├─ Send face ingest via HTTP API
├─ Listen on socket for 'face:new'
├─ Expected: Event received within 100ms
└─ Status: 200 ✓

Test Case: Socket_002_DetectionBroadcast
├─ Multiple WebSocket clients connected
├─ Send detection ingest
├─ Expected: All clients receive broadcast
└─ Status: 200 ✓

Test Case: Socket_003_BroadcastData
├─ Receive 'face:new' event
├─ Verify payload includes:
│  ├─ id, camera_id, person_id
│  ├─ confidence, image_face, image_scene
│  ├─ camera.name, camera.location
│  └─ person.name (if matched)
└─ Status: 200 ✓

Test Case: Socket_004_DisconnectCleanup
├─ Connect, then disconnect
├─ Expected: Socket session cleaned up
├─ No orphaned connections in memory
└─ Status: 200 ✓
```

### 2.3 Vector Search Integration

```bash
Test Case: Vector_001_Qdrant_Connection
├─ Start backend (connects to Qdrant)
├─ GET /api/face/persons (should work)
├─ Verify: No connection errors in logs
└─ Status: 200 ✓

Test Case: Vector_002_Person_VectorStore
├─ Register person + upload face → creates embedding
├─ Verify in Qdrant:
│  ├─ Collection exists
│  ├─ Point created with person ID
│  └─ Vector dimension correct
└─ Status: 200 ✓

Test Case: Vector_003_SearchAccuracy
├─ Register 10 different persons
├─ Upload query face similar to person #5
├─ Expected: Top-1 result = person #5 (score > 0.85)
└─ Status: 200 ✓

Test Case: Vector_004_ConcurrentSearches
├─ Run 5 parallel face searches
├─ Expected: All complete within 2 seconds
├─ No race conditions, all results accurate
└─ Status: 200 ✓
```

### 2.4 Image Storage & Serving

```bash
Test Case: Storage_001_PathConsistency
├─ Ingest face event
├─ Verify path format: /ssc_image/face/YYYY-MM/filename
├─ File exists on disk
├─ API returns same path
└─ Status: 200 ✓

Test Case: Storage_002_StaticServing
├─ GET /ssc_image/face/2026-04/face_xxx.jpg
├─ Expected: Image served (200, JPEG content-type)
└─ Status: 200 ✓

Test Case: Storage_003_BackwardCompatibility
├─ GET /uploads/face/2026-04/face_xxx.jpg (legacy path)
├─ Expected: Alias works, same image served
└─ Status: 200 ✓

Test Case: Storage_004_RetentionJob
├─ Manually trigger retention job
├─ Verify: Events > 30 days old deleted
├─ Verify: Associated image files deleted from disk
└─ Status: 200 ✓
```

---

## 🎬 3. End-to-End Tests (User Workflows)

### 3.1 Complete Face Workflow

```bash
Workflow: FaceE2E_001_EnrollAndSearch
├─ Step 1: Login
│  └─ POST /api/auth/login { admin/Admin@1234 }
├─ Step 2: Create Person
│  └─ POST /api/face/persons { name: 'John Doe', employee_id: 'EMP001' }
├─ Step 3: Upload person photo
│  └─ PUT /api/face/persons/1 { photo_path: base64 image }
│  └─ Embedding created automatically
├─ Step 4: Ingest face event (auto-matched)
│  └─ POST /api/face/ingest { camera_id: 1, image_face: similar_base64 }
│  └─ Verify: person_id = 1 (auto-matched)
├─ Step 5: Search similar faces
│  └─ GET /api/face/search { face_image: base64 }
│  └─ Verify: John Doe appears in top results
├─ Step 6: View Face History
│  └─ GET /api/face/events (paginated)
│  └─ Verify: Events with person name visible
├─ Step 7: Log time range
│  └─ GET /api/face/events?from=2026-04-28T00:00:00Z&to=2026-04-28T23:59:59Z
│  └─ Verify: Only events in range shown
└─ Result: ✓ PASS
```

### 3.2 Complete Detection Workflow

```bash
Workflow: DetectionE2E_001_DetectAndMatch
├─ Step 1: Ingest human detection
│  └─ POST /api/detections/ingest { camera_id: 1, object_type: 'human', confidence: 90 }
│  └─ Expected: display_label = 'Human_1' (no match)
├─ Step 2: Register as known person
│  └─ POST /api/face/persons { name: 'Alice' } + upload photo
│  └─ Embedding created
├─ Step 3: Ingest similar detection again
│  └─ POST /api/detections/ingest with Alice's face
│  └─ Expected: display_label = 'Alice' (matched to person)
├─ Step 4: View Detection History
│  └─ GET /api/detections?page=1&limit=50
│  └─ Verify: Both events visible, 2nd shows 'Alice'
├─ Step 5: Filter by type
│  └─ GET /api/detections?object_type=animal
│  └─ Ingest animal detection first
│  └─ Verify: Only animal events returned
├─ Step 6: View Stats
│  └─ GET /api/detections/stats
│  └─ Verify: humans=2, animals=1, total=3
└─ Result: ✓ PASS
```

### 3.3 LPR Workflow

```bash
Workflow: LPRE2E_001_PlateDetection
├─ Step 1: Ingest LPR event
│  └─ POST /api/lpr/ingest { camera_id: 2, plate_number: 'ABC1234', 
│                            province: 'Bangkok', confidence: 98 }
├─ Step 2: Deduplication test
│  └─ Send same plate within 5 seconds → skipped
├─ Step 3: View LPR History
│  └─ GET /api/lpr (paginated)
│  └─ Verify: Event visible in table
├─ Step 4: Search by plate
│  └─ GET /api/lpr?plate_number=ABC
│  └─ Verify: ABC1234 found
├─ Step 5: View Stats
│  └─ GET /api/lpr/stats
│  └─ Verify: Count increased
└─ Result: ✓ PASS
```

### 3.4 Camera Management Workflow

```bash
Workflow: CameraE2E_001_Setup
├─ Step 1: Create camera
│  └─ POST /api/cameras { name: 'Entrance Main', type: 'both', ... }
├─ Step 2: Test connection
│  └─ GET /api/cameras/:id/test-connection
│  └─ Expected: { success: true, snapshot: base64 }
├─ Step 3: View live stream
│  └─ GET /api/cameras/:id/stream (JSMpeg WebSocket)
│  └─ Verify: Video plays in Dashboard
├─ Step 4: Update camera
│  └─ PUT /api/cameras/:id { location: 'Main Gate' }
├─ Step 5: Verify auto last_seen
│  └─ Generate event from camera
│  └─ GET /api/cameras/:id
│  └─ Verify: last_seen updated recently
└─ Result: ✓ PASS
```

---

## ⚡ 4. Performance Tests

### 4.1 Load Testing

```bash
Test: Load_001_ConcurrentIngests
├─ Tool: Apache JMeter / Postman (parallel requests)
├─ Scenario: 100 concurrent face ingest requests
├─ Expected:
│  ├─ All complete within 5 seconds
│  ├─ No 5xx errors
│  ├─ Response time < 500ms p95
│  └─ CPU usage < 80%
└─ Result: Measure and log

Test: Load_002_VectorSearch
├─ 50 concurrent search requests
├─ Each searches against 1000 person vectors
├─ Expected:
│  ├─ Response time < 1000ms p95
│  ├─ Qdrant CPU < 60%
│  └─ No timeout errors
└─ Result: Measure and log

Test: Load_003_WebSocketBroadcast
├─ 50 connected WebSocket clients
├─ 10 events/sec sent
├─ Expected:
│  ├─ All clients receive events
│  ├─ Latency < 100ms p95
│  └─ Memory stable
└─ Result: Measure and log
```

### 4.2 Stress Testing

```bash
Test: Stress_001_LongRunning
├─ Run for 24 hours
├─ Send events: 1 event/sec
├─ Expected:
│  ├─ No memory leak
│  ├─ Response times consistent
│  ├─ No dropped connections
│  └─ Total events processed = 86400
└─ Result: Measure and log

Test: Stress_002_LargeFile
├─ Upload 50MB video frames
├─ Expected:
│  ├─ Processing completes
│  ├─ No OOM errors
│  ├─ Disk space adequate
│  └─ Cleanup works after retention
└─ Result: Measure and log
```

### 4.3 Database Performance

```bash
Test: DB_Perf_001_QuerySpeed
├─ Query: SELECT COUNT(*) FROM face_events WHERE camera_id = X
├─ Expected: < 100ms (indexed)
├─
Test: DB_Perf_002_VectorStoreSize
├─ Store 10,000 person vectors
├─ Expected:
│  ├─ Qdrant startup < 5 seconds
│  ├─ Search time < 500ms p95
│  └─ No memory bloat
└─ Result: Measure and log
```

---

## ✋ 5. Manual Testing Checklist

### 5.1 Frontend UI Testing

```
□ Dashboard
  □ Stats cards update in real-time
  □ Live feed shows latest LPR/Face events
  □ Camera online status accurate
  □ Page responsive on mobile

□ Face History
  □ Table pagination works (page 1, 2, 3)
  □ Search by camera works
  □ Search by person name works
  □ Date range filter works
  □ Confidence filter works
  □ Live View panel 16:9 aspect ratio
  □ Full Screen toggle works
  □ Capture window receives images
  □ Download image button works

□ Face Search
  □ Upload JPEG image works
  □ Crop editor working
  □ Search button triggers API call
  □ Results show top-K with scores
  □ Click result shows full image
  □ Scroll pagination loads more results

□ LPR History
  □ Table displays plates
  □ Search by plate works (partial match)
  □ Filter by camera works
  □ Direction (entry/exit) displays correctly
  □ Confidence bar shows visualization

□ Cameras
  □ Camera list loads
  □ Test connection shows snapshot
  □ Live stream player starts
  □ HLS stream smooth playback
  □ MJPEG fallback works
  □ Edit camera fields save
  □ Delete camera marked as deleted

□ Settings
  □ Department list displays
  □ Add new department works
  □ Remove department works
  □ Dedup seconds setting editable
  □ Settings persist after page reload
```

### 5.2 Real-World Scenarios

```
Scenario: Fast-moving person
├─ Multiple detections in 2 seconds
├─ Expected: Dedup window respects setting
├─ Verify: Correct number recorded

Scenario: Same person, different angles
├─ Multiple face events from same person
├─ Expected: Vector search recognizes as same
├─ Verify: Person name shows correctly

Scenario: Low light / poor quality
├─ Low confidence face/detection
├─ Expected: Filtered by threshold
├─ Verify: Stats exclude low-confidence

Scenario: System restart
├─ Restart backend container
├─ Expected: Data persists
├─ Verify: Settings reloaded, dedup window resets
```

### 5.3 Error Handling

```
Error Case: Network disconnect
├─ Simulate network loss mid-request
├─ Expected: Graceful error, not crash
└─ Verify: Reconnect works

Error Case: Image upload too large
├─ Upload 500MB file
├─ Expected: Request rejected, user message shown
└─ Verify: Server memory not bloated

Error Case: Invalid camera credentials
├─ Connect to camera with wrong password
├─ Expected: Helpful error message
└─ Verify: Camera state = 'error'

Error Case: Database connection loss
├─ Stop MySQL container
├─ Expected: Backend shows "DB reconnecting..."
└─ Verify: Auto-reconnect after 10 seconds
```

---

## 📊 Testing Execution Plan

### Phase 1: Unit Tests (Week 1)
- Run all backend unit tests
- Target: 90%+ pass rate
- Fix any failures immediately

### Phase 2: Integration Tests (Week 1-2)
- Database layer tests
- Socket.IO tests
- Vector search tests
- Target: 100% pass rate

### Phase 3: E2E Tests (Week 2)
- Complete user workflows
- All 4 workflows pass
- No UI bugs

### Phase 4: Performance Tests (Week 3)
- Load testing
- Stress testing
- Optimize bottlenecks
- Document baselines

### Phase 5: Manual Testing (Week 3-4)
- UI/UX testing
- Real-world scenarios
- Edge cases
- User feedback

---

## 🎯 Success Criteria

| Category         | Metric                              | Target  |
|------------------|-------------------------------------|---------|
| Functionality    | Test pass rate                      | 100%    |
| Performance      | API response time p95               | <500ms  |
| Performance      | Vector search latency p95           | <1000ms |
| Performance      | Memory usage (24h run)              | Stable  |
| Reliability      | Uptime (24h test)                   | 99.9%   |
| UI/UX            | Manual test pass rate               | 95%+    |
| Security         | No SQL injection vulnerabilities    | 100%    |
| Data Integrity   | No data loss in stress test         | 100%    |

---

## 🚀 Running Tests

### Quick Start (Manual)

```bash
# 1. Unit Tests
cd /path/to/backend
npm test

# 2. Integration Tests (requires Docker running)
docker compose ps                    # Verify all services up
npm run test:integration

# 3. E2E Tests
npm run test:e2e

# 4. Quick Manual Smoke Test
curl -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"Admin@1234"}'
```

### Using Test Frameworks

```bash
# Mocha + Chai (Backend unit tests)
npm test -- --grep "Face_001"

# Postman (API tests via collection)
postman run SSC_API_Tests.postman_collection.json

# JMeter (Load testing)
jmeter -n -t loadtest.jmx -l results.csv
```

---

## 📝 Test Results Template

```markdown
# Test Results — Date: 2026-04-28

## Unit Tests
- Total: 50
- Passed: 50 ✓
- Failed: 0
- Skipped: 0
- Duration: 45 seconds

## Integration Tests
- Total: 30
- Passed: 30 ✓
- Failed: 0
- Duration: 2 minutes

## E2E Tests
- Workflow 1 (Face): ✓ PASS
- Workflow 2 (Detection): ✓ PASS
- Workflow 3 (LPR): ✓ PASS
- Workflow 4 (Camera): ✓ PASS

## Performance
- API Response time p95: 125ms ✓
- Vector search p95: 340ms ✓
- Memory after 24h: 512 MB ✓

## Manual Testing
- UI Tests: 25/25 ✓
- Scenarios: 8/8 ✓
- Error Cases: 6/6 ✓

## Overall Result: ✅ SYSTEM READY FOR PRODUCTION
```

---

## 🔗 Related Documents

- [DEVELOPMENT_PLAN.md](./DEVELOPMENT_PLAN.md) — Feature roadmap
- [API_DOCUMENTATION.md](./API_DOCUMENTATION.md) — API endpoint reference
- [DEPLOYMENT.md](./DEPLOYMENT.md) — Production deployment guide
