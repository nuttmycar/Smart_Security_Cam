"""
LPR event handler — Phase 4 SDK Integration.
Parses NET_DVR_PLATE_RESULT / NET_DVR_PLATE_INFO from SDK callback,
extracts plate-crop and vehicle images as base64, posts to backend.

Two command codes are supported:
  0x4194  COMM_UPLOAD_PLATE_INFO   — newer IVS firmware → NET_DVR_PLATE_RESULT
  0x2900  COMM_ALARM_PLATE_INFO    — older firmware     → NET_DVR_PLATE_INFO directly

NET_DVR_PLATE_INFO layout (68 bytes):
  Offset  0 : sLicensePlate   (16)  — UTF-8 null-terminated plate number
  Offset 16 : sPlateColor     (4)   — colour name bytes ("BLUE"/"YELL" etc.)
  Offset 20 : sCarColor       (4)   — vehicle colour name bytes
  Offset 24 : struPlateRect   (16)  — bounding box (fX fY fWidth fHeight, 0..1 ratios)
  Offset 40 : byLicenseType   (1)
  Offset 41 : byConfidence    (1)   — 0-100
  Offset 42 : byDirection     (1)   — 0=unknown 1=entry 2=exit
  Offset 43 : byPlateType     (1)
  Offset 44 : byRes           (24)

NET_DVR_PLATE_RESULT layout (outer wrapper for 0x4194):
  Offset  0 : dwSize            (4)
  Offset  4 : struDevInfo       (32)  → offset 36
  Offset 36 : struPlateInfo     (68)  → offset 104
  Offset 104: byRes             (4)   → offset 108
  Offset 108: dwCarPicLen       (4)   → offset 112  — vehicle image byte length
  Offset 112: dwPlatePicLen     (4)   → offset 116  — plate-crop image byte length
  ... reserved up to LPR_STRUCT_SIZE ...
  Offset LPR_STRUCT_SIZE        — vehicle image binary  (dwCarPicLen bytes)
  Offset LPR_STRUCT_SIZE + dwCarPicLen — plate image binary (dwPlatePicLen bytes)

Tune LPR_STRUCT_SIZE via env var if your firmware pads differently.
Set RAW_LOG_DIR to dump raw callback buffers for calibration.
"""

import ctypes
import base64
import os
import requests
from datetime import datetime, timezone

BACKEND_URL   = os.getenv('BACKEND_URL', 'http://backend:3000')
BRIDGE_SECRET = os.getenv('BRIDGE_SECRET', '')

COMMAND_LPR_NEW = 0x4194  # COMM_UPLOAD_PLATE_INFO  (newer IVS firmware)
COMMAND_LPR_OLD = 0x2900  # COMM_ALARM_PLATE_INFO   (older firmware)
COMMANDS_LPR    = {COMMAND_LPR_NEW, COMMAND_LPR_OLD}

# Full SDK struct size before image data begins (outer NET_DVR_PLATE_RESULT).
# Typical value 256 for SDK 5.3+. Override with env LPR_STRUCT_SIZE.
LPR_STRUCT_SIZE = int(os.getenv('LPR_STRUCT_SIZE', '256'))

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


class _NET_DVR_PLATE_INFO(ctypes.Structure):
    """NET_DVR_PLATE_INFO — 68 bytes."""
    _pack_ = 1
    _fields_ = [
        ('sLicensePlate', ctypes.c_char * 16),   # offset  0
        ('sPlateColor',   ctypes.c_char * 4),    # offset 16
        ('sCarColor',     ctypes.c_char * 4),    # offset 20
        ('struPlateRect', _NET_VCA_RECT),         # offset 24
        ('byLicenseType', ctypes.c_uint8),       # offset 40
        ('byConfidence',  ctypes.c_uint8),       # offset 41
        ('byDirection',   ctypes.c_uint8),       # offset 42
        ('byPlateType',   ctypes.c_uint8),       # offset 43
        ('byRes',         ctypes.c_uint8 * 24),  # offset 44
    ]  # 68 bytes


class _PLATE_RESULT_HEADER(ctypes.Structure):
    """Partial mapping of NET_DVR_PLATE_RESULT (first 120 bytes)."""
    _pack_ = 1
    _fields_ = [
        ('dwSize',         ctypes.c_uint32),       # offset   0
        ('struDevInfo',    _NET_VCA_DEV_INFO),     # offset   4
        ('struPlateInfo',  _NET_DVR_PLATE_INFO),   # offset  36
        ('byRes',          ctypes.c_uint8 * 4),    # offset 104
        ('dwCarPicLen',    ctypes.c_uint32),       # offset 108
        ('dwPlatePicLen',  ctypes.c_uint32),       # offset 112
    ]  # 116 bytes defined here


_PLATE_HDR_MIN = ctypes.sizeof(_PLATE_RESULT_HEADER)   # 116
_PLATE_INFO_MIN = ctypes.sizeof(_NET_DVR_PLATE_INFO)    # 68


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


