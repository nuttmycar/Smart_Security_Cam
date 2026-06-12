import { useEffect, useState, useCallback, useRef } from 'react';
import api from '../utils/api';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
dayjs.extend(relativeTime);

const EMPTY_CAM = {
  name: '', ip: '', port: 80, username: 'admin', password: '',
  channel: 1, type: 'both', location: '', active: true,
};

function getRoleFromToken() {
  try {
    const token = localStorage.getItem('token');
    if (!token) return '';
    const payload = token.split('.')[1];
    if (!payload) return '';
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const decoded = JSON.parse(atob(base64));
    return decoded?.role || '';
  } catch {
    return '';
  }
}

function OnlineStatus({ lastSeen }) {
  if (!lastSeen) return <span className="w-2.5 h-2.5 rounded-full bg-gray-600 inline-block" title="Never connected" />;
  const mins = dayjs().diff(dayjs(lastSeen), 'minute');
  const color = mins < 2 ? 'bg-green-400' : mins < 10 ? 'bg-yellow-400' : 'bg-gray-500';
  return <span className={`w-2.5 h-2.5 rounded-full ${color} inline-block`} title={`Last seen ${dayjs(lastSeen).fromNow()}`} />;
}

function TypeBadge({ type }) {
  const colors = { lpr: 'bg-blue-800 text-blue-200', face: 'bg-purple-800 text-purple-200', both: 'bg-teal-800 text-teal-200' };
  return <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${colors[type] || 'bg-gray-700 text-gray-400'}`}>{type?.toUpperCase()}</span>;
}

function buildWsUrl(wsPath, wsPort) {
  const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
  if (wsPath) {
    return `${protocol}://${window.location.host}${wsPath}`;
  }
  if (wsPort) {
    return `${protocol}://${window.location.hostname}:${wsPort}`;
  }
  return '';
}

function JSMpegCanvasPlayer({ src, onError, fitMode = 'contain', onFitModeChange }) {
  const wrapperRef = useRef(null);
  const canvasRef = useRef(null);
  const playerRef = useRef(null);
  const onErrorRef = useRef(onError);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      const fsElement = document.fullscreenElement;
      setIsFullscreen(fsElement === wrapperRef.current);
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  useEffect(() => {
    const handleKeyDown = (event) => {
      const target = event.target;
      const isTyping = target && (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable
      );
      if (isTyping) return;

      const isSelfFullscreen = document.fullscreenElement === wrapperRef.current;
      const isHoveringSelf = wrapperRef.current?.matches(':hover');

      if (event.key.toLowerCase() === 'f' && (isSelfFullscreen || isHoveringSelf)) {
        event.preventDefault();
        toggleFullscreen();
      }

      if (event.key === 'Escape' && isSelfFullscreen) {
        setIsFullscreen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    if (!canvasRef.current || !src) return undefined;

    const JSMpeg = window.JSMpeg;
    if (!JSMpeg || !JSMpeg.Player) {
      onErrorRef.current?.('JSMpeg library not loaded.');
      return undefined;
    }

    try {
      playerRef.current = new JSMpeg.Player(src, {
        canvas: canvasRef.current,
        autoplay: true,
        audio: false,
      });
    } catch (err) {
      onErrorRef.current?.('Unable to initialize JSMpeg player for this stream.');
    }

    return () => {
      try {
        playerRef.current?.destroy();
      } catch (_err) {
        // no-op cleanup
      }
      playerRef.current = null;
    };
  }, [src]);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await wrapperRef.current?.requestFullscreen();
      } else if (document.fullscreenElement === wrapperRef.current) {
        await document.exitFullscreen();
      }
    } catch (_err) {
      onErrorRef.current?.('Unable to toggle fullscreen mode.');
    }
  };

  return (
    <div
      ref={wrapperRef}
      onDoubleClick={toggleFullscreen}
      className={`relative bg-black cursor-pointer select-none ${isFullscreen ? 'w-screen h-screen' : 'w-full h-52'}`}
    >
      <canvas
        ref={canvasRef}
        className="w-full h-full bg-black"
        style={{ objectFit: fitMode }}
      />
      <div className="absolute top-2 right-2 flex items-center gap-1">
        {/* Fit / Fill toggle */}
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onFitModeChange?.(fitMode === 'contain' ? 'cover' : 'contain'); }}
          className="p-1.5 rounded bg-black/70 text-gray-200 hover:bg-black/85"
          title={fitMode === 'contain' ? 'Switch to Fill mode' : 'Switch to Fit mode'}
        >
          {fitMode === 'contain' ? (
            // Fit icon: frame with arrows pointing inward
            <svg xmlns="http://www.w3.org/2000/svg" className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
            </svg>
          ) : (
            // Fill icon: arrows pointing outward
            <svg xmlns="http://www.w3.org/2000/svg" className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M8 3H5a2 2 0 0 0-2 2v3m0 8v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3m0-8V5a2 2 0 0 0-2-2h-3" />
            </svg>
          )}
        </button>
        {/* Fullscreen toggle */}
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); toggleFullscreen(); }}
          className="p-1.5 rounded bg-black/70 text-gray-200 hover:bg-black/85"
          title={isFullscreen ? 'Exit fullscreen (F / Esc)' : 'Fullscreen (F / double-click)'}
        >
          {isFullscreen ? (
            <svg xmlns="http://www.w3.org/2000/svg" className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3" />
            </svg>
          ) : (
            <svg xmlns="http://www.w3.org/2000/svg" className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
            </svg>
          )}
        </button>
      </div>
      <div className="absolute bottom-2 right-2 text-[10px] text-gray-400 bg-black/55 px-2 py-1 rounded pointer-events-none">
        {isFullscreen ? 'F / Esc: Exit' : 'F / dblclick: Fullscreen'}
      </div>
    </div>
  );
}

