import { useEffect, useState, useRef, useCallback } from 'react';
import { useLocation } from 'react-router-dom';
import api from '../utils/api';
import dayjs from 'dayjs';
import { useSocket } from '../hooks/useSocket';
import FaceHistoryChart from '../components/FaceHistoryChart';

function exportFaceCSV(rows) {
  const header = 'ID,Person,Department,Status,Confidence,Camera,Time\n';
  const body = rows.map(r =>
    [r.id, r.person?.name ?? 'Unknown', r.person?.department ?? '',
     r.person?.status ?? '', r.confidence,
     r.camera?.name ?? r.camera_id, dayjs(r.captured_at).format('YYYY-MM-DD HH:mm:ss')].join(',')
  ).join('\n');
  const blob = new Blob([header + body], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `face_${dayjs().format('YYYYMMDD_HHmmss')}.csv`;
  a.click();
}

async function exportFacePDF(rows, options = {}) {
  const { orientation = 'landscape', filters = {} } = options;
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation, unit: 'pt', format: 'a4' });
  const marginLeft = 28;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const maxWidth = pageWidth - (marginLeft * 2);

  const cols = [
    { key: 'id', label: 'ID', width: 52 },
    { key: 'person', label: 'Person', width: 118 },
    { key: 'dept', label: 'Department', width: 96 },
    { key: 'status', label: 'Status', width: 76 },
    { key: 'conf', label: 'Confidence', width: 76 },
    { key: 'camera', label: 'Camera', width: 132 },
    { key: 'time', label: 'Time', width: 160 },
  ];

  let y = 34;
  doc.setFontSize(14);
  doc.text('Face Log Report', marginLeft, y);
  doc.setFontSize(9);
  doc.text(`Generated: ${dayjs().format('YYYY-MM-DD HH:mm:ss')}`, pageWidth - 190, y);
  y += 14;

  const filterParts = [
    `Camera: ${filters.cameraName || 'All'}`,
    `From: ${filters.from || '-'}`,
    `To: ${filters.to || '-'}`,
    `Name: ${filters.search || '-'}`,
    `MinConf: ${filters.minConf || '-'}`,
    `Sort: ${filters.sortOrder || 'DESC'}`,
  ];
  doc.setFontSize(8);
  doc.text(filterParts.join('   |   '), marginLeft, y);
  y += 12;

  doc.setDrawColor(180);
  doc.line(marginLeft, y, pageWidth - marginLeft, y);
  y += 12;

  const drawHeader = () => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    let x = marginLeft;
    cols.forEach((c) => {
      doc.text(c.label, x, y);
      x += c.width;
    });
    y += 6;
    doc.line(marginLeft, y, pageWidth - marginLeft, y);
    y += 10;
    doc.setFont('helvetica', 'normal');
  };

  const ellipsis = (text, width) => {
    const raw = String(text ?? '');
    const fitted = doc.splitTextToSize(raw, width - 4);
    if (fitted.length <= 1) return fitted[0] || '';
    let line = String(fitted[0] || '');
    while (line.length > 0 && doc.getTextWidth(`${line}...`) > (width - 4)) {
      line = line.slice(0, -1);
    }
    return `${line}...`;
  };

  drawHeader();

  rows.forEach((r, idx) => {
    if (y > pageHeight - 24) {
      doc.addPage();
      y = 34;
      drawHeader();
    }

    const values = {
      id: r.id,
      person: r.person?.name ?? 'Unknown',
      dept: r.person?.department ?? '-',
      status: r.person?.status ?? '-',
      conf: `${r.confidence ?? 0}%`,
      camera: r.camera?.name ?? r.camera_id ?? '-',
      time: dayjs(r.captured_at).format('YYYY-MM-DD HH:mm:ss'),
    };

    let x = marginLeft;
    cols.forEach((c) => {
      const txt = ellipsis(values[c.key], c.width);
      doc.text(String(txt), x, y);
      x += c.width;
    });

    if (idx < rows.length - 1) {
      doc.setDrawColor(230);
      doc.line(marginLeft, y + 4, Math.min(marginLeft + maxWidth, pageWidth - marginLeft), y + 4);
    }
    y += 14;
  });

  doc.save(`face_${dayjs().format('YYYYMMDD_HHmmss')}.pdf`);
}

function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  out.push(cur.trim());
  return out;
}

function parseBulkPersonText(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length) return [];

  const rows = lines.map(parseCsvLine);
  const first = rows[0].map((c) => c.toLowerCase());
  const hasHeader = first[0] === 'name' || first[1] === 'employee_id' || first[1] === 'employee id';
  const dataRows = hasHeader ? rows.slice(1) : rows;

  return dataRows.map((cols) => ({
    name: cols[0] || '',
    employee_id: cols[1] || '',
    department: cols[2] || '',
    notes: cols[3] || '',
  }));
}

const PERSON_STATUS_STYLE = {
  blacklist: 'bg-red-600 text-white',
  watchlist: 'bg-orange-500 text-white',
  vip:       'bg-yellow-500 text-black',
  staff:     'bg-blue-600 text-white',
};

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

