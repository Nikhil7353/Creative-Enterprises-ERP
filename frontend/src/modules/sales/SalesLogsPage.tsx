import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity, Building2, CalendarCheck, CalendarClock, ChevronDown, Contact, FileText, IndianRupee, Kanban, List,
  MapPin, Megaphone, MessageCircle, Package, Phone, PlugZap, Plus, Settings, Target, Timer, User, Users,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { ApiError, api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  CustomDatePicker,
  DataTable,
  EmptyState,
  ErrorBanner,
  FilterBar,
  LoadingState,
  Modal,
  PageHeader,
  SelectDropdown,
  TabPills,
  ViewToggle,
} from '../../components/ui';
import type { AuditLogItem, LeadItem } from '../../types/erp';
import {
  LOGGED_ACTIVITY_TYPES, changeOf, collapseRepeats, dayHeading, dayKey, isLoggedActivity, loggedSummary,
  prettyText, sentenceParts, timeOfDay, typeLabel,
} from './activityText';
import { localToday } from './leadUi';

const PAGE_SIZES = [25, 50, 100];

type LogPage = { count: number; page: number; pages: number; results: AuditLogItem[] };

type Overview = { today: number; this_week: number; people: { id: number; name: string }[]; types: string[] };

const PERIODS = ['All time', 'Today', 'Yesterday', 'This week', 'Last week', 'This month', 'Last month', 'Pick dates'] as const;
type Period = typeof PERIODS[number];

function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(y, m - 1, d + n);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function periodRange(period: Period, today: string): [string, string] {
  const [y, m, d] = today.split('-').map(Number);
  const weekday = (new Date(y, m - 1, d).getDay() + 6) % 7; // Monday = 0
  const monthStart = `${y}-${String(m).padStart(2, '0')}-01`;
  switch (period) {
    case 'Today': return [today, today];
    case 'Yesterday': return [addDays(today, -1), addDays(today, -1)];
    case 'This week': return [addDays(today, -weekday), today];
    case 'Last week': return [addDays(today, -weekday - 7), addDays(today, -weekday - 1)];
    case 'This month': return [monthStart, today];
    case 'Last month': {
      const lastMonthEnd = addDays(monthStart, -1);
      return [`${lastMonthEnd.slice(0, 8)}01`, lastMonthEnd];
    }
    default: return ['', ''];
  }
}

function visualFor(log: AuditLogItem): { icon: LucideIcon; color: string; bg: string } {
  if (isLoggedActivity(log)) {
    const a = log.action.toUpperCase();
    if (a.includes('CALL')) return { icon: Phone, color: '#0369a1', bg: '#f0f9ff' };
    if (a.includes('VISIT') || a.includes('DEMO')) return { icon: MapPin, color: '#b45309', bg: '#fffbeb' };
    if (a.includes('WHATSAPP')) return { icon: MessageCircle, color: '#15803d', bg: '#ecfdf5' };
    return { icon: Megaphone, color: '#7c3aed', bg: '#f5f3ff' };
  }
  switch (log.entity_type) {
    case 'Lead': return { icon: Target, color: '#1d4ed8', bg: '#eff6ff' };
    case 'FollowUp': return log.action.includes('COMPLETE')
      ? { icon: CalendarCheck, color: '#15803d', bg: '#ecfdf5' }
      : { icon: CalendarClock, color: '#c2410c', bg: '#fff4e8' };
    case 'SalesTask': return { icon: Kanban, color: '#0f766e', bg: '#f0fdfa' };
    case 'Quotation':
    case 'QuotationSettings': return { icon: FileText, color: '#4338ca', bg: '#eef2ff' };
    case 'SalesPaymentCollection':
    case 'Payment': return { icon: IndianRupee, color: '#15803d', bg: '#ecfdf5' };
    case 'Product':
    case 'ProductCategory': return { icon: Package, color: '#0f766e', bg: '#f0fdfa' };
    case 'Customer': return { icon: Building2, color: '#0369a1', bg: '#f0f9ff' };
    case 'SalesContact': return { icon: Contact, color: '#7c3aed', bg: '#f5f3ff' };
    case 'User': return { icon: Users, color: '#be123c', bg: '#fff1f2' };
    case 'IndiaMART': return { icon: PlugZap, color: '#be123c', bg: '#fff1f2' };
    default: return { icon: log.module.toLowerCase() === 'admin' ? Settings : Activity, color: '#475569', bg: '#f1f5f9' };
  }
}

