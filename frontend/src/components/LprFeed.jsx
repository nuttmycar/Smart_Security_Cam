import { useEffect, useState, useCallback } from 'react';
import { useSocket } from '../hooks/useSocket';
import { Link } from 'react-router-dom';
import api from '../utils/api';
import dayjs from 'dayjs';

export default function LprFeed({ maxItems = 30 }) {
  const { on, connected } = useSocket();
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [previewEvent, setPreviewEvent] = useState(null);
  const [previewType, setPreviewType] = useState('plate');

  const toImageUrl = (path) => {
    const raw = String(path || '').trim();
    if (!raw) return '';
    if (raw.startsWith('http') || raw.startsWith('data:')) return raw;

    // Some historical rows contain malformed paths like /uploads//ssc_image/...
    // Prefer serving those via /ssc_image to avoid 404s.
    const sscIdx = raw.indexOf('ssc_image/');
    if (sscIdx !== -1) return `/${raw.slice(sscIdx).replace(/^\/+/, '')}`;

    if (raw.startsWith('/')) return raw;
    if (raw.startsWith('ssc_image/')) return `/${raw}`;
    if (raw.startsWith('uploads/')) return `/${raw}`;
    return `/ssc_image/${raw.replace(/^\/+/, '')}`;
  };

  const openPreview = (ev) => {
    const plateSrc = toImageUrl(ev.image_plate);
    const sceneSrc = toImageUrl(ev.image_scene);
    if (!plateSrc && !sceneSrc) return;
    setPreviewType(plateSrc ? 'plate' : 'scene');
    setPreviewEvent(ev);
  };

  const closePreview = () => {
    setPreviewEvent(null);
    setPreviewType('plate');
  };

  const loadRecent = useCallback(async () => {
    try {
      const { data } = await api.get('/lpr', { params: { limit: maxItems, page: 1 } });
      setEvents(data.data ?? data.rows ?? []);
    } catch (_) {}
    finally { setLoading(false); }
  }, [maxItems]);

  useEffect(() => { loadRecent(); }, [loadRecent]);

  useEffect(() => {
    const off = on('lpr:new', (ev) => {
      setEvents((prev) => [ev, ...prev].slice(0, maxItems));
    });
    return off;
  }, [on, maxItems]);

  return (
    <div className="flex h-full flex-col gap-2 rounded-2xl app-card p-4 shadow-sm">
      <div className="flex items-center justify-between mb-1">
        <h2 className="text-sm font-semibold">LPR Live Feed</h2>
        <div className="flex items-center gap-2">
          <span className={`rounded-full px-2 py-0.5 text-xs ${connected ? 'bg-green-900 text-green-300' : 'bg-red-900 text-red-300'}`}>
            {connected ? 'live' : 'offline'}
          </span>
          <Link to="/lpr" className="text-xs font-medium text-blue-300 hover:text-blue-200">View all →</Link>
        </div>
      </div>
      <div className="overflow-y-auto flex-1 flex flex-col gap-1">
        {loading && <p className="mt-4 text-center text-xs text-gray-500">Loading…</p>}
        {!loading && events.length === 0 && <p className="mt-4 text-center text-xs text-gray-500">No events yet</p>}
        {events.map((ev, i) => (
          <button
            key={ev.id ?? i}
            type="button"
            className="flex w-full items-center justify-between rounded-xl app-card-soft px-3 py-2 text-xs text-left transition hover:brightness-110"
            onClick={() => openPreview(ev)}
          >
            <div className="flex items-center gap-2 min-w-0">
              {(ev.image_plate || ev.image_scene)
                ? (
                  <div
                    className="h-8 w-12 flex-shrink-0 rounded overflow-hidden app-card-soft"
                    title="Click row to preview"
                  >
                    <img src={toImageUrl(ev.image_plate || ev.image_scene)} alt="plate" className="h-8 w-12 object-cover" />
                  </div>
                )
                : <div className="flex h-8 w-12 flex-shrink-0 items-center justify-center rounded app-card-soft text-[10px] app-muted">LPR</div>
              }
              <div className="min-w-0">
                <span className="font-mono text-sm text-amber-600">{ev.plate_number}</span>
                {ev.province && <span className="ml-2 app-muted">{ev.province}</span>}
                <div className="flex items-center gap-1.5 mt-0.5">
                  <span className={`rounded px-1.5 py-0.5 text-[10px] ${ev.direction === 'entry' ? 'bg-green-900 text-green-300' : ev.direction === 'exit' ? 'bg-red-900 text-red-300' : 'bg-gray-700 text-gray-400'}`}>
                    {ev.direction ?? '-'}
                  </span>
                  <span className="text-[10px] app-muted">{ev.camera?.name ?? `Cam #${ev.camera_id}`}</span>
                </div>
              </div>
            </div>
            <div className="ml-2 flex-shrink-0 text-right app-muted">
              <div className="font-medium">{ev.confidence}%</div>
              <div>{dayjs(ev.captured_at).format('HH:mm:ss')}</div>
            </div>
          </button>
        ))}
      </div>

      {previewEvent && (() => {
        const plateSrc = toImageUrl(previewEvent.image_plate);
        const sceneSrc = toImageUrl(previewEvent.image_scene);
        const activeSrc = previewType === 'scene' ? (sceneSrc || plateSrc) : (plateSrc || sceneSrc);
        if (!activeSrc) return null;
        return (
          <div className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4" onClick={closePreview}>
            <div className="relative flex max-h-[92vh] max-w-[94vw] flex-col items-center gap-3" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!plateSrc}
                  onClick={() => setPreviewType('plate')}
                  className={`rounded-md px-3 py-1.5 text-xs ${previewType === 'plate' ? 'bg-blue-600 text-white' : 'bg-gray-700 text-gray-200'} ${!plateSrc ? 'cursor-not-allowed opacity-40' : ''}`}
                >
                  image_plate
                </button>
                <button
                  type="button"
                  disabled={!sceneSrc}
                  onClick={() => setPreviewType('scene')}
                  className={`rounded-md px-3 py-1.5 text-xs ${previewType === 'scene' ? 'bg-blue-600 text-white' : 'bg-gray-700 text-gray-200'} ${!sceneSrc ? 'cursor-not-allowed opacity-40' : ''}`}
                >
                  image_scene
                </button>
              </div>
              <img
                src={activeSrc}
                alt="lpr-preview"
                className="max-h-[84vh] max-w-[92vw] rounded-xl border border-gray-700"
              />
              <button
                type="button"
                onClick={closePreview}
                className="absolute right-0 top-0 rounded-full bg-black/60 px-3 py-1 text-white"
              >
                x
              </button>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
