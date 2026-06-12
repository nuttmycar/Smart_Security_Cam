"""
SDK Bridge main entry point — Dynamic camera management.

- Fetches active cameras from backend via /api/internal/cameras (BRIDGE_SECRET).
- Polls every POLL_INTERVAL seconds for camera list changes.
- Automatically connects new cameras and disconnects removed/inactive ones.
- Reconnects cameras that have changed IP / credentials.
"""

import os
import sys
import time
import signal
import hashlib
import json
import subprocess
import requests
from dotenv import load_dotenv

load_dotenv()

BACKEND_URL    = os.getenv('BACKEND_URL', 'http://backend:3000')
BRIDGE_SECRET  = os.getenv('BRIDGE_SECRET', '')
POLL_INTERVAL  = int(os.getenv('POLL_INTERVAL', '30'))   # seconds
SDK_PATH       = os.getenv('HIKVISION_SDK_PATH', '/app/sdk')
AUTO_BACKFILL_ENABLED = str(os.getenv('AUTO_BACKFILL_ENABLED', 'false')).lower() in ('1', 'true', 'yes', 'on')
AUTO_BACKFILL_INTERVAL_SEC = int(os.getenv('AUTO_BACKFILL_INTERVAL_SEC', '600'))
AUTO_BACKFILL_HOURS = int(os.getenv('AUTO_BACKFILL_HOURS', '24'))
AUTO_BACKFILL_LIMIT = int(os.getenv('AUTO_BACKFILL_LIMIT', '50'))
AUTO_BACKFILL_CAMERA_IDS = os.getenv('AUTO_BACKFILL_CAMERA_IDS', '').strip()
AUTO_BACKFILL_EVENT_TYPES = os.getenv('AUTO_BACKFILL_EVENT_TYPES', '').strip()
AUTO_BACKFILL_OBJECT_TYPES = os.getenv('AUTO_BACKFILL_OBJECT_TYPES', '').strip()
AUTO_BACKFILL_MIN_CONFIDENCE = os.getenv('AUTO_BACKFILL_MIN_CONFIDENCE', '').strip()
AUTO_BACKFILL_MAX_CONFIDENCE = os.getenv('AUTO_BACKFILL_MAX_CONFIDENCE', '').strip()

SDK_AVAILABLE = (
    os.path.exists(os.path.join(SDK_PATH, 'HCNetSDK.dll')) or
    os.path.exists(os.path.join(SDK_PATH, 'libhcnetsdk.so'))
)

from hikvision.alarm_server import start_alarm_server
import threading

if SDK_AVAILABLE:
    from hikvision.sdk_wrapper import HikSDK
    from hikvision.lpr_handler import make_lpr_callback
    from hikvision.face_handler import make_face_callback
    from hikvision.detection_handler import make_detection_callback
else:
    print('[Bridge] WARNING: Hikvision SDK not found — running in STUB mode.')
    print('[Bridge] Place SDK files in sdk-bridge/sdk/ to enable real integration.')
    HikSDK = None


# ─── helpers ─────────────────────────────────────────────────────────────────

def _cam_fingerprint(cam: dict) -> str:
    """Hash of fields that matter for connection — used to detect changes."""
    key = f"{cam['ip']}:{cam['port']}:{cam['username']}:{cam['password']}:{cam['type']}"
    return hashlib.sha256(key.encode()).hexdigest()[:16]


def fetch_cameras() -> list:
    """Fetch active cameras from backend including credentials."""
    headers = {'X-Bridge-Secret': BRIDGE_SECRET}
    try:
        resp = requests.get(
            f'{BACKEND_URL}/api/internal/cameras',
            headers=headers, timeout=8
        )
        if resp.ok:
            return resp.json()
        print(f'[Bridge] Camera fetch failed: HTTP {resp.status_code}')
        return []
    except Exception as e:
        print(f'[Bridge] Camera fetch error: {e}')
        return []


