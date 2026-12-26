import React, { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { Activity, ArrowRight, Bell, CalendarClock, LogOut, Mail, Menu, Search, UserCheck } from 'lucide-react';
import { api } from '../api/client';
import { ROLE_DESCRIPTIONS, getDefaultRouteForUser, getNavItemsForUser, isOwner, isSalesUser } from '../config/rbac';
import { useAuth } from '../context/AuthContext';
import brandLogo from '../creative-enterprises-logo.svg';
import { EntityAvatar, Modal } from './ui';
import type { NotificationItem } from '../types/erp';

const SEVERITY_LABEL: Record<string, string> = { info: 'Info', warning: 'Needs action', alert: 'Urgent' };

function notificationTime(iso: string) {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

/** Where "Open" takes you; leads open straight on the lead. */
function notificationTarget(n: NotificationItem) {
  if (n.entity_type === 'Lead' && n.entity_id && n.link_path.startsWith('/sales/leads')) {
    return `/sales/leads?lead=${encodeURIComponent(n.entity_id)}`;
  }
  return n.link_path;
}

function notificationActionLabel(n: NotificationItem) {
  if (n.entity_type === 'Lead' && n.link_path.startsWith('/sales/leads')) return 'Open lead';
  if (n.link_path.startsWith('/admin/approvals')) return 'Open approvals';
  if (n.link_path.startsWith('/admin/indiamart')) return 'Open IndiaMART';
  if (n.link_path.startsWith('/sales/quotations')) return 'Open quotations';
  return 'Open';
}

interface SearchResult {
  type: string;
  label: string;
  sub: string;
  link: string;
}

export function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [effectiveToday, setEffectiveToday] = useState<string>('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const profileRef = useRef<HTMLDivElement | null>(null);
  const notifRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.select();
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
        setProfileOpen(false);
        setNotifOpen(false);
      }
    };
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (profileRef.current && !profileRef.current.contains(target)) {
        setProfileOpen(false);
      }
      if (notifRef.current && !notifRef.current.contains(target)) {
        setNotifOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onDocClick);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onDocClick);
    };
  }, []);

  const [approvalCount, setApprovalCount] = useState(0);
  const [indiamartOverdue, setIndiamartOverdue] = useState(0);
  const [paymentsPending, setPaymentsPending] = useState(0);
  const ownerView = isOwner(user);

  const loadApprovalCount = () => {
    if (!ownerView) return;
    api
      .get<{ total: number; indiamart_overdue?: number; payments_pending?: number }>('/admin/approvals/count/')
      .then((res) => {
        setApprovalCount(res.total);
        setIndiamartOverdue(res.indiamart_overdue || 0);
        setPaymentsPending(res.payments_pending || 0);
      })
      .catch(() => {});
  };

  const loadTopState = () => {
    loadApprovalCount();
    api
      .get<NotificationItem[]>('/notifications/')
      .then((data) => setNotifications(data))
      .catch(() => {});
    api
      .get<{ effective_today: string }>('/demo-config/')
      .then((cfg) => setEffectiveToday(cfg.effective_today))
      .catch(() => {});
  };

  useEffect(() => {
    loadTopState();
    const onRefresh = () => loadTopState();
    window.addEventListener('ce-erp-refresh', onRefresh);
    window.addEventListener('ce-erp-approvals-changed', onRefresh);
    const timer = setInterval(loadTopState, 25000);
    return () => {
      window.removeEventListener('ce-erp-refresh', onRefresh);
      window.removeEventListener('ce-erp-approvals-changed', onRefresh);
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
    }, 220);
    return () => clearTimeout(t);
  }, [searchQuery]);

  const unreadCount = notifications.filter((n) => !n.is_read).length;
  const additionalRoles = user?.roles.filter((role) => role !== user.primary_role) ?? [];

  const [openNotif, setOpenNotif] = useState<NotificationItem | null>(null);

  function openNotification(n: NotificationItem) {
    setNotifOpen(false);
    setOpenNotif(n);
    if (!n.is_read) markRead(n.id);
  }

  function goToNotification(n: NotificationItem) {
    setOpenNotif(null);
    navigate(notificationTarget(n));
  }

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

  const navItems = getNavItemsForUser(user);
  const sections = Array.from(new Set(navItems.map((n) => n.section || 'Workspace')));

  return (
    <div className="erp-shell">
      <div
        className={`sidebar-backdrop ${sidebarOpen ? 'open' : ''}`}
        onClick={() => setSidebarOpen(false)}
      />

      <aside className={`erp-sidebar ${sidebarOpen ? 'open' : ''}`} aria-label="Role Navigation">
        <div className="erp-sidebar-inner">
          <div className="erp-brand">
            <img src={brandLogo} width="48" height="48" alt="" />
            <div className="erp-sidebar-wordmark">
              <strong>Creative Enterprises</strong>
              <span>Manufacturing Excellence</span>
            </div>
        </div>

        <nav className="erp-nav-group">
          {sections.map((section) => (
            <React.Fragment key={section}>
              <div className="erp-nav-section">{section}</div>
              {navItems
                .filter((item) => (item.section || 'Workspace') === section)
                .map((item) => {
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
                      {item.badge === 'approvals' && approvalCount > 0 && (
                        <span className="nav-count" aria-label={`${approvalCount} waiting`}>
                          {approvalCount > 99 ? '99+' : approvalCount}
                        </span>
                      )}
                      {item.badge === 'payments' && paymentsPending > 0 && (
                        <span className="nav-count" aria-label={`${paymentsPending} payments to verify`}>
                          {paymentsPending > 99 ? '99+' : paymentsPending}
                        </span>
                      )}
                      {item.badge === 'indiamart' && indiamartOverdue > 0 && (
                        <span className="nav-count" aria-label={`${indiamartOverdue} not called in time`}>
                          {indiamartOverdue > 99 ? '99+' : indiamartOverdue}
                        </span>
                      )}
                      {item.soon && <span className="nav-soon">Soon</span>}
                    </NavLink>
                  );
                })}
            </React.Fragment>
          ))}
        </nav>

        <footer className="sidebar-account">
          <EntityAvatar name={user?.full_name || user?.username || 'U'} size={32} />
          <div><strong>{user?.full_name || user?.username}</strong><small>{user?.primary_role} Role</small></div>
        </footer>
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
                style={{
                  position: 'absolute',
                  left: 11,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  zIndex: 1,
                  pointerEvents: 'none',
                }}
              />
              <input
                type="search"
                className="input"
                style={{ paddingLeft: 32 }}
                placeholder="Search leads, products, contacts, companies..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onFocus={() => searchResults.length > 0 && setSearchOpen(true)}
                onBlur={() => setTimeout(() => setSearchOpen(false), 180)}
                aria-label="Global ERP search"
              />
              {searchOpen && searchResults.length > 0 && (
                <div
                  className="ui-popover"
                  style={{
                    position: 'absolute',
                    top: 'calc(100% + 6px)',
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
                        borderBottom: '1px solid rgba(226, 232, 240, 0.6)',
                        background: 'transparent',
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
            <div className="topbar-date"
              title="Business Date (Asia/Kolkata)"
            >
              <CalendarClock size={14} />
              <span>{effectiveToday ? `IST: ${effectiveToday}` : 'IST'}</span>
            </div>

            <div style={{ position: 'relative' }} ref={notifRef}>
              <button
                type="button"
                className="topbar-circle"
                onClick={() => {
                  loadTopState();
                  setProfileOpen(false);
                  setNotifOpen((o) => !o);
                }}
                aria-expanded={notifOpen}
                aria-label={`Notifications (${unreadCount} unread)`}
                title={`Notifications (${unreadCount} unread)`}
              >
                <Bell size={16} />
                {unreadCount > 0 && (
                  <span className="topbar-unread-dot" aria-hidden="true" />
                )}
              </button>

              {notifOpen && (
                <div
                  className="ui-popover"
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
                  <div className="card-header" style={{ padding: '10px 14px', backgroundColor: 'rgba(248, 250, 252, 0.7)' }}>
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
                        role="button"
                        tabIndex={0}
                        onClick={() => openNotification(n)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            openNotification(n);
                          }
                        }}
                        style={{
                          padding: '10px 14px',
                          borderBottom: '1px solid rgba(226, 232, 240, 0.6)',
                          backgroundColor: n.is_read
                            ? 'transparent'
                            : n.severity === 'info'
                              ? 'rgba(239, 246, 255, 0.72)'
                              : 'rgba(255, 244, 232, 0.78)',
                          cursor: 'pointer',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                          <strong style={{ fontSize: 12, color: n.severity === 'alert' ? '#C2410C' : '#0f172a' }}>
                            {n.title}
                          </strong>
                          {!n.is_read && <span className="badge badge-orange">New</span>}
                        </div>
                        <div className="notif-item-message">{n.message}</div>
                        <div className="notif-item-time">{notificationTime(n.created_at)}</div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* User Profile Dropdown */}
            <div style={{ position: 'relative' }} ref={profileRef}>
              <button
                type="button"
                className="topbar-circle topbar-profile"
                title={user?.full_name || user?.username}
                onClick={() => {
                  setNotifOpen(false);
                  setProfileOpen((o) => !o);
                }}
                aria-haspopup="menu"
                aria-expanded={profileOpen}
                aria-label="User profile menu"
              >
                <EntityAvatar name={user?.full_name || user?.username || 'U'} size={32} />
              </button>

              {profileOpen && (
                <div
                  className="ui-popover profile-popover"
                  role="menu"
                  style={{
                    position: 'absolute',
                    right: 0,
                    top: 'calc(100% + 6px)',
                    width: 310,
                    maxWidth: '92vw',
                    zIndex: 60,
                  }}
                >
                  {/* Profile Header */}
                  <div
                    style={{
                      padding: '14px 16px',
                      backgroundColor: 'rgba(248, 250, 252, 0.7)',
                      borderBottom: '1px solid rgba(203, 213, 225, 0.6)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                    }}
                  >
                    <EntityAvatar name={user?.full_name || user?.username || 'U'} size={38} />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontWeight: 700, fontSize: 14, color: '#0f172a' }}>
                        {user?.full_name || user?.username}
                      </div>
                      <div style={{ fontSize: 12, color: '#64748b' }}>@{user?.username} · ID #{user?.id}</div>
                    </div>
                    <span className="badge badge-blue">{user?.primary_role}</span>
                  </div>

                  {/* Account Details */}
                  <div style={{ padding: '12px 16px', display: 'grid', gap: 9, fontSize: 12 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#334155' }}>
                      <Mail size={14} color="#64748b" style={{ flexShrink: 0 }} />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {user?.email || 'No email configured'}
                      </span>
                    </div>
                    {additionalRoles.length > 0 && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#334155' }}>
                        <UserCheck size={14} color="#64748b" style={{ flexShrink: 0 }} />
                        <span>Additional roles: <strong>{additionalRoles.join(', ')}</strong></span>
                      </div>
                    )}
                    <div className="profile-scope">
                      <strong>Access scope</strong>
                      {ROLE_DESCRIPTIONS[user?.primary_role || ''] || 'Role-based ERP access'}
                    </div>
                  </div>

                  {/* Quick Actions */}
                  <div
                    style={{
                      padding: '10px 12px',
                      borderTop: '1px solid rgba(226, 232, 240, 0.7)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 8,
                      backgroundColor: 'rgba(248, 250, 252, 0.62)',
                    }}
                  >
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setProfileOpen(false);
                        navigate(isSalesUser(user) ? '/sales/logs' : getDefaultRouteForUser(user));
                      }}
                    >
                      <Activity size={14} />
                      <span>{isSalesUser(user) ? 'My Activity' : 'Workspace'}</span>
                    </button>

                    <button
                      type="button"
                      className="btn btn-secondary btn-sm profile-signout"
                      onClick={() => {
                        setProfileOpen(false);
                        logout();
                        navigate('/login');
                      }}
                    >
                      <LogOut size={14} />
                      <span>Sign Out</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        <div className="erp-page-scroll">
          <main className="erp-content">
            <Outlet />
          </main>
        </div>
      </div>
      <Modal open={Boolean(openNotif)} onClose={() => setOpenNotif(null)} title="Notification">
        {openNotif && (
          <div className="notif-detail">
            <div className="notif-detail-meta">
              <span className={`notif-sev notif-sev-${openNotif.severity}`}>{SEVERITY_LABEL[openNotif.severity] || 'Info'}</span>
              <span>{new Date(openNotif.created_at).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
              <span className="muted">· {notificationTime(openNotif.created_at)}</span>
            </div>
            <h3 className="notif-detail-title">{openNotif.title}</h3>
            <p className="notif-detail-message">{openNotif.message}</p>
            {(openNotif.entity_type || openNotif.target_role) && (
              <dl className="notif-detail-facts">
                {openNotif.entity_type && (
                  <div><dt>Related to</dt><dd>{openNotif.entity_type}{openNotif.entity_id ? ` #${openNotif.entity_id}` : ''}</dd></div>
                )}
                {openNotif.target_role && <div><dt>Sent to</dt><dd>{openNotif.target_role} team</dd></div>}
              </dl>
            )}
            <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setOpenNotif(null)}>Close</button>
              {openNotif.link_path && (
                <button type="button" className="btn btn-primary" onClick={() => goToNotification(openNotif)}>
                  {notificationActionLabel(openNotif)} <ArrowRight size={15} />
                </button>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
