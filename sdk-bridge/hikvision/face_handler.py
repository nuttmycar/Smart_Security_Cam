"""
Face event handler — Phase 4 SDK Integration.
Parses NET_VCA_FACESNAP_RESULT from the SDK callback, extracts face/snap
images as base64, and posts to backend.

NET_VCA_FACESNAP_RESULT layout (SDK 5.3.x / common):
  Offset  0 : dwSize            (4)
  Offset  4 : struDevInfo       (32)  — sDevIP[16] wPort byChannel byIvmsChannel dwDevHandle res[8]
  Offset 36 : byPicTransType    (1)   — 0=binary, 1=URL
  Offset 37 : byUploadEventType (1)
  Offset 38 : wFaceScore        (2)   — face quality / confidence 0-100
  Offset 40 : dwFacePicLen      (4)   — face-crop image byte length
  Offset 44 : dwSnapPicLen      (4)   — background scene image byte length
  Offset 48 : struRect          (16)  — bounding box (fX fY fWidth fHeight, 0..1 ratios)
  Offset 64 : bySmart           (1)
  Offset 65 : byAlgorithmVersion(1)
  Offset 66 : byRes1            (2)
  ... (SDK-version-specific fields) ...
  Offset FACE_STRUCT_SIZE       — face image binary  (dwFacePicLen bytes)
  Offset FACE_STRUCT_SIZE + dwFacePicLen — snap image binary (dwSnapPicLen bytes)

Tune FACE_STRUCT_SIZE via env var if your firmware pads the struct differently.
Set RAW_LOG_DIR to a writable path to dump raw callback buffers for calibration.
"""

import ctypes
import base64
import os
import requests
from datetime import datetime, timezone

BACKEND_URL   = os.getenv('BACKEND_URL', 'http://backend:3000')
BRIDGE_SECRET = os.getenv('BRIDGE_SECRET', '')
COMMAND_FACE  = 0x4188  # COMM_UPLOAD_FACESNAP_RESULT

# Full SDK struct size before image data begins.
# Common values: 1072 (SDK 5.3+), 2048 (newer IVS firmware).
# Override with env FACE_STRUCT_SIZE if images come out garbled.
FACE_STRUCT_SIZE = int(os.getenv('FACE_STRUCT_SIZE', '1072'))

# Directory for raw binary dumps (leave empty to disable).
RAW_LOG_DIR = os.getenv('RAW_LOG_DIR', '')


# ─── ctypes struct definitions ────────────────────────────────────────────────

class _NET_VCA_DEV_INFO(ctypes.Structure):
    _pack_ = 1
    _fields_ = [
        ('sDevIP',        ctypes.c_char * 16),
        ('wPort',         ctypes.c_uint16),
        ('byChannel',     ctypes.c_uint8),
        ('byIvmsChannel', ctypes.c_uint8),
        ('dwDevHandle',   ctypes.c_uint32),
        ('byRes',         ctypes.c_uint8 * 8),
    ]  # 32 bytes


class _NET_VCA_RECT(ctypes.Structure):
    _pack_ = 1
    _fields_ = [
        ('fX',      ctypes.c_float),
        ('fY',      ctypes.c_float),
        ('fWidth',  ctypes.c_float),
        ('fHeight', ctypes.c_float),
    ]  # 16 bytes


class _FACESNAP_HEADER(ctypes.Structure):
    """Partial mapping of NET_VCA_FACESNAP_RESULT (first 68 bytes).
    Enough to read quality score, image lengths, and bounding box."""
    _pack_ = 1
    _fields_ = [
        ('dwSize',             ctypes.c_uint32),      # offset  0
        ('struDevInfo',        _NET_VCA_DEV_INFO),    # offset  4
        ('byPicTransType',     ctypes.c_uint8),       # offset 36
        ('byUploadEventType',  ctypes.c_uint8),       # offset 37
        ('wFaceScore',         ctypes.c_uint16),      # offset 38
        ('dwFacePicLen',       ctypes.c_uint32),      # offset 40
        ('dwSnapPicLen',       ctypes.c_uint32),      # offset 44
        ('struRect',           _NET_VCA_RECT),        # offset 48
        ('bySmart',            ctypes.c_uint8),       # offset 64
        ('byAlgorithmVersion', ctypes.c_uint8),       # offset 65
        ('byRes1',             ctypes.c_uint8 * 2),   # offset 66
    ]  # 68 bytes


