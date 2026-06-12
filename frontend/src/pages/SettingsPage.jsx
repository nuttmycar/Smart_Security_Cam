import { useEffect, useMemo, useState } from 'react';
import api from '../utils/api';
import { getStoredThemeChoice, setThemeChoice } from '../utils/theme';

function normalizeDepartments(raw) {
  const unique = new Set(
    raw
      .split('\n')
      .map(s => s.trim())
      .filter(Boolean)
  );
  return Array.from(unique).sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
}

export default function SettingsPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [rawDepartments, setRawDepartments] = useState('');
  const [message, setMessage] = useState('');

  // Face detection settings
  const [dedupSeconds, setDedupSeconds] = useState(5);
  const [faceSaving, setFaceSaving]     = useState(false);
  const [faceMsg, setFaceMsg]           = useState('');
  const [themeChoice, setThemeChoiceState] = useState(getStoredThemeChoice());

  // Notification settings
  const [notifySettings, setNotifySettings]   = useState({ webhook_url: '', line_webhook_url: '' });
  const [notifySaving, setNotifySaving]       = useState(false);
  const [notifyMsg, setNotifyMsg]             = useState('');
  const [quickRegRunning, setQuickRegRunning] = useState(false);
  const [quickRegResult, setQuickRegResult]   = useState(null);

  const departmentsPreview = useMemo(() => {
    return normalizeDepartments(rawDepartments);
  }, [rawDepartments]);

  useEffect(() => {
    Promise.all([
      api.get('/settings/departments').catch(() => ({ data: { departments: [] } })),
      api.get('/settings/face').catch(() => ({ data: { dedup_seconds: 5 } })),
      api.get('/settings/notifications').catch(() => ({ data: {} })),
    ]).then(([deptRes, faceRes, notifyRes]) => {
      setRawDepartments((deptRes.data.departments || []).join('\n'));
      setDedupSeconds(faceRes.data.dedup_seconds ?? 5);
      setNotifySettings({ webhook_url: notifyRes.data.webhook_url || '', line_webhook_url: notifyRes.data.line_webhook_url || '' });
    }).finally(() => setLoading(false));
  }, []);

  const save = async () => {
    setSaving(true);
    setMessage('');
    try {
      const departments = normalizeDepartments(rawDepartments);
      await api.put('/settings/departments', { departments });
      setRawDepartments(departments.join('\n'));
      setMessage('Saved');
    } catch (err) {
      setMessage(err.response?.data?.message || err.message);
    } finally {
      setSaving(false);
    }
  };

  const saveFaceSettings = async () => {
    setFaceSaving(true);
    setFaceMsg('');
    try {
      const { data } = await api.put('/settings/face', { dedup_seconds: dedupSeconds });
      setDedupSeconds(data.dedup_seconds);
      setFaceMsg('Saved');
    } catch (err) {
      setFaceMsg(err.response?.data?.message || err.message);
    } finally {
      setFaceSaving(false);
    }
  };

  const saveThemeSettings = () => {
    setThemeChoice(themeChoice);
    setMessage('Theme updated');
  };

  return (
    <div className="flex flex-col gap-4 max-w-3xl">
      <h1 className="text-xl font-bold text-gray-100">Settings</h1>

      <div className="bg-gray-900 border border-gray-800 rounded-xl p-4">
        <h2 className="text-sm font-semibold text-gray-200 mb-1">Appearance</h2>
        <p className="text-xs text-gray-500 mb-3">Choose how the app theme should behave.</p>
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-sm text-gray-300 whitespace-nowrap">Theme</label>
          <select
            value={themeChoice}
            onChange={(e) => setThemeChoiceState(e.target.value)}
            className="bg-gray-950 border border-gray-800 rounded-lg px-3 py-1.5 text-sm text-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            <option value="dark">Dark</option>
            <option value="light">Light</option>
            <option value="auto">Auto (system)</option>
          </select>
          <button
            onClick={saveThemeSettings}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm"
          >
            Save Theme
          </button>
        </div>
      </div>

      {/* Face Detection Settings */}
      <div className="bg-gray-900 border border-gray-800 rounded-xl p-4">
        <h2 className="text-sm font-semibold text-gray-200 mb-1">Face Detection</h2>
        <p className="text-xs text-gray-500 mb-3">
          Dedup window — if the same face appears within this many seconds, the duplicate will not be recorded.
        </p>
        <div className="flex items-center gap-3">
          <label className="text-sm text-gray-300 whitespace-nowrap">Dedup window (seconds)</label>
          <input
            type="number"
            min={0}
            max={3600}
            value={dedupSeconds}
            onChange={e => setDedupSeconds(Number(e.target.value))}
            disabled={loading}
            className="w-24 bg-gray-950 border border-gray-800 rounded-lg px-3 py-1.5 text-sm text-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
          <span className="text-xs text-gray-500">Default: 5 s &nbsp;|&nbsp; 0 = disabled</span>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <button
            onClick={saveFaceSettings}
            disabled={faceSaving || loading}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-sm"
          >
            {faceSaving ? 'Saving...' : 'Save Face Settings'}
          </button>
          {faceMsg && <span className="text-xs text-gray-400">{faceMsg}</span>}
        </div>
      </div>

      {/* Notification Settings */}
      <div className="app-card rounded-xl p-4 border border-[var(--app-border)]">
        <h2 className="text-sm font-semibold mb-1">Notification Channels</h2>
        <p className="text-xs app-muted mb-3">
          Configure webhook URLs for alert notifications. Works with Slack, Discord, LINE Bot, or any HTTP endpoint.
        </p>
        <div className="space-y-3">
          <div>
            <label className="block text-sm app-muted mb-1">Generic Webhook URL</label>
            <input
              className="app-input w-full rounded-lg px-3 py-1.5 text-sm"
              placeholder="https://hooks.example.com/..."
              value={notifySettings.webhook_url}
              onChange={e => setNotifySettings(s => ({ ...s, webhook_url: e.target.value }))}
            />
          </div>
          <div>
            <label className="block text-sm app-muted mb-1">LINE Bot Webhook URL</label>
            <input
              className="app-input w-full rounded-lg px-3 py-1.5 text-sm"
              placeholder="https://api.line.me/v2/bot/..."
              value={notifySettings.line_webhook_url}
              onChange={e => setNotifySettings(s => ({ ...s, line_webhook_url: e.target.value }))}
            />
          </div>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <button
            disabled={notifySaving}
            onClick={async () => {
              setNotifySaving(true); setNotifyMsg('');
              try {
                await api.put('/settings/notifications', notifySettings);
                setNotifyMsg('Saved');
              } catch (e) { setNotifyMsg(e.response?.data?.message || e.message); }
              setNotifySaving(false);
            }}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-sm"
          >
            {notifySaving ? 'Saving…' : 'Save Notification Settings'}
          </button>
          {notifyMsg && <span className="text-xs app-muted">{notifyMsg}</span>}
        </div>
      </div>

      <div className="app-card rounded-xl p-4 border border-[var(--app-border)]">
        <h2 className="text-sm font-semibold mb-1">Regression Quick Check</h2>
        <p className="text-xs app-muted mb-3">
          Run backend quick checks for Face Deep-link, AI Face Search, and AI Detection Search directly from UI.
        </p>
        <div className="flex items-center gap-2">
          <button
            disabled={quickRegRunning}
            onClick={async () => {
              setQuickRegRunning(true);
              setQuickRegResult(null);
              try {
                const { data } = await api.post('/settings/regression/quick');
                setQuickRegResult(data);
              } catch (e) {
                setQuickRegResult(e.response?.data || { status: 'fail', error: e.message });
              } finally {
                setQuickRegRunning(false);
              }
            }}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-sm"
          >
            {quickRegRunning ? 'Running…' : 'Run Quick Regression'}
          </button>
          {quickRegResult?.status && (
            <span className={`text-xs px-2 py-1 rounded ${quickRegResult.status === 'pass' ? 'bg-green-900/40 text-green-300 border border-green-700' : 'bg-red-900/40 text-red-300 border border-red-700'}`}>
              {quickRegResult.status.toUpperCase()}
            </span>
          )}
        </div>

        {quickRegResult && (
          <div className="mt-3 text-xs app-muted space-y-1">
            {Array.isArray(quickRegResult.checks) && quickRegResult.checks.map((c) => (
              <div key={c.name} className="flex items-start gap-2">
                <span className={c.ok ? 'text-green-400' : 'text-red-400'}>{c.ok ? 'PASS' : 'FAIL'}</span>
                <span>{c.name}</span>
                {c.error && <span className="text-red-400">- {c.error}</span>}
              </div>
            ))}
            {quickRegResult.artifact && <div>Artifact: {quickRegResult.artifact}</div>}
            {quickRegResult.error && <div className="text-red-400">Error: {quickRegResult.error}</div>}
          </div>
        )}
      </div>

      <div className="bg-gray-900 border border-gray-800 rounded-xl p-4">
        <h2 className="text-sm font-semibold text-gray-200 mb-1">Departments</h2>
        <p className="text-xs text-gray-500 mb-3">One department per line. This list will be used in Add Person.</p>

        <textarea
          value={rawDepartments}
          onChange={(e) => setRawDepartments(e.target.value)}
          disabled={loading}
          rows={10}
          className="w-full bg-gray-950 border border-gray-800 rounded-lg p-3 text-sm text-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
          placeholder={'IT\nSecurity\nHR\nFinance'}
        />

        <div className="mt-3 flex flex-wrap gap-2">
          {departmentsPreview.length === 0 && <span className="text-xs text-gray-500">No departments configured</span>}
          {departmentsPreview.map((d) => (
            <span key={d} className="text-xs px-2 py-1 rounded bg-blue-900/40 text-blue-300 border border-blue-800">{d}</span>
          ))}
        </div>

        <div className="mt-4 flex items-center gap-2">
          <button
            onClick={save}
            disabled={saving || loading}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-sm"
          >
            {saving ? 'Saving...' : 'Save Departments'}
          </button>
          {message && <span className="text-xs text-gray-400">{message}</span>}
        </div>
      </div>
    </div>
  );
}
