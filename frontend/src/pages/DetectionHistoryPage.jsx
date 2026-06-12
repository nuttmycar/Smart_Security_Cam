import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../utils/api';
import dayjs from 'dayjs';
import { useSocket } from '../hooks/useSocket';

/* ─── helpers ─────────────────────────────────────────────────── */
const LIMIT = 25;

const badgeClass = (type) => {
  if (type === 'human') return 'bg-blue-900/40 text-blue-300 border-blue-800';
  if (type === 'animal') return 'bg-green-900/40 text-green-300 border-green-800';
  return 'bg-yellow-900/40 text-yellow-300 border-yellow-800';
};

/* ─── Lightbox ─────────────────────────────────────────────────── */
function Lightbox({ src, onClose }) {
  useEffect(() => {
    const handler = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center" onClick={onClose}>
      <img
        src={src}
        alt="full"
        className="max-w-[90vw] max-h-[90vh] rounded-lg shadow-2xl object-contain"
        onClick={(e) => e.stopPropagation()}
      />
      <button
        onClick={onClose}
        className="absolute top-4 right-4 text-white text-xl leading-none app-card-soft hover:opacity-90 rounded-full w-9 h-9 flex items-center justify-center"
      >✕</button>
    </div>
  );
}

/* ─── Detail Modal ─────────────────────────────────────────────── */
function DetailModal({ row, onClose, onEdit, onDelete, onLightbox }) {
  if (!row) return null;
  const field = (label, val) => (
    <div key={label} className="flex gap-2 py-1.5 border-b border-[var(--app-border)] last:border-0">
      <span className="w-32 text-xs app-muted shrink-0">{label}</span>
      <span className="text-sm break-all">{val ?? '-'}</span>
    </div>
  );
  return (
    <div className="fixed inset-0 z-40 bg-black/70 flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="app-card rounded-xl w-full max-w-lg shadow-2xl flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--app-border)]">
          <h2 className="font-semibold">Detection Details</h2>
          <button onClick={onClose} className="app-muted hover:opacity-80 text-xl leading-none">✕</button>
        </div>
        <div className="flex-1 overflow-y-auto p-5 flex flex-col gap-4">
          {(row.image_crop || row.image_scene) && (
            <div className="flex gap-3">
              {row.image_crop && (
                <div className="flex flex-col items-center gap-1">
                  <img
                    src={row.image_crop}
                    alt="crop"
                    className="w-36 rounded object-contain app-card-soft cursor-pointer hover:opacity-80"
                    onClick={() => onLightbox(row.image_crop)}
                    title="Click to enlarge"
                  />
                  <span className="text-[10px] app-muted">Crop</span>
                </div>
              )}
              {row.image_scene && (
                <div className="flex flex-col items-center gap-1">
                  <img
                    src={row.image_scene}
                    alt="scene"
                    className="w-36 rounded object-contain app-card-soft cursor-pointer hover:opacity-80"
                    onClick={() => onLightbox(row.image_scene)}
                    title="Click to enlarge"
                  />
                  <span className="text-[10px] app-muted">Scene</span>
                </div>
              )}
            </div>
          )}
          <div>
            {field('ID', row.id)}
            {field('Label', row.display_label)}
            {field('Type', row.object_type)}
            {field('Sub-type', row.object_subtype)}
            {field('Confidence', row.confidence != null ? `${row.confidence}%` : null)}
            {field('Track ID', row.track_id)}
            {field('Camera', row.camera?.name || row.camera_id)}
            {field('Person', row.person?.name)}
            {field('Department', row.person?.department)}
            {field('Captured at', row.captured_at ? dayjs(row.captured_at).format('DD/MM/YYYY HH:mm:ss') : null)}
          </div>
        </div>
        <div className="flex justify-end gap-2 px-5 py-3 border-t border-[var(--app-border)]">
          <button
            onClick={() => { onClose(); onDelete(row); }}
            className="px-3 py-1.5 rounded-lg bg-red-900/40 hover:bg-red-800/60 text-red-300 text-sm"
          >Delete</button>
          <button
            onClick={() => { onClose(); onEdit(row); }}
            className="app-btn-primary px-3 py-1.5 rounded-lg text-sm"
          >Edit Detection</button>
        </div>
      </div>
    </div>
  );
}

