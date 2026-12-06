import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BellRing, CalendarClock, ChevronDown, ChevronRight, Plus } from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { EmptyState, ErrorBanner, LoadingState, PageHeader, StatusBadge, formatINR } from '../components/UI';
import type { DashboardData } from '../types/erp';

const CATEGORIES = [
  { key: '', label: 'All Items' },
  { key: 'NEW_PROJECT', label: 'New Enquiries' },
  { key: 'PENDING_APPROVAL', label: 'Waiting for Approval' },
  { key: 'DEADLINE', label: 'Near / Overdue Deadlines' },
  { key: 'MATERIAL_SHORTAGE', label: 'Material Alerts' },
  { key: 'PRODUCTION_HOLD', label: 'Production Pauses' },
  { key: 'DUE_DISPATCH', label: 'Ready to Ship' },
  { key: 'OUTSTANDING_INVOICE', label: 'Unpaid Bills' },
];

export function DashboardPage() {
  const { hasRole } = useAuth();
  const { showSuccess, showError } = useToast();
  const navigate = useNavigate();

  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');
  const [urgentOnly, setUrgentOnly] = useState(false);
  const [demoControlsOpen, setDemoControlsOpen] = useState(false);
  const [demoDateInput, setDemoDateInput] = useState('');
  const [reminderLog, setReminderLog] = useState<string>('');
  const [runningJob, setRunningJob] = useState(false);
  const reqSeqRef = useRef(0);

  const loadDashboard = useCallback(async () => {
    const seq = ++reqSeqRef.current;
    setError('');
    try {
      const params = new URLSearchParams();
      if (category) params.set('category', category);
      if (search.trim()) params.set('search', search.trim());
      const res = await api.get<DashboardData>(`/dashboard/?${params.toString()}`);
      if (seq !== reqSeqRef.current) return;
      setData(res);
      setDemoDateInput(res.effective_today);
    } catch (err) {
      if (seq !== reqSeqRef.current) return;
      setError(err instanceof Error ? err.message : 'Failed to load dashboard.');
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  }, [category, search]);

  useEffect(() => {
    loadDashboard();
    const onRefresh = () => loadDashboard();
    window.addEventListener('ce-erp-refresh', onRefresh);
    return () => window.removeEventListener('ce-erp-refresh', onRefresh);
  }, [loadDashboard]);

  async function applyDemoDate(targetDate: string | null) {
    try {
      const res = await api.patch<{ effective_today: string }>('/demo-config/', { demo_date: targetDate });
      showSuccess(`Working date set to ${res.effective_today} (IST).`);
      window.dispatchEvent(new CustomEvent('ce-erp-refresh'));
      loadDashboard();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to update working date');
    }
  }

  function shiftDate(days: number) {
    const base = demoDateInput || data?.effective_today;
    if (!base) return;
    const d = new Date(`${base}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return;
    d.setUTCDate(d.getUTCDate() + days);
    const iso = d.toISOString().slice(0, 10);
    applyDemoDate(iso);
  }

  async function runReminderJobNow() {
    setRunningJob(true);
    try {
      const res = await api.post<{
        effective_date: string;
        sent_count: number;
        skipped_duplicates: number;
        dispatched: Array<{ title: string; recipient: string }>;
      }>('/reminders/run/', {});
      const summary = `Checked ${res.effective_date}: ${res.sent_count} alert(s) sent, ${res.skipped_duplicates} already sent earlier (skipped).`;
      setReminderLog(summary);
      showSuccess(summary);
      window.dispatchEvent(new CustomEvent('ce-erp-refresh'));
      loadDashboard();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Reminder run failed');
    } finally {
      setRunningJob(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Owner Dashboard"
        subtitle="Track urgent delays, material shortages, quality holds, and pending payments — blocked and overdue work appears first."
        actions={
          <>
            {hasRole('Sales') && (
              <Link to="/projects?new=1" className="btn btn-primary">
                <Plus size={16} />
                New Customer Enquiry
              </Link>
            )}
            <Link to="/projects" className="btn btn-secondary">
              View All Projects
            </Link>
          </>
        }
      />

      {error && <ErrorBanner message={error} onRetry={loadDashboard} />}

      {loading && !data ? (
        <LoadingState label="Loading exception queue and plant metrics..." />
      ) : data ? (
        <>
          {/* KPI Summary Strip */}
          <div className="kpi-grid">
            <Link to="/projects" className="kpi-card" style={{ textDecoration: 'none' }}>
              <div className="kpi-label">Active Projects</div>
              <div className="kpi-value num">{data.kpis.active_projects}</div>
            </Link>
            <Link
              to="/stores"
              className={`kpi-card ${data.kpis.material_to_issue_alerts > 0 ? 'kpi-alert' : ''}`}
              style={{ textDecoration: 'none' }}
            >
              <div className="kpi-label">Material to Issue Alerts</div>
              <div className="kpi-value num">{data.kpis.material_to_issue_alerts}</div>
            </Link>
            <Link
              to="/purchasing"
              className={`kpi-card ${data.kpis.purchase_shortages > 0 ? 'kpi-alert' : ''}`}
              style={{ textDecoration: 'none' }}
            >
              <div className="kpi-label">Purchase Shortages</div>
              <div className="kpi-value num">{data.kpis.purchase_shortages}</div>
            </Link>
            <Link to="/quality" className="kpi-card" style={{ textDecoration: 'none' }}>
              <div className="kpi-label">Pending QC</div>
              <div className="kpi-value num">{Number(data.kpis.pending_qc_qty)} nos</div>
              {Number(data.kpis.pending_rework_qty || 0) > 0 && (
                <div style={{ fontSize: 11, color: '#C2410C', fontWeight: 600, marginTop: 2 }}>
                  + {Number(data.kpis.pending_rework_qty)} in rework
                </div>
              )}
            </Link>
            <button
              type="button"
              className={`kpi-card ${data.kpis.open_exceptions > 0 ? 'kpi-alert' : ''}`}
              style={{ textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit' }}
              onClick={() => {
                setCategory('');
                setSearch('');
                setUrgentOnly(false);
                document.getElementById('priority-exception-queue')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
            >
              <div className="kpi-label">Items Needing Attention</div>
              <div className="kpi-value num">{data.kpis.open_exceptions}</div>
            </button>
            <Link to="/finance" className="kpi-card" style={{ textDecoration: 'none' }}>
              <div className="kpi-label">Unpaid Customer Bills (Demo)</div>
              <div className="kpi-value num">{formatINR(data.kpis.open_receivables_inr)}</div>
            </Link>
          </div>

          {/* Urgent Tasks & Action Queue */}
          {(() => {
            const urgentCount = data.exceptions.filter((ex) => ex.severity === 'alert').length;
            const visibleExceptions = urgentOnly
              ? data.exceptions.filter((ex) => ex.severity === 'alert')
              : data.exceptions;
            return (
              <div id="priority-exception-queue" className="card" style={{ marginBottom: 18 }}>
                <div className="card-header">
                  <div>
                    <h2 className="card-title">Urgent Tasks &amp; Action Queue</h2>
                    <div style={{ fontSize: 12, color: '#475569', marginTop: 2 }}>
                      Blocked and overdue work appears first, followed by due today, shortages, and upcoming tasks
                      {(category || search.trim() || urgentOnly) &&
                        ` — showing ${visibleExceptions.length} of ${data.kpis.open_exceptions}`}
                    </div>
                  </div>
                  <div className="row-actions">
                    <button
                      type="button"
                      className={`btn btn-sm ${urgentOnly ? 'btn-warning' : 'btn-secondary'}`}
                      onClick={() => setUrgentOnly((u) => !u)}
                      title="Show only blocked, overdue, due-today, at-risk, and shortage items"
                    >
                      Urgent Only ({urgentCount})
                    </button>
                    <input
                      type="search"
                      className="input"
                      style={{ width: 250, maxWidth: '100%' }}
                      placeholder="Search task, customer, owner..."
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      aria-label="Filter exceptions"
                    />
                  </div>
                </div>

                <div style={{ padding: '10px 18px', borderBottom: '1px solid #dbe3ee', display: 'flex', gap: 6, flexWrap: 'wrap', backgroundColor: '#fafcff' }}>
                  {CATEGORIES.filter((c) => !c.key || (data.counts_by_category[c.key] || 0) > 0 || category === c.key).map((c) => {
                    const count = c.key ? data.counts_by_category[c.key] || 0 : data.kpis.open_exceptions;
                    const active = category === c.key;
                    return (
                      <button
                        key={c.key || 'all'}
                        type="button"
                        className={`btn btn-sm ${active ? 'btn-primary' : 'btn-secondary'}`}
                        onClick={() => setCategory(c.key)}
                      >
                        <span>{c.label}</span>
                        <span style={{ opacity: 0.85 }}>({count})</span>
                      </button>
                    );
                  })}
                </div>

                {visibleExceptions.length === 0 ? (
                  <div className="card-body">
                    <EmptyState
                      title="No matching items"
                      description="Everything in this view is clear, or reset filters to inspect all items."
                      action={
                        (category || search.trim() || urgentOnly) ? (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => {
                              setCategory('');
                              setSearch('');
                              setUrgentOnly(false);
                            }}
                          >
                            Show All Items
                          </button>
                        ) : undefined
                      }
                    />
                  </div>
                ) : (
                  <div className="table-wrap">
                    <table className="erp-table">
                      <thead>
                        <tr>
                          <th style={{ width: 155 }}>Status</th>
                          <th>Task &amp; Details</th>
                          <th style={{ width: 120 }}>Due</th>
                          <th style={{ width: 135 }}>Owner</th>
                          <th>Next Step</th>
                          <th style={{ width: 88 }}></th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleExceptions.map((ex) => (
                          <tr
                            key={ex.id}
                            className={ex.severity === 'alert' ? 'row-exception' : undefined}
                            style={{ cursor: 'pointer' }}
                            onClick={() => navigate(ex.link_path)}
                          >
                            <td>
                              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                                {(ex.status_labels && ex.status_labels.length > 0 ? ex.status_labels : [ex.timing_badge]).map((lbl) => (
                                  <StatusBadge key={lbl} status={lbl} />
                                ))}
                              </div>
                              <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>{ex.category_label}</div>
                            </td>
                            <td style={{ maxWidth: 340 }}>
                              <div style={{ fontWeight: 600, color: '#0F172A' }}>{ex.title}</div>
                              <div style={{ fontSize: 12, color: '#64748b', marginTop: 1 }}>{ex.reference}</div>
                              {ex.blocker_text ? (
                                <div
                                  style={{
                                    fontSize: 12,
                                    fontWeight: 600,
                                    color: '#C2410C',
                                    borderLeft: '3px solid #C2410C',
                                    paddingLeft: 8,
                                    marginTop: 5,
                                  }}
                                >
                                  Blocker: {ex.blocker_text}
                                </div>
                              ) : ex.last_update ? (
                                <div style={{ fontSize: 12, color: '#475569', marginTop: 3 }}>{ex.last_update}</div>
                              ) : null}
                            </td>
                            <td style={{ whiteSpace: 'nowrap' }}>
                              {ex.due_label ? (
                                <div>
                                  <div
                                    style={{
                                      fontWeight: 600,
                                      fontSize: 12,
                                      color: ex.due_label.startsWith('Overdue') || ex.due_label === 'Due today' ? '#C2410C' : '#0F172A',
                                    }}
                                  >
                                    {ex.due_label}
                                  </div>
                                  {ex.due_date && <div className="num" style={{ fontSize: 11, color: '#64748b' }}>{ex.due_date}</div>}
                                </div>
                              ) : ex.due_date ? (
                                <span className="num" style={{ fontSize: 12 }}>{ex.due_date}</span>
                              ) : (
                                <span className="muted">—</span>
                              )}
                            </td>
                            <td style={{ fontWeight: 500, whiteSpace: 'nowrap' }}>{ex.owner}</td>
                            <td style={{ maxWidth: 270, fontSize: 13, color: '#0F172A' }}>
                              {ex.next_action}
                            </td>
                            <td style={{ textAlign: 'right' }}>
                              <Link
                                to={ex.link_path}
                                onClick={(e) => e.stopPropagation()}
                                className="btn btn-secondary btn-sm"
                              >
                                <span>Open</span>
                                <ChevronRight size={14} />
                              </Link>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })()}

          {/* Collapsed Demo Controls (Date Simulation & Reminder Job) */}
          {hasRole('Owner') && (
            <div className="card">
              <button
                type="button"
                onClick={() => setDemoControlsOpen((o) => !o)}
                aria-expanded={demoControlsOpen}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 16px',
                  background: '#fafcff',
                  border: 'none',
                  borderBottom: demoControlsOpen ? '1px solid #dbe3ee' : 'none',
                  cursor: 'pointer',
                  textAlign: 'left',
                  borderRadius: demoControlsOpen ? '8px 8px 0 0' : 8,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  {demoControlsOpen ? <ChevronDown size={16} color="#475569" /> : <ChevronRight size={16} color="#475569" />}
                  <CalendarClock size={17} color="#1D4ED8" />
                  <span style={{ fontWeight: 600, fontSize: 13, color: '#0F172A' }}>Demo Controls</span>
                  <span className="badge badge-slate">Working Date: {data.effective_today} (IST)</span>
                </div>
                <span style={{ fontSize: 12, color: '#1D4ED8', fontWeight: 600 }}>
                  {demoControlsOpen ? 'Hide' : 'Simulate Dates & Send Alerts'}
                </span>
              </button>

              {demoControlsOpen && (
                <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <div>
                      <div style={{ fontSize: 12, fontWeight: 600, color: '#0F172A' }}>1. Simulate Date (IST)</div>
                      <div style={{ fontSize: 12, color: '#475569' }}>
                        Pick a date or step forward to preview upcoming or overdue work across the app.
                      </div>
                    </div>
                    <div className="row-actions">
                      <input
                        type="date"
                        className="input"
                        style={{ width: 155 }}
                        value={demoDateInput}
                        onChange={(e) => {
                          const val = e.target.value;
                          setDemoDateInput(val);
                          if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
                            applyDemoDate(val);
                          }
                        }}
                        aria-label="Working demo date"
                      />
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => shiftDate(1)}>
                        +1 Day
                      </button>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => shiftDate(2)}>
                        +2 Days
                      </button>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => applyDemoDate(null)}>
                        Reset to Today
                      </button>
                    </div>
                  </div>
                  <div
                    style={{
                      borderTop: '1px solid #e2e8f0',
                      paddingTop: 12,
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 12, fontWeight: 600, color: '#0F172A' }}>2. Test Due-Date Alerts</div>
                      <div style={{ fontSize: 12, color: '#475569' }}>
                        Check deadlines for the current working date and send due/overdue alerts right away.
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={runReminderJobNow}
                      disabled={runningJob}
                    >
                      <BellRing size={14} />
                      {runningJob ? 'Checking...' : 'Check Due Dates Now'}
                    </button>
                  </div>
                  {reminderLog && (
                    <div style={{ padding: '8px 12px', backgroundColor: '#EFF6FF', borderRadius: 6, border: '1px solid #bfdbfe', fontSize: 12, color: '#1E40AF', fontWeight: 600 }}>
                      {reminderLog} — Check the bell icon in the top bar to view sent alerts.
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
