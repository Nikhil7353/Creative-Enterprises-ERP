// Every notification for the signed-in person, with the usual list filters and pages.
import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarClock, CheckCheck, Tag } from 'lucide-react';
import { api } from '../api/client';
import {
  CustomDatePicker, EmptyState, ErrorBanner, FilterBar, LoadingState, PageHeader, SelectDropdown, TabPills,
} from '../components/ui';
import {
  NOTIFICATION_KINDS, NotificationDetail, NotificationRow, groupByDay, notificationKind, notificationTarget,
} from '../components/notifications';
import { Pager, pageOf } from '../modules/sales/Pager';
import type { NotificationItem } from '../types/erp';

const PERIODS = ['All time', 'Today', 'Yesterday', 'This week', 'Last week', 'This month', 'Last month', 'Pick dates'] as const;
type Period = typeof PERIODS[number];

function isoDay(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return isoDay(new Date(y, m - 1, d + n));
}

function periodRange(period: Period, today: string): [string, string] {
  const [y, m, d] = today.split('-').map(Number);
  const weekday = (new Date(y, m - 1, d).getDay() + 6) % 7;
  const monthStart = `${y}-${String(m).padStart(2, '0')}-01`;
  if (period === 'Today') return [today, today];
  if (period === 'Yesterday') return [addDays(today, -1), addDays(today, -1)];
  if (period === 'This week') return [addDays(today, -weekday), today];
  if (period === 'Last week') return [addDays(today, -weekday - 7), addDays(today, -weekday - 1)];
  if (period === 'This month') return [monthStart, today];
  if (period === 'Last month') {
    const end = addDays(monthStart, -1);
    return [`${end.slice(0, 8)}01`, end];
  }
  return ['', ''];
}

/** Tells the top bar to reload, so the bell count stays right. */
function refreshTopBar() {
  window.dispatchEvent(new Event('ce-erp-notifications-changed'));
}

