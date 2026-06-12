import { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { useSocket } from '../hooks/useSocket';
import api from '../utils/api';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import LprFeed from './LprFeed';
dayjs.extend(relativeTime);
import FaceFeed from './FaceFeed';
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
} from 'recharts';

const RECENT_SEARCHES_KEY = 'ssc_recent_detection_searches';

// ─── Stats Card ───────────────────────────────────────────────────────────────
function StatCard({ label, value, sub, color = 'text-white', icon, to }) {
  const content = (
    <div className="app-card rounded-2xl px-4 py-4 shadow-sm transition hover:-translate-y-0.5 hover:brightness-110">
      <div className={`text-2xl ${color}`}>{icon}</div>
      <div>
        <p className={`text-2xl font-bold leading-tight ${color}`}>
          {value ?? <span className="text-gray-600 text-base">—</span>}
        </p>
        <p className="mt-0.5 text-xs font-medium app-muted">{label}</p>
        {sub && <p className="text-[11px] app-muted">{sub}</p>}
      </div>
    </div>
  );

  if (!to) return content;

  return <Link to={to} className="block">{content}</Link>;
}

function QuickLink({ to, title, description }) {
  return (
    <Link
      to={to}
      className="app-card rounded-2xl px-4 py-4 shadow-sm transition hover:-translate-y-0.5 hover:brightness-110"
    >
      <p className="text-sm font-semibold">{title}</p>
      <p className="mt-1 text-xs app-muted">{description}</p>
    </Link>
  );
}

function SearchPreset({ to, label, hint }) {
  return (
    <Link
      to={to}
      className="inline-flex items-center gap-2 rounded-full border border-blue-700/50 bg-blue-950/40 px-3 py-1.5 text-sm font-medium text-blue-300 transition hover:border-blue-600 hover:bg-blue-900/40"
    >
      <span>{label}</span>
      <span className="text-xs text-blue-400">{hint}</span>
    </Link>
  );
}

function RecentSearchCard({ item }) {
  const params = new URLSearchParams({ q: item.query });
  if (item.selectedType) params.set('type', item.selectedType);
  if (item.selectedCamera) params.set('camera', item.selectedCamera);
  if (item.fromDate) params.set('from', item.fromDate);
  if (item.toDate) params.set('to', item.toDate);

  return (
    <Link
      to={`/search?${params.toString()}`}
      className="app-card rounded-2xl px-4 py-4 shadow-sm transition hover:-translate-y-0.5 hover:brightness-110"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold">{item.query}</p>
          <p className="mt-1 text-xs app-muted">
            {[item.selectedType || 'all types', item.cameraName || 'all cameras'].join(' · ')}
          </p>
        </div>
        <span className="rounded-full bg-blue-900/40 px-2 py-1 text-xs font-medium text-blue-200">
          {item.total} results
        </span>
      </div>
      <p className="mt-3 text-[11px] app-muted">ล่าสุด {dayjs(item.savedAt).fromNow()}</p>
    </Link>
  );
}

