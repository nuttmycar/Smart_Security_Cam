"""
Backfill missing detection image paths for historical rows.

This script runs inside sdk-bridge container where /app/ssc_image is shared
with backend via Docker volume.
"""

import argparse
import json
import os
from datetime import datetime, timezone

import pymysql
import requests
from requests.auth import HTTPDigestAuth


BACKEND_URL = os.getenv('BACKEND_URL', 'http://backend:3000')
BRIDGE_SECRET = os.getenv('BRIDGE_SECRET', '')

DB_HOST = os.getenv('DB_HOST', 'db')
DB_PORT = int(os.getenv('DB_PORT', '3306'))
DB_NAME = os.getenv('DB_NAME', 'smart_security')
DB_USER = os.getenv('DB_USER', 'sec_user')
DB_PASS = os.getenv('DB_PASS', '')

UPLOAD_ROOT = '/app/ssc_image'


def fetch_active_cameras():
    resp = requests.get(
        f'{BACKEND_URL}/api/internal/cameras',
        headers={'X-Bridge-Secret': BRIDGE_SECRET},
        timeout=5,
    )
    resp.raise_for_status()
    data = resp.json()
    return data if isinstance(data, list) else []


def fetch_snapshot(camera):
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
        try:
            url = f'http://{ip}:{port}{path}'
            resp = requests.get(url, auth=HTTPDigestAuth(username, password), timeout=4)
            content_type = (resp.headers.get('Content-Type') or '').lower()
            if resp.ok and 'image' in content_type and resp.content:
                return resp.content
        except Exception:
            continue
    return None


def ensure_dir(subdir):
    path = os.path.join(UPLOAD_ROOT, subdir)
    os.makedirs(path, exist_ok=True)
    return path


def save_image(buffer_bytes, event_id):
    now_utc = datetime.now(timezone.utc)
    month = now_utc.strftime('%Y-%m')
    subdir = f'detections/{month}'
    target_dir = ensure_dir(subdir)
    filename = f'crop_backfill_{event_id}_{int(now_utc.timestamp())}.jpg'
    abs_path = os.path.join(target_dir, filename)
    with open(abs_path, 'wb') as f:
        f.write(buffer_bytes)
    return f'/ssc_image/{subdir}/{filename}'


def parse_camera_ids(raw: str):
    ids = []
    for part in str(raw or '').split(','):
        part = part.strip()
        if not part:
            continue
        try:
            ids.append(int(part))
        except Exception:
            continue
    return sorted(set(ids))


def parse_event_types(raw: str):
    values = []
    for part in str(raw or '').split(','):
        part = part.strip().lower()
        if not part:
            continue
        values.append(part)
    return sorted(set(values))


def parse_object_types(raw: str):
    values = []
    for part in str(raw or '').split(','):
        part = part.strip().lower()
        if not part:
            continue
        if part in ('human', 'animal', 'vehicle'):
            values.append(part)
    return sorted(set(values))


def ensure_camera_stats(stats_map, camera_id):
    if camera_id not in stats_map:
        stats_map[camera_id] = {
            'candidates': 0,
            'updated': 0,
            'skipped': 0,
            'snapshot_fetches': 0,
            'fills': 0,
        }
    return stats_map[camera_id]


