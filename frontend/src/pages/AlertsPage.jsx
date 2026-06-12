import { useEffect, useState, useCallback } from 'react';
import api from '../utils/api';
import dayjs from 'dayjs';

const SEVERITY_BADGE = {
  critical: 'bg-red-600 text-white',
  warning:  'bg-yellow-500 text-black',
  info:     'bg-blue-500 text-white',
};

const EVENT_LABEL = { face: 'Face', lpr: 'LPR', detection: 'Detection', system: 'System' };
const CONDITION_OPTIONS = [
  { value: 'blacklist_detected', label: 'Blacklist person detected' },
  { value: 'watchlist_detected', label: 'Watchlist person detected' },
  { value: 'plate_blacklist', label: 'Blacklisted plate detected' },
  { value: 'confidence_above', label: 'Confidence above threshold' },
  { value: 'camera_offline', label: 'Camera offline' },
];

export default function AlertsPage() {
  const [logs, setLogs]       = useState([]);
  const [total, setTotal]     = useState(0);
  const [page, setPage]       = useState(1);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter]   = useState({ severity: '', acknowledged: 'false' });
  const [rules, setRules]     = useState([]);
  const [rulesLoading, setRulesLoading] = useState(false);
  const [ruleSaving, setRuleSaving] = useState(false);
  const [ruleMsg, setRuleMsg] = useState('');
  const [ruleForm, setRuleForm] = useState({
    name: '',
    event_type: 'face',
    condition_type: 'watchlist_detected',
    condition_value: '',
    channels: ['browser'],
    active: true,
  });
  const limit = 50;

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    try {
      const params = { page, limit, ...filter };
      if (!filter.acknowledged) delete params.acknowledged;
      const { data } = await api.get('/alerts/logs', { params });
      setLogs(data.rows);
      setTotal(data.total);
    } catch { /**/ }
    setLoading(false);
  }, [page, filter]);

  useEffect(() => { fetchLogs(); }, [fetchLogs]);

  const fetchRules = useCallback(async () => {
    setRulesLoading(true);
    try {
      const { data } = await api.get('/alerts/rules');
      setRules(Array.isArray(data) ? data : []);
    } catch {
      setRules([]);
    }
    setRulesLoading(false);
  }, []);

  useEffect(() => { fetchRules(); }, [fetchRules]);

  const ack = async (id) => {
    try {
      await api.patch(`/alerts/logs/${id}/ack`);
      fetchLogs();
    } catch { /**/ }
  };

  const ackAll = async () => {
    if (!window.confirm('Acknowledge all alerts?')) return;
    try {
      await api.post('/alerts/logs/ack-all');
      fetchLogs();
    } catch { /**/ }
  };

  const totalPages = Math.max(1, Math.ceil(total / limit));

  const parseConditionValue = () => {
    const raw = (ruleForm.condition_value || '').trim();
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      throw new Error('Condition value must be valid JSON');
    }
  };

  const saveRule = async () => {
    if (!ruleForm.name.trim()) {
      setRuleMsg('Rule name is required');
      return;
    }
    setRuleSaving(true);
    setRuleMsg('');
    try {
      const payload = {
        name: ruleForm.name.trim(),
        event_type: ruleForm.event_type,
        condition_type: ruleForm.condition_type,
        condition_value: parseConditionValue(),
        channels: ruleForm.channels,
        active: ruleForm.active,
      };
      await api.post('/alerts/rules', payload);
      setRuleForm({
        name: '',
        event_type: 'face',
        condition_type: 'watchlist_detected',
        condition_value: '',
        channels: ['browser'],
        active: true,
      });
      setRuleMsg('Rule created');
      fetchRules();
    } catch (err) {
      setRuleMsg(err.response?.data?.message || err.message || 'Save failed');
    }
    setRuleSaving(false);
  };

  const toggleRule = async (rule) => {
    try {
      await api.put(`/alerts/rules/${rule.id}`, {
        name: rule.name,
        event_type: rule.event_type,
        condition_type: rule.condition_type,
        condition_value: rule.condition_value,
        channels: rule.channels,
        active: !rule.active,
      });
      fetchRules();
    } catch { /**/ }
  };

  const removeRule = async (id) => {
    if (!window.confirm('Delete this rule?')) return;
    try {
      await api.delete(`/alerts/rules/${id}`);
      fetchRules();
    } catch { /**/ }
  };

  const toggleChannel = (channel) => {
    setRuleForm((prev) => {
      const has = prev.channels.includes(channel);
      return {
        ...prev,
        channels: has ? prev.channels.filter(c => c !== channel) : [...prev.channels, channel],
      };
    });
  };

  return (
    <div className="p-4 md:p-6 space-y-4">
      {/* Alert Rules Setup */}
      <div className="app-card rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <h2 className="text-lg font-semibold">Alert Rules Setup</h2>
          <button onClick={fetchRules} className="app-btn-secondary text-sm px-3 py-1.5 rounded">
            Refresh Rules
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs app-muted mb-1">Rule Name</label>
            <input
              className="app-input rounded px-3 py-1.5 text-sm w-full"
              value={ruleForm.name}
              placeholder="e.g. VIP plate at gate A"
              onChange={e => setRuleForm(f => ({ ...f, name: e.target.value }))}
            />
          </div>

          <div>
            <label className="block text-xs app-muted mb-1">Event Type</label>
            <select
              className="app-input rounded px-3 py-1.5 text-sm w-full"
              value={ruleForm.event_type}
              onChange={e => setRuleForm(f => ({ ...f, event_type: e.target.value }))}
            >
              <option value="face">Face</option>
              <option value="lpr">LPR</option>
              <option value="detection">Detection</option>
              <option value="system">System</option>
            </select>
          </div>

          <div>
            <label className="block text-xs app-muted mb-1">Condition</label>
            <select
              className="app-input rounded px-3 py-1.5 text-sm w-full"
              value={ruleForm.condition_type}
              onChange={e => setRuleForm(f => ({ ...f, condition_type: e.target.value }))}
            >
              {CONDITION_OPTIONS.map(opt => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs app-muted mb-1">Condition Value (JSON, optional)</label>
          <input
            className="app-input rounded px-3 py-1.5 text-sm w-full"
            value={ruleForm.condition_value}
            placeholder='e.g. {"threshold": 90}'
            onChange={e => setRuleForm(f => ({ ...f, condition_value: e.target.value }))}
          />
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <label className="text-xs app-muted">Channels:</label>
          <label className="text-sm flex items-center gap-1">
            <input
              type="checkbox"
              checked={ruleForm.channels.includes('browser')}
              onChange={() => toggleChannel('browser')}
            />
            Browser
          </label>
          <label className="text-sm flex items-center gap-1">
            <input
              type="checkbox"
              checked={ruleForm.channels.includes('webhook')}
              onChange={() => toggleChannel('webhook')}
            />
            Webhook
          </label>
          <label className="text-sm flex items-center gap-1">
            <input
              type="checkbox"
              checked={ruleForm.active}
              onChange={e => setRuleForm(f => ({ ...f, active: e.target.checked }))}
            />
            Active
          </label>
          <button
            onClick={saveRule}
            disabled={ruleSaving}
            className="app-btn-primary text-sm px-3 py-1.5 rounded disabled:opacity-40"
          >
            {ruleSaving ? 'Saving...' : 'Create Rule'}
          </button>
          {ruleMsg && <span className="text-xs app-muted">{ruleMsg}</span>}
        </div>

        <div className="overflow-x-auto border border-[var(--app-border)] rounded-lg">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--app-border)] text-left">
                <th className="px-3 py-2 app-muted">Name</th>
                <th className="px-3 py-2 app-muted">Event</th>
                <th className="px-3 py-2 app-muted">Condition</th>
                <th className="px-3 py-2 app-muted">Channels</th>
                <th className="px-3 py-2 app-muted">Status</th>
                <th className="px-3 py-2 app-muted">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rulesLoading && (
                <tr><td colSpan={6} className="px-3 py-4 text-center app-muted">Loading rules...</td></tr>
              )}
              {!rulesLoading && rules.length === 0 && (
                <tr><td colSpan={6} className="px-3 py-4 text-center app-muted">No rules configured</td></tr>
              )}
              {rules.map(rule => (
                <tr key={rule.id} className="border-b border-[var(--app-border)] hover:bg-[var(--app-hover)]">
                  <td className="px-3 py-2">{rule.name}</td>
                  <td className="px-3 py-2 app-muted">{EVENT_LABEL[rule.event_type] || rule.event_type}</td>
                  <td className="px-3 py-2 app-muted">{rule.condition_type}</td>
                  <td className="px-3 py-2 app-muted">{Array.isArray(rule.channels) ? rule.channels.join(', ') : '-'}</td>
                  <td className="px-3 py-2">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${rule.active ? 'bg-green-700 text-white' : 'bg-gray-600 text-white'}`}>
                      {rule.active ? 'Active' : 'Disabled'}
                    </span>
                  </td>
                  <td className="px-3 py-2 flex gap-2">
                    <button
                      onClick={() => toggleRule(rule)}
                      className="app-btn-secondary text-xs px-2 py-1 rounded"
                    >
                      {rule.active ? 'Disable' : 'Enable'}
                    </button>
                    <button
                      onClick={() => removeRule(rule.id)}
                      className="text-xs px-2 py-1 rounded bg-red-700 hover:bg-red-600 text-white"
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Alert Logs</h1>
        <button
          onClick={ackAll}
          className="app-btn-secondary text-sm px-3 py-1.5 rounded"
        >
          Acknowledge All
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        <select
          className="app-input rounded px-2 py-1 text-sm"
          value={filter.severity}
          onChange={e => { setFilter(f => ({ ...f, severity: e.target.value })); setPage(1); }}
        >
          <option value="">All Severities</option>
          <option value="critical">Critical</option>
          <option value="warning">Warning</option>
          <option value="info">Info</option>
        </select>
        <select
          className="app-input rounded px-2 py-1 text-sm"
          value={filter.acknowledged}
          onChange={e => { setFilter(f => ({ ...f, acknowledged: e.target.value })); setPage(1); }}
        >
          <option value="false">Unacknowledged</option>
          <option value="true">Acknowledged</option>
          <option value="">All</option>
        </select>
        <button onClick={fetchLogs} className="app-btn-secondary text-sm px-3 py-1.5 rounded">
          Refresh
        </button>
      </div>

      {/* Table */}
      <div className="app-card rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--app-border)] text-left">
                <th className="px-4 py-2 font-semibold app-muted">Time</th>
                <th className="px-4 py-2 font-semibold app-muted">Severity</th>
                <th className="px-4 py-2 font-semibold app-muted">Type</th>
                <th className="px-4 py-2 font-semibold app-muted">Message</th>
                <th className="px-4 py-2 font-semibold app-muted">Action</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr><td colSpan={5} className="px-4 py-8 text-center app-muted">Loading…</td></tr>
              )}
              {!loading && logs.length === 0 && (
                <tr><td colSpan={5} className="px-4 py-8 text-center app-muted">No alerts found</td></tr>
              )}
              {logs.map(log => (
                <tr key={log.id} className="border-b border-[var(--app-border)] hover:bg-[var(--app-hover)]">
                  <td className="px-4 py-2 app-muted whitespace-nowrap">
                    {dayjs(log.created_at).format('DD/MM HH:mm:ss')}
                  </td>
                  <td className="px-4 py-2">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${SEVERITY_BADGE[log.severity] || 'bg-gray-500 text-white'}`}>
                      {log.severity}
                    </span>
                  </td>
                  <td className="px-4 py-2 app-muted">
                    {EVENT_LABEL[log.event_type] || log.event_type}
                  </td>
                  <td className="px-4 py-2">{log.message}</td>
                  <td className="px-4 py-2">
                    {!log.acknowledged ? (
                      <button
                        onClick={() => ack(log.id)}
                        className="text-xs app-btn-secondary px-2 py-1 rounded"
                      >
                        Ack
                      </button>
                    ) : (
                      <span className="text-xs app-muted">✓ Acked</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pagination */}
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
