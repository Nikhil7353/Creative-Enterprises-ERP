import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  ClipboardCheck,
  Factory,
  IndianRupee,
  LayoutDashboard,
  PlugZap,
  Target,
} from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { EmptyState, ErrorBanner, LoadingState, PageHeader, StatCard, formatINR } from '../../components/ui';
import type {
  ApprovalsResponse,
  IndiaMartEnquiryRow,
  IndiaMartSummary,
  OwnerDashboardData,
  RoleInfo,
  SalesDashboardData,
} from '../../types/erp';
import { callByText, minutesText } from '../sales/indiamart';

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

function waitingText(hours: number) {
  if (hours < 1) return 'just now';
  if (hours < 24) return `${Math.floor(hours)}h ago`;
  const d = Math.floor(hours / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

const SEVERITY_CLASS: Record<string, string> = { alert: 'sev-alert', warning: 'sev-warn', info: 'sev-info' };

export function AdminOverviewPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [approvals, setApprovals] = useState<ApprovalsResponse | null>(null);
  const [ops, setOps] = useState<OwnerDashboardData | null>(null);
  const [sales, setSales] = useState<SalesDashboardData | null>(null);
  const [roles, setRoles] = useState<RoleInfo[]>([]);
  const [indiamart, setIndiamart] = useState<{ results: IndiaMartEnquiryRow[]; summary: IndiaMartSummary } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setError('');
    // Each panel loads on its own, so one slow or failing source doesn't blank the page.
    const jobs = [
      api.get<ApprovalsResponse>('/admin/approvals/').then(setApprovals),
      api.get<OwnerDashboardData>('/dashboard/').then(setOps),
      api.get<SalesDashboardData>('/sales/crm/dashboard/?date_range=this_month').then(setSales),
      api.get<RoleInfo[]>('/admin/roles/').then(setRoles),
      api.get<{ results: IndiaMartEnquiryRow[]; summary: IndiaMartSummary }>('/admin/indiamart/enquiries/').then(setIndiamart),
    ];
    Promise.allSettled(jobs)
      .then((results) => {
        const failed = results.filter((r) => r.status === 'rejected').length;
        if (failed) setError(`${failed} panel${failed > 1 ? 's' : ''} could not load. Retry to refresh.`);
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
    window.addEventListener('ce-erp-approvals-changed', load);
    window.addEventListener('ce-erp-refresh', load);
    return () => {
      window.removeEventListener('ce-erp-approvals-changed', load);
      window.removeEventListener('ce-erp-refresh', load);
    };
  }, [load]);

  if (loading && !approvals && !ops) return <LoadingState label="Loading your overview…" />;

  const pending = approvals?.pending || [];
  const exceptions = ops?.exceptions || [];
  const k = sales?.kpis;
  const firstName = (user?.full_name || user?.username || '').split(' ')[0];
  const activeStaff = roles.reduce((max, r) => Math.max(max, r.active_users), 0);
  const im = indiamart?.summary;
  const imLate = (indiamart?.results || []).filter((r) => r.status === 'overdue');

  return (
    <div className="owner-overview">
      <PageHeader
        title={`${greeting()}, ${firstName}`}
        subtitle={`Here's what needs you today · ${new Date(`${ops?.effective_today || new Date().toISOString().slice(0, 10)}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}`}
        icon={LayoutDashboard}
      />
      {error && <ErrorBanner message={error} onRetry={load} />}

      <div className="owner-kpis">
        <StatCard
          label="Waiting for approval"
          value={pending.length}
          sub={pending.length ? `Oldest ${waitingText(pending[0].waiting_hours)}` : 'Nothing pending'}
          icon={ClipboardCheck}
          tone={pending.length ? 'orange' : 'green'}
          onClick={() => navigate('/admin/approvals')}
        />
        <StatCard
          label="Open exceptions"
          value={ops?.kpis.open_exceptions ?? '—'}
          sub="Deadlines, shortages, invoices"
          icon={AlertTriangle}
          tone={(ops?.kpis.open_exceptions || 0) > 0 ? 'red' : 'green'}
        />
        <StatCard
          label="Pipeline this month"
          value={k ? formatINR(k.pipeline_value_inr) : '—'}
          sub={k ? `${k.open_leads} open · ${k.won_leads} won (${formatINR(k.won_value_inr)})` : ''}
          icon={Target}
          tone="blue"
          onClick={() => navigate('/sales/dashboard')}
        />
        <StatCard
          label="Receivables"
          value={ops ? formatINR(ops.kpis.open_receivables_inr) : '—'}
          sub={`${ops?.kpis.active_projects ?? 0} active projects`}
          icon={IndianRupee}
          tone="slate"
        />
      </div>

      <div className="owner-grid">
        <section className="card owner-panel">
          <header className="owner-panel-head">
            <h2>Waiting for your approval</h2>
            <Link to="/admin/approvals" className="owner-panel-link">
              Open inbox <ArrowRight size={14} />
            </Link>
          </header>
          {pending.length ? (
            <ul className="owner-list">
              {pending.slice(0, 5).map((p) => (
                <li key={`${p.kind}-${p.id}`}>
                  <button type="button" className="owner-list-row" onClick={() => navigate('/admin/approvals')}>
                    <div style={{ minWidth: 0 }}>
                      <div className="owner-list-title">{p.title}</div>
                      <div className="owner-list-sub">
                        <span className="num">{p.reference}</span> · {p.counterparty} · {p.requested_by} · {waitingText(p.waiting_hours)}
                      </div>
                    </div>
                    <div className="owner-list-amount num">{formatINR(p.amount_inr)}</div>
                  </button>
                </li>
              ))}
              {pending.length > 5 && <li className="owner-list-more">+{pending.length - 5} more in the inbox</li>}
            </ul>
          ) : (
            <EmptyState title="You're all caught up" description="New quotations appear here when Sales submits them." />
          )}
        </section>

        <section className="card owner-panel">
          <header className="owner-panel-head">
            <h2>Operations exceptions</h2>
            <span className="muted" style={{ fontSize: 12 }}>Most urgent first</span>
          </header>
          {exceptions.length ? (
            <ul className="owner-list">
              {exceptions.slice(0, 6).map((ex) => (
                <li key={ex.id} className="owner-exception">
                  <span className={`owner-sev ${SEVERITY_CLASS[ex.severity] || 'sev-info'}`} aria-hidden="true" />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="owner-list-title">{ex.title}</div>
                    <div className="owner-list-sub">
                      {ex.category_label} · {ex.reference}
                      {ex.owner ? ` · ${ex.owner}` : ''}
                    </div>
                    {(ex.blocker_text || ex.next_action) && (
                      <div className="owner-exception-note">{ex.blocker_text || `Next: ${ex.next_action}`}</div>
                    )}
                  </div>
                  <span className={`owner-due ${ex.severity === 'alert' ? 'late' : ''}`}>{ex.timing_badge || ex.due_label}</span>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No exceptions" description="Deadlines, shortages and overdue invoices show up here." />
          )}
        </section>
      </div>

      {im && (
        <section className="card owner-panel owner-indiamart">
          <header className="owner-panel-head">
            <h2><PlugZap size={15} aria-hidden="true" style={{ verticalAlign: '-2px', marginRight: 6 }} />IndiaMART leads</h2>
            <Link to="/admin/indiamart" className="owner-panel-link">
              Open IndiaMART <ArrowRight size={14} />
            </Link>
          </header>
          <div className="owner-indiamart-body">
            <dl className="owner-facts">
              <div><dt>New today</dt><dd className="num">{im.today}</dd></div>
              <div><dt>Waiting for a call</dt><dd className="num">{im.waiting}</dd></div>
              <div><dt>Not called in {im.alert_after_hours} h</dt><dd className={`num ${im.overdue ? 'late' : ''}`}>{im.overdue}</dd></div>
              <div><dt>Average first call</dt><dd className="num">{im.avg_response_minutes != null ? minutesText(im.avg_response_minutes) : '—'}</dd></div>
            </dl>
            {imLate.length > 0 ? (
              <ul className="owner-list">
                {imLate.slice(0, 3).map((r) => (
                  <li key={r.id}>
                    <button type="button" className="owner-list-row" onClick={() => navigate('/admin/indiamart')}>
                      <div style={{ minWidth: 0 }}>
                        <div className="owner-list-title">{r.sender_name} · {r.product_name}</div>
                        <div className="owner-list-sub">
                          <span className="num">{r.lead_code}</span> · {r.assigned_to_name || 'Unassigned'}
                        </div>
                      </div>
                      <span className="owner-due late">{callByText(r.due_at).text}</span>
                    </button>
                  </li>
                ))}
                {imLate.length > 3 && <li className="owner-list-more">+{imLate.length - 3} more not called</li>}
              </ul>
            ) : (
              <div className="owner-indiamart-ok">No IndiaMART lead is overdue right now.</div>
            )}
          </div>
        </section>
      )}

      <div className="owner-grid">
        <section className="card owner-panel">
          <header className="owner-panel-head">
            <h2>Sales this month</h2>
            <Link to="/sales/dashboard" className="owner-panel-link">
              Sales dashboard <ArrowRight size={14} />
            </Link>
          </header>
          {k ? (
            <dl className="owner-facts">
              <div><dt>New leads</dt><dd className="num">{k.total_leads}</dd></div>
              <div><dt>Won</dt><dd className="num">{k.won_leads} · {formatINR(k.won_value_inr)}</dd></div>
              <div><dt>Follow-ups due today</dt><dd className="num">{k.due_today_followups}</dd></div>
              <div><dt>Overdue follow-ups</dt><dd className={`num ${k.overdue_followups ? 'late' : ''}`}>{k.overdue_followups}</dd></div>
              <div><dt>Collections</dt><dd className="num">{formatINR(k.sales_collections_inr)}</dd></div>
              <div><dt>Open tasks</dt><dd className="num">{k.open_tasks ?? '—'}</dd></div>
            </dl>
          ) : (
            <EmptyState title="Sales data unavailable" description="Retry to load this month's numbers." />
          )}
        </section>

        <section className="card owner-panel">
          <header className="owner-panel-head">
            <h2>Team</h2>
            <Link to="/admin/users" className="owner-panel-link">
              Manage users <ArrowRight size={14} />
            </Link>
          </header>
          <ul className="owner-team">
            {roles.map((r) => (
              <li key={r.name}>
                <span className={`role-pill role-${r.name.toLowerCase()}`}>{r.name}</span>
                <span className="muted owner-team-desc">{r.description}</span>
                <span className="num owner-team-count">{r.active_users}</span>
              </li>
            ))}
          </ul>
          {activeStaff === 0 && <EmptyState title="No staff yet" description="Add users and give them a department role." />}
          <div className="owner-dept-note">
            <Factory size={14} aria-hidden="true" /> Production, Stores, Purchase, QC, Dispatch and Finance screens are next on the build plan.
          </div>
        </section>
      </div>
    </div>
  );
}
