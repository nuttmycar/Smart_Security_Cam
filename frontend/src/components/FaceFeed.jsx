import { useEffect, useState, useCallback } from 'react';
import { useSocket } from '../hooks/useSocket';
import { Link } from 'react-router-dom';
import api from '../utils/api';
import dayjs from 'dayjs';

function buildFaceHistoryLink(ev) {
  const params = new URLSearchParams();
  params.set('include_detection', '1');

  const sourceType = ev?.source_type || (ev?.object_type === 'human' ? 'detection' : 'face');
  params.set('source_type', sourceType);

  if (ev?.id != null) {
    const rawId = String(ev.id);
    const normalizedId = rawId.startsWith('d-') ? rawId.slice(2) : rawId;
    params.set('event_id', normalizedId);
  }

  if (ev?.camera_id) params.set('camera_id', String(ev.camera_id));
  if (ev?.person_id) params.set('person_id', String(ev.person_id));
  return `/face?${params.toString()}`;
}

function normalizeFaceLikeEvent(ev) {
  if (!ev) return null;
  const sourceType = ev.source_type || (ev.object_type === 'human' ? 'detection' : 'face');
  if (sourceType === 'detection') {
    return {
      ...ev,
      id: ev.id && String(ev.id).startsWith('d-') ? ev.id : `d-${ev.id}`,
      source_type: 'detection',
      image_face: ev.image_face || ev.image_crop || null,
      camera_id: ev.camera_id,
      person_id: ev.person_id,
      confidence: ev.confidence,
      captured_at: ev.captured_at,
      camera: ev.camera,
      person: ev.person,
    };
  }

  return {
    ...ev,
    source_type: 'face',
    image_face: ev.image_face || null,
  };
}

function mergeLatestEvents(prev, incoming, maxItems) {
  const next = [...incoming, ...prev];
  const mirroredDetectionIds = new Set(
    next
      .map((e) => e?.raw_payload?.detection_event_id)
      .filter((v) => Number.isInteger(v) || (typeof v === 'string' && /^\d+$/.test(v)))
      .map((v) => Number(v))
  );

  const deduped = [];
  const seen = new Set();
  for (const ev of next) {
    const sourceType = ev.source_type || 'face';
    const sourceId = sourceType === 'detection' ? Number(String(ev.id).replace(/^d-/, '')) : Number(ev.id);
    const key = `${sourceType}:${sourceId}`;
    if (seen.has(key)) continue;
    if (sourceType === 'detection' && mirroredDetectionIds.has(sourceId)) continue;
    seen.add(key);
    deduped.push(ev);
    if (deduped.length >= maxItems) break;
  }
  return deduped;
}

export default function FaceFeed({ maxItems = 30 }) {
  const { on, connected } = useSocket();
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);

  const loadRecent = useCallback(async () => {
    try {
      const { data } = await api.get('/face', { params: { limit: maxItems, page: 1, include_detection: 1 } });
      const normalized = (data.data ?? data.rows ?? []).map(normalizeFaceLikeEvent).filter(Boolean);
      setEvents(normalized);
    } catch (_) {}
    finally { setLoading(false); }
  }, [maxItems]);

  useEffect(() => { loadRecent(); }, [loadRecent]);

  useEffect(() => {
    const offFace = on('face:new', (ev) => {
      const normalized = normalizeFaceLikeEvent(ev);
      if (!normalized) return;
      setEvents((prev) => mergeLatestEvents(prev, [normalized], maxItems));
    });

    const offDetection = on('detection:new', (ev) => {
      if (ev?.object_type !== 'human') return;
      const normalized = normalizeFaceLikeEvent({ ...ev, source_type: 'detection' });
      if (!normalized) return;
      setEvents((prev) => mergeLatestEvents(prev, [normalized], maxItems));
    });

    return () => {
      offFace?.();
      offDetection?.();
    };
  }, [on, maxItems]);

  return (
    <div className="flex h-full flex-col gap-2 rounded-2xl app-card p-4 shadow-sm">
      <div className="flex items-center justify-between mb-1">
        <h2 className="text-sm font-semibold">Face Live Feed</h2>
        <div className="flex items-center gap-2">
          <span className={`rounded-full px-2 py-0.5 text-xs ${connected ? 'bg-green-900 text-green-300' : 'bg-red-900 text-red-300'}`}>
            {connected ? 'live' : 'offline'}
          </span>
          <Link to="/face" className="text-xs font-medium text-blue-300 hover:text-blue-200">View all →</Link>
        </div>
      </div>
      <div className="overflow-y-auto flex-1 flex flex-col gap-1">
        {loading && <p className="mt-4 text-center text-xs text-gray-500">Loading…</p>}
        {!loading && events.length === 0 && <p className="mt-4 text-center text-xs text-gray-500">No events yet</p>}
        {events.map((ev, i) => (
          <Link
            to={buildFaceHistoryLink(ev)}
            key={ev.id ?? i}
            className="flex items-center justify-between rounded-xl app-card-soft px-3 py-2 text-xs hover:brightness-110 transition"
            title="Open this event in Face History"
          >
            <div className="flex items-center gap-2 min-w-0">
              {ev.image_face
                ? <img src={ev.image_face} alt="face" className="h-10 w-10 flex-shrink-0 rounded-full object-cover app-card-soft" />
                : <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full app-card-soft app-muted">?</div>
              }
              <div className="min-w-0">
                <div className="truncate">
                  {ev.person?.name ?? (ev.person_id ? `Person #${ev.person_id}` : 'Unknown')}
                </div>
                <div className="text-[11px] app-muted flex items-center gap-1.5">
                  <span>{ev.camera?.name ?? `Cam #${ev.camera_id}`}</span>
                  <span className={`rounded px-1.5 py-0.5 ${ev.source_type === 'detection' ? 'bg-cyan-900 text-cyan-300' : 'bg-blue-900 text-blue-300'}`}>
                    {ev.source_type === 'detection' ? 'detection' : 'face'}
                  </span>
                </div>
              </div>
            </div>
            <div className="ml-2 flex-shrink-0 text-right app-muted">
              <div className={ev.person_id ? 'text-emerald-600' : 'text-amber-600'}>{ev.confidence}%</div>
              <div>{dayjs(ev.captured_at).format('HH:mm:ss')}</div>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
