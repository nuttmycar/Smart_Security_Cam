import { NavLink } from 'react-router-dom';
import { useEffect, useState } from 'react';
import api from '../utils/api';

const nav = [
  { to: '/',            label: 'Dashboard' },
  { to: '/lpr',         label: 'LPR History' },
  { to: '/face',        label: 'Face History' },
  { to: '/detections',  label: 'Detections' },
  { to: '/face-search', label: 'AI Face Search' },
  { to: '/search',      label: 'AI Detection Search' },
  { to: '/cameras',     label: 'Cameras' },
  null,
  { to: '/alerts',      label: 'Alerts', badge: true },
  { to: '/plates',      label: 'Plate Registry' },
  { to: '/locations',   label: 'Locations' },
  { to: '/users',       label: 'Users' },
  null,
  { to: '/settings',    label: 'Settings' },
];

export default function Sidebar() {
  const [unackCount, setUnackCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const { data } = await api.get('/alerts/logs/unacked-count');
        if (!cancelled) setUnackCount(data.count || 0);
      } catch { /**/ }
    };
    poll();
    const id = setInterval(poll, 30000);
    return () => { cancelled = true; clearInterval(id); };
  }, []);

  return (
    <aside className="w-56 bg-[var(--app-sidebar-bg,#0f172a)] flex flex-col py-6 px-4 gap-1 border-r border-[var(--app-border)] shrink-0 overflow-y-auto">
      <div className="text-lg font-bold text-blue-400 mb-6 px-2">Smart Security Cam</div>
      <div className="mb-4 px-2">
        <span className="inline-block text-xs bg-blue-900/50 text-blue-300 border border-blue-700 rounded px-2 py-0.5 font-mono">
          v{__APP_VERSION__} · {__APP_BUILD_DATE__}
        </span>
      </div>
      {nav.map((item, i) =>
        item === null ? (
          <div key={i} className="my-1 border-t border-[var(--app-border)]" />
        ) : (
          <NavLink
            key={item.to} to={item.to} end={item.to === '/'}
            className={({ isActive }) =>
              `px-3 py-2 rounded-lg text-sm transition-colors flex items-center gap-2 ${
                isActive ? 'bg-blue-600 text-white' : 'app-muted hover:bg-[var(--app-hover)] hover:text-[var(--app-fg)]'
              }`
            }
          >
            <span className="flex-1">{item.label}</span>
            {item.badge && unackCount > 0 && (
              <span className="bg-red-600 text-white text-xs font-bold rounded-full px-1.5 py-0.5 min-w-[20px] text-center">
                {unackCount > 99 ? '99+' : unackCount}
              </span>
            )}
          </NavLink>
        )
      )}

      <div className="mt-auto pt-4 px-2 text-[11px] leading-relaxed text-gray-400 border-t border-[var(--app-border)]">
        © Credit: B&amp;B Computer Service Dream Team Network Solution
      </div>
    </aside>
  );
}
