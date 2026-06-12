"""
Generic detection event handler.
Parses VCA detection events (Human, Animal, Vehicle) from Hikvision SDK
and posts to backend detection ingest endpoint.
"""

import ctypes
import os
import requests
from datetime import datetime, timezone

BACKEND_URL   = os.getenv('BACKEND_URL', 'http://backend:3000')
BRIDGE_SECRET = os.getenv('BRIDGE_SECRET', '')

# Hikvision VCA command codes
COMMAND_DETECTION = 0x4190     # Generic VCA detection event
COMMAND_HUMAN     = 0x4191     # Human detection (if separate)
COMMAND_ANIMAL    = 0x4192     # Animal detection (if separate)
COMMAND_VEHICLE   = 0x4193     # Vehicle detection (if separate)


def _parse_detection(buf: bytes) -> dict:
    """
    Parse VCA detection event from buffer.
    
    Minimal parse of VCA event structure:
      - Type indicator (offset varies by SDK version)
      - Confidence/score
      - Bounding box coordinates
    
    Returns:
      {
        'object_type': 'human|animal|vehicle',
        'confidence': 0-100,
        'track_id': int or None
      }
    """
    try:
        if len(buf) < 4:
            return {'object_type': 'human', 'confidence': 75}
        
        # Try to extract confidence (4 bytes LE uint)
        confidence = min(int.from_bytes(buf[0:4], 'little'), 100) if len(buf) >= 4 else 75
        
        # Try to detect object type from buffer content
        # This is simplified - real SDK would have specific offsets
        object_type = 'human'  # Default to human
        
        # If buffer contains animal/vehicle markers, update type
        if len(buf) > 12:
            type_byte = buf[12] if len(buf) > 12 else 0
            if type_byte == 1:
                object_type = 'animal'
            elif type_byte == 2:
                object_type = 'vehicle'
        
        track_id = None
        if len(buf) >= 20:
            try:
                track_id = int.from_bytes(buf[16:20], 'little')
            except:
                pass
        
        return {
            'object_type': object_type,
            'confidence': confidence,
            'track_id': track_id
        }
    except Exception as e:
        print(f'[Detection] Parse error: {e}')
        return {'object_type': 'human', 'confidence': 50}


def make_detection_callback(camera_id: int):
    """Create callback function for VCA detection events."""
    
    def callback(lCommand, lpAlarmer, pAlarmInfo, dwBufLen, pUser):
        # Accept multiple detection command types
        if lCommand not in (COMMAND_DETECTION, COMMAND_HUMAN, COMMAND_ANIMAL, COMMAND_VEHICLE):
            return
        
        if not pAlarmInfo or dwBufLen == 0:
            return

        try:
            buf = ctypes.string_at(pAlarmInfo, dwBufLen)
            parsed = _parse_detection(buf)
            
            # Map command type to object_type if not parsed from buffer
            if lCommand == COMMAND_HUMAN:
                parsed['object_type'] = 'human'
            elif lCommand == COMMAND_ANIMAL:
                parsed['object_type'] = 'animal'
            elif lCommand == COMMAND_VEHICLE:
                parsed['object_type'] = 'vehicle'
            
            payload = {
                'camera_id': camera_id,
                'object_type': parsed['object_type'],
                'confidence': parsed['confidence'],
                'captured_at': datetime.now(timezone.utc).isoformat(),
            }
            
            # Optional: add track_id if available
            if parsed.get('track_id'):
                payload['track_id'] = parsed['track_id']
            
            try:
                headers = {'X-Bridge-Secret': BRIDGE_SECRET}
                resp = requests.post(
                    f'{BACKEND_URL}/api/detections/ingest',
                    json=payload,
                    headers=headers,
                    timeout=3
                )
                if resp.status_code not in (200, 201):
                    print(f'[Detection] Backend rejected: {resp.status_code} {resp.text[:120]}')
                else:
                    print(f'[Detection] ✓ Posted {parsed["object_type"]} (confidence={parsed["confidence"]})')
            except Exception as e:
                print(f'[Detection] Post error: {e}')
        
        except Exception as e:
            print(f'[Detection] Callback error: {e}')

    return callback
