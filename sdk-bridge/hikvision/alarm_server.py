"""
HTTP Alarm Server for receiving Hikvision camera callbacks.

Listens on port 7681 for HTTP POST/GET requests from cameras
configured with Alarm Server pointing to this address.

Supports:
- Face detection events
- VCA detection events (Human/Animal/Vehicle)
- Motion detection
- Generic alarm events
"""

import base64
import json
import logging
import xml.etree.ElementTree as ET
from flask import Flask, request, jsonify
from datetime import datetime, timezone
import requests
from requests.auth import HTTPDigestAuth
import os
import time

# Configure logging FIRST before creating Flask app
logging.basicConfig(
    level=logging.INFO,
    format='[%(name)s] %(levelname)s: %(message)s',
    force=True
)

logger = logging.getLogger(__name__)
# Also configure Flask's logger
flask_logger = logging.getLogger('werkzeug')
flask_logger.setLevel(logging.INFO)

BACKEND_URL = os.getenv('BACKEND_URL', 'http://backend:3000')
BRIDGE_SECRET = os.getenv('BRIDGE_SECRET', '')
CAMERA_CACHE_TTL_SEC = int(os.getenv('CAMERA_CACHE_TTL_SEC', '30'))

_CAMERA_CACHE = {
    'expires_at': 0.0,
    'cameras': [],
}

app = Flask(__name__)


def _post_detection(payload: dict):
    """Post detection to backend."""
    try:
        headers = {'X-Bridge-Secret': BRIDGE_SECRET}
        resp = requests.post(
            f'{BACKEND_URL}/api/detections/ingest',
            json=payload,
            headers=headers,
            timeout=3
        )
        if resp.status_code in (200, 201):
            body = {}
            try:
                body = resp.json() if resp.content else {}
            except Exception:
                body = {}
            if body.get('message'):
                logger.info(
                    f'✓ Detection ingest: {body.get("message")} '
                    f'(type={payload.get("object_type")}, track_id={payload.get("track_id")})'
                )
            else:
                logger.info(
                    f'✓ Detection posted: id={body.get("id")} '
                    f'(type={payload.get("object_type")}, track_id={payload.get("track_id")}, confidence={payload.get("confidence")})'
                )
            return True
        else:
            logger.warning(f'Backend rejected: {resp.status_code} {resp.text[:100]}')
            return False
    except Exception as e:
        logger.error(f'Post error: {e}')
        return False


def _post_lpr(payload: dict):
    """Post LPR event to backend."""
    try:
        headers = {'X-Bridge-Secret': BRIDGE_SECRET}
        resp = requests.post(
            f'{BACKEND_URL}/api/lpr/ingest',
            json=payload,
            headers=headers,
            timeout=3
        )
        if resp.status_code in (200, 201):
            body = {}
            try:
                body = resp.json() if resp.content else {}
            except Exception:
                body = {}
            if body.get('message'):
                logger.info(
                    f'✓ LPR ingest: {body.get("message")} '
                    f'(plate={payload.get("plate_number")}, direction={payload.get("direction")})'
                )
            else:
                logger.info(
                    f'✓ LPR posted: id={body.get("id")} '
                    f'(plate={payload.get("plate_number")}, direction={payload.get("direction")}, confidence={payload.get("confidence")})'
                )
            return True
        logger.warning(f'LPR backend rejected: {resp.status_code} {resp.text[:100]}')
        return False
    except Exception as e:
        logger.error(f'LPR post error: {e}')
        return False


def _fetch_active_cameras(force_refresh: bool = False) -> list:
    """Fetch active cameras (including credentials) from backend."""
    now = time.time()
    if not force_refresh and _CAMERA_CACHE['cameras'] and _CAMERA_CACHE['expires_at'] > now:
        return _CAMERA_CACHE['cameras']

    try:
        resp = requests.get(
            f'{BACKEND_URL}/api/internal/cameras',
            headers={'X-Bridge-Secret': BRIDGE_SECRET},
            timeout=3
        )
        if resp.ok:
            data = resp.json()
            cameras = data if isinstance(data, list) else []
            _CAMERA_CACHE['cameras'] = cameras
            _CAMERA_CACHE['expires_at'] = now + CAMERA_CACHE_TTL_SEC
            return cameras
    except Exception as e:
        logger.debug(f'[Alarm] Camera list fetch failed: {e}')
    return _CAMERA_CACHE['cameras'] if _CAMERA_CACHE['cameras'] else []


