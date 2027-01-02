import React, { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Activity, ArrowRight, Bell, BellOff, CalendarClock, ChevronRight, KeyRound, ListChecks, LogOut, Menu, Search, UserCheck, Users, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { api } from '../api/client';
import { getComingSoonItems, getDefaultRouteForUser, getNavGroupsForUser, getNavItemsForUser, isDesigner, isOwner, isSalesUser } from '../config/rbac';
import type { NavGroup, NavItem } from '../config/rbac';
import { useAuth } from '../context/AuthContext';
import brandLogo from '../creative-enterprises-logo.svg';
import { EntityAvatar } from './ui';
import { ChangePasswordDialog } from './ChangePasswordDialog';
import { NotificationDetail, NotificationRow, groupByDay, notificationTarget } from './notifications';
import type { NotificationItem } from '../types/erp';

/** "Sat, 26 Dec" from "2026-12-26". */
function prettyDate(iso: string) {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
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
  const { pathname } = useLocation();

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [effectiveToday, setEffectiveToday] = useState<string>('');
  const [demoDate, setDemoDate] = useState<string | null>(null);
  const [notifTab, setNotifTab] = useState<'UNREAD' | 'ALL'>('UNREAD');
  const [passwordOpen, setPasswordOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const profileRef = useRef<HTMLDivElement | null>(null);
  const notifRef = useRef<HTMLDivElement | null>(null);

  // The notification card stays open until its cross, but never follows the person to another page.
  useEffect(() => setNotifOpen(false), [pathname]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.select();
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
        setProfileOpen(false);
      }
    };
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (profileRef.current && !profileRef.current.contains(target)) {
        setProfileOpen(false);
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
  const [designWaiting, setDesignWaiting] = useState(0);
  const ownerView = isOwner(user);

  const loadApprovalCount = () => {
    if (!ownerView) return;
    api
      .get<{ total: number; indiamart_overdue?: number; payments_pending?: number; design?: number }>('/admin/approvals/count/')
      .then((res) => {
        setApprovalCount(res.total);
        setIndiamartOverdue(res.indiamart_overdue || 0);
        setPaymentsPending(res.payments_pending || 0);
        setDesignWaiting(res.design || 0);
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
      .get<{ effective_today: string; demo_date: string | null }>('/demo-config/')
      .then((cfg) => {
        setEffectiveToday(cfg.effective_today);
        setDemoDate(cfg.demo_date || null);
      })
      .catch(() => {});
  };

  useEffect(() => {
    loadTopState();
    const onRefresh = () => loadTopState();
    window.addEventListener('ce-erp-refresh', onRefresh);
    window.addEventListener('ce-erp-approvals-changed', onRefresh);
    window.addEventListener('ce-erp-notifications-changed', onRefresh);
    const timer = setInterval(loadTopState, 25000);
    return () => {
      window.removeEventListener('ce-erp-refresh', onRefresh);
      window.removeEventListener('ce-erp-approvals-changed', onRefresh);
      window.removeEventListener('ce-erp-notifications-changed', onRefresh);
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

  const shownNotifications = notifTab === 'UNREAD' ? notifications.filter((n) => !n.is_read) : notifications;

  /** A row click goes straight to what the notification is about; with no link it shows the message. */
  function openNotification(n: NotificationItem) {
    setNotifOpen(false);
    if (!n.is_read) markRead(n.id);
    if (n.link_path) navigate(notificationTarget(n));
    else setOpenNotif(n);
  }

  function showNotificationDetails(n: NotificationItem) {
    setNotifOpen(false);
    setOpenNotif(n);
    if (!n.is_read) markRead(n.id);
  }

  const profileLinks: Array<{ label: string; to: string; icon: LucideIcon }> = ownerView
    ? [
        { label: 'Everyone\'s activity', to: '/sales/logs', icon: Activity },
        { label: 'Users & Roles', to: '/admin/users', icon: Users },
      ]
    : isSalesUser(user)
      ? [
          { label: 'My activity', to: '/sales/logs', icon: Activity },
          { label: 'My tasks', to: '/sales/tasks?mine=1', icon: ListChecks },
        ]
      : isDesigner(user)
        ? [{ label: 'My design jobs', to: '/design/jobs', icon: ListChecks }]
        : [{ label: 'My workspace', to: getDefaultRouteForUser(user), icon: Activity }];

  function goToNotification(n: NotificationItem) {
    setOpenNotif(null);
    navigate(notificationTarget(n));
  }

  async function markRead(id: number, link?: string) {
    try {
      await api.post(`/notifications/${id}/read/`, {});
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)));
      window.dispatchEvent(new Event('ce-erp-notifications-changed'));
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
      window.dispatchEvent(new Event('ce-erp-notifications-changed'));
    } catch {
      // ignore
    }
  }

  const navItems = getNavItemsForUser(user);
  const sections = Array.from(new Set(navItems.map((n) => n.section || 'Workspace')));
  const navGroups = getNavGroupsForUser(user);
  const comingSoon = getComingSoonItems(user);

  // One department is open at a time, and always the one whose page is on screen.
  const currentGroup = navGroups.find((g) => pathname.startsWith(g.prefix))?.key;
  const [openGroup, setOpenGroup] = useState<string | null>(currentGroup || null);
  useEffect(() => {
    if (currentGroup) setOpenGroup(currentGroup);
  }, [currentGroup, pathname]);

  function clickGroup(group: NavGroup) {
    if (openGroup === group.key) {
      setOpenGroup(null);
      return;
    }
    setOpenGroup(group.key);
    if (currentGroup !== group.key) navigate(group.home);
  }

  const badgeCounts: Record<NonNullable<NavItem['badge']>, { n: number; label: string }> = {
    approvals: { n: approvalCount, label: 'waiting' },
    payments: { n: paymentsPending, label: 'payments to verify' },
    indiamart: { n: indiamartOverdue, label: 'not called in time' },
    design: { n: designWaiting, label: 'designs waiting for you' },
  };

  function renderNavLink(item: NavItem, sub = false) {
    const Icon = item.icon;
    const badge = item.badge ? badgeCounts[item.badge] : null;
    return (
      <NavLink
        key={item.to}
        to={item.to}
        end={item.end}
        onClick={() => setSidebarOpen(false)}
        className={({ isActive }) => `erp-nav-link ${sub ? 'sub' : ''} ${isActive ? 'active' : ''}`}
      >
        <Icon size={sub ? 15 : 17} />
        <span>{item.label}</span>
        {badge && badge.n > 0 && (
          <span className="nav-count" aria-label={`${badge.n} ${badge.label}`}>
            {badge.n > 99 ? '99+' : badge.n}
          </span>
        )}
        {item.soon && <span className="nav-soon">Soon</span>}
      </NavLink>
    );
  }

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
              {navItems.filter((item) => (item.section || 'Workspace') === section).map((item) => renderNavLink(item))}
            </React.Fragment>
          ))}
          {navGroups.length > 0 && <div className="erp-nav-section">Departments</div>}
          {navGroups.map((group) => {
            const GroupIcon = group.icon;
            const open = openGroup === group.key;
            return (
              <div key={group.key} className="erp-nav-dept">
                <button
                  type="button"
                  className={`erp-nav-link erp-nav-parent ${open ? 'open' : ''} ${!open && currentGroup === group.key ? 'active' : ''}`}
                  aria-expanded={open}
                  aria-controls={`nav-${group.key}`}
                  onClick={() => clickGroup(group)}
                >
                  <GroupIcon size={17} />
                  <span>{group.label}</span>
                  <ChevronRight size={15} className="erp-nav-chevron" aria-hidden="true" />
                </button>
                {open && (
                  <div id={`nav-${group.key}`} className="erp-nav-sub">
                    {group.items.map((item) => renderNavLink(item, true))}
                  </div>
                )}
              </div>
            );
          })}
          {comingSoon.map((item) => renderNavLink(item))}
        </nav>

        <footer className="sidebar-account">
          <EntityAvatar name={user?.full_name || user?.username || 'U'} size={32} />
          <div><strong>{user?.full_name || user?.username}</strong><small>{user?.primary_role} Role</small></div>
        </footer>
        </div>
      </aside>

      <div className="erp-main">
        <header className="erp-topbar">
          <div className="topbar-search" style={{ display: 'flex', alignItems: 'center', gap: 10, flex: '1 1 280px', maxWidth: 480, position: 'relative' }}>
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
                placeholder={isDesigner(user) && !isSalesUser(user) ? 'Search design jobs, customers, materials...' : 'Search leads, products, contacts, companies...'}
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

          <div className="row-actions topbar-right" style={{ justifyContent: 'flex-end' }}>
            {effectiveToday && (
              <div
                className={`topbar-date${demoDate ? ' is-demo' : ''}`}
                title={demoDate
                  ? 'The Owner has set a demo date. The app treats this day as today.'
                  : 'Business date (India time)'}
              >
                <CalendarClock size={14} aria-hidden="true" />
                <span>{demoDate ? 'Demo date · ' : ''}{prettyDate(effectiveToday)}</span>
              </div>
            )}

            <div style={{ position: 'relative' }} ref={notifRef}>
              <button
                type="button"
                className="topbar-circle"
                onClick={() => {
                  loadTopState();
                  setProfileOpen(false);
                  setNotifTab(unreadCount > 0 ? 'UNREAD' : 'ALL');
                  setNotifOpen((o) => !o);
                }}
                aria-expanded={notifOpen}
                aria-label={`Notifications (${unreadCount} unread)`}
                title={`Notifications (${unreadCount} unread)`}
              >
                <Bell size={16} />
                {unreadCount > 0 && (
                  <span className="topbar-unread-count" aria-hidden="true">{unreadCount > 9 ? '9+' : unreadCount}</span>
                )}
              </button>

              {notifOpen && (
                <div className="ui-popover notif-popover" role="dialog" aria-label="Notifications">
                  <div className="notif-popover-head">
                    <strong>Notifications</strong>
                    <div className="notif-popover-tabs" role="tablist" aria-label="Which notifications">
                      <button type="button" role="tab" aria-selected={notifTab === 'UNREAD'} className={notifTab === 'UNREAD' ? 'active' : ''}
                        onClick={() => setNotifTab('UNREAD')}>Unread{unreadCount > 0 ? ` (${unreadCount})` : ''}</button>
                      <button type="button" role="tab" aria-selected={notifTab === 'ALL'} className={notifTab === 'ALL' ? 'active' : ''}
                        onClick={() => setNotifTab('ALL')}>All</button>
                    </div>
                    {unreadCount > 0 && (
                      <button type="button" className="notif-mark-all" onClick={markAllRead}>Mark all read</button>
                    )}
                    <button type="button" className="notif-close" aria-label="Close notifications" onClick={() => setNotifOpen(false)}><X size={16} /></button>
                  </div>
                  {shownNotifications.length === 0 ? (
                    <div className="notif-empty">
                      <BellOff size={22} aria-hidden="true" />
                      <strong>{notifTab === 'UNREAD' ? "You're all caught up" : 'No notifications yet'}</strong>
                      <span>{notifTab === 'UNREAD' ? 'Nothing new since you last looked.' : 'Approvals, follow-ups and quotation updates will show up here.'}</span>
                    </div>
                  ) : (
                    <div className="notif-popover-list">
                      {groupByDay(shownNotifications.slice(0, 15), true).map(([heading, rows]) => (
                        <section key={heading} aria-label={heading}>
                          <h3 className="notif-group">{heading}</h3>
                          <ul className="notif-list">
                            {rows.map((n) => (
                              <NotificationRow key={n.id} n={n} onOpen={openNotification} onDetails={showNotificationDetails} />
                            ))}
                          </ul>
                        </section>
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    className="notif-see-all"
                    onClick={() => { setNotifOpen(false); navigate('/notifications'); }}
                  >
                    See all notifications <ArrowRight size={14} aria-hidden="true" />
                  </button>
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
                <div className="ui-popover profile-popover" role="menu" aria-label="Your account">
                  <div className="profile-head">
                    <EntityAvatar name={user?.full_name || user?.username || 'U'} size={40} />
                    <div className="profile-head-text">
                      <strong>{user?.full_name || user?.username}</strong>
                      <span>{user?.email || `Signed in as ${user?.username}`}</span>
                    </div>
                    <span className="badge badge-blue">{user?.primary_role}</span>
                  </div>
                  {additionalRoles.length > 0 && (
                    <div className="profile-extra-roles">
                      <UserCheck size={14} aria-hidden="true" />
                      <span>Also: <strong>{additionalRoles.join(', ')}</strong></span>
                    </div>
                  )}
                  <div className="profile-links">
                    {profileLinks.map((item) => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.label}
                          type="button"
                          role="menuitem"
                          className="profile-link"
                          onClick={() => { setProfileOpen(false); navigate(item.to); }}
                        >
                          <Icon size={16} aria-hidden="true" />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      role="menuitem"
                      className="profile-link"
                      onClick={() => { setProfileOpen(false); setPasswordOpen(true); }}
                    >
                      <KeyRound size={16} aria-hidden="true" />
                      <span>Change my password</span>
                    </button>
                  </div>
                  <div className="profile-foot">
                    <button
                      type="button"
                      role="menuitem"
                      className="profile-link profile-signout"
                      onClick={() => {
                        setProfileOpen(false);
                        logout();
                        navigate('/login');
                      }}
                    >
                      <LogOut size={16} aria-hidden="true" />
                      <span>Sign out</span>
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
      <NotificationDetail n={openNotif} onClose={() => setOpenNotif(null)} onGo={goToNotification} />
      <ChangePasswordDialog open={passwordOpen} onClose={() => setPasswordOpen(false)} />
    </div>
  );
}
