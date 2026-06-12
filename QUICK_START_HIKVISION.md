# 🚀 Quick Start: Connect Hikvision Camera

**Camera**: DS-2CD1027G3-LIU  
**IP**: 192.168.10.200  
**Port**: 8080  
**Username**: admin  
**Network**: Same subnet ✓

---

## ⚡ Step 1: Network Connectivity Test

```bash
# Test 1: Ping camera
ping 192.168.10.200
# Expected: Reply from 192.168.10.200...

# Test 2: Check ISAPI access
curl -u admin:12345 http://192.168.10.200:8080/ISAPI/System/deviceInfo -v
# Expected: 200 OK with XML response
```

**If ping fails**: 
- Check camera IP is correct
- Verify network cable/WiFi connected
- Try different port (80 instead of 8080)

---

## ⚡ Step 2: Access Camera Web UI

1. Open browser: **http://192.168.10.200:8080**
2. Login:
   - Username: `admin`
   - Password: `12345` (default Hikvision)
3. If prompted for language, select your preference

---

## ⚡ Step 3: Enable Face Detection (5 min)

### Navigation
```
Settings → Image → VCA → Face Detection
```

### Configuration
| Setting | Value |
|---------|-------|
| Enable Face Detection | ✓ **Checked** |
| Face Detection Level | **High** (3) |
| Minimum Face Size | **10 pixels** |
| Maximum Face Size | **300 pixels** |
| Detection Interval | **5 seconds** |

**Click**: SAVE

---

## ⚡ Step 4: Enable VCA (Vehicle/Human/Animal) (5 min)

### Navigation
```
Settings → Image → VCA
```

### Configuration
| Setting | Value |
|---------|-------|
| Enable VCA | ✓ **Checked** |
| Enable Intrusion Detection | ✓ **Checked** |
| Enable Line Crossing | ✓ **Checked** |
| Human Detection | ✓ **Enabled** |
| Animal Detection | ✓ **Enabled** |
| Vehicle Detection | ✓ **Enabled** |
| Sensitivity | **0.6** (Medium-High) |
| Confidence Threshold | **0.5** (50%) |

**Click**: SAVE

---

## ⚡ Step 5: Configure Event Notification (10 min)

### Navigation
```
Settings → Event Notification → ISAPI/SDK
```

### Server Configuration
| Setting | Value |
|---------|-------|
| Event Server Address | **[SDK-BRIDGE-IP]** |
| Event Server Port | **7681** |
| Protocol | UDP or TCP (choose one) |
| Enable Face Snap Upload | ✓ **Checked** |
| Enable VCA Event Upload | ✓ **Checked** |
| Enable Line Crossing Event | ✓ **Checked** |
| Retry Count | **3** |
| Retry Interval | **5** seconds |
| Connection Timeout | **10** seconds |

**Important**: Replace **[SDK-BRIDGE-IP]** with actual Docker container IP:

```bash
# Find SDK Bridge IP
docker inspect ssc-sdk-bridge | grep '"IPAddress"'
# Output: "IPAddress": "172.20.0.X"  <- Use this

# Or if on same network, use host IP
ipconfig | findstr "IPv4"
```

**Click**: SAVE & APPLY

---

## ⚡ Step 6: Configure Region of Interest (Optional but Recommended)

### Navigation
```
Settings → Image → ROI
```

### Setup
- [ ] ✓ Enable ROI
- Draw region in preview where you want to detect faces
- Exclude areas with shadows/reflections
- **Click**: SAVE

**Why?** Improves accuracy and reduces false positives

---

## ⚡ Step 7: Image Quality Settings

### Navigation
```
Settings → Image → Picture → Encoding → Main Stream
```

### Configuration for Face Capture
| Setting | Value |
|---------|-------|
| Resolution | **2688×1920** (4MP max) |
| Frame Rate | **30 fps** |
| Bitrate Type | **VBR** (variable) |
| Max Bitrate | **2048 kbps** |