def _extract_base64_image(data_lower: dict):
    """Try extracting base64 image directly from payload fields."""
    for key in (
        'image', 'imagecrop', 'image_crop', 'imagescene', 'image_scene',
        'targetimage', 'faceimage', 'jpg', 'jpeg', 'picture', 'pic'
    ):
        raw = data_lower.get(key)
        if not raw:
            continue
        value = str(raw).strip()
        if value.startswith('data:image/'):
            try:
                return value.split(',', 1)[1]
            except Exception:
                continue
        if len(value) > 100 and all(c.isalnum() or c in '+/=' for c in value[:200]):
            return value
    return None


def _fetch_camera_snapshot_base64(camera: dict):
    """Fetch a JPEG snapshot from camera via ISAPI using digest auth."""
    try:
        ip = camera.get('ip')
        port = int(camera.get('port') or 80)
        username = camera.get('username')
        password = camera.get('password')
        channel = int(camera.get('channel') or 1)
        if not ip or not username or not password:
            return None

        paths = [
            f'/ISAPI/Streaming/channels/{channel}01/picture',
            f'/ISAPI/Streaming/channels/{channel}/picture',
        ]
        for path in paths:
            url = f'http://{ip}:{port}{path}'
            try:
                resp = requests.get(
                    url,
                    auth=HTTPDigestAuth(username, password),
                    timeout=3
                )
                content_type = (resp.headers.get('Content-Type') or '').lower()
                if resp.ok and 'image' in content_type and resp.content:
                    return base64.b64encode(resp.content).decode('ascii')
            except Exception:
                continue
    except Exception as e:
        logger.debug(f'[Alarm] Snapshot fetch failed: {e}')
    return None


def _normalize_lpr_direction(raw: str) -> str:
    val = str(raw or '').strip().lower()
    if val in ('entry', 'enter', 'in', 'incoming', 'approach'):
        return 'entry'
    if val in ('exit', 'leave', 'out', 'outgoing', 'depart'):
        return 'exit'
    return 'unknown'


def _extract_lpr_fields(data_lower: dict):
    """Extract LPR fields from Hikvision payload variants."""
    plate_number = None
    for key in (
        'platenumber', 'licenseplate', 'plate', 'plateno', 'vehicleplate', 'vehicleno',
        'vehicleplatecolor', 'plate_no', 'plate_number'
    ):
        value = data_lower.get(key)
        if value and len(str(value).strip()) >= 3:
            plate_number = str(value).strip()
            break

    province = None
    for key in ('province', 'region', 'city', 'state'):
        value = data_lower.get(key)
        if value:
            province = str(value).strip()
            break

    confidence = 85
    for key in ('plateconfidence', 'confidence', 'conf', 'score'):
        if key in data_lower:
            try:
                confidence = min(int(float(data_lower[key])), 100)
                break
            except Exception:
                pass

    direction_raw = None
    for key in (
        'direction', 'vehicledirection', 'lanedirection', 'vehicleenterstate', 'enterstate', 'roaddirection'
    ):
        if key in data_lower and str(data_lower[key]).strip():
            direction_raw = data_lower[key]
            break
    direction = _normalize_lpr_direction(direction_raw)

    return plate_number, province, confidence, direction