def wait_for_backend(retries: int = 20, interval: int = 5):
    """Wait until backend /api/health returns 200."""
    for attempt in range(1, retries + 1):
        try:
            r = requests.get(f'{BACKEND_URL}/api/health', timeout=4)
            if r.ok:
                print(f'[Bridge] Backend ready after {attempt} attempt(s)')
                return
        except Exception:
            pass
        print(f'[Bridge] Waiting for backend... ({attempt}/{retries})')
        time.sleep(interval)
    print('[Bridge] Backend not available — exiting')
    sys.exit(1)


def run_auto_backfill_loop():
    """Periodically backfill missing detection images in background."""
    print(
        f'[Bridge] Auto-backfill enabled: interval={AUTO_BACKFILL_INTERVAL_SEC}s '
        f'hours={AUTO_BACKFILL_HOURS} limit={AUTO_BACKFILL_LIMIT} '
        f'camera_ids={AUTO_BACKFILL_CAMERA_IDS or "ALL"} '
        f'event_types={AUTO_BACKFILL_EVENT_TYPES or "ALL"} '
        f'object_types={AUTO_BACKFILL_OBJECT_TYPES or "ALL"} '
        f'min_conf={AUTO_BACKFILL_MIN_CONFIDENCE or "-"} '
        f'max_conf={AUTO_BACKFILL_MAX_CONFIDENCE or "-"}'
    )
    while True:
        try:
            cmd = [
                sys.executable,
                '/app/scripts/backfill_detection_images.py',
                '--hours', str(AUTO_BACKFILL_HOURS),
                '--limit', str(AUTO_BACKFILL_LIMIT),
            ]
            if AUTO_BACKFILL_CAMERA_IDS:
                cmd.extend(['--camera-ids', AUTO_BACKFILL_CAMERA_IDS])
            if AUTO_BACKFILL_EVENT_TYPES:
                cmd.extend(['--event-types', AUTO_BACKFILL_EVENT_TYPES])
            if AUTO_BACKFILL_OBJECT_TYPES:
                cmd.extend(['--object-types', AUTO_BACKFILL_OBJECT_TYPES])
            if AUTO_BACKFILL_MIN_CONFIDENCE:
                cmd.extend(['--min-confidence', AUTO_BACKFILL_MIN_CONFIDENCE])
            if AUTO_BACKFILL_MAX_CONFIDENCE:
                cmd.extend(['--max-confidence', AUTO_BACKFILL_MAX_CONFIDENCE])

            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=600)
            if proc.returncode == 0:
                lines = (proc.stdout or '').splitlines()
                summary = next((line for line in lines if line.startswith('[BackfillSummary]')), None)
                camera_lines = [line for line in lines if line.startswith('[BackfillSummaryCamera]')]
                if summary:
                    print(f'[Bridge][AutoBackfill] {summary}')
                    for line in camera_lines[:10]:
                        print(f'[Bridge][AutoBackfill] {line}')
                else:
                    for line in lines[-5:]:
                        print(f'[Bridge][AutoBackfill] {line}')
            else:
                print(f'[Bridge][AutoBackfill] failed rc={proc.returncode}')
                if proc.stderr:
                    print(f'[Bridge][AutoBackfill] stderr: {proc.stderr.strip()[:500]}')
        except Exception as e:
            print(f'[Bridge][AutoBackfill] error: {e}')

        time.sleep(AUTO_BACKFILL_INTERVAL_SEC)


# ─── dynamic camera manager ──────────────────────────────────────────────────

