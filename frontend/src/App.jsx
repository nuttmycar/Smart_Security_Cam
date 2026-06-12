import { useState, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import Sidebar from './components/Sidebar';
import DashboardPage   from './pages/DashboardPage';
import LprHistoryPage  from './pages/LprHistoryPage';
import FaceHistoryPage from './pages/FaceHistoryPage';
import DetectionHistoryPage from './pages/DetectionHistoryPage';
import FaceSearchPage  from './pages/FaceSearchPage';
import SearchPage      from './pages/SearchPage';
import CamerasPage     from './pages/CamerasPage';
import SettingsPage    from './pages/SettingsPage';
import AlertsPage      from './pages/AlertsPage';
import UsersPage       from './pages/UsersPage';
import LocationsPage   from './pages/LocationsPage';
import PlateRegistryPage from './pages/PlateRegistryPage';
import LoginPage       from './pages/LoginPage';
import api from './utils/api';
import { getStoredThemeChoice, setThemeChoice } from './utils/theme';

function HeaderThemeToggle() {
  const [choice, setChoice] = useState(getStoredThemeChoice());

  useEffect(() => {
    const onThemeChanged = (event) => {
      const next = event?.detail?.choice || getStoredThemeChoice();
      setChoice(next);
    };
    window.addEventListener('ssc:theme-changed', onThemeChanged);
    return () => window.removeEventListener('ssc:theme-changed', onThemeChanged);
  }, []);

  const updateChoice = (next) => {
    setThemeChoice(next);
    setChoice(next);
  };

  return (
    <select
      value={choice}
      onChange={(e) => updateChoice(e.target.value)}
      className="app-input rounded-lg px-2 py-1.5 text-xs font-medium"
      title="Quick theme selector"
    >
      <option value="dark">Dark</option>
      <option value="light">Light</option>
      <option value="auto">Auto</option>
    </select>
  );
}

function Layout({ user, onLogout }) {
  return (
    <div className="flex h-screen overflow-hidden">
      <Sidebar />
      <main className="flex-1 overflow-y-auto p-6">
        <div className="flex justify-end items-center gap-2 mb-4 text-sm app-muted">
          <HeaderThemeToggle />
          <span className="mr-3">{user.full_name || user.username}</span>
          <button onClick={onLogout} className="text-red-400 hover:text-red-300">Logout</button>
        </div>
        <Routes>
          <Route path="/"        element={<DashboardPage />} />
          <Route path="/lpr"     element={<LprHistoryPage />} />
          <Route path="/face"    element={<FaceHistoryPage />} />
          <Route path="/detections" element={<DetectionHistoryPage />} />
          <Route path="/face-search" element={<FaceSearchPage />} />
          <Route path="/search"  element={<SearchPage />} />
          <Route path="/cameras" element={<CamerasPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/alerts"   element={<AlertsPage />} />
          <Route path="/users"    element={<UsersPage />} />
          <Route path="/locations" element={<LocationsPage />} />
          <Route path="/plates"   element={<PlateRegistryPage />} />
          <Route path="*"        element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  );
}

export default function App() {
  const [user, setUser] = useState(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) { setChecking(false); return; }
    api.get('/auth/me')
      .then(({ data }) => setUser(data))
      .catch(() => localStorage.removeItem('token'))
      .finally(() => setChecking(false));
  }, []);

  const handleLogin = (u) => setUser(u);
  const handleLogout = () => { localStorage.removeItem('token'); setUser(null); };

  if (checking) return <div className="min-h-screen bg-gray-950 flex items-center justify-center text-gray-600">Loading…</div>;
  if (!user) return <BrowserRouter><LoginPage onLogin={handleLogin} /></BrowserRouter>;

  return (
    <BrowserRouter>
      <Layout user={user} onLogout={handleLogout} />
    </BrowserRouter>
  );
}
