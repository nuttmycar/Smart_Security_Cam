import { useEffect, useState } from 'react';
import api from '../utils/api';

const EMPTY_FORM = { name: '', address: '', active: true };

export default function LocationsPage() {
  const [locations, setLocations] = useState([]);
  const [loading, setLoading]     = useState(false);
  const [form, setForm]           = useState(EMPTY_FORM);
  const [editing, setEditing]     = useState(null);
  const [msg, setMsg]             = useState('');
  const [saving, setSaving]       = useState(false);

  const fetch = async () => {
    setLoading(true);
    try { const { data } = await api.get('/locations'); setLocations(data); }
    catch { /**/ }
    setLoading(false);
  };

  useEffect(() => { fetch(); }, []);

  const save = async () => {
    setSaving(true); setMsg('');
    try {
      if (editing) {
        await api.put(`/locations/${editing}`, form);
      } else {
        await api.post('/locations', form);
      }
      setEditing(null); setForm(EMPTY_FORM); fetch();
    } catch (e) { setMsg(e.response?.data?.message || e.message); }
    setSaving(false);
  };

  const del = async (id, name) => {
    if (!window.confirm(`Delete location "${name}"?`)) return;
    try { await api.delete(`/locations/${id}`); fetch(); }
    catch (e) { setMsg(e.response?.data?.message || e.message); }
  };

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Locations</h1>
        {editing === null && (
          <button onClick={() => setEditing(false)} className="app-btn-primary px-4 py-2 rounded text-sm">+ New Location</button>
        )}
      </div>

      {editing !== null && (
        <div className="app-card rounded-xl p-4 space-y-3">
          <h2 className="font-semibold">{editing ? 'Edit Location' : 'New Location'}</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm app-muted mb-1">Name *</label>
              <input className="app-input w-full rounded px-3 py-2" value={form.name}
                onChange={e => setForm(f => ({ ...f, name: e.target.value }))} placeholder="Building A, Gate 1…" />
            </div>
            <div>
              <label className="block text-sm app-muted mb-1">Address</label>
              <input className="app-input w-full rounded px-3 py-2" value={form.address || ''}
                onChange={e => setForm(f => ({ ...f, address: e.target.value }))} placeholder="Optional address" />
            </div>
            <div className="flex items-center gap-2">
              <input type="checkbox" id="locActive" checked={form.active}
                onChange={e => setForm(f => ({ ...f, active: e.target.checked }))} />
              <label htmlFor="locActive" className="text-sm">Active</label>
            </div>
          </div>
          {msg && <p className="text-sm text-red-400">{msg}</p>}
          <div className="flex gap-2">
            <button disabled={saving} onClick={save} className="app-btn-primary px-4 py-2 rounded text-sm">
              {saving ? 'Saving…' : (editing ? 'Update' : 'Create')}
            </button>
            <button onClick={() => { setEditing(null); setForm(EMPTY_FORM); setMsg(''); }}
              className="app-btn-secondary px-4 py-2 rounded text-sm">Cancel</button>
          </div>
        </div>
      )}

      <div className="app-card rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--app-border)] text-left">
                <th className="px-4 py-2 font-semibold app-muted">Name</th>
                <th className="px-4 py-2 font-semibold app-muted">Address</th>
                <th className="px-4 py-2 font-semibold app-muted">Status</th>
                <th className="px-4 py-2 font-semibold app-muted">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading && <tr><td colSpan={4} className="px-4 py-8 text-center app-muted">Loading…</td></tr>}
              {!loading && locations.length === 0 && <tr><td colSpan={4} className="px-4 py-8 text-center app-muted">No locations yet</td></tr>}
              {locations.map(loc => (
                <tr key={loc.id} className="border-b border-[var(--app-border)] hover:bg-[var(--app-hover)]">
                  <td className="px-4 py-2 font-medium">{loc.name}</td>
                  <td className="px-4 py-2 app-muted">{loc.address || '—'}</td>
                  <td className="px-4 py-2">
                    <span className={loc.active ? 'text-green-400' : 'text-red-400'}>{loc.active ? 'Active' : 'Inactive'}</span>
                  </td>
                  <td className="px-4 py-2 flex gap-2">
                    <button onClick={() => { setEditing(loc.id); setForm({ name: loc.name, address: loc.address || '', active: loc.active }); }}
                      className="text-xs app-btn-secondary px-2 py-1 rounded">Edit</button>
                    <button onClick={() => del(loc.id, loc.name)} className="text-xs bg-red-600 hover:bg-red-700 text-white px-2 py-1 rounded">Del</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
