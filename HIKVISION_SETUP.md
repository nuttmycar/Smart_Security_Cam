# Hikvision DS-2CD1027G3-LIU Setup Guide

## 📷 กล้อง: DS-2CD1027G3-LIU

### ✅ Specifications
- **Type**: Turret IP Camera (or similar bullet form)
- **AI Features**: Face Detection, VCA (Vehicle/Human/Animal)
- **Resolution**: 4MP (2688 × 1920)
- **Protocol**: RTSP, HTTP, ONVIF, Hikvision ISAPI
- **Supported**: Face snap upload, VCA event callbacks
- **Power**: PoE or 12VDC

---

## 🔧 Setup Steps

### **Step 1: Camera IP Configuration**

```
1. Access camera Web UI: http://<CAMERA_IP>:80
   - Default credentials: admin / 12345
   
2. Network → IPv4 Settings
   ├─ IP Address: 192.168.x.x (your subnet)
   ├─ Subnet Mask: 255.255.255.0
   ├─ Gateway: 192.168.x.1
   └─ Save and reboot camera
```

### **Step 2: Enable Face Detection**

```
Settings → Image → VCA → Face Detection
├─ [✓] Enable Face Detection
├─ Face Detection Level: High (3)
├─ Face Size: 10-300 pixels (default)
├─ Detection Interval: 5 seconds
└─ Save
```

### **Step 3: Enable VCA (for Human/Animal/Vehicle)**

```
Settings → Image → VCA
├─ [✓] Enable VCA (Video Content Analysis)
├─ [✓] Enable Intrusion Detection
├─ [✓] Enable Line Crossing
├─ Detection Mode: 
│   ├─ Human
│   ├─ Animal/Pet
│   └─ Vehicle
└─ Sensitivity: Medium-High (0.6-0.8)
```

### **Step 4: Enable Event Notification**

```
Settings → Event Notification → ISAPI/SDK
├─ Event Server Address: <SDK_BRIDGE_IP>
├─ Event Server Port: 7681 (or your port)
├─ [✓] Enable Face Snap Upload
├─ [✓] Enable VCA Event Upload
├─ [✓] Enable Line Crossing Event
├─ Retry: Yes
└─ Save
```

### **Step 5: Configure Region of Interest (ROI)**

```
Settings → Image → ROI (Region of Interest)
├─ [✓] Enable ROI
├─ Draw detection region in preview
│   └─ Only this area triggers face/VCA detection
├─ Exclude area: (optional) exclude shadows/reflections
└─ Save
```

### **Step 6: Image Quality for Face Capture**

```
Settings → Image → Picture → Face Snap
├─ Picture Size: 2688×1920 (max)
├─ Quality: Highest
├─ Brightness: Auto
├─ Contrast: Normal
└─ Save
```

---

## 🔌 SDK Bridge Configuration

### **.env Settings**

```env
HIKVISION_SDK_PATH=/app/sdk
BACKEND_URL=http://backend:3000
BRIDGE_SECRET=SSC_Bridge_S3cret_2026!
CAMERA_IDS=1    # CSV list: 1,2,3 (map to your cameras)
```

### **Camera Registration in Backend**

```sql
-- Create camera in DB with RTSP stream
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

---

## 📡 Integration Points

### **Face Detection Flow**
```
Camera (Face Detection)
  ↓
Face Snap Upload (ISAPI Callback)
  ↓
SDK Bridge: face_handler.py
  ↓
POST /api/detections/ingest
  ↓
Backend: Auto-match to known persons
  ↓
Frontend: Display on Detections page
```

### **VCA Detection Flow**
```
Camera (VCA Event)
  ↓
VCA Event Upload (ISAPI Callback)
  ↓
SDK Bridge: detection_handler.py
  ↓
Parse (Human/Animal/Vehicle)
  ↓
POST /api/detections/ingest
  ↓
Frontend: Real-time stats
```

---

## 🧪 Testing

### **1. Test Web UI Access**
```bash
curl -u admin:12345 http://192.168.1.100/ISAPI/System/deviceInfo -v
```

### **2. Test RTSP Stream**
```bash
ffplay -rtsp_transport tcp rtsp://admin:12345@192.168.1.100:554/stream1
```

### **3. Manually Trigger Face Detection**
```bash
# Approach face to camera
# Check Settings → Log → Event log for face_snap event
```

### **4. Verify Callback Registration**
```bash
# In camera logs
Settings → System → Log → Event
├─ Look for ISAPI events
├─ Should show "Face Snap Upload"
└─ Should show "SDK Server Connected"
```

---

## ⚠️ Common Issues

| Issue | Solution |
|-------|----------|
| **No Face Detection** | Check ROI setting, ensure face is 10-300px, lighting OK |
| **Events not reaching SDK Bridge** | Verify camera can ping SDK Bridge IP, check firewall |
| **Wrong face crop** | Adjust Face Size detection range in camera settings |
| **Low confidence** | Increase Face Detection Level to High, check lighting |

---

## 📚 Reference

- **Camera Manual**: https://www.hikvision.com/en/products/cameras/
- **ISAPI Spec**: Contact Hikvision support for SDK documentation
- **RTSP Stream**: `rtsp://admin:password@camera-ip:554/stream1` (stream1=main, stream2=sub)

---

## ✅ Checklist

- [ ] Camera IP configured and accessible
- [ ] Face Detection enabled in camera settings
- [ ] VCA enabled (Human/Animal/Vehicle)
- [ ] ISAPI event server configured with SDK Bridge IP
- [ ] Camera registered in backend DB with correct RTSP URL
- [ ] SDK Bridge running and logs show "waiting for callbacks"
- [ ] Test face detection manually
- [ ] Events appearing in backend `/api/detections` endpoint

