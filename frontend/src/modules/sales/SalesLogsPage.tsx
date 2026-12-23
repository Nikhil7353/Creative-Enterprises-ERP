import React, { useEffect, useState } from 'react';
import { Activity, List, Plus, Timer } from 'lucide-react';
import { api } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import {
  ActivityTimeline,
  CustomDatePicker,
  DataTable,
  ErrorBanner,
  FilterBar,
  LoadingState,
  Modal,
  PageHeader,
  SelectDropdown,
  TabPills,
  ViewToggle,
} from '../../components/ui';
import type { AuditLogItem } from '../../types/erp';

const PAGE_SIZE = 10;

const ACTIVITY_TYPES = [
  'Field Visit',
  'Cold Call',
  'Marketing Campaign',
  'Trade Show Outreach',
  'WhatsApp Brochure',
  'Client Demo',
  'Quotation Discussion',
  'Payment Reminder',
];

export function SalesLogsPage() {
  const { showSuccess, showError } = useToast();
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [scope, setScope] = useState<'MINE' | 'ALL'>('MINE');
  const [viewMode, setViewMode] = useState<'TIMELINE' | 'TABLE'>('TIMELINE');
  const [entityFilter, setEntityFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('');
  const [actor, setActor] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);

  function clearFilters() {
    setSearch('');
    setEntityFilter('ALL');
    setAction('');
    setActor('');
    setFrom('');
    setTo('');
    setPage(1);
  }

  useEffect(() => {
    setPage(1);
  }, [scope, search, entityFilter, action, actor, from, to]);

  const [noteOpen, setNoteOpen] = useState(false);
  const [activityType, setActivityType] = useState('Field Visit');
  const [relatedLabel, setRelatedLabel] = useState('');
  const [subject, setSubject] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const loadLogs = async () => {
    setLoading(true);
    setError('');
    try {
      const qs = scope === 'MINE' ? '?mine=true' : '?module=sales_crm';
      const data = await api.get<AuditLogItem[]>(`/audit-logs/${qs}`);
      setLogs(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load activity logs.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLogs();
  }, [scope]);

  async function handleLogActivity(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post('/sales/crm/activity-note/', {
        activity_type: activityType,
        related_label: relatedLabel.trim() || subject.trim(),
        subject: subject.trim(),
        notes: notes.trim(),
      });
      showSuccess('Activity recorded in your log.');
      setNoteOpen(false);
      setRelatedLabel('');
      setSubject('');
      setNotes('');
      setPage(1);
      await loadLogs();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to save activity log.');
    } finally {
      setSaving(false);
    }
  }

  const entityTypes = Array.from(new Set(logs.map((l) => l.entity_type).filter(Boolean)));
  const actions = Array.from(new Set(logs.map((l) => l.action))).sort();
  const actors = Array.from(new Set(logs.map((l) => l.actor_username || 'system'))).sort();
  const start = from ? new Date(from + 'T00:00:00').getTime() : -Infinity;
  const end = to ? new Date(to + 'T23:59:59.999').getTime() : Infinity;
  const hasFilters = Boolean(search || entityFilter !== 'ALL' || action || actor || from || to);
  const filtered = logs.filter((l) => {
    if (action && l.action !== action) return false;
    if (actor && (l.actor_username || 'system') !== actor) return false;
    const timestamp = Date.parse(l.timestamp);
    if (timestamp < start || timestamp > end) return false;
    if (entityFilter !== 'ALL' && l.entity_type !== entityFilter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const hay = `${l.action} ${l.action.replace(/_/g, ' ')} ${l.entity_label} ${l.entity_type} ${l.previous_state} ${l.new_state} ${l.reason} ${l.actor_username}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages);
  const offset = (currentPage - 1) * PAGE_SIZE;
  const visible = filtered.slice(offset, offset + PAGE_SIZE);

  return (
    <div>
      <PageHeader
        title="Activity Logs — What I Did"
        actions={
          <button type="button" className="btn btn-primary" onClick={() => setNoteOpen(true)}>
            <Plus size={16} />
            <span>Log Sales / Marketing Activity</span>
          </button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={loadLogs} />}

      <TabPills
        ariaLabel="Log Scope"
        active={scope}
        onChange={(value) => { setActor(''); setScope(value); }}
        items={[
          { key: 'MINE', label: 'My Actions', count: scope === 'MINE' ? logs.length : undefined },
          { key: 'ALL', label: 'All Sales & Marketing CRM', count: scope === 'ALL' ? logs.length : undefined },
        ]}
      />

      <FilterBar
        singleRow
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search action, lead, company, notes..."
        filters={
          <>
          <SelectDropdown
            ariaLabel="Record type"
            icon={Activity}
            value={entityFilter}
            defaultValue="ALL"
            minWidth={144}
            onChange={setEntityFilter}
            options={[
              { value: 'ALL', label: 'All Record Types' },
              ...entityTypes.map((et) => ({ value: et, label: et })),
            ]}
          />
          <SelectDropdown ariaLabel="Action" minWidth={112} value={action} onChange={setAction}
            options={[{ value: '', label: 'All Actions' }, ...actions.map((value) => ({ value, label: value.replace(/_/g, ' ') }))]} />
          {scope === 'ALL' && <SelectDropdown ariaLabel="Actor" minWidth={112} value={actor} onChange={setActor}
            options={[{ value: '', label: 'All Actors' }, ...actors.map((value) => ({ value, label: value }))]} />}
          <label className="row-actions" style={{ gap: 6 }}>
            From
            <CustomDatePicker compact ariaLabel="Log start date" value={from} max={to || undefined} onChange={setFrom} />
          </label>
          <label className="row-actions" style={{ gap: 6 }}>
            To
            <CustomDatePicker compact ariaLabel="Log end date" value={to} min={from || undefined} onChange={setTo} />
          </label>
          {hasFilters && <button type="button" className="btn btn-secondary btn-sm" onClick={clearFilters}>Clear filters</button>}
          </>
        }
        rightSlot={
          <>
            <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>{filtered.length} entries</span>
            <ViewToggle
              value={viewMode}
              onChange={setViewMode}
              options={[
                { value: 'TIMELINE', label: 'Timeline', icon: <Timer size={14} /> },
                { value: 'TABLE', label: 'Table', icon: <List size={14} /> },
              ]}
            />
          </>
        }
      />

      {loading ? (
        <LoadingState label="Loading activity logs..." />
      ) : filtered.length === 0 && hasFilters ? (
        <div className="card card-body" role="status">No activities match these filters.</div>
      ) : viewMode === 'TIMELINE' ? (
        <div className="card">
          <div className="card-body">
            <ActivityTimeline logs={visible} />
          </div>
        </div>
      ) : (
        <DataTable<AuditLogItem>
          rows={visible}
          rowKey={(l) => l.id}
          emptyTitle="No activity logs yet"
          emptyDescription="Creating leads, updating stages, adding contacts/companies, completing followups, or logging field visits will appear here."
          emptyAction={
            <button type="button" className="btn btn-primary" onClick={() => setNoteOpen(true)}>
              <Activity size={15} />
              <span>Log Activity</span>
            </button>
          }
          columns={[
            {
              key: 'ts',
              header: 'Date & Time',
              render: (l) => (
                <span style={{ whiteSpace: 'nowrap', fontSize: 12 }}>
                  {new Date(l.timestamp).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                </span>
              ),
            },
            {
              key: 'actor',
              header: 'Actor',
              render: (l) => (
                <div>
                  <div style={{ fontWeight: 600 }}>{l.actor_username || 'system'}</div>
                  <div style={{ fontSize: 11, color: '#64748b' }}>{l.actor_role}</div>
                </div>
              ),
            },
            {
              key: 'action',
              header: 'Action',
              render: (l) => <span className="badge badge-blue">{l.action.replace(/_/g, ' ')}</span>,
            },
            {
              key: 'record',
              header: 'Record',
              render: (l) => (
                <div>
                  <div style={{ fontWeight: 600 }}>{l.entity_label || l.entity_id}</div>
                  <div style={{ fontSize: 11, color: '#64748b' }}>{l.entity_type}</div>
                </div>
              ),
            },
            {
              key: 'state',
              header: 'State Change',
              render: (l) => (
                <span style={{ fontSize: 12 }}>
                  {l.previous_state ? (
                    <>
                      <span className="muted">{l.previous_state}</span> → <strong>{l.new_state}</strong>
                    </>
                  ) : (
                    <strong>{l.new_state || '-'}</strong>
                  )}
                </span>
              ),
            },
            {
              key: 'reason',
              header: 'Details / Reason',
              render: (l) => <span style={{ fontSize: 12, color: '#334155' }}>{l.reason || '-'}</span>,
            },
          ]}
        />
      )}

      {!loading && filtered.length > 0 && (
        <nav className="row-actions" aria-label="Activity log pages" style={{ justifyContent: 'space-between', marginTop: 12 }}>
          <span className="muted" aria-live="polite">{offset + 1}–{offset + visible.length} of {filtered.length} entries</span>
          <div className="row-actions">
            <button className="btn btn-secondary btn-sm" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Previous</button>
            <span>Page {currentPage} of {pages}</span>
            <button className="btn btn-secondary btn-sm" disabled={currentPage === pages} onClick={() => setPage(currentPage + 1)}>Next</button>
          </div>
        </nav>
      )}

      <Modal open={noteOpen} onClose={() => setNoteOpen(false)} title="Log Sales & Marketing Activity">
        <form onSubmit={handleLogActivity} style={{ display: 'grid', gap: 14 }}>
          <div className="form-grid">
            <div className="field">
              <label>Activity Type *</label>
              <select className="select" value={activityType} onChange={(e) => setActivityType(e.target.value)}>
                {ACTIVITY_TYPES.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Company / Campaign / Lead Reference</label>
              <input
                className="input"
                placeholder="e.g. Sahyadri Logistics / Pune Industrial Expo"
                value={relatedLabel}
                onChange={(e) => setRelatedLabel(e.target.value)}
              />
            </div>
          </div>

          <div className="field">
            <label>What Did You Do? (Summary) *</label>
            <input
              className="input"
              required
              placeholder="e.g. Visited Chakan MIDC plant & demonstrated wire-mesh trolley latch"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
            />
          </div>

          <div className="field">
            <label>Detailed Notes</label>
            <textarea
              className="textarea"
              placeholder="Client feedback, specifications discussed, marketing reach..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>

          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setNoteOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving...' : 'Save Log'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