@app.route('/', methods=['GET', 'POST'])
def handle_alarm():
    """
    Handle Hikvision Alarm Server callback.
    
    Camera sends to: http://host:7681/
    Payload format varies by camera model and alarm type.
    """
    try:
        # Some probes/clients call GET / for liveness. Acknowledge and skip ingest.
        if request.method == 'GET':
            logger.debug('[Alarm] GET / probe acknowledged')
            return jsonify({'status': 'ok', 'service': 'alarm-server', 'recommended_probe': '/health'}), 200

        # Log request info
        logger.info(f'[Alarm] {request.method} from {request.remote_addr}')
        logger.info(f'[Alarm] Content-Type: {request.content_type}')
        logger.debug(f'[Alarm] Headers: {dict(request.headers)}')

        content_type = (request.content_type or '').lower()
        
        # Log raw data for debugging
        if request.data:
            try:
                raw_data = request.data.decode('utf-8')
                logger.info(f'[Alarm] Raw body (first 500 chars): {raw_data[:500]}')
            except:
                logger.info(f'[Alarm] Raw body (binary): {request.data[:100]}')
        
        # Try to parse data in multiple formats
        data = {}
        image_crop = None  # Will hold base64-encoded image from camera if present
        
        # 1. Try JSON first
        if request.is_json:
            data = request.get_json() or {}
            logger.info(f'[Alarm] Parsed as JSON')
        
        # 2. Try XML (Hikvision EventNotificationAlert format)
        if not data and request.data:
            raw_str = ''
            try:
                raw_str = request.data.decode('utf-8').strip()
            except Exception:
                pass
            if raw_str.startswith('<') or 'xml' in content_type:
                try:
                    root = ET.fromstring(raw_str)
                    # Strip namespace from tags: {ns}tagName → tagName
                    ns_strip = lambda tag: tag.split('}', 1)[1] if '}' in tag else tag
                    xml_data = {ns_strip(el.tag): el.text for el in root.iter() if el.text and el.text.strip()}
                    if xml_data:
                        data = xml_data
                        logger.info(f'[Alarm] Parsed as XML — keys: {list(data.keys())}')
                        # Log key fields
                        for k in ['eventType', 'eventState', 'channelID', 'ipAddress']:
                            if k in data:
                                logger.info(f'[Alarm]   {k}={data[k]}')
                        # Extract TargetType if present (inside DetectionRegion)
                        target_type_el = root.find('.//{*}TargetType')
                        if target_type_el is not None and target_type_el.text:
                            data['TargetType'] = target_type_el.text.strip()
                            logger.info(f'[Alarm]   TargetType={data["TargetType"]}')
                except ET.ParseError as e:
                    logger.debug(f'[Alarm] XML parse failed: {e}')

        # 3. Try form data
        if not data and request.form:
            data = dict(request.form)
            logger.info(f'[Alarm] Parsed as form data')
            for key in request.form.keys():
                logger.info(f'[Alarm]   {key}={request.form.get(key)}')
        
        # 4. Try files (multipart uploads — Hikvision sends MoveDetection.xml + mdWithTargetImage)
        # Always scan ALL files: parse XML/JSON for event data AND capture binary image files.
        if request.files:
            logger.info(f'[Alarm] Request has files: {list(request.files.keys())}')
            for key in request.files.keys():
                file_obj = request.files[key]
                try:
                    raw_bytes = file_obj.read()
                    # Try to decode as text (XML / JSON)
                    try:
                        content = raw_bytes.decode('utf-8-sig').strip()
                        is_text = True
                    except (UnicodeDecodeError, ValueError):
                        is_text = False
                        content = ''

                    if is_text and content.startswith('<'):
                        # XML file — parse only if no event data yet
                        logger.info(f'[Alarm]   {key} (XML, {len(raw_bytes)}B): {content[:300]}')
                        if not data:
                            try:
                                root = ET.fromstring(content)
                                ns_strip = lambda tag: tag.split('}', 1)[1] if '}' in tag else tag
                                xml_data = {ns_strip(el.tag): el.text for el in root.iter() if el.text and el.text.strip()}
                                if xml_data:
                                    data = xml_data
                                    logger.info(f'[Alarm] Parsed file {key} as XML — keys: {list(data.keys())}')
                                    target_type_el = root.find('.//{*}TargetType')
                                    if target_type_el is not None and target_type_el.text:
                                        data['TargetType'] = target_type_el.text.strip()
                                        logger.info(f'[Alarm]   TargetType={data["TargetType"]}')
                                else:
                                    logger.warning(f'[Alarm] XML parsed but no text nodes in {key}')
                            except ET.ParseError as e:
                                logger.warning(f'[Alarm] XML parse failed for {key}: {e}')
                    elif is_text and content.startswith('{'):
                        # JSON file — parse only if no event data yet
                        if not data:
                            data = json.loads(content)
                            logger.info(f'[Alarm] Parsed file {key} as JSON')
                    elif raw_bytes and not image_crop:
                        # Binary file — likely a JPEG image (e.g. mdWithTargetImage)
                        image_crop = base64.b64encode(raw_bytes).decode('ascii')
                        logger.info(
                            f'[Alarm] Captured image from {key}: '
                            f'{len(raw_bytes)} bytes → base64 {len(image_crop)} chars'
                        )
                except Exception as e:
                    logger.debug(f'[Alarm] Could not parse file {key}: {e}')
        
        # 5. Try query args
        if not data and request.args:
            data = dict(request.args)
            logger.info(f'[Alarm] Parsed as query args')
        
        # 6. Try parsing raw body if multipart
        if not data and 'multipart' in content_type:
            try:
                raw_data = request.data.decode('utf-8')
                # Try to extract values from multipart boundaries
                lines = raw_data.split('\n')
                for i, line in enumerate(lines):
                    if '=' in line and not line.startswith('--'):
                        try:
                            key_val = line.split('=', 1)
                            if len(key_val) == 2:
                                key = key_val[0].strip().strip('"').strip("'")
                                val = key_val[1].strip().strip('"').strip("'")
                                if key and val:
                                    data[key] = val
                                    logger.info(f'[Alarm]   Extracted: {key}={val}')
                        except:
                            pass
            except Exception as e:
                logger.debug(f'[Alarm] Could not parse raw multipart: {e}')
        
        logger.info(f'[Alarm] Final parsed data keys: {list(data.keys())}')
        logger.debug(f'[Alarm] Data: {json.dumps(data, indent=2)}')
        
        # Extract detection info (case-insensitive search)
        camera_id = None
        object_type = 'human'  # default
        confidence = 80  # default (must meet HIK_CONFIDENCE_MIN=80)
        
        # Normalize data keys to lowercase for easier matching
        data_lower = {k.lower(): v for k, v in data.items()}

        # Docker/NAT may show bridge IP as remote_addr; log payload identity explicitly.
        source_ip = data_lower.get('ipaddress') or data_lower.get('ip') or 'unknown'
        source_mac = data_lower.get('macaddress') or data_lower.get('mac') or 'unknown'
        logger.info(
            f'[Alarm] Source camera payload: ip={source_ip} mac={source_mac} transport_remote={request.remote_addr}'
        )
        
        # Try various field names that Hikvision might use
        logger.info(f'[Alarm] Looking for camera_id in data (normalized): {list(data_lower.keys())}')
        
        # Find camera ID from explicit camera/device identifiers only.
        # Do NOT treat channelID as camera_id because many cameras use channel=1,
        # which can misroute events to camera_id=1.
        cameras = _fetch_active_cameras()
        matched_camera = None

        for key_variant in ['cameraid', 'camera_id', 'deviceid', 'device_id']:
            if key_variant in data_lower:
                try:
                    camera_id = int(data_lower[key_variant])
                    logger.info(f'[Alarm] Found camera_id={camera_id} (key={key_variant})')
                    matched_camera = next((c for c in cameras if int(c.get('id', 0)) == camera_id), None)
                    break
                except Exception:
                    pass

        # Resolve camera_id via camera IP if available.
        ip_address = data_lower.get('ipaddress') or data_lower.get('ip')
        if ip_address and not camera_id:
            try:
                matched = next((c for c in cameras if c.get('ip') == ip_address), None)
                if matched:
                    camera_id = int(matched['id'])
                    matched_camera = matched
                    logger.info(f'[Alarm] Resolved camera_id={camera_id} from IP {ip_address}')
            except Exception as e:
                logger.debug(f'[Alarm] IP→camera lookup failed: {e}')

        # If not found, force-refresh camera cache once (supports newly added cameras dynamically).
        if ip_address and not camera_id:
            cameras = _fetch_active_cameras(force_refresh=True)
            try:
                matched = next((c for c in cameras if c.get('ip') == ip_address), None)
                if matched:
                    camera_id = int(matched['id'])
                    matched_camera = matched
                    logger.info(f'[Alarm] Resolved camera_id={camera_id} from IP {ip_address} (after cache refresh)')
            except Exception as e:
                logger.debug(f'[Alarm] IP→camera lookup (refresh) failed: {e}')

        # Last-resort fallback: if no explicit id and no IP mapping, try channelID.
        if not camera_id and data_lower.get('channelid'):
            try:
                channel_id = int(data_lower.get('channelid'))
                matched = next((c for c in cameras if int(c.get('channel') or 0) == channel_id and c.get('ip') == ip_address), None)
                if matched:
                    camera_id = int(matched['id'])
                    matched_camera = matched
                    logger.warning(f'[Alarm] Fallback camera_id from channelID+IP: {camera_id}')
            except Exception:
                pass

        if not camera_id:
            logger.warning('[Alarm] No camera_id resolved; event acknowledged without ingest')
            return jsonify({'status': 'ok', 'message': 'camera_not_resolved'}), 200

        if not matched_camera:
            matched_camera = next((c for c in cameras if int(c.get('id', 0)) == int(camera_id)), None)
        
        # Find event type (also check XML: eventType, TargetType from DetectionRegion)
        for key_variant in ['targettype', 'eventtype', 'event_type', 'alarm_type', 'alarmtype', 'event', 'type']:
            if key_variant in data_lower:
                event_type = str(data_lower[key_variant]).lower()
                if 'face' in event_type or 'fr' in event_type:
                    object_type = 'human'
                elif 'human' in event_type or 'person' in event_type or 'intrusion' in event_type:
                    object_type = 'human'
                elif 'animal' in event_type or 'pet' in event_type:
                    object_type = 'animal'
                elif 'vehicle' in event_type or 'car' in event_type or 'vehicle' in event_type:
                    object_type = 'vehicle'
                elif 'motion' in event_type:
                    object_type = 'human'
                logger.info(f'[Alarm] Found event_type={object_type} (raw={event_type})')
                break
        
        # Find confidence
        for key_variant in ['confidence', 'conf', 'similarity', 'score']:
            if key_variant in data_lower:
                try:
                    confidence = min(int(float(data_lower[key_variant])), 100)
                    logger.info(f'[Alarm] Found confidence={confidence}')
                    break
                except:
                    pass

        # Build event track_id so backend dedup can distinguish events.
        # Hikvision often provides targetID/dateTime/activePostCount fields.
        track_id = None
        target_id = data_lower.get('targetid')
        event_time = data_lower.get('datetime') or data_lower.get('timestamp') or data_lower.get('captured_at')
        post_count = data_lower.get('activepostcount')
        if target_id and event_time:
            track_id = f'target:{target_id}:{event_time}'
        elif target_id:
            track_id = f'target:{target_id}:{post_count or "na"}'
        elif event_time:
            track_id = f'event:{camera_id}:{event_time}:{post_count or "na"}'
        elif post_count:
            track_id = f'post:{camera_id}:{post_count}:{object_type}'
        if track_id:
            logger.info(f'[Alarm] Built track_id={track_id}')
        
        # Try direct base64 image from payload first.
        if not image_crop:
            image_crop = _extract_base64_image(data_lower)

        # If still no image, fetch camera snapshot so events from all cameras can include image.
        if not image_crop and matched_camera:
            image_crop = _fetch_camera_snapshot_base64(matched_camera)
            if image_crop:
                logger.info(f'[Alarm] Snapshot fetched for camera_id={camera_id}')

        # If payload contains a license plate, send to LPR ingest.
        plate_number, province, lpr_confidence, lpr_direction = _extract_lpr_fields(data_lower)
        if plate_number:
            lpr_payload = {
                'camera_id': camera_id,
                'plate_number': plate_number,
                'province': province,
                'confidence': lpr_confidence,
                'direction': lpr_direction,
                'captured_at': datetime.now(timezone.utc).isoformat(),
                'raw_payload': data,
            }
            if image_crop:
                lpr_payload['image_crop'] = image_crop
            logger.info(
                f'[Alarm] LPR candidate: plate={plate_number}, direction={lpr_direction}, confidence={lpr_confidence}'
            )
            success = _post_lpr(lpr_payload)
            return jsonify({'status': 'ok' if success else 'error'}), 200 if success else 500

        # If we got any data, post to detection ingest.
        if data:
            payload = {
                'camera_id': camera_id,
                'object_type': object_type,
                'confidence': confidence,
                'track_id': track_id,
                'captured_at': datetime.now(timezone.utc).isoformat(),
            }
            if image_crop:
                payload['image_crop'] = image_crop
            
            # Add raw payload for debugging
            payload['raw_payload'] = data
            
            success = _post_detection(payload)
            
            return jsonify({'status': 'ok' if success else 'error'}), 200 if success else 500
        else:
            logger.info('[Alarm] No event payload found; request acknowledged without ingest')
            return jsonify({'status': 'ok'}), 200
    
    except Exception as e:
        logger.error(f'[Alarm] Error: {e}', exc_info=True)
        return jsonify({'status': 'error', 'message': str(e)}), 500


@app.route('/health', methods=['GET'])
@app.route('/camera-health', methods=['GET'])
@app.route('/probe', methods=['GET'])
def health():
    """Health endpoints for cameras/monitoring systems."""
    return jsonify({'status': 'ok', 'service': 'alarm-server'}), 200


def start_alarm_server(host='0.0.0.0', port=7681, debug=False):
    """Start the HTTP Alarm Server."""
    logger.info(f'[Alarm Server] Starting on {host}:{port}')
    app.run(host=host, port=port, debug=debug, threaded=True)


if __name__ == '__main__':
    logging.basicConfig(
        level=logging.DEBUG,
        format='[%(levelname)s] %(asctime)s - %(name)s - %(message)s'
    )
    start_alarm_server()