class CameraManager:
    def __init__(self, sdk: 'HikSDK'):
        self._sdk = sdk
        # camera_id -> fingerprint of last connected config
        self._connected: dict[int, str] = {}

    def sync(self, cameras: list):
        """
        Compare incoming list with currently connected cameras.
        Connect new / changed cameras, disconnect removed ones.
        """
        incoming_ids = {int(c['id']) for c in cameras if c.get('active')}
        current_ids  = set(self._connected.keys())

        # Disconnect cameras that were removed or deactivated
        for cam_id in current_ids - incoming_ids:
            print(f'[Bridge] Camera {cam_id} removed/inactive — disconnecting')
            self._sdk.logout(cam_id)
            del self._connected[cam_id]

        # Connect new or changed cameras
        for cam in cameras:
            if not cam.get('active'):
                continue
            cam_id = int(cam['id'])
            fp = _cam_fingerprint(cam)

            if cam_id in self._connected:
                if self._connected[cam_id] == fp:
                    continue   # no change
                # Config changed — reconnect
                print(f'[Bridge] Camera {cam_id} config changed — reconnecting')
                self._sdk.logout(cam_id)
                del self._connected[cam_id]

            print(f'[Bridge] Connecting camera {cam_id} ({cam["name"]}) @ {cam["ip"]}:{cam["port"]}')
            if not self._sdk.login(cam_id, cam['ip'], cam['port'], cam['username'], cam['password']):
                print(f'[Bridge] Camera {cam_id} login failed — will retry next poll')
                continue

            cam_type = cam.get('type', 'both')
            if cam_type in ('lpr', 'both'):
                self._sdk.arm(cam_id, make_lpr_callback(cam_id))
            if cam_type in ('face', 'both'):
                self._sdk.arm(cam_id, make_face_callback(cam_id))
                # Also arm detection handler for generic VCA events (Human/Animal/Vehicle)
                self._sdk.arm(cam_id, make_detection_callback(cam_id))

            self._connected[cam_id] = fp
            print(f'[Bridge] Camera {cam_id} armed  (type={cam_type})')

        total = len(self._connected)
        print(f'[Bridge] Active connections: {total}')

    def disconnect_all(self):
        for cam_id in list(self._connected.keys()):
            self._sdk.logout(cam_id)
        self._connected.clear()


# ─── main ─────────────────────────────────────────────────────────────────────

def main():
    print('[Bridge] Starting SDK Bridge...')
    wait_for_backend()

    if AUTO_BACKFILL_ENABLED:
        threading.Thread(target=run_auto_backfill_loop, daemon=True).start()

    if not SDK_AVAILABLE or HikSDK is None:
        # Stub mode — start HTTP Alarm Server to receive camera callbacks
        signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
        signal.signal(signal.SIGINT,  lambda *_: sys.exit(0))
        print(f'[Bridge] STUB mode — starting HTTP Alarm Server on port 7681')
        print(f'[Bridge] Waiting for camera callbacks at http://localhost:7681')
        
        # Start alarm server in background thread
        server_thread = threading.Thread(target=start_alarm_server, kwargs={'debug': False}, daemon=False)
        server_thread.start()
        
        # Keep polling backend for camera list
        print(f'[Bridge] Also polling backend every {POLL_INTERVAL}s for camera list')
        while True:
            try:
                cameras = fetch_cameras()
                if cameras:
                    print(f'[Bridge] [STUB] Found {len(cameras)} camera(s) in DB')
                    for c in cameras:
                        print(f'         - [{c["id"]}] {c["name"]}  {c["ip"]}:{c["port"]}  type={c["type"]}')
            except:
                pass
            time.sleep(POLL_INTERVAL)
        return

    sdk     = HikSDK()
    manager = CameraManager(sdk)

    def shutdown(*_):
        print('[Bridge] Shutting down — disconnecting all cameras...')
        manager.disconnect_all()
        sdk.cleanup()
        sys.exit(0)

    signal.signal(signal.SIGTERM, shutdown)
    signal.signal(signal.SIGINT,  shutdown)

    print(f'[Bridge] Running — polling every {POLL_INTERVAL}s')
    while True:
        cameras = fetch_cameras()
        manager.sync(cameras)
        time.sleep(POLL_INTERVAL)


if __name__ == '__main__':
    main()
