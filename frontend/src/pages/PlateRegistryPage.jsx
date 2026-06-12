import { useEffect, useState } from 'react';
import api from '../utils/api';

const STATUS_BADGE = {
  blacklist: 'bg-red-600 text-white',
  whitelist: 'bg-green-600 text-white',
  vip:       'bg-yellow-500 text-black',
};
const EMPTY_FORM = { plate_number: '', status: 'whitelist', owner_name: '', notes: '', active: true };

export default function PlateRegistryPage() {
  const [entries, setEntries] = useState([]);
  const [total, setTotal]     = useState(0);
  const [page, setPage]       = useState(1);
  const [q, setQ]             = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(false);
  const [form, setForm]       = useState(EMPTY_FORM);
  const [editing, setEditing] = useState(null);
  const [msg, setMsg]         = useState('');
  const [saving, setSaving]   = useState(false);
  const limit = 50;

  const fetch = async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/plates', { params: { page, limit, q: q || undefined, status: statusFilter || undefined } });
      setEntries(data.rows);
      setTotal(data.total);
    } catch { /**/ }
    setLoading(false);
  };

  useEffect(() => { fetch(); }, [page, q, statusFilter]);

  const save = async () => {
    setSaving(true); setMsg('');
    try {
      if (editing) {
        await api.put(`/plates/${editing}`, { status: form.status, owner_name: form.owner_name, notes: form.notes, active: form.active });
      } else {
        await api.post('/plates', form);
      }
      setEditing(null); setForm(EMPTY_FORM); fetch();
    } catch (e) { setMsg(e.response?.data?.message || e.message); }
    setSaving(false);
  };

  const del = async (id) => {
    if (!window.confirm('Remove plate from registry?')) return;
    await api.delete(`/plates/${id}`); fetch();
  };

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Plate Registry</h1>
        {editing === null && (
          <button onClick={() => setEditing(false)} className="app-btn-primary px-4 py-2 rounded text-sm">+ Add Plate</button>
        )}
      </div>

      {/* Form */}
      {editing !== null && (
        <div className="app-card rounded-xl p-4 space-y-3">
          <h2 className="font-semibold">{editing ? 'Edit Plate' : 'New Plate'}</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {!editing && (
              <div>
                <label className="block text-sm app-muted mb-1">Plate Number *</label>
                <input className="app-input w-full rounded px-3 py-2 font-mono uppercase" value={form.plate_number}
                  onChange={e => setForm(f => ({ ...f, plate_number: e.target.value.toUpperCase() }))} placeholder="กก 1234 XX" />
              </div>
            )}
            <div>
              <label className="block text-sm app-muted mb-1">Status</label>
              <select className="app-input w-full rounded px-3 py-2" value={form.status}
                onChange={e => setForm(f => ({ ...f, status: e.target.value }))}>
                <option value="whitelist">Whitelist</option>
                <option value="blacklist">Blacklist</option>
                <option value="vip">VIP</option>
              </select>
            </div>
            <div>
              <label className="block text-sm app-muted mb-1">Owner Name</label>
              <input className="app-input w-full rounded px-3 py-2" value={form.owner_name}
                onChange={e => setForm(f => ({ ...f, owner_name: e.target.value }))} />
            </div>
            <div>
              <label className="block text-sm app-muted mb-1">Notes</label>
              <input className="app-input w-full rounded px-3 py-2" value={form.notes}
                onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} />
            </div>
          </div>
          {msg && <p className="text-sm text-red-400">{msg}</p>}
          <div className="flex gap-2">
            <button disabled={saving} onClick={save} className="app-btn-primary px-4 py-2 rounded text-sm">
              {saving ? 'Saving…' : (editing ? 'Update' : 'Add')}
            </button>
            <button onClick={() => { setEditing(null); setForm(EMPTY_FORM); setMsg(''); }} className="app-btn-secondary px-4 py-2 rounded text-sm">Cancel</button>
          </div>
        </div>
      )}

      {/* Search / Filter */}
      <div className="flex flex-wrap gap-2">
        <input className="app-input rounded px-3 py-1.5 text-sm w-48 font-mono uppercase"
          placeholder="Search plate…" value={q} onChange={e => { setQ(e.target.value); setPage(1); }} />
        <select className="app-input rounded px-2 py-1.5 text-sm" value={statusFilter}
          onChange={e => { setStatusFilter(e.target.value); setPage(1); }}>
          <option value="">All Statuses</option>
          <option value="whitelist">Whitelist</option>
          <option value="blacklist">Blacklist</option>
          <option value="vip">VIP</option>
        </select>
      </div>

      {/* Table */}
      <div className="app-card rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--app-border)] text-left">
                <th className="px-4 py-2 font-semibold app-muted">Plate</th>
                <th className="px-4 py-2 font-semibold app-muted">Status</th>
                <th className="px-4 py-2 font-semibold app-muted">Owner</th>
                <th className="px-4 py-2 font-semibold app-muted">Notes</th>
                <th className="px-4 py-2 font-semibold app-muted">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading && <tr><td colSpan={5} className="px-4 py-8 text-center app-muted">Loading…</td></tr>}
              {!loading && entries.length === 0 && <tr><td colSpan={5} className="px-4 py-8 text-center app-muted">No entries</td></tr>}
              {entries.map(e => (
                <tr key={e.id} className="border-b border-[var(--app-border)] hover:bg-[var(--app-hover)]">
                  <td className="px-4 py-2 font-mono font-bold">{e.plate_number}</td>
                  <td className="px-4 py-2">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${STATUS_BADGE[e.status] || ''}`}>{e.status}</span>
                  </td>
                  <td className="px-4 py-2">{e.owner_name || '—'}</td>
                  <td className="px-4 py-2 app-muted">{e.notes || '—'}</td>
                  <td className="px-4 py-2 flex gap-2">
                    <button onClick={() => { setEditing(e.id); setForm({ ...e }); }} className="text-xs app-btn-secondary px-2 py-1 rounded">Edit</button>
                    <button onClick={() => del(e.id)} className="text-xs bg-red-600 hover:bg-red-700 text-white px-2 py-1 rounded">Del</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="flex items-center justify-between text-sm app-muted">
        <span>Total: {total}</span>
        <div className="flex gap-2">
          <button disabled={page <= 1} onClick={() => setPage(p => p - 1)} className="app-btn-secondary px-3 py-1 rounded disabled:opacity-40">Prev</button>
          <span className="px-2 py-1">{page} / {totalPages}</span>
          <button disabled={page >= totalPages} onClick={() => setPage(p => p + 1)} className="app-btn-secondary px-3 py-1 rounded disabled:opacity-40">Next</button>
        </div>
      </div>
    </div>
  );
}