### Face Snap Settings
```
Settings → Image → Picture → Face Snap
```

| Setting | Value |
|---------|-------|
| Picture Size | **2688×1920** |
| Picture Quality | **Highest** |
| Brightness | **Auto** |
| Contrast | **Normal** |

**Click**: SAVE

---

## ⚡ Step 8: Verify Configuration

### In Camera Web UI
1. Navigate: **Settings → System → Log → Event Log**
2. Look for recent entries:
   - ✓ "Face Detection Event"
   - ✓ "VCA Event"
   - ✓ "SDK Server Connected" (green indicator)

### In Backend Terminal
```bash
# Watch for incoming events
docker logs ssc-sdk-bridge -f | grep -i "detection\|face\|event"

# Expected output:
# [Detection] ✓ Posted human (confidence=82)
# [Detection] ✓ Posted vehicle (confidence=75)
```

### In Backend Database
```bash
# Check detection_events table
docker exec ssc-db mysql -u sec_user -p -e \
  "SELECT id, object_type, display_label, confidence, captured_at 
   FROM detection_events 
   ORDER BY created_at DESC LIMIT 5;"
```

### In Frontend
1. Open: **http://localhost:8888**
2. Navigate to: **Detections page**
3. Should see real-time events appearing

---

## 🔍 Troubleshooting

### Problem: Camera won't respond
```
curl -u admin:12345 http://192.168.10.200:8080/ISAPI/System/deviceInfo
# Response: Connection refused / Timeout
```
**Fix**:
- Check IP address is correct
- Try port 80 instead of 8080
- Verify firewall not blocking port
- Power cycle camera

### Problem: Face Detection enabled but no events
```
# Check camera log
```
**Fix**:
- Increase lighting (cameras need good light)
- Face must be 10-300 pixels size (move closer/away)
- Check ROI is covering your area
- Verify "Enable Face Detection" checkbox is ✓

### Problem: Events not reaching backend
```
docker logs ssc-sdk-bridge | grep -i "error\|connection refused"
```
**Fix**:
- Verify Event Server IP is correct (use `docker inspect ssc-sdk-bridge`)
- Check port 7681 is accessible from camera network
- Verify firewall rule allows UDP/TCP 7681

### Problem: Low confidence detections
**Fix**:
- Improve lighting conditions
- Adjust Face Detection Level to "High"
- Clean camera lens
- Adjust ROI to eliminate shadows

---

## 📝 Verification Checklist

- [ ] Ping camera succeeds: `ping 192.168.10.200`
- [ ] Web UI accessible: `http://192.168.10.200:8080`
- [ ] Face Detection: ENABLED in camera settings
- [ ] VCA: ENABLED (Human/Animal/Vehicle)
- [ ] Event Server: Configured with correct SDK Bridge IP
- [ ] Camera logs show: "SDK Server Connected"
- [ ] Backend logs show: Detection events being received
- [ ] Database: detection_events table has recent entries
- [ ] Frontend: Detections page showing real-time events

---

## 📊 Next Steps After Setup

1. **Approach face to camera** → Event should appear in 2-3 seconds
2. **Check Detections page** → Verify event details, confidence, image
3. **Try different angles** → Verify face detection works from various positions
4. **Test animals/vehicles** → Confirm VCA detection working
5. **Monitor dashboard** → Watch stats update in real-time

---

## 🆘 Need Help?

If stuck, check:
1. **Camera logs**: Settings → System → Log → Event Log
2. **Backend logs**: `docker logs ssc-backend -f`
3. **SDK Bridge logs**: `docker logs ssc-sdk-bridge -f`
4. **Database**: `docker exec ssc-db mysql -u sec_user -p`
5. **Full guide**: See [HIKVISION_SETUP.md](HIKVISION_SETUP.md)

---

**Estimated Setup Time**: 20-30 minutes  
**Date**: April 29, 2026  
**Status**: Ready to connect! 🚀
