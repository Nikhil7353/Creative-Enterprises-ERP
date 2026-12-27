import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlarmClock,
  CheckCircle2,
  Clock,
  KeyRound,
  PhoneCall,
  PlugZap,
  RefreshCw,
  Search,
  Shuffle,
  Trash2,
  UserRoundCheck,
  Users,
} from 'lucide-react';
import { api } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import {
  DataTable,
  ErrorBanner,
  LoadingState,
  Modal,
  AdminHead,
  MetricStrip,
  SegTabs,
  SelectDropdown,
} from '../../components/ui';
import type {
  IndiaMartEnquiryRow,
  IndiaMartSettingsData,
  IndiaMartStatus,
  IndiaMartSummary,
  IndiaMartSyncResult,
} from '../../types/erp';
import { agoText, callByText, minutesText, shortDateTime } from '../sales/indiamart';

type Tab = 'all' | IndiaMartStatus;

const TABS: Array<{ key: Tab; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'waiting', label: 'Waiting' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'contacted', label: 'Called' },
];

const INTERVALS = [10, 15, 30, 60];
const ALERT_HOURS = [1, 2, 3, 4, 6, 8, 24];

function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={`im-switch ${checked ? 'on' : ''}`}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  );
}

function StatusCell({ row, now }: { row: IndiaMartEnquiryRow; now: number }) {
  if (row.status === 'contacted') {
    return (
      <div>
        <span className="im-status called"><CheckCircle2 size={12} /> Called</span>
        {row.response_minutes !== null && <div className="im-cell-sub">after {minutesText(row.response_minutes)}</div>}
      </div>
    );
  }
  const due = callByText(row.due_at, now);
  return (
    <div>
      <span className={`im-status ${due.late ? 'late' : 'waiting'}`}>
        {due.late ? <AlarmClock size={12} /> : <Clock size={12} />} {due.late ? 'Overdue' : 'Waiting'}
      </span>
      <div className={`im-cell-sub ${due.late ? 'late' : ''}`}>{due.text}</div>
    </div>
  );
}

const WEEK_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const weekDay = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });

export function AdminIndiaMartPage() {
  const { showSuccess, showError } = useToast();
  const [settings, setSettings] = useState<IndiaMartSettingsData | null>(null);
  const [rows, setRows] = useState<IndiaMartEnquiryRow[]>([]);
  const [summary, setSummary] = useState<IndiaMartSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [savingField, setSavingField] = useState('');
  const [tab, setTab] = useState<Tab>('all');
  const [search, setSearch] = useState('');
  const [person, setPerson] = useState('ALL');
  const [keyDraft, setKeyDraft] = useState('');
  const [keyError, setKeyError] = useState('');
  const [reassigning, setReassigning] = useState<IndiaMartEnquiryRow | null>(null);
  const [reassignTo, setReassignTo] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());

  const load = useCallback(() => {
    setError('');
    Promise.all([
      api.get<IndiaMartSettingsData>('/admin/indiamart/settings/').then(setSettings),
      api.get<{ results: IndiaMartEnquiryRow[]; summary: IndiaMartSummary }>('/admin/indiamart/enquiries/').then((d) => {
        setRows(d.results);
        setSummary(d.summary);
      }),
    ])
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load IndiaMART data.'))
      .finally(() => {
        setLoading(false);
        setNow(Date.now());
      });
  }, []);

  useEffect(() => {
    load();
    const refresh = window.setInterval(load, 60_000);
    window.addEventListener('ce-erp-refresh', load);
    return () => {
      window.clearInterval(refresh);
      window.removeEventListener('ce-erp-refresh', load);
    };
  }, [load]);

  async function patch(body: Record<string, unknown>, field: string, success?: string) {
    setSavingField(field);
    try {
      const next = await api.patch<IndiaMartSettingsData>('/admin/indiamart/settings/', body);
      setSettings(next);
      if (success) showSuccess(success);
      return true;
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Could not save the setting.');
      return false;
    } finally {
      setSavingField('');
    }
  }

  async function saveKey() {
    const key = keyDraft.trim();
    if (key.length < 10 || /\s/.test(key)) {
      setKeyError('Paste the full key from IndiaMART → Settings → CRM Integration.');
      return;
    }
    if (await patch({ crm_key: key }, 'key', 'CRM key saved.')) setKeyDraft('');
  }

  async function syncNow() {
    setSyncing(true);
    try {
      const res = await api.post<IndiaMartSyncResult>('/admin/indiamart/sync/', {});
      setSettings(res.settings);
      if (res.ok) showSuccess(`IndiaMART sync: ${res.message}`);
      else showError(res.message);
      load();
      window.dispatchEvent(new Event('ce-erp-approvals-changed'));
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Sync failed.');
    } finally {
      setSyncing(false);
    }
  }

  async function doReassign() {
    if (!reassigning || !reassignTo) return;
    setBusy(true);
    try {
      await api.post(`/admin/indiamart/enquiries/${reassigning.id}/reassign/`, { assigned_to: Number(reassignTo) });
      const name = settings?.pool_options.find((p) => String(p.id) === reassignTo)?.name || 'them';
      showSuccess(`${reassigning.lead_code} moved to ${name}. They've been notified.`);
      setReassigning(null);
      load();
      window.dispatchEvent(new Event('ce-erp-approvals-changed'));
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Could not reassign.');
    } finally {
      setBusy(false);
    }
  }

  async function clearTest() {
    setBusy(true);
    try {
      const res = await api.post<{ enquiries: number; leads: number }>('/admin/indiamart/clear-test/', {});
      showSuccess(`Removed ${res.enquiries} test enquiries and ${res.leads} test leads.`);
      setConfirmClear(false);
      load();
      window.dispatchEvent(new Event('ce-erp-approvals-changed'));
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Could not remove test data.');
    } finally {
      setBusy(false);
    }
  }

  const counts = useMemo(() => {
    const c: Record<Tab, number> = { all: rows.length, waiting: 0, overdue: 0, contacted: 0 };
    rows.forEach((r) => { c[r.status] += 1; });
    return c;
  }, [rows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (tab !== 'all' && r.status !== tab) return false;
      if (person === 'NONE' && r.assigned_to) return false;
      if (person !== 'ALL' && person !== 'NONE' && String(r.assigned_to) !== person) return false;
      if (!q) return true;
      return [r.sender_name, r.sender_company, r.sender_mobile, r.product_name, r.lead_code, r.sender_city]
        .some((v) => (v || '').toLowerCase().includes(q));
    });
  }, [rows, tab, person, search]);

  if (loading && !settings) return <LoadingState label="Loading IndiaMART…" />;

  const s = settings;
  const pool = new Set(s?.assignment_pool || []);
  const weekly = s?.assignment_mode !== 'lead';
  const hours = s?.alert_after_hours ?? 2;
  const live = Boolean(s && !s.test_mode);

  return (
    <div className="ad-page im-page">
      <AdminHead
        title="IndiaMART leads"
        meta={s ? <><span className={`ad-dot ${live ? 'good' : 'warn'}`} aria-hidden="true" />{live ? 'Live' : 'Test data'}</> : undefined}
        subtitle="Every IndiaMART enquiry, who it went to, and whether they have called yet"
        actions={
          <button type="button" className="btn btn-primary" onClick={syncNow} disabled={syncing || (live && !s?.has_key)}>
            <RefreshCw size={15} className={syncing ? 'spin' : ''} />
            <span>{syncing ? 'Syncing…' : live ? 'Sync now' : 'Add test enquiries'}</span>
          </button>
        }
      />
      {error && <ErrorBanner message={error} onRetry={load} />}

      <MetricStrip
        label="IndiaMART summary"
        items={[
          { label: 'New today', value: summary?.today ?? 0, sub: `${summary?.this_month ?? 0} this month`, onClick: () => setTab('all'), active: tab === 'all' },
          { label: 'Waiting for a call', value: summary?.waiting ?? 0, sub: `Inside the ${hours} h window`, tone: summary?.waiting ? 'warn' : 'good', onClick: () => setTab('waiting'), active: tab === 'waiting' },
          { label: 'Overdue', value: summary?.overdue ?? 0, sub: summary?.overdue ? `Not called after ${hours} h` : 'Nothing late', tone: summary?.overdue ? 'bad' : 'good', onClick: () => setTab('overdue'), active: tab === 'overdue' },
          { label: 'Average first call', value: summary?.avg_response_minutes != null ? minutesText(summary.avg_response_minutes) : '—', sub: `${summary?.contacted_this_month ?? 0} called this month` },
        ]}
      />

      <div className="im-layout">
        <section className="im-main">
          <div className="im-toolbar">
            <SegTabs<Tab>
              label="Enquiry status"
              value={tab}
              onChange={setTab}
              tabs={TABS.map((t) => ({ key: t.key, label: t.label, count: counts[t.key], tone: t.key === 'overdue' ? 'late' : '' }))}
            />
            <div className="im-filters">
              <label className="ad-search">
                <Search size={14} aria-hidden="true" />
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buyer, phone, product, lead…" aria-label="Search enquiries" />
              </label>
              <SelectDropdown
                value={person}
                onChange={setPerson}
                defaultValue="ALL"
                ariaLabel="Filter by salesperson"
                icon={Users}
                options={[
                  { value: 'ALL', label: 'Everyone' },
                  ...(s?.pool_options || []).map((p) => ({ value: String(p.id), label: p.name })),
                  { value: 'NONE', label: 'Unassigned' },
                ]}
              />
            </div>
          </div>

          <DataTable<IndiaMartEnquiryRow>
            rows={filtered}
            rowKey={(r) => r.id}
            rowClassName={(r) => (r.status === 'overdue' ? 'im-row-late' : '')}
            pagination={{ pageSize: 10, itemLabel: 'enquiries', resetKey: `${tab}|${person}|${search}` }}
            emptyTitle={rows.length ? 'No enquiries match' : 'No IndiaMART enquiries yet'}
            emptyDescription={
              rows.length
                ? 'Try another tab, person or search.'
                : live
                  ? 'New enquiries appear here after the next sync.'
                  : 'Use “Add test enquiries” to see how leads are routed before the CRM key arrives.'
            }
            columns={[
              {
                key: 'received',
                header: 'Received',
                width: '13%',
                render: (r) => (
                  <div>
                    <div className="im-cell-main">{shortDateTime(r.received_at)}</div>
                    <div className="im-cell-sub">{agoText(r.received_at, now)}</div>
                  </div>
                ),
              },
              {
                key: 'buyer',
                header: 'Buyer',
                width: '22%',
                render: (r) => (
                  <div style={{ minWidth: 0 }}>
                    <div className="im-cell-main">
                      {r.sender_name}
                      {r.is_test && <span className="im-test-tag">Test</span>}
                    </div>
                    <div className="im-cell-sub im-clamp">{[r.sender_company, r.sender_city].filter(Boolean).join(' · ') || '—'}</div>
                    {r.sender_mobile && (
                      <a className="im-phone num" href={`tel:${r.sender_mobile.replace(/[^\d+]/g, '')}`}>{r.sender_mobile}</a>
                    )}
                  </div>
                ),
              },
              {
                key: 'enquiry',
                header: 'Enquiry',
                width: '27%',
                render: (r) => (
                  <div style={{ minWidth: 0 }}>
                    <div className="im-cell-main im-clamp">{r.product_name || 'IndiaMART enquiry'}</div>
                    <div className="im-cell-sub im-clamp-2" title={r.message}>{r.message || r.query_type_label}</div>
                    {r.lead_code && <div className="im-cell-sub"><span className="num">{r.lead_code}</span> · {r.lead_stage}</div>}
                  </div>
                ),
              },
              {
                key: 'assigned',
                header: 'Assigned to',
                width: '17%',
                render: (r) => (
                  <div>
                    <div className="im-cell-main">{r.assigned_to_name || <span className="im-unassigned">Unassigned</span>}</div>
                    <div className="im-cell-sub">{r.reason_label}</div>
                  </div>
                ),
              },
              { key: 'status', header: 'Status', width: '13%', render: (r) => <StatusCell row={r} now={now} /> },
              {
                key: 'actions',
                header: '',
                width: '8%',
                align: 'right',
                render: (r) =>
                  r.status !== 'contacted' && r.lead_id ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        setReassigning(r);
                        const other = s?.pool_options.find((p) => p.id !== r.assigned_to);
                        setReassignTo(other ? String(other.id) : '');
                      }}
                    >
                      <Shuffle size={13} /> Reassign
                    </button>
                  ) : null,
              },
            ]}
          />
        </section>

        <aside className="im-side">
          <section className="card im-panel">
            <header className="im-panel-head">
              <h2><KeyRound size={15} aria-hidden="true" /> Connection</h2>
              {s?.last_synced_at && (
                <span className={`im-dot ${s.last_sync_ok ? 'ok' : 'bad'}`} title={s.last_sync_ok ? 'Last sync worked' : 'Last sync failed'} />
              )}
            </header>

            <div className="im-setting">
              <div>
                <div className="im-setting-label">Use test data</div>
                <div className="im-setting-help">Sample enquiries until the paid CRM key arrives.</div>
              </div>
              <Switch
                checked={Boolean(s?.test_mode)}
                label="Use test data"
                disabled={savingField === 'test' || (s?.test_mode && !s?.has_key)}
                onChange={(v) => patch({ test_mode: v }, 'test', v ? 'Switched to test data.' : 'Switched to live IndiaMART.')}
              />
            </div>
            {s?.test_mode && !s?.has_key && <div className="im-setting-note">Add the CRM key below to switch to live.</div>}

            <div className="field" style={{ marginTop: 12 }}>
              <label htmlFor="im-key">IndiaMART CRM key</label>
              {s?.has_key && (
                <div className="im-key-saved">
                  <span className="num">{s.key_hint}</span>
                  <button type="button" className="link-btn" onClick={() => patch({ clear_key: true, test_mode: true, is_enabled: s.is_enabled }, 'key', 'CRM key removed.')}>
                    Remove
                  </button>
                </div>
              )}
              <div className="im-key-row">
                <input
                  id="im-key"
                  className="input"
                  type="password"
                  autoComplete="off"
                  placeholder={s?.has_key ? 'Paste a new key to replace it' : 'Paste the key from IndiaMART'}
                  value={keyDraft}
                  aria-invalid={Boolean(keyError)}
                  onChange={(e) => { setKeyDraft(e.target.value); setKeyError(''); }}
                />
                <button type="button" className="btn btn-secondary btn-sm" onClick={saveKey} disabled={!keyDraft.trim() || savingField === 'key'}>
                  Save
                </button>
              </div>
              {keyError ? <div className="field-error">{keyError}</div> : (
                <div className="im-setting-help">Seller panel → Settings → CRM Integration (Lead Manager API). Stored on your server, never shown again.</div>
              )}
            </div>

            <div className="im-setting">
              <div>
                <div className="im-setting-label">Auto sync</div>
                <div className="im-setting-help">Checks IndiaMART on a schedule while the ERP worker runs.</div>
              </div>
              <Switch
                checked={Boolean(s?.is_enabled)}
                label="Auto sync"
                disabled={savingField === 'enabled'}
                onChange={(v) => patch({ is_enabled: v }, 'enabled', v ? 'Auto sync on.' : 'Auto sync off.')}
              />
            </div>
            <div className="im-setting">
              <div className="im-setting-label">Check every</div>
              <SelectDropdown
                value={String(s?.sync_interval_minutes ?? 15)}
                onChange={(v) => patch({ sync_interval_minutes: Number(v) }, 'interval', `Checks every ${v} minutes.`)}
                ariaLabel="Sync interval"
                minWidth={120}
                options={INTERVALS.map((m) => ({ value: String(m), label: `${m} minutes${m === 15 ? ' (recommended)' : ''}` }))}
              />
            </div>

            <dl className="im-sync-facts">
              <div>
                <dt>Last sync</dt>
                <dd>{s?.last_synced_at ? shortDateTime(s.last_synced_at) : 'Never'}</dd>
              </div>
              {s?.last_sync_message && (
                <div>
                  <dt>Result</dt>
                  <dd className={s.last_sync_ok ? '' : 'late'}>{s.last_sync_message}</dd>
                </div>
              )}
              {s?.is_enabled && s.next_sync_at && (
                <div>
                  <dt>Next sync</dt>
                  <dd>{new Date(s.next_sync_at).getTime() <= now ? 'Due now' : shortDateTime(s.next_sync_at)}</dd>
                </div>
              )}
            </dl>
          </section>

          <section className="card im-panel">
            <header className="im-panel-head">
              <h2><UserRoundCheck size={15} aria-hidden="true" /> Who gets new leads</h2>
            </header>
            <ol className="im-rules">
              <li><strong>Repeat buyer</strong> goes to the salesperson who handled them before.</li>
              <li><strong>Same buyer, open lead</strong>: the enquiry is added to that lead.</li>
              <li><strong>New buyer</strong> {weekly ? 'goes to the person whose week it is.' : 'goes to the next person below, in turn.'}</li>
            </ol>
            <div className="im-setting">
              <div>
                <div className="im-setting-label">New buyers go</div>
                <div className="im-setting-help">{weekly ? 'One person gets every new lead for the whole week.' : 'One lead each, turn by turn.'}</div>
              </div>
              <SelectDropdown
                value={weekly ? 'week' : 'lead'}
                onChange={(v) => patch({ assignment_mode: v }, 'mode', v === 'week' ? 'New leads now go week by week.' : 'New leads now go one by one.')}
                ariaLabel="How new buyers are shared" highlightWhenSet={false}
                minWidth={170}
                options={[{ value: 'week', label: 'Week by week' }, { value: 'lead', label: 'One by one' }]}
              />
            </div>
            {weekly && s && (
              <div className="im-setting">
                <div>
                  <div className="im-setting-label">Week starts on</div>
                  <div className="im-setting-help">The next person takes over on this day.</div>
                </div>
                <SelectDropdown
                  value={String(s.week_start_day)}
                  onChange={(v) => patch({ week_start_day: Number(v) }, 'weekday', `The week now starts on ${WEEK_DAYS[Number(v)]}.`)}
                  ariaLabel="Day the week starts on" highlightWhenSet={false}
                  minWidth={170}
                  options={WEEK_DAYS.map((label, i) => ({ value: String(i), label }))}
                />
              </div>
            )}
            {weekly && s && s.week_plan.length > 0 && (
              <>
                <div className="im-setting">
                  <div>
                    <div className="im-setting-label">This week</div>
                    <div className="im-setting-help">Change it if someone is on leave. The turns carry on from here.</div>
                  </div>
                  <SelectDropdown
                    value={String(s.week_person ?? '')}
                    onChange={(v) => patch({ week_person: Number(v) }, 'week', 'This week’s person changed.')}
                    ariaLabel="Who gets new leads this week" highlightWhenSet={false}
                    minWidth={170}
                    options={s.pool_options.filter((p) => pool.has(p.id)).map((p) => ({ value: String(p.id), label: p.name }))}
                  />
                </div>
                <ol className="im-weeks" aria-label="Whose week it is">
                  {s.week_plan.map((w, i) => (
                    <li key={w.start}>
                      <span className="num">{weekDay(w.start)} – {weekDay(w.end)}</span>
                      <strong>{w.name}</strong>
                      {i === 0 && <span className="im-next">This week</span>}
                    </li>
                  ))}
                </ol>
              </>
            )}
            <fieldset className="im-pool">
              <legend>Who takes turns</legend>
              {(s?.pool_options || []).length === 0 && <div className="im-setting-help">No active Sales users. Add them in <Link to="/admin/users">Users &amp; Roles</Link>.</div>}
              {(s?.pool_options || []).map((p) => (
                <label key={p.id} className={`im-pool-option ${pool.has(p.id) ? 'checked' : ''}`}>
                  <input
                    type="checkbox"
                    checked={pool.has(p.id)}
                    disabled={savingField === 'pool'}
                    onChange={() => {
                      const next = new Set(pool);
                      if (next.has(p.id)) next.delete(p.id);
                      else next.add(p.id);
                      patch({ assignment_pool: [...next] }, 'pool');
                    }}
                  />
                  <span>{p.name}</span>
                  {!weekly && s?.next_assignee_name === p.name && pool.has(p.id) && <span className="im-next">Next</span>}
                </label>
              ))}
              {s && s.assignment_pool.length === 0 && (s.pool_options || []).length > 0 && (
                <div className="im-setting-note">Nobody is selected. New buyers will wait here for you to assign.</div>
              )}
            </fieldset>
            <div className="im-setting">
              <div>
                <div className="im-setting-label">Alert me if not called within</div>
                <div className="im-setting-help">The salesperson is alerted too.</div>
              </div>
              <SelectDropdown
                value={String(hours)}
                onChange={(v) => patch({ alert_after_hours: Number(v) }, 'alert', `Alert after ${v} h.`)}
                ariaLabel="Alert after" highlightWhenSet={false}
                minWidth={110}
                options={ALERT_HOURS.map((h) => ({ value: String(h), label: `${h} hour${h === 1 ? '' : 's'}${h === 2 ? ' (recommended)' : ''}` }))}
              />
            </div>
          </section>

          {summary && summary.by_person.length > 0 && (
            <section className="card im-panel">
              <header className="im-panel-head">
                <h2><Users size={15} aria-hidden="true" /> This month</h2>
              </header>
              <table className="im-team">
                <thead>
                  <tr><th>Salesperson</th><th>Leads</th><th>Called</th><th>Avg</th></tr>
                </thead>
                <tbody>
                  {summary.by_person.map((p) => (
                    <tr key={p.id ?? 'none'}>
                      <td>
                        {p.name}
                        {p.overdue > 0 && <span className="im-late-count">{p.overdue} late</span>}
                      </td>
                      <td className="num">{p.assigned}</td>
                      <td className="num">{p.contacted}</td>
                      <td className="num">{p.avg_response_minutes != null ? minutesText(p.avg_response_minutes) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {Boolean(s?.test_enquiries) && (
            <section className="card im-panel im-test-panel">
              <div>
                <div className="im-setting-label">{s?.test_enquiries} test enquiries</div>
                <div className="im-setting-help">Remove them, with the leads they created, before going live.</div>
              </div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setConfirmClear(true)}>
                <Trash2 size={13} /> Remove
              </button>
            </section>
          )}
        </aside>
      </div>

      <Modal open={Boolean(reassigning)} onClose={() => !busy && setReassigning(null)} title={`Reassign ${reassigning?.lead_code || ''}`}>
        <div style={{ display: 'grid', gap: 14 }}>
          <p className="im-modal-text">
            <strong>{reassigning?.sender_name}</strong> · {reassigning?.product_name}
            <br />
            Now with {reassigning?.assigned_to_name || 'nobody'}. The lead and its buyer move to the person you pick, and they get a notification to call now.
          </p>
          <div className="field">
            <label>Give it to</label>
            <SelectDropdown
              value={reassignTo}
              onChange={setReassignTo}
              ariaLabel="New salesperson"
              placeholder="Choose a salesperson"
              options={(s?.pool_options || [])
                .filter((p) => p.id !== reassigning?.assigned_to)
                .map((p) => ({ value: String(p.id), label: p.name }))}
            />
          </div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setReassigning(null)} disabled={busy}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={doReassign} disabled={busy || !reassignTo}>
              <Shuffle size={14} /> {busy ? 'Moving…' : 'Reassign'}
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={confirmClear} onClose={() => !busy && setConfirmClear(false)} title="Remove test data?">
        <p className="im-modal-text">
          This permanently deletes the {s?.test_enquiries} test enquiries and the test leads and contacts they created, including any follow-ups added to them. Real leads are not touched.
        </p>
        <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-secondary" onClick={() => setConfirmClear(false)} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-danger" onClick={clearTest} disabled={busy}>
            {busy ? 'Removing…' : 'Remove test data'}
          </button>
        </div>
      </Modal>
    </div>
  );
}
