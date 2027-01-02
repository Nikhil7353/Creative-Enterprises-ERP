import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, ClipboardCheck,
  DraftingCompass, Factory, IndianRupee, PhoneMissed, PlugZap, TriangleAlert, Users } from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { AdminHead, ErrorBanner, LoadingState, MetricStrip, Money, Panel } from '../../components/ui';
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

const SEVERITY_TAG: Record<string, string> = { alert: 'late', warning: 'warn', info: '' };

interface ReceivablesLite {
  summary: { remaining_inr: string; advance_due_inr: string; advance_due_count: number; pending_count: number; pending_inr: string; received_inr: string };
  pending: Array<{ id: number; number: string; amount_inr: string; payment_date: string; method: string; paid_to: string; reference_no: string; customer_name: string; lead_code: string; recorded_by_name: string }>;
}

export function AdminOverviewPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [approvals, setApprovals] = useState<ApprovalsResponse | null>(null);
  const [ops, setOps] = useState<OwnerDashboardData | null>(null);
  const [sales, setSales] = useState<SalesDashboardData | null>(null);
  const [roles, setRoles] = useState<RoleInfo[]>([]);
  const [recv, setRecv] = useState<ReceivablesLite | null>(null);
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
      api.get<ReceivablesLite>('/admin/receivables/').then(setRecv),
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
  const design = approvals?.design || [];
  const exceptions = ops?.exceptions || [];
  const k = sales?.kpis;
  const firstName = (user?.full_name || user?.username || '').split(' ')[0];
  const activeStaff = roles.reduce((max, r) => Math.max(max, r.active_users), 0);
  const im = indiamart?.summary;
  const imLate = (indiamart?.results || []).filter((r) => r.status === 'overdue');
  const rs = recv?.summary;
  const payments = recv?.pending || [];
  const todo = pending.length + design.length + payments.length + imLate.length;
  const today = new Date(`${ops?.effective_today || new Date().toISOString().slice(0, 10)}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <div className="ad-page owner-overview">
      <AdminHead
        title={`${greeting()}, ${firstName}`}
        subtitle={todo ? `${todo} thing${todo === 1 ? '' : 's'} need${todo === 1 ? 's' : ''} you today · ${today}` : `Nothing is waiting for you · ${today}`}
      />
      {error && <ErrorBanner message={error} onRetry={load} />}

      <MetricStrip
        label="Today at a glance"
        items={[
          {
            label: 'Quotes to approve',
            value: pending.length,
            sub: pending.length ? `Oldest ${waitingText(pending[0].waiting_hours)}` : 'Nothing pending',
            tone: pending.length ? 'warn' : 'good',
            onClick: () => navigate('/admin/approvals'),
          },
          {
            label: 'Payments to verify',
            value: rs?.pending_count ?? '—',
            sub: rs?.pending_count ? <><Money value={rs.pending_inr} /> to check</> : 'All verified',
            tone: rs?.pending_count ? 'warn' : 'good',
            onClick: () => navigate('/admin/receivables'),
          },
          {
            label: 'Money still due',
            value: rs ? <Money value={rs.remaining_inr} /> : '—',
            sub: rs?.advance_due_count ? <>Advance due on {rs.advance_due_count} deal{rs.advance_due_count === 1 ? '' : 's'}</> : 'No advance pending',
            onClick: () => navigate('/admin/receivables'),
          },
          {
            label: 'Pipeline this month',
            value: k ? <Money value={k.pipeline_value_inr} /> : '—',
            sub: k ? <>{k.open_leads} open · {k.won_leads} won (<Money value={k.won_value_inr} />)</> : '',
            onClick: () => navigate('/sales/dashboard'),
          },
        ]}
      />

      <div className="ad-cols">
        <Panel title="Needs you today" count={todo} flush>
          {todo === 0 ? (
            <div className="ad-empty"><CheckCircle2 size={18} /> You're all caught up. New quotes, drawings, payments and late IndiaMART leads will appear here.</div>
          ) : (
            <ul className="ad-list">
              {pending.slice(0, 4).map((p) => (
                <li key={`q-${p.kind}-${p.id}`}>
                  <button type="button" className="ad-row" onClick={() => navigate('/admin/approvals')}>
                    <span className="ad-kind quote" aria-hidden="true"><ClipboardCheck size={16} /></span>
                    <div className="ad-row-main">
                      <div className="ad-row-title">Approve quote · {p.title}</div>
                      <div className="ad-row-sub"><span className="num">{p.reference}</span> · {p.counterparty} · from {p.requested_by}</div>
                    </div>
                    <div className="ad-row-end">
                      <Money value={p.amount_inr} className="ad-row-amount" />
                      <span className={`ad-tag ${p.waiting_hours >= 24 ? 'late' : ''}`}>{waitingText(p.waiting_hours)}</span>
                    </div>
                  </button>
                </li>
              ))}
              {design.slice(0, 4).map((d) => (
                <li key={`d-${d.kind}-${d.id}`}>
                  <button type="button" className="ad-row" onClick={() => navigate(`/design/jobs/${d.job_id}${d.kind === 'bom' ? '?tab=bom' : ''}`)}>
                    <span className="ad-kind quote" aria-hidden="true"><DraftingCompass size={16} /></span>
                    <div className="ad-row-main">
                      <div className="ad-row-title">Check {d.kind === 'bom' ? 'BOM' : 'drawing'} · {d.title}</div>
                      <div className="ad-row-sub"><span className="num">{d.job_code}</span> · {d.customer_name} · from {d.requested_by}</div>
                    </div>
                    <div className="ad-row-end"><span className={`ad-tag ${d.waiting_hours >= 24 ? 'late' : ''}`}>{waitingText(d.waiting_hours)}</span></div>
                  </button>
                </li>
              ))}
              {payments.slice(0, 4).map((p) => (
                <li key={`p-${p.id}`}>
                  <button type="button" className="ad-row" onClick={() => navigate('/admin/receivables')}>
                    <span className="ad-kind pay" aria-hidden="true"><IndianRupee size={16} /></span>
                    <div className="ad-row-main">
                      <div className="ad-row-title">Verify payment · {p.customer_name}</div>
                      <div className="ad-row-sub">{p.method}{p.paid_to ? ` to ${p.paid_to}` : ''}{p.reference_no ? ` · ${p.reference_no}` : ''}{p.lead_code ? ` · ${p.lead_code}` : ''} · by {p.recorded_by_name || 'Sales'}</div>
                    </div>
                    <div className="ad-row-end">
                      <Money value={p.amount_inr} className="ad-row-amount" />
                      <span className="ad-tag">{p.payment_date}</span>
                    </div>
                  </button>
                </li>
              ))}
              {imLate.slice(0, 3).map((r) => (
                <li key={`i-${r.id}`}>
                  <button type="button" className="ad-row" onClick={() => navigate('/admin/indiamart')}>
                    <span className="ad-kind lead" aria-hidden="true"><PhoneMissed size={16} /></span>
                    <div className="ad-row-main">
                      <div className="ad-row-title">IndiaMART lead not called · {r.sender_name}</div>
                      <div className="ad-row-sub">{r.product_name} · <span className="num">{r.lead_code}</span> · {r.assigned_to_name || 'Unassigned'}</div>
                    </div>
                    <div className="ad-row-end"><span className="ad-tag late">{callByText(r.due_at).text}</span></div>
                  </button>
                </li>
              ))}
              {(pending.length > 4 || design.length > 4 || payments.length > 4 || imLate.length > 3) && (
                <li className="ad-more">
                  More waiting: {[pending.length > 4 && `${pending.length - 4} quotes`, design.length > 4 && `${design.length - 4} designs`, payments.length > 4 && `${payments.length - 4} payments`, imLate.length > 3 && `${imLate.length - 3} IndiaMART leads`].filter(Boolean).join(' · ')}
                </li>
              )}
            </ul>
          )}
        </Panel>

        <Panel className="ad-wrap" title="Operations exceptions" icon={TriangleAlert} count={ops?.kpis.open_exceptions ?? exceptions.length} flush>
          {exceptions.length ? (
            <ul className="ad-list">
              {exceptions.slice(0, 6).map((ex) => (
                <li key={ex.id} className="ad-row" style={{ gridTemplateColumns: 'minmax(0, 1fr) auto', cursor: 'default' }}>
                  <div className="ad-row-main">
                    <div className="ad-row-title">{ex.title}</div>
                    <div className="ad-row-sub">{ex.blocker_text || (ex.next_action ? `Next: ${ex.next_action}` : `${ex.category_label} · ${ex.reference}`)}{ex.owner ? ` · ${ex.owner}` : ''}</div>
                  </div>
                  <span className={`ad-tag ${SEVERITY_TAG[ex.severity] || ''}`}>{ex.timing_badge || ex.due_label}</span>
                </li>
              ))}
              {exceptions.length > 6 && <li className="ad-more">+{exceptions.length - 6} more</li>}
            </ul>
          ) : (
            <div className="ad-empty"><CheckCircle2 size={18} /> No deadlines, shortages or overdue invoices.</div>
          )}
        </Panel>
      </div>

      <div className="ad-grid3">
        <Panel title="Sales this month" link={{ to: '/sales/dashboard', label: 'Dashboard' }} flush>
          {k ? (
            <dl className="ad-facts">
              <div><dt>New leads</dt><dd className="num">{k.total_leads}</dd></div>
              <div><dt>Won</dt><dd>{k.won_leads} · <Money value={k.won_value_inr} /></dd></div>
              <div><dt>Collected</dt><dd><Money value={k.sales_collections_inr} /></dd></div>
              <div><dt>Follow-ups today</dt><dd className="num">{k.due_today_followups}</dd></div>
              <div><dt>Overdue follow-ups</dt><dd className={`num ${k.overdue_followups ? 'late' : ''}`}>{k.overdue_followups}</dd></div>
              <div><dt>Project invoices due</dt><dd>{ops ? <Money value={ops.kpis.open_receivables_inr} /> : '—'}</dd></div>
            </dl>
          ) : (
            <div className="ad-empty">Sales numbers could not load. Retry above.</div>
          )}
        </Panel>

        <Panel title="IndiaMART leads" icon={PlugZap} link={{ to: '/admin/indiamart', label: 'Open' }} flush>
          {im ? (
            <dl className="ad-facts">
              <div><dt>New today</dt><dd className="num">{im.today}</dd></div>
              <div><dt>Waiting for a call</dt><dd className="num">{im.waiting}</dd></div>
              <div><dt>Not called in {im.alert_after_hours} h</dt><dd className={`num ${im.overdue ? 'late' : ''}`}>{im.overdue}</dd></div>
              <div><dt>Average first call</dt><dd className="num">{im.avg_response_minutes != null ? minutesText(im.avg_response_minutes) : '—'}</dd></div>
            </dl>
          ) : (
            <div className="ad-empty">IndiaMART data could not load.</div>
          )}
        </Panel>

        <Panel title="Team" icon={Users} link={{ to: '/admin/users', label: 'Manage' }} flush>
          <ul className="ad-team">
            {roles.map((r) => (
              <li key={r.name}>
                <span className={`role-pill role-${r.name.toLowerCase()}`}>{r.name}</span>
                <span className="ad-team-desc" title={r.description}>{r.description}</span>
                <span className="num ad-team-count">{r.active_users}</span>
              </li>
            ))}
          </ul>
          {activeStaff === 0 && <div className="ad-empty">No staff yet. Add users and give them a role.</div>}
          <div className="ad-note"><Factory size={13} aria-hidden="true" /> Production, Stores, Purchase, QC, Dispatch and Finance screens come next.</div>
        </Panel>
      </div>
    </div>
  );
}
