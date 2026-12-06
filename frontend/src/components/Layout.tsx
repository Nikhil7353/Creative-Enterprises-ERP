import React, { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  Activity,
  Bell,
  CalendarClock,
  ClipboardCheck,
  Database,
  Factory,
  FolderKanban,
  IndianRupee,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Search,
  ShoppingCart,
  Tablet,
  Truck,
  Warehouse,
} from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { NotificationItem } from '../types/erp';

interface SearchResult {
  type: string;
  label: string;
  sub: string;
  link: string;
}

export function Layout() {
  const { user, logout, hasRole } = useAuth();
  const { showSuccess, showError } = useToast();
  const navigate = useNavigate();

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [effectiveToday, setEffectiveToday] = useState<string>('');
  const [demoDate, setDemoDate] = useState<string>('');

  const loadTopState = () => {
    api
      .get<NotificationItem[]>('/notifications/')
      .then((data) => setNotifications(data))
      .catch(() => {});
    api
      .get<{ demo_date: string | null; effective_today: string }>('/demo-config/')
      .then((cfg) => {
        setEffectiveToday(cfg.effective_today);
        setDemoDate(cfg.demo_date || '');
      })
      .catch(() => {});
  };

  useEffect(() => {
    loadTopState();
    const onRefresh = () => loadTopState();
    window.addEventListener('ce-erp-refresh', onRefresh);
    const timer = setInterval(loadTopState, 20000);
    return () => {
      window.removeEventListener('ce-erp-refresh', onRefresh);
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults([]);
      return;
    }
    const t = setTimeout(() => {
      api
        .get<{ results: SearchResult[] }>(`/search/?q=${encodeURIComponent(q)}`)
        .then((res) => {
          setSearchResults(res.results || []);
          setSearchOpen(true);
        })
        .catch(() => {});
    }, 200);
    return () => clearTimeout(t);
  }, [searchQuery]);

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  async function markRead(id: number, link?: string) {
    try {
      await api.post(`/notifications/${id}/read/`, {});
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)));
      if (link) {
        setNotifOpen(false);
        navigate(link);
      }
    } catch {
      // ignore
    }
  }

  async function markAllRead() {
    try {
      await api.post('/notifications/read-all/', {});
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
    } catch {
      // ignore
    }
  }

  async function updateDemoDate(newDate: string | null) {
    try {
      const res = await api.patch<{ demo_date: string | null; effective_today: string }>('/demo-config/', {
        demo_date: newDate,
      });
      setDemoDate(res.demo_date || '');
      setEffectiveToday(res.effective_today);
      showSuccess(`Business date updated to ${res.effective_today} (Asia/Kolkata).`);
      window.dispatchEvent(new CustomEvent('ce-erp-refresh'));
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to update demo date');
    }
  }

  const navLinks = [
    { to: '/', label: 'Owner Dashboard', icon: LayoutDashboard, end: true },
    { to: '/projects', label: 'Projects & Enquiries', icon: FolderKanban },
    { to: '/orders', label: 'Sales Orders', icon: Package },
    { to: '/stores', label: 'Inventory', icon: Warehouse },
    { to: '/purchasing', label: 'Purchasing & Receiving', icon: ShoppingCart },
    { to: '/production', label: 'Production Board', icon: Factory },
    { to: '/production/tablet', label: 'Shop Floor Work Orders', icon: Tablet },
    { to: '/quality', label: 'Quality Control & Rework', icon: ClipboardCheck },
    { to: '/dispatch', label: 'Dispatch & Shipments', icon: Truck },
    { to: '/finance', label: 'Finance & Billing', icon: IndianRupee },
    { to: '/masters', label: 'Master Data', icon: Database },
    { to: '/activity', label: 'Audit & Activity', icon: Activity },
  ];

  return (
    <div className="erp-shell">
      <div
        className={`sidebar-backdrop ${sidebarOpen ? 'open' : ''}`}
        onClick={() => setSidebarOpen(false)}
      />

      <aside className={`erp-sidebar ${sidebarOpen ? 'open' : ''}`} aria-label="Module Navigation">
        <div className="erp-brand">
          <div className="erp-brand-title">Creative Enterprises</div>
          <div className="erp-brand-sub">Pune Manufacturing ERP · Demo</div>
        </div>

        <nav className="erp-nav-group">
          <div className="erp-nav-section">Operations</div>
          {navLinks.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={() => setSidebarOpen(false)}
                className={({ isActive }) => `erp-nav-link ${isActive ? 'active' : ''}`}
              >
                <Icon size={17} />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        <div style={{ marginTop: 'auto', padding: '14px 16px', borderTop: '1px solid rgba(255,255,255,0.1)', fontSize: 12 }}>
          <div style={{ color: '#94a3b8' }}>Signed in as</div>
          <div style={{ fontWeight: 600, color: '#ffffff', marginTop: 2 }}>{user?.full_name}</div>
          <div style={{ color: '#93c5fd', fontSize: 11 }}>{user?.primary_role} Role</div>
        </div>
      </aside>

      <div className="erp-main">
        <header className="erp-topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: '1 1 280px', maxWidth: 480, position: 'relative' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm mobile-menu-btn"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation menu"
            >
              <Menu size={18} />
            </button>
            <div style={{ position: 'relative', flex: 1 }}>
              <Search
                size={15}
                color="#64748b"
                style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }}
              />
              <input
                type="search"
                className="input"
                style={{ paddingLeft: 32 }}
                placeholder="Search project, order, work order, purchase order, item or customer..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onFocus={() => searchResults.length > 0 && setSearchOpen(true)}
                onBlur={() => setTimeout(() => setSearchOpen(false), 180)}
                aria-label="Global ERP search"
              />
              {searchOpen && searchResults.length > 0 && (
                <div
                  className="card"
                  style={{
                    position: 'absolute',
                    top: 'calc(100% + 4px)',
                    left: 0,
                    right: 0,
                    zIndex: 50,
                    maxHeight: 340,
                    overflowY: 'auto',
                  }}
                >
                  {searchResults.map((r, idx) => (
                    <button
                      key={`${r.type}-${idx}`}
                      type="button"
                      onMouseDown={() => {
                        setSearchOpen(false);
                        setSearchQuery('');
                        navigate(r.link);
                      }}
                      style={{
                        display: 'flex',
                        width: '100%',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '9px 12px',
                        border: 'none',
                        borderBottom: '1px solid #f1f5f9',
                        background: '#ffffff',
                        cursor: 'pointer',
                        textAlign: 'left',
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 600, color: '#0f172a', fontSize: 13 }}>{r.label}</div>
                        <div style={{ fontSize: 11, color: '#64748b' }}>{r.sub}</div>
                      </div>
                      <span className="badge badge-slate">{r.type}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            {/* Controlled Business Date indicator */}
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '4px 10px',
                borderRadius: 6,
                backgroundColor: demoDate ? '#FFF4E8' : '#F8FAFC',
                border: demoDate ? '1px solid #FDBA74' : '1px solid #DBE3EE',
                fontSize: 12,
                color: demoDate ? '#C2410C' : '#334155',
                fontWeight: 600,
              }}
              title="Effective business date in Asia/Kolkata"
            >
              <CalendarClock size={14} />
              <span>{demoDate ? `Demo Date: ${effectiveToday}` : `Today (IST): ${effectiveToday || '...'}`}</span>
              {hasRole('Owner') && demoDate && (
                <button
                  type="button"
                  onClick={() => updateDemoDate(null)}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: '#C2410C',
                    cursor: 'pointer',
                    textDecoration: 'underline',
                    fontSize: 11,
                    padding: 0,
                  }}
                >
                  Reset
                </button>
              )}
            </div>

            {/* Notifications */}
            <div style={{ position: 'relative' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  loadTopState();
                  setNotifOpen((o) => !o);
                }}
                aria-label="Notifications"
              >
                <Bell size={16} />
                {unreadCount > 0 && (
                  <span
                    style={{
                      backgroundColor: '#C2410C',
                      color: '#ffffff',
                      borderRadius: 999,
                      padding: '1px 6px',
                      fontSize: 11,
                      fontWeight: 700,
                    }}
                  >
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div
                  className="card"
                  style={{
                    position: 'absolute',
                    right: 0,
                    top: 'calc(100% + 6px)',
                    width: 360,
                    maxWidth: '92vw',
                    maxHeight: 420,
                    overflowY: 'auto',
                    zIndex: 55,
                  }}
                >
                  <div className="card-header" style={{ padding: '10px 14px' }}>
                    <span style={{ fontWeight: 700, fontSize: 13 }}>Notifications ({unreadCount} unread)</span>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={markAllRead}>
                      Mark all read
                    </button>
                  </div>
                  {notifications.length === 0 ? (
                    <div style={{ padding: 20, fontSize: 13, color: '#64748b', textAlign: 'center' }}>
                      No notifications for {user?.username}.
                    </div>
                  ) : (
                    notifications.slice(0, 20).map((n) => (
                      <div
                        key={n.id}
                        onClick={() => markRead(n.id, n.link_path || undefined)}
                        style={{
                          padding: '10px 14px',
                          borderBottom: '1px solid #f1f5f9',
                          backgroundColor: n.is_read ? '#ffffff' : n.severity === 'info' ? '#eff6ff' : '#FFF4E8',
                          cursor: 'pointer',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                          <strong style={{ fontSize: 12, color: n.severity === 'alert' ? '#C2410C' : '#0f172a' }}>
                            {n.title}
                          </strong>
                          {!n.is_read && <span className="badge badge-orange">New</span>}
                        </div>
                        <div style={{ fontSize: 12, color: '#475569', marginTop: 3 }}>{n.message}</div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Active Role + Switch / Logout */}
            <Link to="/login" className="btn btn-secondary btn-sm" title="Switch team member role">
              Switch Role: <strong>{user?.primary_role}</strong>
            </Link>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                logout();
                navigate('/login');
              }}
              aria-label="Sign out"
            >
              <LogOut size={15} />
              <span>Sign Out</span>
            </button>
          </div>
        </header>

        <main className="erp-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