// ─── Camera Status Row ────────────────────────────────────────────────────────
function CameraStatusRow({ cameras }) {
  if (!cameras.length) return null;
  return (
    <div className="app-card rounded-2xl px-4 py-4 shadow-sm">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide app-muted">Camera Status</p>
      <div className="flex flex-wrap gap-2">
        {cameras.map((cam) => {
          const recentlySeen = cam.last_seen && (Date.now() - new Date(cam.last_seen).getTime()) < 5 * 60 * 1000;
          const online = cam.active && recentlySeen;
          return (
            <div
              key={cam.id}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs border ${
                online
                  ? 'border-green-700 bg-green-900/20 text-green-300'
                  : cam.active
                  ? 'border-yellow-700 bg-yellow-900/20 text-yellow-300'
                  : 'border-gray-700 bg-gray-800 text-gray-500'
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${online ? 'bg-green-400' : cam.active ? 'bg-yellow-400' : 'bg-gray-500'}`} />
              <span>{cam.name}</span>
              {cam.last_seen && (
                <span className="text-[10px] opacity-60">{dayjs(cam.last_seen).fromNow()}</span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── Analytics Chart ─────────────────────────────────────────────────────────
function AnalyticsChart({ data }) {
  if (!data || data.length === 0) return null;
  const formatted = data.map(d => ({
    ...d,
    label: dayjs(d.ts).format('HH:mm'),
  }));
  return (
    <div className="app-card rounded-2xl px-4 py-4 shadow-sm">
      <p className="text-sm font-semibold mb-3">Detection Activity (24h)</p>
      <ResponsiveContainer width="100%" height={180}>
        <AreaChart data={formatted} margin={{ top: 5, right: 10, left: -20, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--app-border,#374151)" />
          <XAxis dataKey="label" tick={{ fontSize: 10, fill: 'var(--app-muted-fg,#9ca3af)' }} interval="preserveStartEnd" />
          <YAxis tick={{ fontSize: 10, fill: 'var(--app-muted-fg,#9ca3af)' }} />
          <Tooltip
            contentStyle={{ background: 'var(--app-card-bg,#1f2937)', border: '1px solid var(--app-border,#374151)', borderRadius: 8 }}
            labelStyle={{ color: 'var(--app-fg,#f9fafb)', fontSize: 11 }}
          />
          <Legend wrapperStyle={{ fontSize: 11 }} />
          <Area type="monotone" dataKey="lpr"       name="LPR"       stroke="#f59e0b" fill="#f59e0b33" strokeWidth={1.5} dot={false} />
          <Area type="monotone" dataKey="face"      name="Face"      stroke="#3b82f6" fill="#3b82f633" strokeWidth={1.5} dot={false} />
          <Area type="monotone" dataKey="detection" name="Detection" stroke="#06b6d4" fill="#06b6d433" strokeWidth={1.5} dot={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

// ─── Dashboard ────────────────────────────────────────────────────────────────
export default function Dashboard() {
  const { connected } = useSocket();
  const [stats, setStats] = useState({ face: null, lpr: null, detection: null });
  const [cameras, setCameras] = useState([]);
  const [recentSearches, setRecentSearches] = useState([]);
  const [analytics, setAnalytics] = useState(null);

  const loadStats = useCallback(async () => {
    try {
      const [faceRes, lprRes, detectionRes] = await Promise.all([
        api.get('/face/stats'),
        api.get('/lpr/stats'),
        api.get('/detections/stats'),
      ]);
      setStats({ face: faceRes.data, lpr: lprRes.data, detection: detectionRes.data });
    } catch (_) {}
  }, []);

  const loadCameras = useCallback(async () => {
    try {
      const { data } = await api.get('/cameras');
      setCameras(data.data ?? data);
    } catch (_) {}
  }, []);

  const loadRecentSearches = useCallback(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(RECENT_SEARCHES_KEY) || '[]');
      setRecentSearches(stored);
    } catch (_) {
      setRecentSearches([]);
    }
  }, []);

  useEffect(() => {
    loadStats();
    loadCameras();
    loadRecentSearches();
    api.get('/analytics/summary', { params: { hours: 24 } })
      .then(({ data }) => setAnalytics(data))
      .catch(() => {});
    const interval = setInterval(() => { loadStats(); loadCameras(); loadRecentSearches(); }, 60_000);
    return () => clearInterval(interval);
  }, [loadStats, loadCameras, loadRecentSearches]);

  const activeCams = cameras.filter(c => c.active).length;
  const primaryCamera = cameras.find((cam) => cam.active) || cameras[0];
  const onlineCams = cameras.filter(c => {
    return c.active && c.last_seen && (Date.now() - new Date(c.last_seen).getTime()) < 5 * 60 * 1000;
  }).length;
  const recentSearchItems = recentSearches.map((item) => ({
    ...item,
    cameraName: cameras.find((cam) => String(cam.id) === String(item.selectedCamera))?.name || '',
  }));

  return (
    <div className="-m-6 min-h-full p-6" style={{ backgroundColor: 'var(--app-bg)', color: 'var(--app-text)' }}>
      <div className="flex flex-col gap-6 h-full">
      {/* Header */}
      <div className="app-card rounded-3xl px-6 py-5 shadow-sm">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <p className="text-sm font-medium text-blue-300">Smart Security Cam</p>
            <h1 className="text-2xl font-bold">Dashboard</h1>
            <p className="mt-1 text-sm app-muted">ติดตามสถานะกล้อง เปิดหน้าค้นหา และไปยังประวัติที่อัปเดตล่าสุดได้จากจุดเดียว</p>
          </div>
        <div className="flex items-center gap-2">
          <span className={`text-xs px-2.5 py-1 rounded-full ${connected ? 'bg-green-900 text-green-300' : 'bg-gray-800 text-gray-400'}`}>
            {connected ? '● Live' : '○ Offline'}
          </span>
          <button
            onClick={() => { loadStats(); loadCameras(); }}
            className="rounded-lg px-3 py-1 text-xs font-medium transition app-btn-secondary"
          >
            ↻ Refresh
          </button>
        </div>
      </div>
      </div>

      <div className="app-card rounded-2xl px-4 py-4 shadow-sm">
        <p className="text-sm font-semibold">Quick Search Presets</p>
        <p className="mt-1 text-xs app-muted">เปิด AI Detection Search พร้อมคำค้น, ประเภทวัตถุ, และกล้องที่ใช้บ่อยจากหน้า Dashboard ได้ทันที</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <SearchPreset to="/search?q=%E0%B9%80%E0%B8%AA%E0%B8%B7%E0%B9%89%E0%B8%AD%E0%B8%AA%E0%B8%B5%E0%B8%82%E0%B8%B2%E0%B8%A7&type=human" label="เสื้อสีขาว" hint="human" />
          <SearchPreset to="/search?q=red%20car&type=vehicle" label="red car" hint="vehicle" />
          <SearchPreset to={primaryCamera ? `/search?q=person%20with%20backpack&type=human&camera=${primaryCamera.id}` : '/search?q=person%20with%20backpack&type=human'} label="person with backpack" hint={primaryCamera ? primaryCamera.name : 'human'} />
          <SearchPreset to={primaryCamera ? `/search?q=vehicle%20plate%20visible&type=vehicle&camera=${primaryCamera.id}` : '/search?q=vehicle%20plate%20visible&type=vehicle'} label="vehicle plate visible" hint={primaryCamera ? `${primaryCamera.name} · vehicle` : 'vehicle'} />
        </div>
      </div>

      {recentSearchItems.length > 0 && (
        <div className="app-card rounded-2xl px-4 py-4 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold">Recent AI Searches</p>
              <p className="mt-1 text-xs app-muted">กลับไปยังผลค้นหาที่เพิ่งใช้งานจาก Dashboard ได้ทันที</p>
            </div>
            <Link to="/search" className="text-xs font-medium text-blue-300 hover:text-blue-200">Open search →</Link>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {recentSearchItems.map((item, index) => (
              <RecentSearchCard key={`${item.query}-${item.savedAt}-${index}`} item={item} />
            ))}
          </div>
        </div>
      )}

      {/* Stats Cards */}
      <div className="rounded-xl border border-cyan-900/40 bg-cyan-950/20 px-4 py-2 text-xs text-cyan-200">
        สถิติในบัตรด้านล่างคำนวณจากข้อมูลย้อนหลัง 24 ชั่วโมงล่าสุด หากต้องการดูช่วงเวลาย้อนหลังมากกว่า 24 ชั่วโมง ให้เปิดหน้าประวัติแต่ละประเภท
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <StatCard
          label="LPR (24h)"
          value={stats.lpr?.total}
          color="text-amber-500"
          icon="🚗"
          to="/lpr"
        />
        <StatCard
          label="Face Events (24h)"
          value={stats.face?.total}
          color="text-blue-600"
          icon="👤"
          to="/face"
        />
        <StatCard
          label="Detections (24h)"
          value={stats.detection?.total}
          sub={stats.detection ? `${stats.detection.humans} human, ${stats.detection.animals} animal, ${stats.detection.vehicles} vehicle` : ''}
          color="text-cyan-600"
          icon="🎯"
          to="/detections"
        />
        <StatCard
          label="Identified (24h)"
          value={stats.face?.identified}
          sub={stats.face ? `${stats.face.unidentified} unknown` : ''}
          color="text-emerald-600"
          icon="✓"
          to="/face-search"
        />
        <StatCard
          label="Cameras Online"
          value={activeCams > 0 ? `${onlineCams}/${activeCams}` : cameras.length}
          sub={activeCams > 0 && onlineCams < activeCams ? `${activeCams - onlineCams} inactive` : ''}
          color={onlineCams > 0 ? 'text-emerald-600' : 'text-gray-500'}
          icon="📷"
          to="/cameras"
        />
      </div>

      {/* Analytics Chart */}
      {analytics?.hourly && <AnalyticsChart data={analytics.hourly} />}

      {/* Camera Status */}
      {cameras.length > 0 && <CameraStatusRow cameras={cameras} />}

      {/* Quick Navigation */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <QuickLink
          to="/search"
          title="AI Detection Search"
          description="ค้นหาภาพตรวจจับด้วยภาษาธรรมชาติและไปต่อยังผลลัพธ์ล่าสุดได้ทันที"
        />
        <QuickLink
          to="/detections"
          title="Detection History"
          description="เปิดดูประวัติการตรวจจับทั้งหมดพร้อม pagination ที่อัปเดตแล้ว"
        />
        <QuickLink
          to="/face-search"
          title="AI Face Search"
          description="ค้นหาใบหน้าและตรวจสอบรายการที่ระบุตัวตนได้จากหน้าเดียว"
        />
      </div>

      {/* Live Feeds */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 flex-1 min-h-0">
        <LprFeed />
        <FaceFeed />
      </div>
      </div>
    </div>
  );
}