// ─── Live View Panel (read-only, shown on Face History main page) ─────────────
function LiveViewPanel({ cameras, latestEvent, onCapture }) {
  const canvasRef  = useRef(null);
  const playerRef  = useRef(null);
  const panelRef   = useRef(null);
  const frameCanvasRef = useRef(null);
  const [open,     setOpen]     = useState(true);
  const [camId,    setCamId]    = useState('');
  const [stream,   setStream]   = useState({ loading: false, url: '', error: '' });
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Auto-select first active camera
  useEffect(() => {
    const first = cameras.find(c => c.active);
    if (first && !camId) setCamId(String(first.id));
  }, [cameras]);

  const startStream = async () => {
    if (!camId) return;
    setStream({ loading: true, url: '', error: '' });
    try {
      const { data } = await api.get(`/cameras/${camId}/browser-stream`, {
        params: { mode: 'mini', source: 'auto' },
      });
      setStream({ loading: false, url: buildWsUrl(data.wsPath, data.wsPort), error: '' });
    } catch (err) {
      setStream({ loading: false, url: '', error: err.response?.data?.message || 'Unable to start stream' });
    }
  };

  const stopStream = () => {
    try { playerRef.current?.destroy(); } catch (_e) {}
    playerRef.current = null;
    frameCanvasRef.current = null;
    setStream({ loading: false, url: '', error: '' });
  };

  const captureFrame = () => {
    const fc = frameCanvasRef.current;
    if (!fc) {
      setStream((s) => ({ ...s, error: 'No frame available yet. Start stream and wait a moment.' }));
      return;
    }
    try {
      const dataUrl = fc.toDataURL('image/jpeg', 0.92);
      if (!dataUrl || dataUrl.length < 200) {
        setStream((s) => ({ ...s, error: 'No frame available yet. Start stream and wait a moment.' }));
        return;
      }
      onCapture?.(dataUrl);
    } catch (_err) {
      setStream((s) => ({ ...s, error: 'Capture failed.' }));
    }
  };

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await panelRef.current?.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch (_err) {
      setStream((s) => ({ ...s, error: 'Fullscreen is not available in this browser.' }));
    }
  };

  // Start/destroy JSMpeg player when URL changes
  useEffect(() => {
    if (!stream.url || !canvasRef.current) return;
    const JSMpeg = window.JSMpeg;
    if (!JSMpeg?.Player) {
      setStream(s => ({ ...s, error: 'JSMpeg not loaded' }));
      return;
    }
    const fc = document.createElement('canvas');
    fc.width = 640;
    fc.height = 360;
    frameCanvasRef.current = fc;
    const fctx = fc.getContext('2d');

    try {
      playerRef.current = new JSMpeg.Player(stream.url, {
        canvas: canvasRef.current,
        autoplay: true,
        audio: false,
        onVideoDecode: () => {
          try {
            const src = canvasRef.current;
            if (!src) return;
            if (fc.width !== src.width || fc.height !== src.height) {
              fc.width = src.width || 640;
              fc.height = src.height || 360;
            }
            fctx.drawImage(src, 0, 0);
          } catch (_e) { /* ignore */ }
        },
      });
    } catch (_err) {
      setStream(s => ({ ...s, error: 'Unable to start stream' }));
    }
    return () => {
      try { playerRef.current?.destroy(); } catch (_e) {}
      playerRef.current = null;
      frameCanvasRef.current = null;
    };
  }, [stream.url]);

  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  const activeCameras = cameras.filter(c => c.active);

  return (
    <div
      ref={panelRef}
      className={`app-card border border-[var(--app-border)] rounded-xl overflow-hidden ${isFullscreen ? 'w-screen h-screen rounded-none border-0' : ''}`}
    >
      {/* Header */}
      <div className="flex items-center gap-3 px-4 py-3 border-b border-[var(--app-border)]">
        <button
          onClick={() => setOpen(v => !v)}
          className="app-muted hover:text-white text-xs font-medium flex items-center gap-1.5"
        >
          <span className={`inline-block transition-transform ${open ? 'rotate-90' : ''}`}>▶</span>
          Live View
        </button>
        <div className="flex items-center gap-2 flex-1 flex-wrap">
          <select
            value={camId}
            onChange={e => { setCamId(e.target.value); stopStream(); }}
            className="app-input rounded-lg px-3 py-1 text-sm focus:outline-none"
          >
            <option value="">Select camera</option>
            {activeCameras.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          {!stream.url ? (
            <button
              onClick={startStream}
              disabled={!camId || stream.loading}
              className="px-3 py-1 text-sm rounded-lg bg-teal-700 hover:bg-teal-600 disabled:opacity-50"
            >
              {stream.loading ? 'Starting…' : 'Start'}
            </button>
          ) : (
            <button
              onClick={stopStream}
              className="px-3 py-1 text-sm rounded-lg app-btn-secondary"
            >
              Stop
            </button>
          )}
          {stream.error && <span className="text-xs text-red-400">{stream.error}</span>}

        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              stopStream();
              startStream();
            }}
            disabled={!camId}
            className="px-3 py-1 text-xs rounded-lg bg-indigo-700 hover:bg-indigo-600 disabled:opacity-50"
          >
            Refresh
          </button>
          <button
            onClick={toggleFullscreen}
            className="px-3 py-1 text-xs rounded-lg app-btn-secondary"
          >
            {isFullscreen ? 'Exit Full Screen' : 'Full Screen'}
          </button>
        </div>

        {/* Latest face badge */}
        {latestEvent && (
          <div className="flex items-center gap-2 bg-blue-900/40 border border-blue-800 rounded-lg px-3 py-1">
            {latestEvent.image_face
              ? <img src={latestEvent.image_face} alt="face" className="w-6 h-6 rounded-full object-cover" />
              : <div className="w-6 h-6 rounded-full app-card-soft flex items-center justify-center app-muted text-[10px]">?</div>}
            <div className="text-xs">
              <p className="text-blue-300 font-medium">{latestEvent.person?.name ?? 'Unknown'}</p>
              <p className="app-muted text-xs">{dayjs(latestEvent.captured_at).format('HH:mm:ss')}</p>
            </div>
          </div>
        )}
      </div>

      {/* Canvas area */}
      {open && (
        <div className="bg-black p-3">
          <div className="relative w-full aspect-video bg-black rounded-lg overflow-hidden border border-[var(--app-border)]">
            <canvas
              ref={canvasRef}
              className="absolute inset-0 w-full h-full"
              style={{ display: stream.url ? 'block' : 'none' }}
            />

            {!stream.url && !stream.loading && (
              <div className="absolute inset-0 flex items-center justify-center app-muted text-sm px-4 text-center">
                Select a camera and press Start to preview live feed (16:9)
              </div>
            )}

            {stream.loading && (
              <div className="absolute inset-0 flex items-center justify-center app-muted text-sm">
                Connecting...
              </div>
            )}

            {stream.url && (
              <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2 bg-black/45 border border-[var(--app-border)] rounded-lg px-3 py-2">
                <span className="text-xs text-white">Live stream running</span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={captureFrame}
                    className="px-2.5 py-1 text-xs rounded bg-emerald-700 hover:bg-emerald-600"
                  >
                    Capture
                  </button>
                  <button
                    onClick={stopStream}
                    className="px-2.5 py-1 text-xs rounded app-btn-secondary"
                  >
                    Stop
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function CapturePreviewPanel({ capturedImage, onClear, onLinkPerson }) {
  const [cropSource, setCropSource] = useState(null);

  const openCropForPerson = () => {
    if (!capturedImage) return;
    setCropSource(capturedImage);
  };

  const handleCropAndLink = (b64) => {
    setCropSource(null);
    onLinkPerson?.(b64);
  };

  const cancelCrop = () => setCropSource(null);

  return (
    <div className="app-card border border-[var(--app-border)] rounded-xl overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--app-border)]">
        <h3 className="text-sm font-medium">Capture Window</h3>
        <div className="flex items-center gap-2">
          {capturedImage && (
            <a
              href={capturedImage}
              download={`capture_${new Date().toISOString().replace(/[:.]/g, '-')}.jpg`}
              className="app-btn-secondary text-[11px] px-2 py-0.5 rounded"
            >
              Download
            </a>
          )}
          {capturedImage && (
            <button
              type="button"
              onClick={openCropForPerson}
              className="px-2 py-0.5 rounded text-[11px] bg-green-700 hover:bg-green-600"
              title="Crop captured image and link to new Person"
            >
              Crop & Link Person
            </button>
          )}
          <button
            onClick={onClear}
            className="app-btn-secondary text-[11px] px-2 py-0.5 rounded"
          >
            Clear
          </button>
        </div>
      </div>

      <div className="bg-black p-3">
        <div className="relative w-full aspect-video rounded-lg overflow-hidden border border-[var(--app-border)] bg-black">
          {capturedImage ? (
            <img src={capturedImage} alt="captured" className="w-full h-full object-cover" />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center text-xs app-muted px-3 text-center">
              No capture yet (press Capture in Live View)
            </div>
          )}
        </div>

        {cropSource && (
          <CropEditor
            imageSrc={cropSource}
            onConfirm={handleCropAndLink}
            onCancel={cancelCrop}
          />
        )}
      </div>
    </div>
  );
}

function LiveCaptureCanvas({ streamUrl, onCapture, onError }) {
  const canvasRef = useRef(null);
  const playerRef = useRef(null);
  // hidden canvas that always holds the last decoded frame
  const frameCanvasRef = useRef(null);

  useEffect(() => {
    if (!streamUrl || !canvasRef.current) return undefined;

    const JSMpeg = window.JSMpeg;
    if (!JSMpeg || !JSMpeg.Player) {
      onError?.('JSMpeg not loaded');
      return undefined;
    }

    // create an off-screen canvas to store each decoded frame
    const fc = document.createElement('canvas');
    fc.width = 640;
    fc.height = 360;
    frameCanvasRef.current = fc;
    const fctx = fc.getContext('2d');

    try {
      playerRef.current = new JSMpeg.Player(streamUrl, {
        canvas: canvasRef.current,
        autoplay: true,
        audio: false,
        // copy every decoded frame into the off-screen canvas
        onVideoDecode: () => {
          try {
            const src = canvasRef.current;
            if (!src) return;
            if (fc.width !== src.width || fc.height !== src.height) {
              fc.width = src.width || 640;
              fc.height = src.height || 360;
            }
            fctx.drawImage(src, 0, 0);
          } catch (_e) { /* ignore */ }
        },
      });
    } catch (_err) {
      onError?.('Unable to start live stream preview');
    }

    return () => {
      try { playerRef.current?.destroy(); } catch (_e) { /* no-op */ }
      playerRef.current = null;
      frameCanvasRef.current = null;
    };
  }, [streamUrl, onError]);

  const capture = () => {
    const fc = frameCanvasRef.current;
    if (!fc) { onError?.('No frame available yet — wait for stream to start'); return; }
    try {
      const dataUrl = fc.toDataURL('image/jpeg', 0.92);
      if (!dataUrl || dataUrl.length < 200) {
        onError?.('No frame available yet — wait for stream to start');
        return;
      }
      onCapture?.(dataUrl);
    } catch (err) {
      onError?.('Capture failed: ' + err.message);
    }
  };

  return (
    <div className="rounded-lg border border-[var(--app-border)] overflow-hidden bg-black">
      <canvas ref={canvasRef} className="w-full h-44 bg-black" />
      <div className="px-3 py-2 bg-black/60 border-t border-[var(--app-border)] flex items-center justify-between">
        <span className="text-[11px] app-muted">Live CCTV Preview</span>
        <button type="button" onClick={capture} className="app-btn-primary px-3 py-1 rounded text-xs">
          Capture
        </button>
      </div>
    </div>
  );
}

// ─── Crop Editor ──────────────────────────────────────────────────────────────
function CropEditor({ imageSrc, onConfirm, onCancel }) {
  const imgRef = useRef(null);
  const containerRef = useRef(null);
  const [crop, setCrop] = useState({ x: 10, y: 10, w: 80, h: 80 });

  const clamp = (v, mn, mx) => Math.max(mn, Math.min(mx, v));
  const MIN = 10;

  const onMouseDown = (e, type) => {
    e.preventDefault();
    e.stopPropagation();
    const rect = containerRef.current.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const sc = { ...crop };

    const move = (ev) => {
      const dx = ((ev.clientX - startX) / rect.width) * 100;
      const dy = ((ev.clientY - startY) / rect.height) * 100;
      setCrop(() => {
        let { x, y, w, h } = sc;
        if (type === 'move') {
          x = clamp(x + dx, 0, 100 - w);
          y = clamp(y + dy, 0, 100 - h);
        } else if (type === 'se') {
          w = clamp(w + dx, MIN, 100 - x);
          h = clamp(h + dy, MIN, 100 - y);
        } else if (type === 'sw') {
          const nx = clamp(x + dx, 0, x + w - MIN);
          w = clamp(w - (nx - x), MIN, 100); x = nx;
          h = clamp(h + dy, MIN, 100 - y);
        } else if (type === 'ne') {
          const ny = clamp(y + dy, 0, y + h - MIN);
          h = clamp(h - (ny - y), MIN, 100); y = ny;
          w = clamp(w + dx, MIN, 100 - x);
        } else if (type === 'nw') {
          const nx = clamp(x + dx, 0, x + w - MIN);
          const ny = clamp(y + dy, 0, y + h - MIN);
          w = clamp(w - (nx - x), MIN, 100); x = nx;
          h = clamp(h - (ny - y), MIN, 100); y = ny;
        }
        return { x, y, w, h };
      });
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const handleConfirm = () => {
    const img = imgRef.current;
    if (!img) return;
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    const sx = Math.round((crop.x / 100) * nw);
    const sy = Math.round((crop.y / 100) * nh);
    const sw = Math.round((crop.w / 100) * nw);
    const sh = Math.round((crop.h / 100) * nh);
    const canvas = document.createElement('canvas');
    canvas.width = sw;
    canvas.height = sh;
    canvas.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
    const b64 = canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
    if (b64) onConfirm(b64);
  };

  const handles = [
    { dir: 'nw', pos: 'top-0 left-0', cursor: 'nw-resize', transform: 'translate(-50%,-50%)' },
    { dir: 'ne', pos: 'top-0 right-0', cursor: 'ne-resize', transform: 'translate(50%,-50%)' },
    { dir: 'sw', pos: 'bottom-0 left-0', cursor: 'sw-resize', transform: 'translate(-50%,50%)' },
    { dir: 'se', pos: 'bottom-0 right-0', cursor: 'se-resize', transform: 'translate(50%,50%)' },
  ];

  return (
    <div className="mt-3 rounded-lg border border-[var(--app-border)] overflow-hidden app-card-soft">
      <div className="px-3 py-2 border-b border-[var(--app-border)] flex items-center justify-between">
        <span className="text-xs app-muted font-medium">Crop Photo — drag box or handles to adjust</span>
        <div className="flex gap-2">
          <button type="button" onClick={onCancel} className="app-btn-secondary px-3 py-1 rounded text-xs">Cancel</button>
          <button type="button" onClick={handleConfirm} className="px-3 py-1 bg-green-600 hover:bg-green-500 rounded text-xs font-medium">Crop & Use</button>
        </div>
      </div>
      <div ref={containerRef} className="relative select-none" style={{ userSelect: 'none' }}>
        <img ref={imgRef} src={imageSrc} alt="captured" className="w-full block" draggable={false} />
        {/* dark overlay outside crop */}
        <div className="absolute inset-0 pointer-events-none" style={{
          background: `linear-gradient(rgba(0,0,0,0.5),rgba(0,0,0,0.5))`,
          WebkitMaskImage: `linear-gradient(#000,#000)`,
        }} />
        {/* crop box */}
        <div
          className="absolute border-2 border-white"
          style={{
            left: `${crop.x}%`, top: `${crop.y}%`,
            width: `${crop.w}%`, height: `${crop.h}%`,
            cursor: 'move',
            boxShadow: '0 0 0 9999px rgba(0,0,0,0.45)',
          }}
          onMouseDown={(e) => onMouseDown(e, 'move')}
        >
          {/* rule-of-thirds grid */}
          <div className="absolute inset-0 pointer-events-none" style={{
            backgroundImage: 'linear-gradient(rgba(255,255,255,0.2) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,0.2) 1px,transparent 1px)',
            backgroundSize: '33.33% 33.33%',
          }} />
          {/* corner handles */}
          {handles.map(({ dir, pos, cursor, transform }) => (
            <div
              key={dir}
              className={`absolute ${pos} w-3.5 h-3.5 bg-white border-2 border-gray-400 rounded-sm z-10`}
              style={{ cursor, transform }}
              onMouseDown={(e) => onMouseDown(e, dir)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

// ─── Person Management Modal ──────────────────────────────────────────────────
function PersonModal({ onClose, prefillPhotoBase64 = '' }) {
  const [persons, setPersons]   = useState([]);
  const [loading, setLoading]   = useState(true);
  const [form, setForm]         = useState(null); // null = list, {editing} or {new}
  const [search, setSearch]     = useState('');
  const [nextPersonId, setNextPersonId] = useState(null);
  const [departments, setDepartments] = useState([]);
  const [cameras, setCameras]   = useState([]);
  const [captureCamId, setCaptureCamId] = useState('');
  const [streamState, setStreamState] = useState({ loading: false, url: '', error: '' });
  const [capturedDataUrl, setCapturedDataUrl] = useState(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [bulkLoading, setBulkLoading] = useState(false);
  const [bulkMsg, setBulkMsg] = useState('');

  const sortedDepartments = [...departments].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
  const saveDisabled = !form?.name?.trim()
    || (!form?.id && (!sortedDepartments.length || !form?.department));

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/face/persons', { params: { search, limit: 100 } });
      setPersons(data.data ?? data);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, [search]);

  useEffect(() => {
    api.get('/settings/departments')
      .then(({ data }) => setDepartments(data.departments || []))
      .catch(() => setDepartments([]));

    api.get('/cameras')
      .then(({ data }) => {
        const list = data.data ?? data;
        setCameras(list);
        const activeFirst = list.find(c => c.active);
        if (activeFirst) setCaptureCamId(String(activeFirst.id));
      })
      .catch(() => {});
  }, []);

  const startNew  = async (photoBase64 = '') => {
    setForm({ name: '', employee_id: '', department: '', notes: '', photo_base64: photoBase64 || '' });
    setStreamState({ loading: false, url: '', error: '' });
    try {
      const { data } = await api.get('/face/persons/next-id');
      setNextPersonId(data.nextId || null);
    } catch (_err) {
      setNextPersonId(null);
    }
  };

  useEffect(() => {
    if (!prefillPhotoBase64) return;
    startNew(prefillPhotoBase64);
  }, [prefillPhotoBase64]);
  const startEdit = (p) => {
    setForm({ ...p, photo_base64: '' });
    setStreamState({ loading: false, url: '', error: '' });
    setNextPersonId(null);
  };

  const save = async () => {
    if (!form.name.trim()) return alert('Name required');
    try {
      if (form.id) {
        await api.put(`/face/persons/${form.id}`, form);
      } else {
        await api.post('/face/persons', form);
      }
      setForm(null); load();
    } catch (err) {
      alert(err.response?.data?.message || err.message);
    }
  };

  const del = async (id) => {
    if (!confirm('Delete this person?')) return;
    await api.delete(`/face/persons/${id}`);
    load();
  };

  const pickBulkFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setBulkText(String(reader.result || ''));
    reader.readAsText(file);
    e.target.value = '';
  };

  const uploadBulk = async () => {
    setBulkMsg('');
    const items = parseBulkPersonText(bulkText);
    if (!items.length) {
      setBulkMsg('No rows found. Use CSV format: name,employee_id,department,notes');
      return;
    }
    setBulkLoading(true);
    try {
      const { data } = await api.post('/face/persons/bulk', { items });
      setBulkMsg(`Imported ${data.created}/${data.total}, skipped ${data.skipped}`);
      load();
    } catch (err) {
      setBulkMsg(err.response?.data?.message || err.message || 'Bulk import failed');
    }
    setBulkLoading(false);
  };

  const pickPhoto = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      // route through CropEditor so user can crop before confirming
      setCapturedDataUrl(reader.result);
    };
    reader.readAsDataURL(file);
    // reset input so same file can be picked again
    e.target.value = '';
  };

  const startLiveCapture = async () => {
    if (!captureCamId) return;
    setCapturedDataUrl(null);
    setStreamState({ loading: true, url: '', error: '' });
    try {
      const { data } = await api.get(`/cameras/${captureCamId}/browser-stream`, {
        params: { mode: 'mini', source: 'auto' },
      });
      setStreamState({
        loading: false,
        url: buildWsUrl(data.wsPath, data.wsPort),
        error: '',
      });
    } catch (err) {
      setStreamState({
        loading: false,
        url: '',
        error: err.response?.data?.message || 'Unable to start live preview',
      });
    }
  };

  const captureFromLive = (dataUrl) => {
    setCapturedDataUrl(dataUrl);
  };

  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
      <div className="app-card rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-2xl border border-[var(--app-border)]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--app-border)]">
          <h2 className="font-semibold text-lg">
            {form ? (form.id ? 'Edit Person' : 'Add Person') : 'Person Registry'}
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.location.assign('/settings')}
              className="app-btn-secondary text-xs px-2.5 py-1.5 rounded"
            >
              Manage Departments
            </button>
            <button onClick={onClose} className="app-muted hover:opacity-80 text-2xl leading-none">&times;</button>
          </div>
        </div>

        {!form ? (
          <div className="flex flex-col flex-1 overflow-hidden p-4 gap-3">
            <div className="flex gap-2">
              <input
                type="text" placeholder="Search…" value={search}
                onChange={e => setSearch(e.target.value)}
                className="flex-1 app-input rounded-lg px-3 py-1.5 text-sm"
              />
              <button
                onClick={() => {
                  setBulkOpen(v => !v);
                  setBulkMsg('');
                }}
                className="app-btn-secondary px-4 py-1.5 rounded-lg text-sm"
              >
                Bulk Upload
              </button>
              <button onClick={startNew} className="app-btn-primary px-4 py-1.5 rounded-lg text-sm">+ Add</button>
            </div>

            {bulkOpen && (
              <div className="rounded-xl border border-[var(--app-border)] app-card-soft p-3 space-y-2">
                <p className="text-xs app-muted">
                  CSV format: name,employee_id,department,notes (header optional)
                </p>
                <div className="flex items-center gap-2">
                  <input type="file" accept=".csv,text/csv" onChange={pickBulkFile} className="text-sm app-muted" />
                  <button
                    onClick={() => setBulkText('name,employee_id,department,notes\nJohn Doe,EMP001,Security,Day shift\nJane Smith,EMP002,IT,Remote access')}
                    className="app-btn-secondary text-xs px-2 py-1 rounded"
                  >
                    Fill Example
                  </button>
                </div>
                <textarea
                  rows={6}
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  className="w-full app-input rounded-lg px-3 py-2 text-sm"
                  placeholder="name,employee_id,department,notes"
                />
                <div className="flex items-center gap-2">
                  <button
                    onClick={uploadBulk}
                    disabled={bulkLoading}
                    className="app-btn-primary px-3 py-1.5 rounded-lg text-sm disabled:opacity-50"
                  >
                    {bulkLoading ? 'Importing...' : 'Import CSV'}
                  </button>
                  <button
                    onClick={() => {
                      setBulkOpen(false);
                      setBulkText('');
                      setBulkMsg('');
                    }}
                    className="app-btn-secondary px-3 py-1.5 rounded-lg text-sm"
                  >
                    Close
                  </button>
                  {bulkMsg && <span className="text-xs app-muted">{bulkMsg}</span>}
                </div>
              </div>
            )}

            <div className="overflow-y-auto flex-1">
              {loading && <p className="app-muted text-center py-8">Loading…</p>}
              {!loading && persons.length === 0 && <p className="app-muted text-center py-8">No persons registered</p>}
              <table className="w-full text-sm">
                <thead className="app-muted uppercase text-xs">
                  <tr>
                    {['Photo','Name','Employee ID','Dept',''].map(h => (
                      <th key={h} className="px-3 py-2 text-left">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {persons.map(p => (
                    <tr key={p.id} className="border-t border-[var(--app-border)] hover:bg-[var(--app-soft)]/60">
                      <td className="px-3 py-2">
                        {p.photo_path
                          ? <img src={p.photo_path} alt="" className="w-9 h-9 rounded-full object-cover app-card-soft" />
                          : <div className="w-9 h-9 rounded-full app-card-soft flex items-center justify-center app-muted text-xs">?</div>}
                      </td>
                      <td className="px-3 py-2">{p.name}</td>
                      <td className="px-3 py-2 app-muted">{p.employee_id || '-'}</td>
                      <td className="px-3 py-2 app-muted">{p.department || '-'}</td>
                      <td className="px-3 py-2 flex gap-2 justify-end">
                        <button onClick={() => startEdit(p)} className="text-blue-400 hover:text-blue-300 text-xs">Edit</button>
                        <button onClick={() => del(p.id)}    className="text-red-400  hover:text-red-300  text-xs">Del</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="p-5 flex flex-col gap-3 overflow-y-auto">
            {!form.id && (
              <div>
                <label className="text-xs app-muted mb-1 block">person id (auto increment)</label>
                <input
                  type="text"
                  value={nextPersonId || 'Auto'}
                  disabled
                  className="w-full app-input rounded-lg px-3 py-2 text-sm opacity-80"
                />
              </div>
            )}

            <div>
              <label className="text-xs app-muted mb-1 block">name *</label>
              <input
                type="text"
                value={form.name || ''}
                onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                className="w-full app-input rounded-lg px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="text-xs app-muted mb-1 block">employee id</label>
              <input
                type="text"
                value={form.employee_id || ''}
                onChange={e => setForm(f => ({ ...f, employee_id: e.target.value }))}
                className="w-full app-input rounded-lg px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="text-xs app-muted mb-1 block">department</label>
              <select
                value={form.department || ''}
                onChange={e => setForm(f => ({ ...f, department: e.target.value }))}
                disabled={!sortedDepartments.length}
                className="w-full app-input rounded-lg px-3 py-2 text-sm"
              >
                <option value="">{sortedDepartments.length ? 'Select department' : 'No departments configured'}</option>
                {sortedDepartments.map((dep) => (
                  <option key={dep} value={dep}>{dep}</option>
                ))}
              </select>
              <p className="text-[11px] app-muted mt-1">
                Department options are managed in Settings.
              </p>
              {!sortedDepartments.length && (
                <p className="text-[11px] text-yellow-500 mt-1">
                  Please configure departments in Settings before creating a new person.
                </p>
              )}
            </div>

            <div>
              <label className="text-xs app-muted mb-1 block">notes</label>
              <input
                type="text"
                value={form.notes || ''}
                onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
                className="w-full app-input rounded-lg px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="text-xs app-muted mb-1 block">Photo (optional)</label>
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <input type="file" accept="image/*" onChange={pickPhoto} className="text-sm app-muted" />
                </div>

                <div className="rounded-lg border border-[var(--app-border)] p-3 app-card-soft">
                  <p className="text-xs app-muted mb-2">Capture from Live CCTV</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={captureCamId}
                      onChange={(e) => setCaptureCamId(e.target.value)}
                      className="app-input rounded-lg px-3 py-1.5 text-sm"
                    >
                      <option value="">Select camera</option>
                      {cameras.filter(c => c.active).map(c => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={startLiveCapture}
                      disabled={!captureCamId || streamState.loading}
                      className="px-3 py-1.5 rounded-lg text-sm bg-teal-700 hover:bg-teal-600 disabled:opacity-50"
                    >
                      {streamState.loading ? 'Starting...' : 'Start Live'}
                    </button>
                    {streamState.url && (
                      <button
                        type="button"
                        onClick={() => setStreamState({ loading: false, url: '', error: '' })}
                        className="app-btn-secondary px-3 py-1.5 rounded-lg text-sm"
                      >
                        Stop
                      </button>
                    )}
                  </div>
                  {streamState.error && <p className="text-xs text-red-400 mt-2">{streamState.error}</p>}
                  {streamState.url && (
                    <div className="mt-3">
                      <LiveCaptureCanvas
                        streamUrl={streamState.url}
                        onCapture={captureFromLive}
                        onError={(message) => setStreamState(s => ({ ...s, error: message }))}
                      />
                    </div>
                  )}
                  {capturedDataUrl && (
                    <CropEditor
                      imageSrc={capturedDataUrl}
                      onConfirm={(b64) => {
                        setForm(f => ({ ...f, photo_base64: b64 }));
                        setCapturedDataUrl(null);
                      }}
                      onCancel={() => setCapturedDataUrl(null)}
                    />
                  )}
                </div>
              </div>

              {/* ── Photo Preview Panel ── */}
              <div className="mt-3 rounded-xl border border-[var(--app-border)] app-card-soft p-3 flex items-start gap-4">
                {/* thumbnail */}
                <div className="flex-shrink-0">
                  {form.photo_base64 ? (
                    <img
                      src={`data:image/jpeg;base64,${form.photo_base64}`}
                      alt="New photo"
                      className="w-24 h-24 rounded-xl object-cover border-2 border-blue-500 app-card-soft"
                    />
                  ) : form.photo_path ? (
                    <img
                      src={form.photo_path}
                      alt="Current photo"
                      className="w-24 h-24 rounded-xl object-cover border-2 border-[var(--app-border)] app-card-soft"
                    />
                  ) : (
                    <div className="w-24 h-24 rounded-xl app-card-soft border-2 border-[var(--app-border)] flex items-center justify-center">
                      <svg className="w-8 h-8 app-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                      </svg>
                    </div>
                  )}
                </div>
                {/* labels + actions */}
                <div className="flex flex-col gap-1.5 justify-center py-1">
                  {form.photo_base64 ? (
                    <>
                      <span className="text-xs font-medium text-blue-400">New photo (not saved yet)</span>
                      <button
                        type="button"
                        onClick={() => setCapturedDataUrl(`data:image/jpeg;base64,${form.photo_base64}`)}
                        className="text-xs text-yellow-400 hover:text-yellow-300 text-left"
                      >
                        ✂ Re-crop
                      </button>
                      <button
                        type="button"
                        onClick={() => setForm(f => ({ ...f, photo_base64: '' }))}
                        className="text-xs text-red-400 hover:text-red-300 text-left"
                      >
                        ✕ Remove new photo
                      </button>
                    </>
                  ) : form.photo_path ? (
                    <span className="text-xs app-muted">Current photo — use upload or live capture below to change</span>
                  ) : (
                    <span className="text-xs app-muted">No photo set — use upload or live capture below</span>
                  )}
                </div>
              </div>
            </div>
            <div className="flex gap-2 justify-end mt-2">
              <button onClick={() => setForm(null)} className="app-btn-secondary px-4 py-2 rounded-lg text-sm">Cancel</button>
              <button onClick={save} disabled={saveDisabled} className="app-btn-primary px-4 py-2 rounded-lg text-sm disabled:opacity-50 disabled:cursor-not-allowed">Save</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Face Image Preview ───────────────────────────────────────────────────────
function FaceThumb({ path, size = 'w-10 h-10', onClick }) {
  if (!path) return (
    <div className={`${size} rounded-full bg-gray-800 flex items-center justify-center text-gray-600 text-xs`}>N/A</div>
  );
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="rounded-full focus:outline-none focus:ring-2 focus:ring-blue-500/70"
        title="Click to preview"
      >
        <img src={path} alt="face" className={`${size} rounded-full object-cover bg-gray-800 hover:opacity-90 transition-opacity`} />
      </button>
    );
  }
  return <img src={path} alt="face" className={`${size} rounded-full object-cover bg-gray-800`} />;
}

// ─── Main Page ────────────────────────────────────────────────────────────────
const LIMIT = 50;

export default function FaceHistoryPage() {
  const location = useLocation();
  const [rows, setRows]             = useState([]);
  const [loading, setLoading]       = useState(true);
  const [page, setPage]             = useState(1);
  const [total, setTotal]           = useState(0);
  const [stats, setStats]           = useState(null);
  const [cameras, setCameras]       = useState([]);
  const [showPersons, setShowPersons] = useState(false);
  const [latestEvent, setLatestEvent] = useState(null);
  const [capturedImage, setCapturedImage] = useState('');
  const [personPrefillPhoto, setPersonPrefillPhoto] = useState('');
  const [previewImage, setPreviewImage] = useState(null);
  const [previewZoom, setPreviewZoom] = useState(1);
  const loadSeqRef = useRef(0);

  // Filters
  const [cameraId,     setCameraId]     = useState('');
  const [personId,     setPersonId]     = useState('');
  const [sourceType,   setSourceType]   = useState('');
  const [eventId,      setEventId]      = useState('');
  const [includeDetection, setIncludeDetection] = useState('1');
  const [from,         setFrom]         = useState('');
  const [to,           setTo]           = useState('');
  const [minConf,      setMinConf]      = useState('');
  const [search,       setSearch]       = useState('');
  const [sortOrder,    setSortOrder]    = useState('DESC');
  const [liveEnabled,  setLiveEnabled]  = useState(true);
  const [pdfOrientation, setPdfOrientation] = useState('landscape');

  const { connected, on } = useSocket();

  const openPreview = useCallback((path, title = 'Image preview') => {
    if (!path) return;
    setPreviewZoom(1);
    setPreviewImage({ path, title });
  }, []);

  const closePreview = useCallback(() => {
    setPreviewImage(null);
    setPreviewZoom(1);
  }, []);

  const zoomIn = useCallback(() => {
    setPreviewZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))));
  }, []);

  const zoomOut = useCallback(() => {
    setPreviewZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))));
  }, []);

  // Real-time face:new push
  useEffect(() => {
    const off = on('face:new', (ev) => {
      if (!liveEnabled) return;
      setLatestEvent(ev);
      setRows(prev => {
        const next = [ev, ...prev];
        return next.slice(0, LIMIT);
      });
      setTotal(t => t + 1);
      setStats(s => s ? { ...s, total: s.total + 1, unidentified: ev.person_id ? s.unidentified : s.unidentified + 1, identified: ev.person_id ? s.identified + 1 : s.identified } : s);
    });
    return off;
  }, [on, liveEnabled]);

  const loadStats = useCallback(async () => {
    try {
      const params = {};
      if (from) params.from = from;
      if (to)   params.to   = to;
      if (cameraId) params.camera_id = cameraId;
      const { data } = await api.get('/face/stats', { params });
      setStats(data);
    } catch (_) {}
  }, [from, to, cameraId]);

  const load = useCallback(async (p = 1) => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    try {
      const params = { page: p, limit: LIMIT };
      params.include_detection = includeDetection || '1';
      if (cameraId)   params.camera_id      = cameraId;
      if (personId)   params.person_id      = personId;
      if (sourceType) params.source_type    = sourceType;
      if (eventId)    params.event_id       = eventId;
      if (from)       params.from           = from;
      if (to)         params.to             = to;
      if (minConf)    params.min_confidence = minConf;
      if (sortOrder)  params.sort_order     = sortOrder;
      if (search)     params.search         = search;
      const { data } = await api.get('/face', { params });
      if (seq !== loadSeqRef.current) return;
      setRows(data.data ?? data.rows ?? data);
      setTotal(data.total ?? 0);
      setPage(p);
    } finally {
      if (seq !== loadSeqRef.current) return;
      setLoading(false);
    }
  }, [cameraId, personId, sourceType, eventId, includeDetection, from, to, minConf, sortOrder, search]);

  useEffect(() => {
    api.get('/cameras').then(({ data }) => setCameras(data.data ?? data)).catch(() => {});
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(location.search || '');
    const qsCameraId = params.get('camera_id');
    const qsPersonId = params.get('person_id');
    const qsFrom = params.get('from');
    const qsTo = params.get('to');
    const qsSearch = params.get('search');
    const qsMinConf = params.get('min_confidence');
    const qsSortOrder = params.get('sort_order');
    const qsIncludeDetection = params.get('include_detection');
    const qsSourceType = params.get('source_type');
    const qsEventId = params.get('event_id');

    if (qsCameraId !== null) setCameraId(qsCameraId);
    if (qsPersonId !== null) setPersonId(qsPersonId);
    if (qsFrom !== null) setFrom(qsFrom);
    if (qsTo !== null) setTo(qsTo);
    if (qsSearch !== null) setSearch(qsSearch);
    if (qsMinConf !== null) setMinConf(qsMinConf);
    if (qsSortOrder !== null) setSortOrder(String(qsSortOrder).toUpperCase() === 'ASC' ? 'ASC' : 'DESC');
    if (qsIncludeDetection !== null) setIncludeDetection(qsIncludeDetection === '0' ? '0' : '1');
    if (qsSourceType !== null) setSourceType(qsSourceType);
    if (qsEventId !== null) setEventId(qsEventId);
  }, [location.search]);

  useEffect(() => { load(1); loadStats(); }, [load, loadStats]);

  useEffect(() => {
    if (!previewImage) return () => {};
    const onKeyDown = (e) => {
      if (e.key === 'Escape') closePreview();
      if (e.key === '+' || e.key === '=') zoomIn();
      if (e.key === '-') zoomOut();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewImage, closePreview, zoomIn, zoomOut]);

  const clearDeepLinkFilter = useCallback(() => {
    setPersonId('');
    const url = new URL(window.location.href);
    if (!url.searchParams.has('person_id')) return;
    url.searchParams.delete('person_id');
    const next = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState({}, '', next);
  }, []);

  const clearDeepLinkRecord = useCallback(() => {
    setSourceType('');
    setEventId('');
    const url = new URL(window.location.href);
    let changed = false;
    ['source_type', 'event_id', 'include_detection'].forEach((k) => {
      if (url.searchParams.has(k)) {
        url.searchParams.delete(k);
        changed = true;
      }
    });
    if (changed) {
      const next = `${url.pathname}${url.search}${url.hash}`;
      window.history.replaceState({}, '', next);
    }
  }, []);

  const clearAllFilters = useCallback(() => {
    setCameraId('');
    setPersonId('');
    setSourceType('');
    setEventId('');
    setFrom('');
    setTo('');
    setMinConf('');
    setSearch('');

    const url = new URL(window.location.href);
    const clearKeys = [
      'source_type',
      'event_id',
      'include_detection',
      'person_id',
      'camera_id',
      'from',
      'to',
      'min_confidence',
      'search',
      'sort_order',
    ];
    let changed = false;
    clearKeys.forEach((k) => {
      if (url.searchParams.has(k)) {
        url.searchParams.delete(k);
        changed = true;
      }
    });
    if (changed) {
      const next = `${url.pathname}${url.search}${url.hash}`;
      window.history.replaceState({}, '', next);
    }
  }, []);

  return (
    <div className="flex flex-col gap-4">
      {showPersons && (
        <PersonModal
          prefillPhotoBase64={personPrefillPhoto}
          onClose={() => {
            setShowPersons(false);
            setPersonPrefillPhoto('');
          }}
        />
      )}
      {previewImage && (
        <div
          className="fixed inset-0 z-[1000] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={closePreview}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') closePreview();
          }}
          aria-label="Close image preview"
        >
          <div className="relative max-w-4xl w-full max-h-[90vh]" onClick={(e) => e.stopPropagation()}>
            <div className="absolute left-0 -top-12 bg-black/50 px-3 py-1.5 rounded-lg text-sm text-gray-200">
              {previewImage.title}
            </div>
            <div className="absolute right-12 -top-12 flex items-center gap-2">
              <button
                type="button"
                onClick={zoomOut}
                className="w-9 h-9 rounded-full bg-white/90 text-black font-bold hover:bg-white"
                aria-label="Zoom out"
              >
                -
              </button>
              <button
                type="button"
                onClick={() => setPreviewZoom(1)}
                className="px-3 h-9 rounded-full bg-white/90 text-black text-sm font-semibold hover:bg-white"
                aria-label="Reset zoom"
              >
                {Math.round(previewZoom * 100)}%
              </button>
              <button
                type="button"
                onClick={zoomIn}
                className="w-9 h-9 rounded-full bg-white/90 text-black font-bold hover:bg-white"
                aria-label="Zoom in"
              >
                +
              </button>
            </div>
            <button
              type="button"
              onClick={closePreview}
              className="absolute -top-3 -right-3 w-9 h-9 rounded-full bg-white text-black font-bold hover:bg-gray-200"
              aria-label="Close"
            >
              x
            </button>
            <div className="overflow-auto max-h-[90vh] rounded-xl border border-gray-700 shadow-2xl bg-black/40">
              <img
                src={previewImage.path}
                alt={previewImage.title}
                className="w-full h-auto object-contain"
                style={{ transform: `scale(${previewZoom})`, transformOrigin: 'center center' }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Live + Capture Panels */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <LiveViewPanel
          cameras={cameras}
          latestEvent={latestEvent}
          onCapture={(dataUrl) => setCapturedImage(dataUrl)}
        />
        <CapturePreviewPanel
          capturedImage={capturedImage}
          onClear={() => setCapturedImage('')}
          onLinkPerson={(photoBase64) => {
            setPersonPrefillPhoto(photoBase64 || '');
            setShowPersons(true);
          }}
        />
      </div>

      {/* Header */}
      <div className="flex items-center gap-3 flex-wrap">
        <h1 className="text-xl font-bold text-gray-100 flex-1">Face Log</h1>
        <span className={`text-xs px-2 py-0.5 rounded-full ${connected ? 'bg-green-900 text-green-300' : 'bg-gray-800 text-gray-500'}`}>
          {connected ? '● Live' : '○ Offline'}
        </span>
        <button
          onClick={() => setLiveEnabled(v => !v)}
          className={`text-xs px-3 py-1.5 rounded-lg ${liveEnabled ? 'bg-blue-700 text-blue-200' : 'bg-gray-700 text-gray-400'}`}
        >
          {liveEnabled ? 'Live ON' : 'Live OFF'}
        </button>
        <button onClick={() => setShowPersons(true)} className="bg-purple-700 hover:bg-purple-600 px-4 py-1.5 rounded-lg text-sm">
          Persons
        </button>
        <button 
          onClick={() => { setSortOrder(sortOrder === 'DESC' ? 'ASC' : 'DESC'); load(1); }} 
          className="app-btn-primary px-4 py-1.5 rounded-lg text-sm flex items-center gap-1"
          title={sortOrder === 'DESC' ? 'Newest first' : 'Oldest first'}
        >
          🕐 {sortOrder === 'DESC' ? '↓ Newest' : '↑ Oldest'}
        </button>
        <button onClick={() => { load(1); loadStats(); }} className="app-btn-primary px-4 py-1.5 rounded-lg text-sm">
          Refresh
        </button>
        <button onClick={() => exportFaceCSV(rows)} disabled={rows.length === 0}
          className="app-btn-secondary px-3 py-1.5 rounded-lg text-sm disabled:opacity-40">↓ CSV</button>
        <select
          value={pdfOrientation}
          onChange={(e) => setPdfOrientation(e.target.value)}
          className="app-input rounded-lg px-2 py-1.5 text-sm"
          title="PDF orientation"
        >
          <option value="landscape">PDF: Landscape</option>
          <option value="portrait">PDF: Portrait</option>
        </select>
        <button
          onClick={() => {
            const cameraName = cameraId
              ? (cameras.find((c) => String(c.id) === String(cameraId))?.name || cameraId)
              : '';
            exportFacePDF(rows, {
              orientation: pdfOrientation,
              filters: {
                cameraName,
                personId,
                from: from ? dayjs(from).format('YYYY-MM-DD HH:mm') : '',
                to: to ? dayjs(to).format('YYYY-MM-DD HH:mm') : '',
                search,
                minConf,
                sortOrder,
              },
            });
          }}
          disabled={rows.length === 0}
          className="app-btn-secondary px-3 py-1.5 rounded-lg text-sm disabled:opacity-40">↓ PDF</button>
      </div>

      {/* Stats Bar */}
      {stats && (
        <div className="grid grid-cols-3 gap-3">
          {[
            { label: 'Total', value: stats.total,       color: 'text-white' },
            { label: 'Identified',   value: stats.identified,   color: 'text-green-400' },
            { label: 'Unidentified', value: stats.unidentified, color: 'text-yellow-400' },
          ].map(s => (
            <div key={s.label} className="app-card rounded-xl p-4 text-center">
              <p className={`text-2xl font-bold ${s.color}`}>{s.value}</p>
              <p className="text-xs text-gray-500 mt-1">{s.label}</p>
            </div>
          ))}
        </div>
      )}

      {/* Chart */}
      {from && to && <FaceHistoryChart cameraId={cameraId} from={from} to={to} />}

      {/* Filters */}
      <div className="app-card rounded-xl p-4 flex flex-wrap gap-3 items-end">
        {(sourceType || eventId) && (
          <div className="w-full flex items-center gap-2 mb-1">
            <span
              className="text-xs px-2.5 py-1 rounded-full bg-cyan-900/60 text-cyan-200 border border-cyan-700/60"
              title="Record-specific filter from Face Live Feed"
            >
              Deep-link record: {sourceType || 'event'} #{eventId || '-'}
            </span>
            <button
              type="button"
              onClick={clearDeepLinkRecord}
              className="text-xs px-2.5 py-1 rounded-full bg-gray-700 hover:bg-gray-600 text-gray-200"
              title="Clear deep-link record filter"
            >
              Clear record filter
            </button>
          </div>
        )}
        {personId && (
          <div className="w-full flex items-center gap-2 mb-1">
            <span
              className="text-xs px-2.5 py-1 rounded-full bg-blue-900/60 text-blue-200 border border-blue-700/60"
              title="Filter applied from Face Live Feed click"
            >
              Deep-link person_id: {personId}
            </span>
            <button
              type="button"
              onClick={clearDeepLinkFilter}
              className="text-xs px-2.5 py-1 rounded-full bg-gray-700 hover:bg-gray-600 text-gray-200"
              title="Clear deep-link person filter only"
            >
              Clear deep-link
            </button>
          </div>
        )}
        <div>
          <label className="text-xs text-gray-500 block mb-1">Camera</label>
          <select value={cameraId} onChange={e => setCameraId(e.target.value)}
            className="app-input rounded-lg px-3 py-1.5 text-sm w-40">
            <option value="">All cameras</option>
            {cameras.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div>
          <label className="text-xs text-gray-500 block mb-1">From</label>
          <input type="datetime-local" value={from} onChange={e => setFrom(e.target.value)}
            className="app-input rounded-lg px-3 py-1.5 text-sm w-44" />
        </div>
        <div>
          <label className="text-xs text-gray-500 block mb-1">To</label>
          <input type="datetime-local" value={to} onChange={e => setTo(e.target.value)}
            className="app-input rounded-lg px-3 py-1.5 text-sm w-44" />
        </div>
        <div>
          <label className="text-xs text-gray-500 block mb-1">Person Name</label>
          <input type="text" placeholder="Search..." value={search} onChange={e => setSearch(e.target.value)}
            className="app-input rounded-lg px-3 py-1.5 text-sm w-44" />
        </div>
        <div>
          <label className="text-xs text-gray-500 block mb-1">Min Confidence</label>
          <input type="number" placeholder="0-100" value={minConf} onChange={e => setMinConf(e.target.value)}
            className="app-input rounded-lg px-3 py-1.5 text-sm w-28" />
        </div>
        <button onClick={() => { load(1); loadStats(); }}
          className="app-btn-primary px-4 py-1.5 rounded-lg text-sm self-end">
          Apply
        </button>
        <button onClick={clearAllFilters}
          className="app-btn-secondary px-4 py-1.5 rounded-lg text-sm self-end">
          Clear
        </button>
      </div>

      {/* Table */}
      <div className="app-card rounded-xl overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-gray-800 text-gray-400 uppercase text-xs">
            <tr>
              {['Face','Scene','Person','Confidence','Camera','Time'].map(h => (
                <th key={h} className="px-4 py-3 text-left">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading && <tr><td colSpan={6} className="text-center py-8 text-gray-600">Loading…</td></tr>}
            {!loading && rows.length === 0 && <tr><td colSpan={6} className="text-center py-8 text-gray-600">No records</td></tr>}
            {rows.map(r => (
              <tr key={r.id} className="border-t border-gray-800 hover:bg-gray-800/40 transition-colors">
                <td className="px-4 py-2">
                  <FaceThumb path={r.image_face} onClick={r.image_face ? () => openPreview(r.image_face, 'Face preview') : undefined} />
                </td>
                <td className="px-4 py-2">
                  {r.image_scene
                    ? (
                      <button
                        type="button"
                        onClick={() => openPreview(r.image_scene, 'Scene preview')}
                        className="rounded focus:outline-none focus:ring-2 focus:ring-blue-500/70"
                        title="Click to preview"
                      >
                        <img src={r.image_scene} alt="scene" className="w-16 h-10 rounded object-cover bg-gray-800 hover:opacity-90 transition-opacity" />
                      </button>
                    )
                    : <div className="w-16 h-10 rounded bg-gray-800 flex items-center justify-center text-gray-600 text-xs">N/A</div>}
                </td>
                <td className="px-4 py-2">
                  {r.person ? (
                    <div className="flex items-center gap-2">
                      <FaceThumb path={r.person.photo_path} size="w-7 h-7" />
                      <div>
                        <p className="text-green-300 text-xs font-medium">{r.person.name}</p>
                        {r.person.department && <p className="text-gray-500 text-xs">{r.person.department}</p>}
                        {r.person.status && r.person.status !== 'normal' && (
                          <span className={`text-xs px-1.5 py-0.5 rounded font-bold ${PERSON_STATUS_STYLE[r.person.status] || 'bg-gray-600 text-white'}`}>
                            {r.person.status}
                          </span>
                        )}
                      </div>
                    </div>
                  ) : (
                    <span className="text-yellow-600 text-xs">Unknown</span>
                  )}
                </td>
                <td className="px-4 py-2">
                  <span className={`font-medium ${r.confidence >= 80 ? 'text-green-400' : r.confidence >= 50 ? 'text-yellow-400' : 'text-red-400'}`}>
                    {r.confidence}%
                  </span>
                </td>
                <td className="px-4 py-2 text-gray-400 text-xs">{r.camera?.name ?? r.camera_id}</td>
                <td className="px-4 py-2 text-gray-500 text-xs">{dayjs(r.captured_at).format('DD/MM/YY HH:mm:ss')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      <div className="flex justify-between items-center text-sm app-muted">
        <span>Total: {total}</span>
        <div className="flex gap-2">
          <button disabled={page <= 1} onClick={() => load(page - 1)}
            className="app-btn-secondary px-3 py-1 rounded disabled:opacity-40">Prev</button>
          <span className="px-2 py-1 app-muted">{page}</span>
          <button disabled={page * LIMIT >= total} onClick={() => load(page + 1)}
            className="app-btn-secondary px-3 py-1 rounded disabled:opacity-40">Next</button>
        </div>
      </div>
    </div>
  );
}