_HEADER_MIN = ctypes.sizeof(_FACESNAP_HEADER)  # 68


# ─── helpers ──────────────────────────────────────────────────────────────────

def _raw_log(prefix: str, camera_id: int, buf: bytes):
    """Write raw callback buffer to RAW_LOG_DIR for offline struct calibration."""
    if not RAW_LOG_DIR:
        return
    try:
        os.makedirs(RAW_LOG_DIR, exist_ok=True)
        ts   = datetime.now().strftime('%Y%m%d_%H%M%S_%f')
        path = os.path.join(RAW_LOG_DIR, f'{prefix}_cam{camera_id}_{ts}.bin')
        with open(path, 'wb') as f:
            f.write(buf)
        print(f'[Raw] Saved {len(buf)}B → {path}')
    except Exception as e:
        print(f'[Raw] Log error: {e}')


def _parse_face(buf: bytes) -> dict:
    result = {'confidence': 0, 'face_b64': None, 'snap_b64': None, 'bbox': None}
    try:
        if len(buf) < _HEADER_MIN:
            print(f'[Face] Buffer too small: {len(buf)} < {_HEADER_MIN}')
            return result

        hdr = _FACESNAP_HEADER.from_buffer_copy(buf[:_HEADER_MIN])
        result['confidence'] = min(int(hdr.wFaceScore), 100)
        result['bbox'] = {
            'x': round(float(hdr.struRect.fX),      4),
            'y': round(float(hdr.struRect.fY),      4),
            'w': round(float(hdr.struRect.fWidth),  4),
            'h': round(float(hdr.struRect.fHeight), 4),
        }

        face_len = int(hdr.dwFacePicLen)
        snap_len = int(hdr.dwSnapPicLen)
        offset   = FACE_STRUCT_SIZE  # jump past full SDK struct to image data

        if face_len > 0 and offset + face_len <= len(buf):
            result['face_b64'] = base64.b64encode(buf[offset:offset + face_len]).decode()

        if snap_len > 0:
            snap_off = offset + face_len
            if snap_off + snap_len <= len(buf):
                result['snap_b64'] = base64.b64encode(buf[snap_off:snap_off + snap_len]).decode()

        print(f'[Face] score={result["confidence"]} '
              f'face_len={face_len} snap_len={snap_len} '
              f'buf={len(buf)} struct_offset={offset} '
              f'has_face_img={result["face_b64"] is not None}')
    except Exception as e:
        print(f'[Face] Parse error: {e}')
    return result


# ─── callback factory ─────────────────────────────────────────────────────────

def make_face_callback(camera_id: int):
    def callback(lCommand, lpAlarmer, pAlarmInfo, dwBufLen, pUser):
        if lCommand != COMMAND_FACE:
            return
        if not pAlarmInfo or dwBufLen == 0:
            return

        buf = ctypes.string_at(pAlarmInfo, dwBufLen)
        _raw_log('face', camera_id, buf)
        parsed = _parse_face(buf)

        # Pack bbox + camera metadata into raw_payload for debugging
        raw_payload = {'source': 'sdk_face', 'cmd': hex(lCommand)}
        if parsed['bbox']:
            raw_payload['bbox'] = parsed['bbox']

        payload = {
            'camera_id':   camera_id,
            'object_type': 'human',
            'confidence':  parsed['confidence'],
            'captured_at': datetime.now(timezone.utc).isoformat(),
            'raw_payload': raw_payload,
        }
        # Use the field names the detection ingest controller expects
        if parsed['face_b64']:
            payload['image_crop'] = parsed['face_b64']   # saved to disk by backend
        if parsed['snap_b64']:
            payload['image_scene'] = parsed['snap_b64']  # saved to disk by backend

        try:
            headers = {'X-Bridge-Secret': BRIDGE_SECRET}
            resp = requests.post(
                f'{BACKEND_URL}/api/detections/ingest',
                json=payload, headers=headers, timeout=3,
            )
            if resp.status_code not in (200, 201):
                print(f'[Face] Backend rejected: {resp.status_code} {resp.text[:120]}')
            else:
                img_tag = '(+face_img)' if parsed['face_b64'] else ''
                print(f'[Face] ✓ cam={camera_id} confidence={parsed["confidence"]} {img_tag}')
        except Exception as e:
            print(f'[Face] Post error: {e}')

    return callback