export default function CamerasPage() {
  const role = getRoleFromToken();
  const canManageCameras = role === 'super_admin' || role === 'admin';
  const [cameras, setCameras]         = useState([]);
  const [loading, setLoading]         = useState(true);
  const [editing, setEditing]         = useState(null);
  const [form, setForm]               = useState(EMPTY_CAM);
  const [saving, setSaving]           = useState(false);
  const [formError, setFormError]     = useState('');
  const [testResults, setTestResults] = useState({});

  const startBrowserStream = useCallback(async (cam, opts = {}) => {
    const streamMode = opts.mode || 'full';
    const streamSource = opts.source || 'auto';

    setTestResults(r => ({
      ...r,
      [cam.id]: {
        ...r[cam.id],
        loadingStream: true,
        streamError: '',
      },
    }));

    try {
      const { data } = await api.get(`/cameras/${cam.id}/browser-stream`, {
        params: {
          mode: streamMode,
          source: streamSource,
        },
      });
      setTestResults(r => ({
        ...r,
        [cam.id]: {
          ...r[cam.id],
          loadingStream: false,
          streamError: '',
          streamUrl: buildWsUrl(data.wsPath, data.wsPort),
          streamSource,
          streamMode,
          selectedProfile: data.selectedProfile || streamSource,
          ffmpegProfile: data.ffmpegProfile || streamMode,
        },
      }));
    } catch (err) {
      const message = err.response?.data?.message || 'Unable to start full live stream';
      setTestResults(r => ({
        ...r,
        [cam.id]: {
          ...r[cam.id],
          loadingStream: false,
          streamError: message,
          streamUrl: '',
          streamSource,
          streamMode,
        },
      }));
    }
  }, []);

  const setLiveMode = useCallback(async (cam, mode) => {
    setTestResults(r => ({
      ...r,
      [cam.id]: {
        ...r[cam.id],
        liveMode: mode,
        live: true,
        streamError: '',
        ...(mode === 'full' ? {} : { loadingStream: false }),
      },
    }));

    if (mode === 'full') {
      const source = testResults[cam.id]?.streamSource || 'auto';
      await startBrowserStream(cam, { mode, source });
    }
  }, [startBrowserStream, testResults]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/cameras');
      setCameras(data);
    } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load]);

  const openNew    = () => { setEditing('new'); setForm(EMPTY_CAM); setFormError(''); };
  const openEdit   = (cam) => { setEditing(cam); setForm({ ...cam, password: '' }); setFormError(''); };
  const closeModal = () => { setEditing(null); setFormError(''); };
  const setField   = (field, value) => setForm(f => ({ ...f, [field]: value }));

  const save = async (e) => {
    e.preventDefault(); setSaving(true); setFormError('');
    if (!canManageCameras) {
      setFormError('Only admin/super_admin can add or edit cameras.');
      setSaving(false);
      return;
    }
    try {
      if (editing === 'new') await api.post('/cameras', form);
      else await api.put(`/cameras/${editing.id}`, form);
      closeModal(); load();
    } catch (err) {
      if (err.response?.status === 403) {
        setFormError('Only admin/super_admin can add or edit cameras.');
      } else {
        setFormError(err.response?.data?.message || 'Save failed');
      }
    } finally { setSaving(false); }
  };

  const remove = async (cam) => {
    if (!confirm(`Delete camera "${cam.name}"?`)) return;
    await api.delete(`/cameras/${cam.id}`);
    load();
  };

  const toggleActive = async (cam) => {
    await api.put(`/cameras/${cam.id}`, { active: !cam.active });
    load();
  };

  const testConnection = useCallback(async (cam, opts = {}) => {
    const { silent = false, keepLive = true } = opts;
    const prev = testResults[cam.id] || {};
    const nextMode = prev.liveMode || 'snap';
    setTestResults(r => {
      const prev = r[cam.id] || {};
      return {
        ...r,
        [cam.id]: {
          ...prev,
          loading: true,
          error: '',
          live: keepLive && prev.live !== false,
          liveMode: prev.liveMode || 'snap',
          intervalSec: prev.intervalSec || 4,
        },
      };
    });
    try {
      const { data } = await api.post(`/cameras/${cam.id}/test`);
      setTestResults(r => ({
        ...r,
        [cam.id]: {
          loading: false,
          ok: true,
          info: data.info,
          snapshot: data.snapshot || null,
          caption: data.caption || null,
          error: '',
          live: keepLive,
          liveMode: nextMode,
          intervalSec: r[cam.id]?.intervalSec || 4,
          streamUrl: r[cam.id]?.streamUrl || '',
          streamError: '',
          loadingStream: false,
          lastUpdatedAt: Date.now(),
        },
      }));
      if (keepLive && nextMode === 'full') {
        const source = (testResults[cam.id]?.streamSource) || 'auto';
        await startBrowserStream(cam, { mode: nextMode, source });
      }
      if (!silent) load();
    } catch (err) {
      const msg = err.response?.data?.error || err.response?.data?.message || 'Connection failed';
      setTestResults(r => {
        const prev = r[cam.id] || {};
        return {
          ...r,
          [cam.id]: {
            ...prev,
            loading: false,
            ok: false,
            error: msg,
            live: false,
          },
        };
      });
    }
  }, [load, startBrowserStream, testResults]);

  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();
      Object.entries(testResults).forEach(([id, tr]) => {
        if (!tr?.live || !tr?.ok || tr?.loading || tr?.liveMode === 'full') return;

        const intervalMs = Math.max(1, Number(tr.intervalSec) || 4) * 1000;
        if (now - (tr.lastUpdatedAt || 0) < intervalMs) return;

        const cam = cameras.find(c => c.id === Number(id));
        if (cam?.active) {
          testConnection(cam, { silent: true, keepLive: true });
        }
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [cameras, testResults, testConnection]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <h1 className="text-xl font-bold flex-1">Cameras</h1>
        <span className="text-xs app-muted">{cameras.filter(c => c.active).length} active / {cameras.length} total</span>
        <button onClick={load} className="text-xs app-btn-secondary px-3 py-1.5 rounded-lg transition-colors">Refresh</button>
        {canManageCameras ? (
          <button onClick={openNew} className="app-btn-primary px-4 py-1.5 rounded-lg text-sm font-medium transition-colors">+ Add Camera</button>
        ) : (
          <span className="text-xs app-muted">Viewer/Operator cannot add cameras</span>
        )}
      </div>

      {loading && cameras.length === 0 ? (
        <p className="text-gray-600 text-sm">Loading...</p>
      ) : cameras.length === 0 ? (
        <div className="app-card rounded-xl p-10 text-center app-muted">
          <p className="text-4xl mb-3">camera</p>
          <p>No cameras configured yet.</p>
          {canManageCameras && (
            <button onClick={openNew} className="mt-4 app-btn-primary px-6 py-2 rounded-lg text-sm">Add your first camera</button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {cameras.map(cam => {
            const tr = testResults[cam.id];
            return (
              <div key={cam.id} className={`app-card rounded-xl p-4 flex flex-col gap-3 border ${cam.active ? 'border-[var(--app-border)]' : 'border-[var(--app-border)]/50 opacity-60'}`}>
                <div className="flex items-start gap-2">
                  <OnlineStatus lastSeen={cam.last_seen} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-semibold text-gray-100 truncate">{cam.name}</p>
                      <TypeBadge type={cam.type} />
                    </div>
                    <p className="text-xs text-gray-500 font-mono">{cam.ip}:{cam.port}</p>
                    {cam.location && <p className="text-xs text-gray-600 truncate">{cam.location}</p>}
                  </div>
                  <span className={`text-[10px] px-2 py-0.5 rounded-full shrink-0 ${cam.active ? 'bg-green-900 text-green-400' : 'bg-gray-800 text-gray-500'}`}>
                    {cam.active ? 'enabled' : 'disabled'}
                  </span>
                </div>
                <p className="text-xs text-gray-600">
                  {cam.last_seen
                    ? `Last seen: ${dayjs(cam.last_seen).format('DD/MM/YY HH:mm:ss')} (${dayjs(cam.last_seen).fromNow()})`
                    : 'Never connected'}
                </p>
                {tr && !tr.loading && (
                  <div className={`text-xs rounded-lg px-3 py-2 ${tr.ok ? 'bg-green-900/40 text-green-300' : 'bg-red-900/40 text-red-400'}`}>
                    {tr.ok ? `Connected: ${tr.info?.model} | FW ${tr.info?.firmwareVersion}` : `Failed: ${tr.error}`}
                  </div>
                )}

                {tr?.ok && (
                  <div className="flex items-center gap-2 text-[11px] text-gray-300 bg-gray-950/70 rounded-lg px-3 py-2 border border-gray-800">
                    <span className="text-gray-400">Mode</span>
                    <select
                      value={tr.liveMode || 'snap'}
                      onChange={(e) => setLiveMode(cam, e.target.value)}
                      className="bg-gray-800 rounded px-2 py-1 text-[11px] focus:outline-none"
                    >
                      <option value="snap">Mini Live</option>
                      <option value="full">Full Live</option>
                    </select>
                    <span className="text-gray-400">RTSP</span>
                    <select
                      value={tr.streamSource || 'auto'}
                      onChange={async (e) => {
                        const source = e.target.value;
                        setTestResults(r => ({
                          ...r,
                          [cam.id]: {
                            ...r[cam.id],
                            streamSource: source,
                          },
                        }));

                        if ((tr.liveMode || 'snap') === 'full') {
                          await startBrowserStream(cam, { mode: 'full', source });
                        }
                      }}
                      className="bg-gray-800 rounded px-2 py-1 text-[11px] focus:outline-none"
                    >
                      <option value="auto">Auto</option>
                      <option value="sub">Sub (102)</option>
                      <option value="main">Main (101)</option>
                    </select>
                    {(tr.liveMode || 'snap') === 'snap' && (
                      <>
                        <span className="text-gray-400">Snap every</span>
                        <input
                          type="number"
                          min="1"
                          max="30"
                          value={tr.intervalSec || 4}
                          onChange={(e) => setTestResults(r => ({
                            ...r,
                            [cam.id]: {
                              ...r[cam.id],
                              intervalSec: Math.max(1, Math.min(30, Number(e.target.value) || 1)),
                            },
                          }))}
                          className="w-16 bg-gray-800 rounded px-2 py-1 text-[11px] focus:outline-none"
                        />
                        <span className="text-gray-400">sec</span>
                      </>
                    )}
                  </div>
                )}

                {tr?.ok && (tr.liveMode || 'snap') === 'full' && (
                  <div className="rounded-lg border border-gray-800 overflow-hidden bg-black/30">
                    {tr.loadingStream && <div className="w-full h-52 grid place-items-center text-sm text-gray-400">Starting RTSP transcoder...</div>}
                    {!tr.loadingStream && !tr.streamError && tr.streamUrl && (
                      <JSMpegCanvasPlayer
                        src={tr.streamUrl}
                        fitMode={tr.fitMode || 'contain'}
                        onFitModeChange={(mode) => setTestResults(r => ({
                          ...r,
                          [cam.id]: { ...r[cam.id], fitMode: mode },
                        }))}
                        onError={(message) => setTestResults(r => ({
                          ...r,
                          [cam.id]: {
                            ...r[cam.id],
                            streamError: message,
                          },
                        }))}
                      />
                    )}
                    <div className="px-3 py-2 text-[11px] text-gray-300 bg-black/40">
                      {tr.streamError || 'Full Live: RTSP -> FFmpeg -> MPEG1 over WebSocket -> JSMpeg canvas.'}
                    </div>
                    {!tr.streamError && (
                      <div className="px-3 py-1.5 text-[10px] text-teal-300 bg-black/50 border-t border-gray-800">
                        Source: {tr.selectedProfile || tr.streamSource || 'auto'} | FFmpeg profile: {tr.ffmpegProfile || 'full'}
                      </div>
                    )}
                  </div>
                )}

                {tr?.ok && (tr.liveMode || 'snap') !== 'full' && tr.snapshot && (
                  <div className="rounded-lg border border-gray-800 overflow-hidden bg-black/30">
                    <img src={tr.snapshot} alt={`Live preview ${cam.name}`} className="w-full h-40 object-cover" />
                    <div className="px-3 py-2 text-[11px] text-gray-300 bg-black/40">
                      Live Caption: {tr.caption?.camera || cam.name} | {tr.caption?.model || tr.info?.model || 'Unknown model'} | {dayjs(tr.caption?.timestamp || new Date()).format('DD/MM/YY HH:mm:ss')}
                    </div>
                    <div className="px-3 py-1.5 text-[10px] text-teal-300 bg-black/50 border-t border-gray-800">
                      Mini Live: auto refresh every {tr.intervalSec || 4}s
                    </div>
                  </div>
                )}
                <div className="flex gap-1.5 mt-auto">
                  <button onClick={() => testConnection(cam, { silent: false, keepLive: true })} disabled={tr?.loading || !canManageCameras}
                    className="flex-1 text-xs bg-teal-900/50 hover:bg-teal-800/70 text-teal-300 rounded-lg py-1.5 transition-colors disabled:opacity-40">
                    {tr?.loading ? 'Testing...' : 'Test'}
                  </button>
                  <button onClick={() => toggleActive(cam)} disabled={!canManageCameras}
                    className={`flex-1 text-xs rounded-lg py-1.5 transition-colors ${cam.active ? 'bg-yellow-900/40 hover:bg-yellow-800/60 text-yellow-400' : 'bg-green-900/40 hover:bg-green-800/60 text-green-400'}`}>
                    {cam.active ? 'Disable' : 'Enable'}
                  </button>
                  <button onClick={() => openEdit(cam)} disabled={!canManageCameras} className="flex-1 text-xs bg-gray-800 hover:bg-gray-700 rounded-lg py-1.5 transition-colors disabled:opacity-40">Edit</button>
                  <button onClick={() => remove(cam)} disabled={!canManageCameras} className="text-xs bg-red-900/30 hover:bg-red-800/50 text-red-400 rounded-lg px-3 py-1.5 transition-colors disabled:opacity-40">X</button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {editing && (
        <div className="fixed inset-0 bg-black/75 flex items-center justify-center z-50 p-4">
          <form onSubmit={save} className="app-card rounded-2xl p-6 w-full max-w-lg flex flex-col gap-3 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-1">
              <h2 className="font-bold text-lg">{editing === 'new' ? 'Add Camera' : `Edit ${editing.name}`}</h2>
              <button type="button" onClick={closeModal} className="text-gray-500 hover:text-gray-300 text-2xl leading-none">&times;</button>
            </div>
            {formError && <p className="text-red-400 text-sm bg-red-900/20 rounded px-3 py-2">{formError}</p>}
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2 flex flex-col gap-1">
                <label className="text-xs text-gray-400">Camera Name *</label>
                <input required type="text" value={form.name} onChange={e => setField('name', e.target.value)}
                  placeholder="e.g. Front Gate LPR"
                  className="app-input rounded-lg px-3 py-2 text-sm" />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-xs text-gray-400">IP Address *</label>
                <input required type="text" value={form.ip} onChange={e => setField('ip', e.target.value)}
                  placeholder="192.168.1.100"
                  className="app-input rounded-lg px-3 py-2 text-sm font-mono" />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-xs text-gray-400">HTTP Port</label>
                <input type="number" value={form.port} onChange={e => setField('port', Number(e.target.value))}
                  className="app-input rounded-lg px-3 py-2 text-sm" />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-xs text-gray-400">Username</label>
                <input type="text" value={form.username} onChange={e => setField('username', e.target.value)}
                  className="app-input rounded-lg px-3 py-2 text-sm" />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-xs text-gray-400">{editing === 'new' ? 'Password *' : 'Password (blank=keep)'}</label>
                <input type="password" value={form.password} onChange={e => setField('password', e.target.value)}
                  required={editing === 'new'}
                  className="app-input rounded-lg px-3 py-2 text-sm" />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-xs text-gray-400">Channel</label>
                <input type="number" value={form.channel} onChange={e => setField('channel', Number(e.target.value))}
                  className="app-input rounded-lg px-3 py-2 text-sm" />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-xs text-gray-400">Type</label>
                <select value={form.type} onChange={e => setField('type', e.target.value)}
                  className="app-input rounded-lg px-3 py-2 text-sm">
                  <option value="lpr">LPR Only</option>
                  <option value="face">Face Only</option>
                  <option value="both">LPR + Face</option>
                </select>
              </div>
              <div className="col-span-2 flex flex-col gap-1">
                <label className="text-xs text-gray-400">Location / Description</label>
                <input type="text" value={form.location} onChange={e => setField('location', e.target.value)}
                  placeholder="e.g. Building A Entrance"
                  className="app-input rounded-lg px-3 py-2 text-sm" />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm text-gray-300 cursor-pointer">
              <input type="checkbox" checked={form.active} onChange={e => setField('active', e.target.checked)} className="accent-blue-500 w-4 h-4" />
              Enable camera (SDK bridge will connect automatically)
            </label>
            <div className="flex gap-3 pt-2">
              <button type="button" onClick={closeModal} className="flex-1 app-btn-secondary rounded-lg py-2 text-sm transition-colors">Cancel</button>
              <button type="submit" disabled={saving} className="flex-1 app-btn-primary disabled:opacity-50 rounded-lg py-2 text-sm font-semibold transition-colors">
                {saving ? 'Saving...' : editing === 'new' ? 'Add Camera' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}