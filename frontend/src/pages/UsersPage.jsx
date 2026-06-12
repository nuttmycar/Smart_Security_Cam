import { useEffect, useState } from 'react';
import api from '../utils/api';

const ROLES = ['viewer', 'operator', 'admin', 'super_admin'];
const ROLE_BADGE = {
  super_admin: 'bg-purple-600 text-white',
  admin:       'bg-blue-600 text-white',
  operator:    'bg-green-600 text-white',
  viewer:      'bg-gray-500 text-white',
};

const EMPTY_FORM = { username: '', password: '', full_name: '', role: 'viewer', active: true };

export default function UsersPage() {
  const [users, setUsers]     = useState([]);
  const [loading, setLoading] = useState(false);
  const [form, setForm]       = useState(EMPTY_FORM);
  const [editing, setEditing] = useState(null); // id
  const [msg, setMsg]         = useState('');
  const [saving, setSaving]   = useState(false);

  const fetchUsers = async () => {
    setLoading(true);
    try { const { data } = await api.get('/users'); setUsers(data); }
    catch (e) { setMsg(e.response?.data?.message || e.message); }
    setLoading(false);
  };

  useEffect(() => { fetchUsers(); }, []);

  const handleEdit = (u) => {
    setEditing(u.id);
    setForm({ username: u.username, password: '', full_name: u.full_name || '', role: u.role, active: u.active });
    setMsg('');
  };

  const handleCancel = () => { setEditing(null); setForm(EMPTY_FORM); setMsg(''); };

  const handleSave = async () => {
    setSaving(true); setMsg('');
    try {
      const payload = { full_name: form.full_name, role: form.role, active: form.active };
      if (form.password) payload.password = form.password;

      if (editing) {
        await api.put(`/users/${editing}`, payload);
      } else {
        await api.post('/users', { username: form.username, password: form.password, ...payload });
      }
      handleCancel();
      fetchUsers();
      setMsg(editing ? 'User updated' : 'User created');
    } catch (e) { setMsg(e.response?.data?.message || e.message); }
    setSaving(false);
  };

  const handleDelete = async (id, username) => {
    if (!window.confirm(`Delete user "${username}"?`)) return;
    try { await api.delete(`/users/${id}`); fetchUsers(); }
    catch (e) { setMsg(e.response?.data?.message || e.message); }
  };

  return (
    <div className="p-4 md:p-6 space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">User Management</h1>
        {!editing && (
          <button onClick={() => { setEditing(false); setForm(EMPTY_FORM); }} className="app-btn-primary px-4 py-2 rounded text-sm">
            + New User
          </button>
        )}
      </div>

      {/* Form */}
      {editing !== null && (
        <div className="app-card rounded-xl p-4 space-y-3">
          <h2 className="font-semibold text-lg">{editing ? 'Edit User' : 'New User'}</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {!editing && (
              <div>
                <label className="block text-sm app-muted mb-1">Username *</label>
                <input className="app-input w-full rounded px-3 py-2" value={form.username}
                  onChange={e => setForm(f => ({ ...f, username: e.target.value }))} placeholder="username" />
              </div>
            )}
            <div>
              <label className="block text-sm app-muted mb-1">Password {editing ? '(leave blank to keep)' : '*'}</label>
              <input type="password" className="app-input w-full rounded px-3 py-2" value={form.password}
                onChange={e => setForm(f => ({ ...f, password: e.target.value }))} placeholder="••••••••" />
            </div>
            <div>
              <label className="block text-sm app-muted mb-1">Full Name</label>
              <input className="app-input w-full rounded px-3 py-2" value={form.full_name}
                onChange={e => setForm(f => ({ ...f, full_name: e.target.value }))} placeholder="Full name" />
            </div>
            <div>
              <label className="block text-sm app-muted mb-1">Role</label>
              <select className="app-input w-full rounded px-3 py-2" value={form.role}
                onChange={e => setForm(f => ({ ...f, role: e.target.value }))}>
                {ROLES.map(r => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <input type="checkbox" id="uActive" checked={form.active}
                onChange={e => setForm(f => ({ ...f, active: e.target.checked }))} />
              <label htmlFor="uActive" className="text-sm">Active</label>
            </div>
          </div>
          {msg && <p className="text-sm text-red-400">{msg}</p>}
          <div className="flex gap-2 pt-2">
            <button disabled={saving} onClick={handleSave} className="app-btn-primary px-4 py-2 rounded text-sm">
              {saving ? 'Saving…' : (editing ? 'Update' : 'Create')}
            </button>
            <button onClick={handleCancel} className="app-btn-secondary px-4 py-2 rounded text-sm">Cancel</button>
          </div>
        </div>
      )}

      {/* Table */}
      <div className="app-card rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--app-border)]">
                <th className="px-4 py-2 text-left font-semibold app-muted">Username</th>
                <th className="px-4 py-2 text-left font-semibold app-muted">Full Name</th>
                <th className="px-4 py-2 text-left font-semibold app-muted">Role</th>
                <th className="px-4 py-2 text-left font-semibold app-muted">Status</th>
                <th className="px-4 py-2 text-left font-semibold app-muted">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading && <tr><td colSpan={5} className="px-4 py-8 text-center app-muted">Loading…</td></tr>}
              {!loading && users.map(u => (
                <tr key={u.id} className="border-b border-[var(--app-border)] hover:bg-[var(--app-hover)]">
                  <td className="px-4 py-2 font-mono">{u.username}</td>
                  <td className="px-4 py-2">{u.full_name || '—'}</td>
                  <td className="px-4 py-2">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${ROLE_BADGE[u.role] || 'bg-gray-500 text-white'}`}>{u.role}</span>
                  </td>
                  <td className="px-4 py-2">
                    <span className={u.active ? 'text-green-400' : 'text-red-400'}>{u.active ? 'Active' : 'Inactive'}</span>
                  </td>
                  <td className="px-4 py-2 flex gap-2">
                    <button onClick={() => handleEdit(u)} className="text-xs app-btn-secondary px-2 py-1 rounded">Edit</button>
                    <button onClick={() => handleDelete(u.id, u.username)} className="text-xs bg-red-600 hover:bg-red-700 text-white px-2 py-1 rounded">Del</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {!loading && editing === null && msg && <p className="text-sm text-green-400">{msg}</p>}
    </div>
  );
}