export function SalesLogsPage() {
  const { user } = useAuth();
  const isOwner = Boolean(user?.roles.includes('Owner'));
  const { showSuccess, showError } = useToast();
  const today = localToday();

  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [error, setError] = useState('');
  const requestId = useRef(0);

  const [scope, setScope] = useState<'ALL' | 'MINE'>('ALL');
  const [viewMode, setViewMode] = useState<'TIMELINE' | 'TABLE'>('TIMELINE');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [person, setPerson] = useState('');
  const [period, setPeriod] = useState<Period>('All time');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [onDay, setOnDay] = useState('');
  const [expanded, setExpanded] = useState<Set<number>>(new Set());

  const [noteOpen, setNoteOpen] = useState(false);
  const [leads, setLeads] = useState<LeadItem[] | null>(null);
  const [note, setNote] = useState({ activity_type: 'Field Visit', lead: '', related_label: '', subject: '', notes: '' });
  const [noteErrors, setNoteErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  // Only the Owner can see other people, so only the Owner gets the Everyone / Mine choice and the person filter.
  const showPeople = isOwner && scope === 'ALL';

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const [dateFrom, dateTo] = onDay ? [onDay, onDay] : period === 'Pick dates' ? [customFrom, customTo] : periodRange(period, today);
  const badRange = Boolean(dateFrom && dateTo && dateFrom > dateTo);

  const filterKey = JSON.stringify([scope, query, typeFilter, showPeople ? person : '', dateFrom, dateTo]);

  function buildQuery(pageNumber: number) {
    const params = new URLSearchParams({ page: String(pageNumber), page_size: String(pageSize) });
    if (isOwner && scope === 'MINE') params.set('mine', 'true');
    if (query) params.set('search', query);
    if (typeFilter) params.set('entity_type', typeFilter);
    if (showPeople && person) params.set('actor', person);
    if (dateFrom) params.set('date_from', dateFrom);
    if (dateTo) params.set('date_to', dateTo);
    return `/audit-logs/?${params.toString()}`;
  }

  async function loadPage(pageNumber = page) {
    if (badRange) return;
    const id = ++requestId.current;
    setLoading(true);
    setError('');
    try {
      const data = await api.get<LogPage>(buildQuery(pageNumber));
      if (id !== requestId.current) return;
      setLogs(data.results);
      setTotal(data.count);
      setPages(data.pages);
      if (data.page !== pageNumber) setPage(data.page);
      setExpanded(new Set());
    } catch (err) {
      if (id === requestId.current) setError(err instanceof Error ? err.message : 'Failed to load activity.');
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }

  async function loadOverview() {
    try {
      setOverview(await api.get<Overview>('/audit-logs/overview/'));
    } catch {
      /* the header counts are extra; the list still works */
    }
  }

  // A new filter starts again at page 1; changing page or page size reloads that page.
  const firstFilterRun = useRef(true);
  useEffect(() => {
    if (firstFilterRun.current) { firstFilterRun.current = false; return; }
    if (page !== 1) setPage(1);
    else void loadPage(1);
  }, [filterKey]);

  useEffect(() => {
    void loadPage(page);
  }, [page, pageSize]);

  useEffect(() => {
    void loadOverview();
  }, []);

  const hasFilters = Boolean(search || typeFilter || person || period !== 'All time' || onDay);
  function clearFilters() {
    setSearch('');
    setQuery('');
    setTypeFilter('');
    setPerson('');
    setPeriod('All time');
    setCustomFrom('');
    setCustomTo('');
    setOnDay('');
  }

  /* ---------- log an activity ---------- */

  async function openNote() {
    setNote({ activity_type: 'Field Visit', lead: '', related_label: '', subject: '', notes: '' });
    setNoteErrors({});
    setNoteOpen(true);
    if (leads === null) {
      try {
        setLeads(await api.get<LeadItem[]>('/sales/crm/leads/'));
      } catch {
        setLeads([]);
      }
    }
  }

  async function handleLogActivity(e: React.FormEvent) {
    e.preventDefault();
    if (!note.subject.trim()) {
      setNoteErrors({ subject: 'Write what you did, in one line.' });
      return;
    }
    setSaving(true);
    try {
      await api.post('/sales/crm/activity-note/', {
        activity_type: note.activity_type,
        lead: note.lead || null,
        related_label: note.related_label.trim(),
        subject: note.subject.trim(),
        notes: note.notes.trim(),
      });
      const lead = leads?.find((l) => String(l.id) === note.lead);
      showSuccess(lead ? `${note.activity_type} logged on ${lead.lead_code}.` : `${note.activity_type} logged.`);
      setNoteOpen(false);
      void loadOverview();
      if (page !== 1) setPage(1);
      else await loadPage(1);
    } catch (err) {
      const data = err instanceof ApiError && err.data && typeof err.data === 'object' ? err.data as Record<string, unknown> : {};
      const fields: Record<string, string> = {};
      Object.entries(data).forEach(([key, val]) => { if (Array.isArray(val) && val.length) fields[key] = String(val[0]); });
      setNoteErrors(fields);
      showError(err instanceof Error ? err.message : 'Unable to save the activity.');
    } finally {
      setSaving(false);
    }
  }

  /* ---------- pieces ---------- */

  const groupedByDay = useMemo(() => {
    const days: { key: string; groups: AuditLogItem[][] }[] = [];
    collapseRepeats(logs).forEach((group) => {
      const key = dayKey(group[0].timestamp);
      const day = days[days.length - 1];
      if (day && day.key === key) day.groups.push(group);
      else days.push({ key, groups: [group] });
    });
    return days;
  }, [logs]);

  function who(log: AuditLogItem) {
    if (user && log.actor_username === user.username) return 'You';
    return log.actor_name || log.actor_username || 'System';
  }

  function recordName(log: AuditLogItem) {
    const label = log.entity_label || (isLoggedActivity(log) ? '' : `${typeLabel(log.entity_type)} ${log.entity_id}`);
    if (!label) return null;
    return log.link ? <Link className="act-record" to={log.link}>{label}</Link> : <span className="act-record-plain">{label}</span>;
  }

  function sentence(log: AuditLogItem) {
    const parts = sentenceParts(log);
    const reference = isLoggedActivity(log) && log.entity_type === 'SalesActivity'
      ? ((log.details_json || {}) as { reference?: string }).reference || log.entity_label
      : '';
    return (
      <>
        <strong className="act-who">{who(log)}</strong>{' '}{parts.before}
        {parts.showRecord && (reference ? <span className="act-record-plain">{reference}</span> : recordName(log))}
        {parts.after}
      </>
    );
  }

  function renderGroup(group: AuditLogItem[]) {
    const log = group[0];
    const oldest = group[group.length - 1];
    const vis = visualFor(log);
    const Icon = vis.icon;
    const many = group.length > 1;
    const steps = group.map((step) => ({ step, change: changeOf(step) }));
    const hasSteps = steps.some((s) => s.change);
    let change = changeOf(log);
    if (many && hasSteps) {
      const from = changeOf(oldest)?.from || '';
      const to = change?.to || '';
      // Moved around and ended where it started: just say where it is now.
      change = from === to ? { from: '', to: `Now: ${to}` } : { from, to };
    }
    const summary = loggedSummary(log);
    const isOpen = expanded.has(log.id);
    const reason = prettyText(log.reason);
    return (
      <li key={log.id} className="act-row">
        <span className="act-icon" style={{ color: vis.color, background: vis.bg }}><Icon size={15} aria-hidden="true" /></span>
        <div className="act-main">
          <div className="act-line">
            {sentence(log)}
            {many && <span className="act-times"> · {group.length} times</span>}
          </div>
          {summary && <div className="act-summary">{summary}</div>}
          {change && (change.from || change.to) && (
            <div className="act-change">
              {change.from && <><span>{change.from}</span> → </>}
              <strong>{change.to || '—'}</strong>
            </div>
          )}
          {reason && <div className="act-note">{reason}</div>}
          {many && hasSteps && (
            <>
              <button type="button" className="lead-link-btn act-expand" aria-expanded={isOpen}
                onClick={() => setExpanded((current) => {
                  const next = new Set(current);
                  if (next.has(log.id)) next.delete(log.id); else next.add(log.id);
                  return next;
                })}>
                {isOpen ? 'Hide each change' : 'Show each change'}
                <ChevronDown size={13} aria-hidden="true" style={{ transform: isOpen ? 'rotate(180deg)' : undefined }} />
              </button>
              {isOpen && (
                <ol className="act-steps">
                  {steps.map(({ step, change: stepChange }) => (
                    <li key={step.id}>
                      <time>{timeOfDay(step.timestamp)}</time>
                      <span>
                        {stepChange?.from && <>{stepChange.from} → </>}
                        <strong>{stepChange?.to || '—'}</strong>
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </>
          )}
        </div>
        <time className="act-time" dateTime={log.timestamp}>{timeOfDay(log.timestamp)}</time>
      </li>
    );
  }

  const typeOptions = [
    { value: '', label: 'All kinds' },
    ...(overview?.types || [])
      .map((t) => ({ value: t, label: typeLabel(t) }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  ];

  const meta = overview && (
    <span className="lead-summary">
      <strong>{overview.today} today</strong>{' · '}{overview.this_week} this week
    </span>
  );

  return (
    <div>
      <PageHeader
        title="Activity"
        meta={meta}
        actions={
          <button type="button" className="btn btn-primary" onClick={() => void openNote()}>
            <Plus size={16} aria-hidden="true" />
            <span>Log activity</span>
          </button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void loadPage()} />}

      <FilterBar
        tabs={isOwner ? (
          <TabPills
            ariaLabel="Whose activity"
            active={scope}
            onChange={(value) => { setPerson(''); setScope(value); }}
            items={[
              { key: 'ALL', label: 'Everyone' },
              { key: 'MINE', label: 'Mine' },
            ]}
          />
        ) : undefined}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search lead, task, company, notes…"
        activeFilters={[typeFilter, person, period !== 'All time', onDay].filter(Boolean).length}
        filters={
          <>
            <SelectDropdown
              ariaLabel="When"
              icon={CalendarClock}
              value={period}
              defaultValue="All time"
              highlightWhenSet
              searchable={false}
              onChange={(value) => { setPeriod(value as Period); if (value !== 'All time') setOnDay(''); }}
              options={PERIODS.map((p) => ({ value: p, label: p === 'Pick dates' ? 'Pick dates…' : p }))}
            />
            {period === 'Pick dates' && (
              <>
                <label className="row-actions act-range">
                  From
                  <CustomDatePicker compact ariaLabel="From date" value={customFrom} max={customTo || undefined} onChange={setCustomFrom} />
                </label>
                <label className="row-actions act-range">
                  To
                  <CustomDatePicker compact ariaLabel="To date" value={customTo} min={customFrom || undefined} onChange={setCustomTo} />
                </label>
                {badRange && <span role="alert" className="field-error">Pick an end date on or after the start date.</span>}
              </>
            )}
            {period !== 'Pick dates' && (
              <div className="act-day-filter" title="Show what happened on one day">
                <CustomDatePicker
                  compact
                  ariaLabel="On this day"
                  placeholder="On a day…"
                  value={onDay}
                  max={today}
                  onChange={(d) => { setOnDay(d); if (d) setPeriod('All time'); }}
                />
              </div>
            )}
            <SelectDropdown
              ariaLabel="Kind of record"
              icon={Activity}
              value={typeFilter}
              defaultValue=""
              highlightWhenSet
              minWidth={150}
              onChange={setTypeFilter}
              options={typeOptions}
            />
            {showPeople && (
              <SelectDropdown
                ariaLabel="Person"
                icon={User}
                value={person}
                defaultValue=""
                highlightWhenSet
                minWidth={150}
                onChange={setPerson}
                options={[
                  { value: '', label: 'Everyone' },
                  ...(overview?.people || []).map((p) => ({ value: String(p.id), label: p.id === user?.id ? `${p.name} (me)` : p.name })),
                ]}
              />
            )}
            {hasFilters && <button type="button" className="btn btn-secondary btn-sm" onClick={clearFilters}>Clear</button>}
          </>
        }
        rightSlot={
          <ViewToggle
            value={viewMode}
            onChange={setViewMode}
            options={[
              { value: 'TIMELINE', label: 'Timeline', icon: <Timer size={14} /> },
              { value: 'TABLE', label: 'Table', icon: <List size={14} /> },
            ]}
          />
        }
      />

      {loading ? (
        <LoadingState label="Loading activity…" />
      ) : logs.length === 0 ? (
        hasFilters ? (
          <EmptyState
            title="Nothing matches"
            description="No activity with these filters."
            action={<button type="button" className="btn btn-secondary" onClick={clearFilters}>Clear filters</button>}
          />
        ) : (
          <EmptyState
            title="No activity yet"
            description="New leads, stage changes, follow-ups, tasks, quotations and payments show up here on their own. Visits and calls can be logged with Log activity."
            action={<button type="button" className="btn btn-primary" onClick={() => void openNote()}><Plus size={15} /><span>Log activity</span></button>}
          />
        )
      ) : viewMode === 'TIMELINE' ? (
        <div className="act-days">
          {groupedByDay.map((day) => (
            <section key={day.key} className="act-day" aria-label={dayHeading(day.key, today)}>
              <h2 className="act-day-head">{dayHeading(day.key, today)}</h2>
              <ul className="act-list">{day.groups.map(renderGroup)}</ul>
            </section>
          ))}
        </div>
      ) : (
        <DataTable<AuditLogItem>
          rows={logs}
          rowKey={(l) => l.id}
          columns={[
            {
              key: 'ts',
              header: 'When',
              render: (l) => (
                <span className="act-table-when">
                  {dayHeading(dayKey(l.timestamp), today)}<span className="muted">, {timeOfDay(l.timestamp)}</span>
                </span>
              ),
            },
            ...(isOwner && scope === 'ALL' ? [{
              key: 'who',
              header: 'Person',
              render: (l: AuditLogItem) => <span className="act-table-who">{who(l)}</span>,
            }] : []),
            {
              key: 'what',
              header: 'What happened',
              render: (l) => {
                const parts = sentenceParts(l);
                const summary = loggedSummary(l);
                return (
                  <span className="act-table-what">
                    {parts.before.charAt(0).toUpperCase() + parts.before.slice(1)}
                    {parts.showRecord && recordName(l)}
                    {parts.after}
                    {summary && <span className="act-table-sub">{summary}</span>}
                  </span>
                );
              },
            },
            {
              key: 'change',
              header: 'Change',
              render: (l) => {
                const change = changeOf(l);
                return change ? (
                  <span className="act-table-change">
                    {change.from && <><span className="muted">{change.from}</span> → </>}<strong>{change.to || '—'}</strong>
                  </span>
                ) : <span className="muted">—</span>;
              },
            },
            {
              key: 'note',
              header: 'Note',
              render: (l) => (l.reason ? <span className="act-table-note">{prettyText(l.reason)}</span> : <span className="muted">—</span>),
            },
          ]}
        />
      )}

      {!loading && total > 0 && (
        <nav className="act-pager" aria-label="Activity pages">
          <span className="muted" aria-live="polite">
            {(page - 1) * pageSize + 1}–{(page - 1) * pageSize + logs.length} of {total} entries
          </span>
          <div className="act-pager-controls">
            <label className="act-pager-size">
              Show
              <SelectDropdown ariaLabel="Entries per page" value={String(pageSize)} searchable={false} highlightWhenSet={false} minWidth={76}
                options={PAGE_SIZES.map((n) => ({ value: String(n), label: String(n) }))}
                onChange={(value) => { setPageSize(Number(value)); setPage(1); }} />
            </label>
            <button type="button" className="btn btn-secondary btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
            <span className="act-pager-page">Page {page} of {pages}</span>
            <button type="button" className="btn btn-secondary btn-sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
          </div>
        </nav>
      )}

      <Modal open={noteOpen} onClose={() => { if (!saving) setNoteOpen(false); }} title="Log activity">
        <form onSubmit={handleLogActivity} noValidate className="lead-form">
          <div className="form-grid">
            <div className="field">
              <label>What kind *</label>
              <SelectDropdown ariaLabel="Kind of activity" value={note.activity_type} searchable={false} highlightWhenSet={false}
                options={LOGGED_ACTIVITY_TYPES.map((t) => ({ value: t, label: t }))}
                onChange={(value) => setNote({ ...note, activity_type: value })} />
            </div>
            <div className="field">
              <label>Lead <span className="muted">(optional)</span></label>
              <SelectDropdown
                ariaLabel="Lead"
                value={note.lead}
                placeholder={leads === null ? 'Loading leads…' : 'Not about one lead'}
                searchable
                options={[
                  { value: '', label: 'Not about one lead' },
                  ...(leads || []).map((l) => ({
                    value: String(l.id),
                    label: `${l.lead_code} — ${l.title}`,
                    subtext: l.company_display_name || l.company_name || undefined,
                    keywords: `${l.company_display_name} ${l.company_name} ${l.contact_display_name}`,
                  })),
                ]}
                onChange={(value) => { setNote({ ...note, lead: value }); setNoteErrors((c) => { const n = { ...c }; delete n.lead; return n; }); }}
              />
              {noteErrors.lead && <small className="field-error">{noteErrors.lead}</small>}
            </div>
          </div>
          {note.lead ? (
            <p className="act-form-hint">It will also show in this lead's history.</p>
          ) : (
            <div className="field">
              <label htmlFor="act-reference">Company, campaign or place</label>
              <input id="act-reference" className="input" placeholder="e.g. Chakan MIDC visit, Pune industrial expo"
                value={note.related_label} onChange={(e) => setNote({ ...note, related_label: e.target.value })} />
            </div>
          )}
          <div className="field">
            <label htmlFor="act-subject">What did you do? *</label>
            <input id="act-subject" className="input" placeholder="e.g. Showed the wire-mesh trolley sample to the stores manager"
              value={note.subject} aria-invalid={Boolean(noteErrors.subject)}
              onChange={(e) => { setNote({ ...note, subject: e.target.value }); setNoteErrors((c) => { const n = { ...c }; delete n.subject; return n; }); }} />
            {noteErrors.subject && <small className="field-error">{noteErrors.subject}</small>}
          </div>
          <div className="field">
            <label htmlFor="act-notes">Notes</label>
            <textarea id="act-notes" className="textarea" rows={3} placeholder="What the customer said, sizes discussed, next step"
              value={note.notes} onChange={(e) => setNote({ ...note, notes: e.target.value })} />
          </div>
          <div className="row-actions product-form-footer">
            <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => setNoteOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