def _parse_plate_info(pi: _NET_DVR_PLATE_INFO) -> dict:
    """Extract fields from a NET_DVR_PLATE_INFO struct instance."""
    plate_number = (pi.sLicensePlate or b'').split(b'\x00')[0].decode('utf-8', errors='replace').strip()
    plate_color  = (pi.sPlateColor  or b'').split(b'\x00')[0].decode('utf-8', errors='replace').strip().lower() or None
    car_color    = (pi.sCarColor    or b'').split(b'\x00')[0].decode('utf-8', errors='replace').strip().lower() or None
    direction    = {1: 'entry', 2: 'exit'}.get(int(pi.byDirection), 'unknown')
    bbox = {
        'x': round(float(pi.struPlateRect.fX),      4),
        'y': round(float(pi.struPlateRect.fY),      4),
        'w': round(float(pi.struPlateRect.fWidth),  4),
        'h': round(float(pi.struPlateRect.fHeight), 4),
    }
    return {
        'plate_number': plate_number or 'UNKNOWN',
        'plate_color':  plate_color,
        'car_color':    car_color,
        'confidence':   min(int(pi.byConfidence), 100),
        'direction':    direction,
        'bbox':         bbox,
    }


def _parse_plate_result(buf: bytes, command: int) -> dict:
    """
    Parse SDK callback buffer for an LPR event.
    Returns dict with plate fields + optional car_b64 / plate_b64 image strings.
    """
    result = {
        'plate_number': 'UNKNOWN',
        'plate_color':  None,
        'car_color':    None,
        'confidence':   0,
        'direction':    'unknown',
        'bbox':         None,
        'car_b64':      None,
        'plate_b64':    None,
    }

    try:
        if command == COMMAND_LPR_NEW:
            # Outer wrapper: NET_DVR_PLATE_RESULT
            if len(buf) < _PLATE_HDR_MIN:
                print(f'[LPR] Buffer too small for PLATE_RESULT: {len(buf)} < {_PLATE_HDR_MIN}')
                return result

            hdr = _PLATE_RESULT_HEADER.from_buffer_copy(buf[:_PLATE_HDR_MIN])
            info = _parse_plate_info(hdr.struPlateInfo)
            result.update(info)

            car_len   = int(hdr.dwCarPicLen)
            plate_len = int(hdr.dwPlatePicLen)
            offset    = LPR_STRUCT_SIZE

            if car_len > 0 and offset + car_len <= len(buf):
                result['car_b64'] = base64.b64encode(buf[offset:offset + car_len]).decode()

            if plate_len > 0:
                plate_off = offset + car_len
                if plate_off + plate_len <= len(buf):
                    result['plate_b64'] = base64.b64encode(buf[plate_off:plate_off + plate_len]).decode()

            print(f'[LPR] plate={result["plate_number"]} conf={result["confidence"]} '
                  f'car_len={car_len} plate_len={plate_len} buf={len(buf)} offset={offset} '
                  f'has_plate_img={result["plate_b64"] is not None}')

        else:
            # Older command (0x2900): buffer is NET_DVR_PLATE_INFO directly (no wrapper)
            if len(buf) < _PLATE_INFO_MIN:
                print(f'[LPR] Buffer too small for PLATE_INFO: {len(buf)} < {_PLATE_INFO_MIN}')
                return result

            pi   = _NET_DVR_PLATE_INFO.from_buffer_copy(buf[:_PLATE_INFO_MIN])
            info = _parse_plate_info(pi)
            result.update(info)
            print(f'[LPR] plate={result["plate_number"]} conf={result["confidence"]} (legacy cmd 0x2900)')

    except Exception as e:
        print(f'[LPR] Parse error: {e}')

    return result


# ─── callback factory ─────────────────────────────────────────────────────────

def make_lpr_callback(camera_id: int):
    def callback(lCommand, lpAlarmer, pAlarmInfo, dwBufLen, pUser):
        if lCommand not in COMMANDS_LPR:
            return
        if not pAlarmInfo or dwBufLen == 0:
            return

        buf = ctypes.string_at(pAlarmInfo, dwBufLen)
        _raw_log('lpr', camera_id, buf)
        parsed = _parse_plate_result(buf, lCommand)

        # Extra fields go into raw_payload (not yet DB columns)
        raw_payload = {'source': 'sdk_lpr', 'cmd': hex(lCommand)}
        if parsed['plate_color']:
            raw_payload['plate_color'] = parsed['plate_color']
        if parsed['car_color']:
            raw_payload['car_color'] = parsed['car_color']
        if parsed['bbox']:
            raw_payload['bbox'] = parsed['bbox']

        payload = {
            'camera_id':    camera_id,
            'captured_at':  datetime.now(timezone.utc).isoformat(),
            'plate_number': parsed['plate_number'],
            'confidence':   parsed['confidence'],
            'direction':    parsed['direction'],
            'raw_payload':  raw_payload,
        }
        # Use field names the LPR ingest controller expects
        if parsed['plate_b64']:
            payload['image_plate_b64'] = parsed['plate_b64']   # saved to disk by backend
        if parsed['car_b64']:
            payload['image_scene_b64'] = parsed['car_b64']     # saved to disk by backend

        try:
            headers = {'X-Bridge-Secret': BRIDGE_SECRET}
            resp = requests.post(
                f'{BACKEND_URL}/api/lpr/ingest',
                json=payload, headers=headers, timeout=3,
            )
            if resp.status_code not in (200, 201):
                print(f'[LPR] Backend rejected: {resp.status_code} {resp.text[:120]}')
            else:
                img_tag = '(+plate_img)' if parsed['plate_b64'] else ''
                print(f'[LPR] ✓ cam={camera_id} plate={parsed["plate_number"]} '
                      f'conf={parsed["confidence"]} {img_tag}')
        except Exception as e:
            print(f'[LPR] Post error: {e}')

    return callback