/* ─── Edit Modal ──────────────────────────────────────────────── */
function EditModal({ row, onClose, onSaved }) {
  const [label, setLabel] = useState(row?.display_label ?? '');
  const [type, setType] = useState(row?.object_type ?? 'human');
  const [subType, setSubType] = useState(row?.object_subtype ?? '');
  const [saving, setSaving] = useState(false);
  const inputRef = useRef(null);
  useEffect(() => { inputRef.current?.focus(); }, []);

  const save = async () => {
    if (!label.trim()) return;
    setSaving(true);
    try {
      const payload = {
        display_label: label.trim(),
        object_type: type,
        object_subtype: subType.trim() || null,
      };
      const { data } = await api.put(`/detections/${row.id}`, payload);
      onSaved(data);
      onClose();
    } catch (err) {
      alert(err.response?.data?.message || 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleKey = (e) => {
    if (e.key === 'Enter') save();
    if (e.key === 'Escape') onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="app-card rounded-xl w-full max-w-sm shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--app-border)]">
          <h2 className="font-semibold">Edit Detection</h2>
          <button onClick={onClose} className="app-muted hover:opacity-80 text-xl leading-none">✕</button>
        </div>
        <div className="p-5 flex flex-col gap-4">
          <div>
            <label className="text-xs app-muted block mb-1">Display label</label>
            <input
              ref={inputRef}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              onKeyDown={handleKey}
              maxLength={120}
              className="w-full app-input rounded-lg px-3 py-2 text-sm"
              placeholder="Display label"
            />
          </div>
          <div>
            <label className="text-xs app-muted block mb-1">Type</label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value)}
              className="w-full app-input rounded-lg px-3 py-2 text-sm"
            >
              <option value="human">Human</option>
              <option value="animal">Animal</option>
              <option value="vehicle">Vehicle</option>
            </select>
          </div>
          <div>
            <label className="text-xs app-muted block mb-1">Sub-type</label>
            <input
              value={subType}
              onChange={(e) => setSubType(e.target.value)}
              maxLength={60}
              className="w-full app-input rounded-lg px-3 py-2 text-sm"
              placeholder="e.g. car, motorcycle, dog"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button onClick={onClose} className="app-btn-secondary px-4 py-1.5 rounded-lg text-sm">Cancel</button>
            <button
              onClick={save}
              disabled={saving || !label.trim()}
              className="app-btn-primary px-4 py-1.5 rounded-lg text-sm disabled:opacity-50"
            >{saving ? 'Saving…' : 'Save'}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─── Delete Confirm ──────────────────────────────────────────── */
function DeleteConfirm({ count, onCancel, onConfirm, deleting }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" onClick={onCancel}>
      <div
        className="app-card rounded-xl w-full max-w-sm shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-6 flex flex-col gap-4">
          <p className="text-sm">
            Delete{' '}
            <span className="font-semibold text-red-300">{count}</span>{' '}
            record{count !== 1 ? 's' : ''}? This cannot be undone.
          </p>
          <div className="flex justify-end gap-2">
            <button onClick={onCancel} className="app-btn-secondary px-4 py-1.5 rounded-lg text-sm">Cancel</button>
            <button
              onClick={onConfirm}
              disabled={deleting}
              className="px-4 py-1.5 rounded-lg bg-red-700 hover:bg-red-600 text-white text-sm disabled:opacity-50"
            >{deleting ? 'Deleting…' : 'Delete'}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─── Main Page ────────────────────────────────────────────────── */
export default function DetectionHistoryPage() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [cameras, setCameras] = useState([]);
  const [stats, setStats] = useState(null);

  // filters
  const [cameraId, setCameraId] = useState('');
  const [objectType, setObjectType] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  // pagination
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);

  // selection
  const [selected, setSelected] = useState(new Set());

  // modals
  const [lightboxSrc, setLightboxSrc] = useState(null);
  const [detailRow, setDetailRow] = useState(null);
  const [editRow, setEditRow] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const { on, connected } = useSocket();

  // keep latest filter values in a ref so load() always reads current values
  const filterRef = useRef({ cameraId, objectType, fromDate, toDate });
  useEffect(() => {
    filterRef.current = { cameraId, objectType, fromDate, toDate };
  }, [cameraId, objectType, fromDate, toDate]);

  const load = useCallback(async (pg) => {
    setLoading(true);
    const f = filterRef.current;
    try {
      const params = { page: pg, limit: LIMIT };
      if (f.cameraId) params.camera_id = f.cameraId;
      if (f.objectType) params.object_type = f.objectType;
      if (f.fromDate) params.from = f.fromDate;
      if (f.toDate) params.to = f.toDate;
      const { data } = await api.get('/detections', { params });
      setRows(data.data ?? []);
      setTotalPages(data.pages ?? 1);
      setTotalCount(data.total ?? 0);
    } catch (_) {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  const applyFilters = () => {
    setPage(1);
    setSelected(new Set());
    load(1);
  };

  const resetFilters = () => {
    setCameraId('');
    setObjectType('');
    setFromDate('');
    setToDate('');
    filterRef.current = { cameraId: '', objectType: '', fromDate: '', toDate: '' };
    setPage(1);
    setSelected(new Set());
    load(1);
  };

  useEffect(() => { load(page); }, [load, page]);

  useEffect(() => {
    api.get('/cameras').then(({ data }) => setCameras(data.data ?? data)).catch(() => setCameras([]));
    api.get('/detections/stats').then(({ data }) => setStats(data)).catch(() => setStats(null));
  }, []);

  useEffect(() => {
    const off = on('detection:new', (ev) => {
      if (page === 1) setRows((prev) => [ev, ...prev].slice(0, LIMIT));
      setStats((prev) => prev ? {
        ...prev,
        total: prev.total + 1,
        humans: prev.humans + (ev.object_type === 'human' ? 1 : 0),
        animals: prev.animals + (ev.object_type === 'animal' ? 1 : 0),
        vehicles: prev.vehicles + (ev.object_type === 'vehicle' ? 1 : 0),
      } : prev);
    });
    return off;
  }, [on, page]);

  /* ── selection ── */
  const allIds = rows.map((r) => r.id);
  const allSelected = allIds.length > 0 && allIds.every((id) => selected.has(id));
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(allIds));
  const toggleOne = (id) => setSelected((prev) => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });

  /* ── CRUD ── */
  const handleSaved = (updated) => {
    setRows((prev) => prev.map((r) => r.id === updated.id ? updated : r));
  };

  const confirmDelete = (ids) => setDeleteTarget({ ids });

  const executeDelete = async () => {
    const { ids } = deleteTarget;
    setDeleting(true);
    try {
      if (ids.length === 1) {
        await api.delete(`/detections/${ids[0]}`);
      } else {
        await api.delete('/detections/bulk', { data: { ids } });
      }
      setRows((prev) => prev.filter((r) => !ids.includes(r.id)));
      setSelected((prev) => {
        const next = new Set(prev);
        ids.forEach((id) => next.delete(id));
        return next;
      });
      setStats((prev) => prev ? { ...prev, total: Math.max(0, prev.total - ids.length) } : prev);
      setDeleteTarget(null);
    } catch (err) {
      alert(err.response?.data?.message || 'Delete failed');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      {lightboxSrc && <Lightbox src={lightboxSrc} onClose={() => setLightboxSrc(null)} />}
      {detailRow && (
        <DetailModal
          row={detailRow}
          onClose={() => setDetailRow(null)}
          onEdit={(r) => setEditRow(r)}
          onDelete={(r) => confirmDelete([r.id])}
          onLightbox={(src) => setLightboxSrc(src)}
        />
      )}
      {editRow && <EditModal row={editRow} onClose={() => setEditRow(null)} onSaved={handleSaved} />}
      {deleteTarget && (
        <DeleteConfirm
          count={deleteTarget.ids.length}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={executeDelete}
          deleting={deleting}
        />
      )}

      <div className="flex flex-col gap-4">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <h1 className="text-xl font-bold">Detections</h1>
          <span className={`text-xs px-2 py-0.5 rounded-full ${connected ? 'bg-green-900 text-green-300' : 'app-card-soft app-muted'}`}>
            {connected ? '● Live' : '○ Offline'}
          </span>
        </div>

        {/* Stats */}
        {stats && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="app-card rounded-xl p-4 text-center">
              <p className="text-2xl font-bold text-white">{stats.total}</p>
              <p className="text-xs app-muted mt-1">Total (24h)</p>
            </div>
            <div className="app-card rounded-xl p-4 text-center">
              <p className="text-2xl font-bold text-blue-300">{stats.humans}</p>
              <p className="text-xs app-muted mt-1">Humans</p>
            </div>
            <div className="app-card rounded-xl p-4 text-center">
              <p className="text-2xl font-bold text-green-300">{stats.animals}</p>
              <p className="text-xs app-muted mt-1">Animals</p>
            </div>
            <div className="app-card rounded-xl p-4 text-center">
              <p className="text-2xl font-bold text-yellow-300">{stats.vehicles}</p>
              <p className="text-xs app-muted mt-1">Vehicles</p>
            </div>
          </div>
        )}

        {/* Filters */}
        <div className="app-card rounded-xl p-4 flex flex-wrap gap-3 items-end">
          <div>
            <label className="text-xs app-muted block mb-1">Camera</label>
            <select
              value={cameraId}
              onChange={(e) => setCameraId(e.target.value)}
              className="app-input rounded-lg px-3 py-1.5 text-sm w-40"
            >
              <option value="">All cameras</option>
              {cameras.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className="text-xs app-muted block mb-1">Type</label>
            <select
              value={objectType}
              onChange={(e) => setObjectType(e.target.value)}
              className="app-input rounded-lg px-3 py-1.5 text-sm w-36"
            >
              <option value="">All types</option>
              <option value="human">Human</option>
              <option value="animal">Animal</option>
              <option value="vehicle">Vehicle</option>
            </select>
          </div>
          <div>
            <label className="text-xs app-muted block mb-1">From</label>
            <input
              type="datetime-local"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="app-input rounded-lg px-3 py-1.5 text-sm w-44"
            />
          </div>
          <div>
            <label className="text-xs app-muted block mb-1">To</label>
            <input
              type="datetime-local"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="app-input rounded-lg px-3 py-1.5 text-sm w-44"
            />
          </div>
          <button onClick={applyFilters} className="app-btn-primary px-4 py-1.5 rounded-lg text-sm self-end">Apply</button>
          <button onClick={resetFilters} className="app-btn-secondary px-4 py-1.5 rounded-lg text-sm self-end">Reset</button>
        </div>

        {/* Bulk actions bar */}
        {selected.size > 0 && (
          <div className="flex items-center gap-3 bg-blue-950/60 border border-blue-800 rounded-xl px-4 py-2">
            <span className="text-sm text-blue-300 flex-1">{selected.size} selected</span>
            <button
              onClick={() => setSelected(new Set())}
              className="text-xs app-muted hover:text-gray-200 px-2 py-1 rounded app-card-soft"
            >Deselect all</button>
            <button
              onClick={() => confirmDelete([...selected])}
              className="text-xs text-red-300 hover:text-red-200 px-3 py-1 rounded bg-red-900/40 border border-red-800"
            >Delete selected</button>
          </div>
        )}

        {/* Table */}
        <div className="app-card rounded-xl overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-[var(--app-soft)] app-muted uppercase text-xs">
              <tr>
                <th className="px-3 py-3 w-8">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={toggleAll}
                    className="accent-blue-500 cursor-pointer"
                  />
                </th>
                <th className="px-4 py-3 text-left">Image</th>
                <th className="px-4 py-3 text-left">Type</th>
                <th className="px-4 py-3 text-left">Label</th>
                <th className="px-4 py-3 text-left">Conf.</th>
                <th className="px-4 py-3 text-left">Camera</th>
                <th className="px-4 py-3 text-left">Time</th>
                <th className="px-4 py-3 text-left">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr><td colSpan={8} className="text-center py-10 app-muted">Loading…</td></tr>
              )}
              {!loading && rows.length === 0 && (
                <tr><td colSpan={8} className="text-center py-10 app-muted">No records</td></tr>
              )}
              {rows.map((r) => (
                <tr
                  key={r.id}
                  className={`border-t border-[var(--app-border)] hover:bg-[var(--app-soft)] transition-colors ${selected.has(r.id) ? 'bg-blue-950/20' : ''}`}
                >
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      checked={selected.has(r.id)}
                      onChange={() => toggleOne(r.id)}
                      className="accent-blue-500 cursor-pointer"
                    />
                  </td>
                  <td className="px-4 py-2">
                    {r.image_crop
                      ? (
                        <img
                          src={r.image_crop}
                          alt="crop"
                          title="Click to enlarge"
                          className="w-16 h-10 rounded object-cover app-card-soft cursor-pointer hover:opacity-80 hover:ring-2 hover:ring-blue-500 transition-all"
                          onClick={() => setLightboxSrc(r.image_crop)}
                        />
                      )
                      : <div className="w-16 h-10 rounded app-card-soft flex items-center justify-center app-muted text-xs">N/A</div>
                    }
                  </td>
                  <td className="px-4 py-2">
                    <span className={`text-xs px-2 py-1 rounded border ${badgeClass(r.object_type)}`}>
                      {r.object_type || '-'}
                    </span>
                  </td>
                  <td className="px-4 py-2 app-muted max-w-[160px]">
                    <div className="truncate" title={r.display_label}>{r.display_label || '-'}</div>
                    {r.person?.department && (
                      <div className="text-[11px] app-muted truncate">{r.person.department}</div>
                    )}
                  </td>
                  <td className="px-4 py-2 app-muted whitespace-nowrap">{r.confidence ?? 0}%</td>
                  <td className="px-4 py-2 app-muted whitespace-nowrap">{r.camera?.name || r.camera_id}</td>
                  <td className="px-4 py-2 app-muted whitespace-nowrap">
                    {r.captured_at ? dayjs(r.captured_at).format('DD/MM/YY HH:mm:ss') : '-'}
                  </td>
                  <td className="px-4 py-2">
                    <div className="flex items-center gap-1">
                      {/* View details */}
                      <button
                        onClick={() => setDetailRow(r)}
                        title="View details"
                        className="p-1 rounded hover:bg-[var(--app-soft)] app-muted hover:text-gray-200 transition-colors"
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
                          <path d="M10 3C5 3 1 10 1 10s4 7 9 7 9-7 9-7-4-7-9-7zm0 12a5 5 0 110-10 5 5 0 010 10zm0-8a3 3 0 100 6 3 3 0 000-6z"/>
                        </svg>
                      </button>
                      {/* Edit label */}
                      <button
                        onClick={() => setEditRow(r)}
                        title="Edit label"
                        className="p-1 rounded hover:bg-[var(--app-soft)] app-muted hover:text-blue-300 transition-colors"
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
                          <path d="M13.586 3.586a2 2 0 112.828 2.828l-9.5 9.5A2 2 0 016 16.5H4a1 1 0 01-1-1v-2a2 2 0 01.586-1.414l9.5-9.5z"/>
                        </svg>
                      </button>
                      {/* Delete */}
                      <button
                        onClick={() => confirmDelete([r.id])}
                        title="Delete"
                        className="p-1 rounded hover:bg-[var(--app-soft)] app-muted hover:text-red-400 transition-colors"
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
                          <path fillRule="evenodd" d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 000 2v10a2 2 0 002 2h8a2 2 0 002-2V6a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zm-1 8a1 1 0 012 0v3a1 1 0 11-2 0v-3zm4 0a1 1 0 112 0v3a1 1 0 11-2 0v-3z" clipRule="evenodd"/>
                        </svg>
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {(totalPages > 1 || totalCount > 0) && (
          <div className="flex items-center justify-between text-sm app-muted">
            <span>{totalCount} total · Page {page} of {totalPages}</span>
            <div className="flex gap-2">
              <button
                disabled={page <= 1}
                onClick={() => setPage(1)}
                className="app-btn-secondary px-2 py-1 rounded disabled:opacity-40"
              >«</button>
              <button
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="app-btn-secondary px-3 py-1 rounded disabled:opacity-40"
              >‹ Prev</button>
              <button
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="app-btn-secondary px-3 py-1 rounded disabled:opacity-40"
              >Next ›</button>
              <button
                disabled={page >= totalPages}
                onClick={() => setPage(totalPages)}
                className="app-btn-secondary px-2 py-1 rounded disabled:opacity-40"
              >»</button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