export function NotificationsPage() {
  const navigate = useNavigate();
  const [rows, setRows] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'UNREAD' | 'ALL'>('ALL');
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('');
  const [period, setPeriod] = useState<Period>('All time');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [onDay, setOnDay] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [detail, setDetail] = useState<NotificationItem | null>(null);
  const today = isoDay(new Date());

  function load() {
    setLoading(true);
    api.get<NotificationItem[]>('/notifications/')
      .then((data) => { setRows(data); setError(''); })
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not load notifications.'))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    load();
    // The bell dropdown marks rows read too; reload when it does.
    const onRefresh = () => api.get<NotificationItem[]>('/notifications/').then(setRows).catch(() => {});
    window.addEventListener('ce-erp-notifications-changed', onRefresh);
    return () => window.removeEventListener('ce-erp-notifications-changed', onRefresh);
  }, []);

  const unread = rows.filter((n) => !n.is_read).length;
  const kindsPresent = NOTIFICATION_KINDS.filter((k) => rows.some((n) => notificationKind(n) === k));

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const [from, to] = onDay ? [onDay, onDay]
      : period === 'Pick dates' ? [customFrom, customTo]
        : periodRange(period, today);
    return rows.filter((n) => {
      if (tab === 'UNREAD' && n.is_read) return false;
      if (kind && notificationKind(n) !== kind) return false;
      const day = isoDay(new Date(n.created_at));
      if (from && day < from) return false;
      if (to && day > to) return false;
      if (q && !`${n.title} ${n.message}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [rows, tab, kind, period, customFrom, customTo, onDay, search, today]);

  useEffect(() => setPage(1), [tab, kind, period, customFrom, customTo, onDay, search]);

  const filtersOn = Boolean(kind || period !== 'All time' || onDay || search);
  function clearFilters() {
    setKind(''); setPeriod('All time'); setCustomFrom(''); setCustomTo(''); setOnDay(''); setSearch('');
  }

  async function markRead(n: NotificationItem) {
    if (n.is_read) return;
    setRows((prev) => prev.map((r) => (r.id === n.id ? { ...r, is_read: true } : r)));
    try {
      await api.post(`/notifications/${n.id}/read/`, {});
    } finally {
      refreshTopBar();
    }
  }

  async function markAllRead() {
    setRows((prev) => prev.map((r) => ({ ...r, is_read: true })));
    try {
      await api.post('/notifications/read-all/', {});
    } finally {
      refreshTopBar();
    }
  }

  function open(n: NotificationItem) {
    void markRead(n);
    if (n.link_path) navigate(notificationTarget(n));
    else setDetail(n);
  }

  function showDetails(n: NotificationItem) {
    void markRead(n);
    setDetail(n);
  }

  const visible = pageOf(filtered, page, pageSize);

  return (
    <div>
      <PageHeader
        title="Notifications"
        meta={!loading && (
          <span className="lead-summary">
            <strong>{unread} unread</strong>{' · '}{rows.length} in all
          </span>
        )}
        actions={unread > 0 ? (
          <button type="button" className="btn btn-primary" onClick={markAllRead}>
            <CheckCheck size={16} aria-hidden="true" />
            <span>Mark all read</span>
          </button>
        ) : undefined}
      />

      {error && <ErrorBanner message={error} onRetry={load} />}

      <FilterBar
        tabs={(
          <TabPills
            ariaLabel="Which notifications"
            active={tab}
            onChange={setTab}
            items={[
              { key: 'ALL', label: 'All', count: rows.length },
              { key: 'UNREAD', label: 'Unread', count: unread },
            ]}
          />
        )}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search title or message…"
        activeFilters={[kind, period !== 'All time' ? period : '', onDay].filter(Boolean).length}
        filters={(
          <>
            <SelectDropdown
              ariaLabel="Kind"
              icon={Tag}
              value={kind}
              defaultValue=""
              searchable={false}
              minWidth={150}
              onChange={setKind}
              options={[{ value: '', label: 'Any kind' }, ...kindsPresent.map((k) => ({ value: k, label: k }))]}
            />
            <SelectDropdown
              ariaLabel="When"
              icon={CalendarClock}
              value={period}
              defaultValue="All time"
              searchable={false}
              minWidth={140}
              onChange={(v) => { setPeriod(v as Period); if (v !== 'All time') setOnDay(''); }}
              options={PERIODS.map((p) => ({ value: p, label: p === 'Pick dates' ? 'Pick dates…' : p }))}
            />
            {period === 'Pick dates' && (
              <>
                <label className="row-actions act-range">
                  From
                  <CustomDatePicker compact ariaLabel="From date" value={customFrom} max={customTo || today} onChange={setCustomFrom} />
                </label>
                <label className="row-actions act-range">
                  To
                  <CustomDatePicker compact ariaLabel="To date" value={customTo} min={customFrom || undefined} max={today} onChange={setCustomTo} />
                </label>
              </>
            )}
            {period !== 'Pick dates' && (
              <CustomDatePicker compact ariaLabel="On this day" placeholder="On a day…" value={onDay} max={today}
                onChange={(d) => { setOnDay(d); if (d) setPeriod('All time'); }} />
            )}
            {filtersOn && <button type="button" className="btn btn-secondary btn-sm" onClick={clearFilters}>Clear</button>}
          </>
        )}
        rightSlot={<span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>{filtered.length} shown</span>}
      />

      {loading ? (
        <LoadingState label="Loading notifications…" />
      ) : filtered.length === 0 ? (
        <div className="card">
          {rows.length === 0 ? (
            <EmptyState title="No notifications yet" description="Approvals, follow-ups and quotation updates will show up here." />
          ) : tab === 'UNREAD' && !filtersOn ? (
            <EmptyState title="You're all caught up" description="Nothing new since you last looked."
              action={<button type="button" className="btn btn-secondary" onClick={() => setTab('ALL')}>Show all</button>} />
          ) : (
            <EmptyState title="No notifications match" description="Nothing matches these filters."
              action={<button type="button" className="btn btn-secondary" onClick={clearFilters}>Clear filters</button>} />
          )}
        </div>
      ) : (
        <div className="card notif-page-list">
          {groupByDay(visible).map(([heading, items]) => (
            <section key={heading} aria-label={heading}>
              <h2 className="notif-group">{heading}</h2>
              <ul className="notif-list">
                {items.map((n) => <NotificationRow key={n.id} n={n} onOpen={open} onDetails={showDetails} />)}
              </ul>
            </section>
          ))}
        </div>
      )}
      {!loading && filtered.length > 0 && (
        <Pager page={page} pageSize={pageSize} total={filtered.length} onPage={setPage} onPageSize={setPageSize} noun="notifications" />
      )}

      <NotificationDetail n={detail} onClose={() => setDetail(null)} onGo={(n) => { setDetail(null); navigate(notificationTarget(n)); }} />
    </div>
  );
}