def main():
    parser = argparse.ArgumentParser(description='Backfill missing detection images')
    parser.add_argument('--camera-id', type=int, default=None)
    parser.add_argument('--camera-ids', type=str, default='')
    parser.add_argument('--event-type', type=str, default='')
    parser.add_argument('--event-types', type=str, default='')
    parser.add_argument('--object-type', type=str, default='')
    parser.add_argument('--object-types', type=str, default='')
    parser.add_argument('--min-confidence', type=int, default=None)
    parser.add_argument('--max-confidence', type=int, default=None)
    parser.add_argument('--hours', type=int, default=72)
    parser.add_argument('--from', dest='from_time', type=str, default='')
    parser.add_argument('--to', dest='to_time', type=str, default='')
    parser.add_argument('--limit', type=int, default=100)
    parser.add_argument('--dry-run', action='store_true')
    args = parser.parse_args()

    cameras = fetch_active_cameras()
    camera_by_id = {int(c['id']): c for c in cameras if c.get('id') is not None}

    conn = pymysql.connect(
        host=DB_HOST,
        port=DB_PORT,
        user=DB_USER,
        password=DB_PASS,
        database=DB_NAME,
        charset='utf8mb4',
        cursorclass=pymysql.cursors.DictCursor,
        autocommit=False,
    )

    where_parts = ['image_crop IS NULL']
    params = []

    if args.from_time:
        where_parts.append('captured_at >= %s')
        params.append(args.from_time)
    if args.to_time:
        where_parts.append('captured_at <= %s')
        params.append(args.to_time)
    if not args.from_time and not args.to_time:
        where_parts.append('captured_at >= NOW() - INTERVAL %s HOUR')
        params.append(args.hours)

    selected_camera_ids = []
    if args.camera_id:
        selected_camera_ids.append(args.camera_id)
    selected_camera_ids.extend(parse_camera_ids(args.camera_ids))
    selected_camera_ids = sorted(set(selected_camera_ids))
    if selected_camera_ids:
        placeholders = ','.join(['%s'] * len(selected_camera_ids))
        where_parts.append(f'camera_id IN ({placeholders})')
        params.extend(selected_camera_ids)

    selected_event_types = []
    if args.event_type:
        selected_event_types.append(args.event_type)
    selected_event_types.extend(parse_event_types(args.event_types))
    selected_event_types = sorted(set([v.lower() for v in selected_event_types if v]))
    if selected_event_types:
        placeholders = ','.join(['%s'] * len(selected_event_types))
        where_parts.append(
            f"LOWER(JSON_UNQUOTE(JSON_EXTRACT(raw_payload, '$.eventType'))) IN ({placeholders})"
        )
        params.extend(selected_event_types)

    selected_object_types = []
    if args.object_type:
        selected_object_types.append(args.object_type)
    selected_object_types.extend(parse_object_types(args.object_types))
    selected_object_types = sorted(set([v.lower() for v in selected_object_types if v]))
    if selected_object_types:
        placeholders = ','.join(['%s'] * len(selected_object_types))
        where_parts.append(f'LOWER(object_type) IN ({placeholders})')
        params.extend(selected_object_types)

    if args.min_confidence is not None:
        where_parts.append('confidence >= %s')
        params.append(max(0, int(args.min_confidence)))

    if args.max_confidence is not None:
        where_parts.append('confidence <= %s')
        params.append(min(100, int(args.max_confidence)))

    params.append(args.limit)

    where_clause = ' AND '.join(where_parts)

    sql = f"""
        SELECT id, camera_id, captured_at
        FROM detection_events
        WHERE {where_clause}
        ORDER BY id DESC
        LIMIT %s
    """

    updated = 0
    skipped = 0
    snapshot_fetches = 0
    reused_fills = 0
    snapshot_path_by_camera = {}
    per_camera_stats = {}
    rows = []

    try:
        with conn.cursor() as cur:
            cur.execute(sql, params)
            rows = cur.fetchall()

            print(f'[Backfill] candidate_rows={len(rows)}')
            for row in rows:
                event_id = int(row['id'])
                camera_id = int(row['camera_id'])
                camera_stats = ensure_camera_stats(per_camera_stats, camera_id)
                camera_stats['candidates'] += 1
                cam = camera_by_id.get(camera_id)
                if not cam:
                    skipped += 1
                    camera_stats['skipped'] += 1
                    print(f'[Backfill] skip id={event_id} camera_id={camera_id} reason=camera_not_found')
                    continue

                if camera_id not in snapshot_path_by_camera:
                    img_bytes = fetch_snapshot(cam)
                    if not img_bytes:
                        skipped += 1
                        camera_stats['skipped'] += 1
                        print(f'[Backfill] skip id={event_id} camera_id={camera_id} reason=snapshot_failed')
                        continue
                    snapshot_fetches += 1
                    camera_stats['snapshot_fetches'] += 1
                    snapshot_path_by_camera[camera_id] = save_image(img_bytes, event_id)
                    print(
                        f'[Backfill] snapshot camera_id={camera_id} '
                        f'path={snapshot_path_by_camera[camera_id]}'
                    )

                public_path = snapshot_path_by_camera[camera_id]
                reused_fills += 1
                camera_stats['fills'] += 1
                print(
                    f'[Backfill] fill id={event_id} camera_id={camera_id} '
                    f'path={public_path} reused=yes'
                )

                if not args.dry_run:
                    cur.execute(
                        'UPDATE detection_events SET image_crop=%s WHERE id=%s',
                        (public_path, event_id),
                    )
                    updated += 1
                    camera_stats['updated'] += 1

            for camera_id in sorted(per_camera_stats.keys()):
                s = per_camera_stats[camera_id]
                print(
                    f'[BackfillSummaryCamera] camera_id={camera_id} '
                    f'candidates={s["candidates"]} updated={s["updated"]} '
                    f'skipped={s["skipped"]} snapshot_fetches={s["snapshot_fetches"]} '
                    f'fills={s["fills"]}'
                )

            detail = {
                'source': 'sdk-bridge.backfill',
                'dry_run': bool(args.dry_run),
                'filters': {
                    'camera_ids': selected_camera_ids,
                    'event_types': selected_event_types,
                    'object_types': selected_object_types,
                    'min_confidence': args.min_confidence,
                    'max_confidence': args.max_confidence,
                    'from': args.from_time or None,
                    'to': args.to_time or None,
                    'hours': args.hours if not args.from_time and not args.to_time else None,
                    'limit': args.limit,
                },
                'summary': {
                    'candidates': len(rows),
                    'updated': updated,
                    'skipped': skipped,
                    'snapshot_fetches': snapshot_fetches,
                    'reused_fills': reused_fills,
                },
                'per_camera': per_camera_stats,
            }

            try:
                cur.execute(
                    'INSERT INTO audit_logs (action, entity_type, entity_id, detail, ip_address) VALUES (%s,%s,%s,%s,%s)',
                    (
                        'backfill.run',
                        'detection_events',
                        None,
                        json.dumps(detail),
                        'sdk-bridge',
                    ),
                )
            except Exception as e:
                print(f'[Backfill] audit_log_insert_failed error={e}')

        if args.dry_run:
            conn.rollback()
            print(f'[Backfill] dry_run done updated=0 skipped={skipped}')
            print(
                f'[BackfillSummary] dry_run=1 candidates={len(rows)} updated=0 '
                f'skipped={skipped} snapshot_fetches={snapshot_fetches} reused_fills={reused_fills}'
            )
        else:
            conn.commit()
            print(f'[Backfill] done updated={updated} skipped={skipped}')
            print(
                f'[BackfillSummary] dry_run=0 candidates={len(rows)} updated={updated} '
                f'skipped={skipped} snapshot_fetches={snapshot_fetches} reused_fills={reused_fills}'
            )
    finally:
        conn.close()


if __name__ == '__main__':
    main()
