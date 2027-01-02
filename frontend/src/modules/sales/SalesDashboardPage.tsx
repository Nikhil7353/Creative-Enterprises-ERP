import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Award,
  Building2,
  Calendar,
  CalendarClock,
  CheckCircle2,
  Factory,
  FileText,
  FilterX,
  IndianRupee,
  Kanban,
  Layers,
  Megaphone,
  Plus,
  SlidersHorizontal,
  Target,
  TrendingUp,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import {
  AnalyticsCard,
  CustomDatePicker,
  EmptyState,
  EntityAvatar,
  ErrorBanner,
  LoadingState,
  ProgressMeter,
  SelectDropdown,
  StatCard,
  StatusBadge,
  TabbedReportCard,
  TimingBadge,
} from '../../components/ui';
import { isOwner } from '../../config/rbac';
import { TeamTargetCard } from './TeamTargetCard';
import type { AuditLogItem, SalesDashboardData } from '../../types/erp';
import { collapseRepeats, isLoggedActivity, sentenceParts, typeLabel } from './activityText';
import { formatDateTime, localToday, useNarrowScreen } from './leadUi';

const DATE_PRESETS = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'this_week', label: 'This Week' },
  { key: 'last_week', label: 'Last Week' },
  { key: 'this_month', label: 'This Month' },
  { key: 'last_month', label: 'Last Month' },
  { key: 'this_year', label: 'This Year' },
  { key: 'all_time', label: 'All Time' },
  { key: 'custom', label: 'Custom' },
];

/** "₹16,11,900" for whole rupees, "₹2,000.50" otherwise. */
function rupees(value: string | number | null | undefined): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return '₹0';
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function SalesDashboardPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const ownerView = isOwner(user);
  const isPhone = useNarrowScreen(800);
  const today = localToday();
  const [data, setData] = useState<SalesDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [dateRange, setDateRange] = useState<string>('all_time');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [onDay, setOnDay] = useState<string>('');
  const [companyType, setCompanyType] = useState<string>('');
  const [sourceFilter, setSourceFilter] = useState<string>('');
  const [stageFilter, setStageFilter] = useState<string>('');
  const [assignedTo, setAssignedTo] = useState<string>('');
  const [companyId, setCompanyId] = useState<string>('');

  const buildQuery = () => {
    const params = new URLSearchParams();
    if (onDay) {
      params.set('date_range', 'custom');
      params.set('date_from', onDay);
      params.set('date_to', onDay);
    } else {
      params.set('date_range', dateRange);
      if (dateRange === 'custom') {
        if (dateFrom) params.set('date_from', dateFrom);
        if (dateTo) params.set('date_to', dateTo);
      }
    }
    if (companyType) params.set('company_type', companyType);
    if (sourceFilter) params.set('source', sourceFilter);
    if (stageFilter) params.set('stage', stageFilter);
    if (assignedTo) params.set('assigned_to', assignedTo);
    if (companyId) params.set('company', companyId);
    return params.toString();
  };

  const loadDashboard = () => {
    setLoading(true);
    setError('');
    api
      .get<SalesDashboardData>(`/sales/crm/dashboard/?${buildQuery()}`)
      .then((res) => setData(res))
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load the dashboard.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (!onDay && dateRange === 'custom' && !dateFrom && !dateTo) return;
    loadDashboard();
  }, [dateRange, dateFrom, dateTo, onDay, companyType, sourceFilter, stageFilter, assignedTo, companyId]);

  useEffect(() => {
    const onRefresh = () => loadDashboard();
    window.addEventListener('ce-erp-refresh', onRefresh);
    return () => window.removeEventListener('ce-erp-refresh', onRefresh);
  }, []);

  function resetFilters() {
    setDateRange('all_time');
    setDateFrom('');
    setDateTo('');
    setOnDay('');
    setCompanyType('');
    setSourceFilter('');
    setStageFilter('');
    setAssignedTo('');
    setCompanyId('');
  }

  const activeFilterCount = [dateRange !== 'all_time' || onDay, companyType, sourceFilter, stageFilter, assignedTo, companyId].filter(Boolean).length;

  if (loading && !data) return <LoadingState label="Loading the dashboard…" />;
  if (error && !data) return <ErrorBanner message={error} onRetry={loadDashboard} />;
  if (!data) return null;

  const { kpis, summary_strip, series, stage_breakdown, upcoming_followups, hot_leads, recent_logs, filter_options } = data;
  const todayData = data.today;
  const maxStageVal = Math.max(1, ...stage_breakdown.map((s) => Number(s.value_inr || 0)));

  const teamPerf = series?.salesperson_performance || [];
  const showTeamLeaderboard = ownerView && teamPerf.length > 1;
  const showSalespersonFilter = ownerView && (filter_options?.salespeople || []).length > 1;
  const maxTeamWon = Math.max(1, ...teamPerf.map((t) => t.won_amount || t.open_amount || 0));

  // Chart cards load their own time window; they follow every dashboard filter except the Period.
  const trendParams = new URLSearchParams();
  if (companyType) trendParams.set('company_type', companyType);
  if (sourceFilter) trendParams.set('source', sourceFilter);
  if (stageFilter) trendParams.set('stage', stageFilter);
  if (assignedTo) trendParams.set('assigned_to', assignedTo);
  if (companyId) trendParams.set('company', companyId);
  const trendFilters = trendParams.toString();

  const strip = summary_strip || {
    total: { count: kpis.total_leads, value_inr: kpis.pipeline_value_inr, pct: 100 },
    open: { count: kpis.open_leads, value_inr: kpis.pipeline_value_inr, pct: 0 },
    lost: { count: 0, value_inr: '0.00', pct: 0 },
    won: { count: kpis.won_leads, value_inr: kpis.won_value_inr, pct: 0 },
  };
  const closedCount = strip.won.count + strip.lost.count;
  const periodLabel = onDay ? formatDateTime(onDay) : DATE_PRESETS.find((p) => p.key === dateRange)?.label || 'All Time';

  const hr = new Date().getHours();
  const greeting = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
  const firstName = (user?.full_name || user?.username || '').split(' ')[0];
  const dateLine = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' });

  function who(log: AuditLogItem) {
    if (user && log.actor_username === user.username) return 'You';
    return log.actor_name || log.actor_username || 'Someone';
  }

  function activitySentence(log: AuditLogItem) {
    const parts = sentenceParts(log);
    const label = log.entity_label || (isLoggedActivity(log) ? '' : `${typeLabel(log.entity_type)} ${log.entity_id}`);
    return (
      <>
        <strong>{who(log)}</strong>{' '}{parts.before}
        {parts.showRecord && label && (log.link ? <Link to={log.link}>{label}</Link> : <span>{label}</span>)}
        {parts.after}
      </>
    );
  }

  const activityGroups = collapseRepeats(recent_logs).slice(0, 5);
  const tasksSub = todayData
    ? todayData.tasks_due_today > 0 ? `${todayData.tasks_due_today} due today${todayData.tasks_late ? ` · ${todayData.tasks_late} late` : ''}`
      : todayData.tasks_late > 0 ? `${todayData.tasks_late} past their due date` : 'Nothing due today'
    : '';

  const filters = (
    <>
      <SelectDropdown
        ariaLabel="Date range"
        icon={Calendar}
        labelPrefix="Period"
        value={dateRange}
        defaultValue="all_time"
        minWidth={168}
        onChange={(v) => { setDateRange(v); setOnDay(''); }}
        options={DATE_PRESETS.map((p) => ({ value: p.key, label: p.label }))}
      />
      {dateRange === 'custom' && !onDay && (
        <div className="row-actions" style={{ gap: 6 }}>
          <CustomDatePicker compact ariaLabel="Period start date" value={dateFrom} max={dateTo || today} onChange={setDateFrom} />
          <span className="muted" style={{ fontSize: 12 }}>to</span>
          <CustomDatePicker compact ariaLabel="Period end date" value={dateTo} min={dateFrom || undefined} max={today} onChange={setDateTo} />
        </div>
      )}
      {dateRange !== 'custom' && (
        <CustomDatePicker compact ariaLabel="On this day" placeholder="On a day…" value={onDay} max={today}
          onChange={(d) => { setOnDay(d); if (d) setDateRange('all_time'); }} />
      )}
      <SelectDropdown
        ariaLabel="Segment"
        icon={Factory}
        value={companyType}
        minWidth={148}
        onChange={setCompanyType}
        options={[
          { value: '', label: 'All Segments' },
          { value: 'Industrial', label: 'Industrial', badge: 'B2B' },
          { value: 'Domestic', label: 'Domestic', badge: 'Retail' },
        ]}
      />
      <SelectDropdown
        ariaLabel="Stage"
        icon={Layers}
        value={stageFilter}
        minWidth={145}
        onChange={setStageFilter}
        options={[{ value: '', label: 'All Stages' }, ...(filter_options?.stages || []).map((st) => ({ value: st, label: st }))]}
      />
      <SelectDropdown
        ariaLabel="Source"
        icon={Megaphone}
        value={sourceFilter}
        minWidth={150}
        onChange={setSourceFilter}
        options={[{ value: '', label: 'All Sources' }, ...(filter_options?.sources || []).map((src) => ({ value: src, label: src }))]}
      />
      {showSalespersonFilter && (
        <SelectDropdown
          ariaLabel="Salesperson"
          icon={UserCheck}
          value={assignedTo}
          minWidth={165}
          onChange={setAssignedTo}
          options={[{ value: '', label: 'All Salespeople' }, ...(filter_options?.salespeople || []).map((sp) => ({ value: String(sp.id), label: sp.name }))]}
        />
      )}
      <SelectDropdown
        ariaLabel="Company"
        icon={Building2}
        value={companyId}
        minWidth={195}
        searchable
        onChange={setCompanyId}
        options={[
          { value: '', label: 'All Companies' },
          ...(filter_options?.companies || []).map((c) => ({ value: String(c.id), label: c.name, badge: c.company_type })),
        ]}
      />
    </>
  );

  return (
    <div className="sales-overview">
      <header className="overview-heading">
        <div>
          <h1>{greeting}, {firstName}</h1>
          <p className="dash-subline">{dateLine} · {plural(strip.open.count, 'open deal')} worth {rupees(strip.open.value_inr)}</p>
        </div>
        <div className="overview-status">
          {kpis.overdue_followups > 0 ? (
            <Link className="badge badge-orange" to="/sales/followups">{plural(kpis.overdue_followups, 'follow-up')} late</Link>
          ) : <span>Follow-ups on track</span>}
        </div>
        <div className="row-actions" style={{ gap: 8 }}>
          <Link to="/sales/leads?new=1" className="btn btn-primary btn-sm"><Plus size={15} /><span>New lead</span></Link>
          <Link to="/sales/tasks" className="btn btn-secondary btn-sm"><Kanban size={15} /><span>Tasks ({kpis.open_tasks ?? 0})</span></Link>
          <Link to="/sales/followups" className="btn btn-secondary btn-sm"><CalendarClock size={15} /><span>Follow-ups</span></Link>
          <Link to="/sales/payments" className="btn btn-secondary btn-sm"><IndianRupee size={15} /><span>Payments</span></Link>
        </div>
      </header>

      {error && <ErrorBanner message={error} onRetry={loadDashboard} />}

      {todayData && (
        <section className="card dash-today" aria-labelledby="dash-today-h">
          <div className="dash-section-head">
            <h2 id="dash-today-h">Today</h2>
            <span className="muted">{ownerView ? 'Waiting on you and the team' : 'What needs you now'}</span>
          </div>
          <div className="dash-today-grid">
            <Link className={`dash-tile${todayData.overdue_followups ? ' is-late' : ''}`} to="/sales/followups">
              <span className="dash-tile-label">Follow-ups late</span>
              <strong>{todayData.overdue_followups}</strong>
              <span className="dash-tile-sub">
                {todayData.oldest_overdue
                  ? `Oldest: ${todayData.oldest_overdue.company || todayData.oldest_overdue.subject}, ${plural(todayData.oldest_overdue.days_late, 'day')} late`
                  : 'Nothing late'}
              </span>
            </Link>
            <Link className="dash-tile" to="/sales/followups">
              <span className="dash-tile-label">Due today</span>
              <strong>{todayData.due_today_followups}</strong>
              <span className="dash-tile-sub">
                {todayData.next_followup
                  ? `Next: ${formatDateTime(todayData.next_followup.due_date, todayData.next_followup.due_time)}`
                  : 'Nothing else coming up'}
              </span>
            </Link>
            <Link className={`dash-tile${todayData.tasks_late ? ' is-late' : ''}`} to="/sales/tasks">
              <span className="dash-tile-label">Tasks</span>
              <strong>{todayData.open_tasks} open</strong>
              <span className="dash-tile-sub">{tasksSub}</span>
            </Link>
            {ownerView ? (
              <>
                <Link className={`dash-tile${todayData.quotations_waiting ? ' is-action' : ''}`} to="/admin/approvals">
                  <span className="dash-tile-label">To approve</span>
                  <strong>{plural(todayData.quotations_waiting, 'quotation')}</strong>
                  <span className="dash-tile-sub">
                    {todayData.first_waiting_quotation
                      ? `${todayData.first_waiting_quotation.ref} · ${rupees(todayData.first_waiting_quotation.amount_inr)}${todayData.first_waiting_quotation.by ? ` · ${todayData.first_waiting_quotation.by.split(' ')[0]}` : ''}`
                      : 'Nothing waiting'}
                  </span>
                </Link>
                <Link className={`dash-tile${todayData.payments_waiting ? ' is-action' : ''}`} to="/admin/receivables">
                  <span className="dash-tile-label">To verify</span>
                  <strong>{plural(todayData.payments_waiting, 'payment')}</strong>
                  <span className="dash-tile-sub">{todayData.payments_waiting ? `${rupees(todayData.payments_waiting_inr)} to check with the bank` : 'Nothing waiting'}</span>
                </Link>
              </>
            ) : (
              <>
                <Link className={`dash-tile${todayData.quotations_sent_back ? ' is-late' : ''}`}
                  to={todayData.first_waiting_quotation && !todayData.quotations_sent_back ? `/sales/quotations?quote=${todayData.first_waiting_quotation.id}` : '/sales/quotations'}>
                  <span className="dash-tile-label">Quotations</span>
                  <strong>{todayData.quotations_sent_back ? `${todayData.quotations_sent_back} sent back` : `${todayData.quotations_waiting} waiting`}</strong>
                  <span className="dash-tile-sub">
                    {todayData.quotations_sent_back
                      ? `${todayData.quotations_waiting} waiting for the Owner`
                      : todayData.first_waiting_quotation ? `${todayData.first_waiting_quotation.ref} with the Owner` : 'Nothing waiting for approval'}
                  </span>
                </Link>
                <Link className="dash-tile" to="/sales/payments">
                  <span className="dash-tile-label">Payments</span>
                  <strong>{todayData.payments_waiting} waiting</strong>
                  <span className="dash-tile-sub">{todayData.payments_waiting ? 'For the Owner to check with the bank' : 'All checked by the Owner'}</span>
                </Link>
              </>
            )}
          </div>
        </section>
      )}

      <div className="card dash-filters">
        {isPhone ? (
          <div className="dash-filter-row">
            <button type="button" className="btn btn-secondary btn-sm" aria-expanded={filtersOpen} onClick={() => setFiltersOpen((v) => !v)}>
              <SlidersHorizontal size={14} />
              <span>Filters · {periodLabel}{activeFilterCount > 1 ? ` (+${activeFilterCount - 1})` : ''}</span>
            </button>
            <span className="muted dash-in-view">{plural(strip.total.count, 'lead')} in view</span>
          </div>
        ) : null}
        {(!isPhone || filtersOpen) && (
          <div className="dash-filter-row">
            <div className="row-actions" style={{ flex: 1, gap: 8 }}>{filters}</div>
            <div className="row-actions" style={{ gap: 8 }}>
              {!isPhone && <span className="muted dash-in-view">{plural(strip.total.count, 'lead')} in view</span>}
              {activeFilterCount > 0 && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={resetFilters}>
                  <FilterX size={14} /><span>Reset all</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="kpi-grid dash-kpis">
        <StatCard label={`All leads (${strip.total.count})`} value={rupees(strip.total.value_inr)}
          sub={dateRange === 'all_time' && !onDay ? 'Every lead in view' : `Came in · ${periodLabel}`} icon={Target} tone="blue" onClick={() => navigate('/sales/leads')} />
        <StatCard label={`Open (${strip.open.count})`} value={rupees(strip.open.value_inr)}
          sub={`${strip.open.pct}% still in progress`} icon={TrendingUp} tone="orange" onClick={() => navigate('/sales/leads')} />
        <StatCard label={`Won (${strip.won.count})`} value={rupees(strip.won.value_inr)}
          sub={closedCount ? `${strip.won.pct}% of closed deals` : 'No deals closed yet'} icon={CheckCircle2} tone="green" onClick={() => navigate('/sales/leads?stage=Won')} />
        <StatCard label={`Lost (${strip.lost.count})`} value={rupees(strip.lost.value_inr)}
          sub={closedCount ? `${strip.lost.pct}% of closed deals` : 'None lost'} icon={XCircle} tone="red" onClick={() => navigate('/sales/leads?stage=Lost')} />
      </div>

      <div className="card dash-strip">
        <Link to="/sales/followups" className={`dash-strip-item${kpis.overdue_followups > 0 ? ' is-late' : ''}`}>
          <CalendarClock size={18} aria-hidden="true" />
          <span><span className="dash-strip-label">Follow-ups</span><strong>{kpis.pending_followups} pending · {kpis.overdue_followups} late</strong></span>
        </Link>
        <Link to="/sales/tasks" className="dash-strip-item">
          <Kanban size={18} aria-hidden="true" />
          <span><span className="dash-strip-label">Tasks</span><strong>{kpis.open_tasks ?? 0} open{todayData?.tasks_due_today ? ` · ${todayData.tasks_due_today} due today` : ''}</strong></span>
        </Link>
        <Link to="/sales/quotations" className="dash-strip-item">
          <FileText size={18} aria-hidden="true" />
          <span><span className="dash-strip-label">Quotations</span>
            <strong>{rupees(todayData?.open_quotations_inr)} open{todayData?.quotations_waiting ? ` · ${todayData.quotations_waiting} waiting` : ''}</strong></span>
        </Link>
        <Link to="/sales/payments" className="dash-strip-item">
          <IndianRupee size={18} aria-hidden="true" />
          <span><span className="dash-strip-label">Money</span>
            <strong className="dash-green">{rupees(kpis.sales_collections_inr)} received <span className="muted">· {rupees(kpis.open_receivables_inr)} due</span></strong></span>
        </Link>
        <Link to="/sales/companies" className="dash-strip-item">
          <Building2 size={18} aria-hidden="true" />
          <span><span className="dash-strip-label">Companies ({kpis.total_companies})</span><strong>{kpis.industrial_companies} industrial · {kpis.domestic_companies} domestic</strong></span>
        </Link>
      </div>

      <div className="dash-two">
        <section className="card" aria-labelledby="dash-fu-h">
          <div className="card-header">
            <h2 id="dash-fu-h" className="card-title">Follow-ups: late and coming up</h2>
            <Link to="/sales/followups" className="btn btn-secondary btn-sm"><span>All follow-ups</span><ArrowRight size={14} /></Link>
          </div>
          <div className="card-body">
            {upcoming_followups.length === 0 ? (
              <EmptyState title="All caught up" description="No pending follow-ups." />
            ) : (
              <div className="dash-list">
                {upcoming_followups.slice(0, 5).map((fu) => (
                  <Link key={fu.id} className="dash-row" to={fu.lead ? `/sales/leads?lead=${fu.lead}` : '/sales/followups'}>
                    <span className="dash-row-main">
                      <strong>{fu.followup_type} · {fu.subject}</strong>
                      <span className="muted">
                        {fu.company_name || 'Prospect'}{fu.contact_name ? ` · ${fu.contact_name}` : ''} · {formatDateTime(fu.due_date, fu.due_time)}
                      </span>
                    </span>
                    <TimingBadge timingState={fu.timing_state} deltaDays={fu.delta_days} />
                  </Link>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="card" aria-labelledby="dash-pl-h">
          <div className="card-header">
            <h2 id="dash-pl-h" className="card-title">Priority open leads</h2>
            <Link to="/sales/leads" className="btn btn-secondary btn-sm"><span>All leads</span><ArrowRight size={14} /></Link>
          </div>
          <div className="card-body">
            {hot_leads.length === 0 ? (
              <EmptyState title="No open leads" description="No matching open leads in this filter." />
            ) : (
              <div className="dash-list">
                {hot_leads.map((ld) => (
                  <Link key={ld.id} className="dash-row" to={`/sales/leads?lead=${ld.id}`}>
                    <span className="dash-row-main">
                      <strong>{ld.lead_code} · {ld.title}</strong>
                      <span className="dash-row-meta">
                        <span className="muted">{ld.company_display_name || '—'}</span>
                        <StatusBadge status={ld.stage} />
                      </span>
                    </span>
                    <strong className="num dash-row-amount">{rupees(ld.value_inr)}</strong>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      <div className="dash-two">
        <section className="card" aria-labelledby="dash-fn-h">
          <div className="card-header">
            <h2 id="dash-fn-h" className="card-title">Pipeline by stage</h2>
            <Link to="/sales/leads" className="btn btn-secondary btn-sm"><span>Leads board</span><ArrowRight size={14} /></Link>
          </div>
          <div className="card-body" style={{ display: 'grid', gap: 11 }}>
            {stage_breakdown.map((st) => (
              <div key={st.stage}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 4 }}>
                  <span style={{ fontWeight: 600 }}>{st.label} <span className="muted">({st.count})</span></span>
                  <span className="num" style={{ fontWeight: 600 }}>{rupees(st.value_inr)}</span>
                </div>
                <ProgressMeter value={Number(st.value_inr || 0)} max={maxStageVal}
                  color={st.stage === 'Won' ? '#15803d' : st.stage === 'Lost' ? '#b91c1c' : '#1d4ed8'} height={8} />
              </div>
            ))}
          </div>
        </section>

        <section className="card" aria-labelledby="dash-ac-h">
          <div className="card-header">
            <h2 id="dash-ac-h" className="card-title">{ownerView ? 'Recent activity' : 'What you did recently'}</h2>
            <Link to="/sales/logs" className="btn btn-secondary btn-sm"><span>All activity</span><ArrowRight size={14} /></Link>
          </div>
          <div className="card-body">
            {activityGroups.length === 0 ? (
              <EmptyState title="Nothing yet" description="Your calls, visits and changes show here." />
            ) : (
              <ul className="dash-activity">
                {activityGroups.map((group) => {
                  const log = group[0];
                  return (
                    <li key={log.id}>
                      <span className="dash-activity-text">{activitySentence(log)}</span>
                      <span className="muted dash-activity-time">
                        {new Date(log.timestamp).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
                        {group.length > 1 ? ` · ${group.length} changes` : ''}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>
      </div>

      <div className="dash-charts">
        <AnalyticsCard
          title="Sales Reports (Won)"
          subtitle="Closed-won revenue & deal count, by close date"
          color="#15803d"
          amountLabel="Won ₹"
          countLabel="Won Count"
          defaultMode="LINE"
          csvFilename="sales-won-report.csv"
          trend={{ metric: 'won', filters: trendFilters, defaultRange: '1m', emptyText: 'No won deals' }}
        />
        <AnalyticsCard
          title="Leads Intake"
          subtitle="New enquiry value & count"
          color="#1d4ed8"
          amountLabel="Lead ₹"
          countLabel="Lead Count"
          defaultMode="LINE"
          csvFilename="leads-intake-report.csv"
          trend={{ metric: 'leads', filters: trendFilters, defaultRange: '1m', emptyText: 'No new leads' }}
        />
        <AnalyticsCard
          title="Source Wise Leads"
          subtitle="Marketing channel attribution"
          color="#0369a1"
          amountLabel="Lead ₹"
          countLabel="Lead Count"
          defaultMode="BAR"
          csvFilename="source-wise-leads.csv"
          trend={{ metric: 'source', filters: trendFilters, defaultRange: '12m', emptyText: 'No leads' }}
        />
        {/* Has its own month arrows; the page filters do not change it. */}
        <TeamTargetCard />
      </div>

      {showTeamLeaderboard && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="card-header">
            <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <Award size={16} color="#15803d" />
              <span>Team performance</span>
            </h2>
            <span className="muted" style={{ fontSize: 12 }}>{teamPerf.length} salespeople</span>
          </div>
          <div className="card-body" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))', gap: 12 }}>
            {teamPerf.map((sp, idx) => (
              <div key={sp.user_id} className="dash-team-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: '#64748b' }}>#{idx + 1}</span>
                    <EntityAvatar name={sp.name} />
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 13 }}>{sp.name}</div>
                      <div style={{ fontSize: 12, color: '#475569' }}>{sp.won_count} won / {sp.total_leads} leads</div>
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div className="num" style={{ fontWeight: 700, color: '#15803d' }}>{rupees(sp.won_amount)}</div>
                    <span className="badge badge-green" style={{ fontSize: 10 }}>{sp.amount_share_pct}% share</span>
                  </div>
                </div>
                <ProgressMeter value={sp.won_amount || sp.open_amount} max={maxTeamWon} color="#15803d" height={7} />
              </div>
            ))}
          </div>
        </div>
      )}

      {data.reports && (
        <div style={{ display: 'grid', gap: 16, marginBottom: 16 }}>
          <TabbedReportCard
            tabs={[
              ...(ownerView ? [
                {
                  key: 'followup',
                  label: 'Follow Up Report',
                  rows: data.reports.followup_by_person,
                  rowKey: (r: SalesDashboardFollowupRow) => r.user_id,
                  csvFilename: 'followup-report.csv',
                  emptyTitle: 'No followups in range',
                  columns: [
                    { key: 'name', header: 'Salesperson', render: (r: SalesDashboardFollowupRow) => <strong>{r.name}</strong>, csvValue: (r: SalesDashboardFollowupRow) => r.name },
                    { key: 'total', header: 'Total', align: 'right' as const, render: (r: SalesDashboardFollowupRow) => <span className="num">{r.total}</span>, csvValue: (r: SalesDashboardFollowupRow) => r.total },
                    { key: 'open', header: 'Open', align: 'right' as const, render: (r: SalesDashboardFollowupRow) => <span className="num">{r.open}</span>, csvValue: (r: SalesDashboardFollowupRow) => r.open },
                    { key: 'completed', header: 'Completed', align: 'right' as const, render: (r: SalesDashboardFollowupRow) => <span className="num" style={{ color: '#15803d', fontWeight: 600 }}>{r.completed}</span>, csvValue: (r: SalesDashboardFollowupRow) => r.completed },
                    { key: 'today', header: 'Due Today', align: 'right' as const, render: (r: SalesDashboardFollowupRow) => <span className="num">{r.today}</span>, csvValue: (r: SalesDashboardFollowupRow) => r.today },
                    {
                      key: 'overdue',
                      header: 'Overdue',
                      align: 'right' as const,
                      render: (r: SalesDashboardFollowupRow) => <span className={`badge ${r.overdue > 0 ? 'badge-red' : 'badge-green'} num`}>{r.overdue}</span>,
                      csvValue: (r: SalesDashboardFollowupRow) => r.overdue,
                    },
                    { key: 'upcoming', header: 'Upcoming', align: 'right' as const, render: (r: SalesDashboardFollowupRow) => <span className="num">{r.upcoming}</span>, csvValue: (r: SalesDashboardFollowupRow) => r.upcoming },
                  ],
                },
                {
                  key: 'activity',
                  label: 'Activity Report',
                  rows: data.reports.activity_by_person,
                  rowKey: (r: SalesDashboardActivityRow) => r.user_id,
                  csvFilename: 'activity-report.csv',
                  emptyTitle: 'No CRM activity logged yet',
                  columns: [
                    { key: 'name', header: 'Team Member', render: (r: SalesDashboardActivityRow) => <strong>{r.name}</strong>, csvValue: (r: SalesDashboardActivityRow) => r.name },
                    { key: 'total', header: 'Total Actions', align: 'right' as const, render: (r: SalesDashboardActivityRow) => <strong className="num">{r.total_actions}</strong>, csvValue: (r: SalesDashboardActivityRow) => r.total_actions },
                    { key: 'leads', header: 'Lead Updates', align: 'right' as const, render: (r: SalesDashboardActivityRow) => <span className="num">{r.lead_updates}</span>, csvValue: (r: SalesDashboardActivityRow) => r.lead_updates },
                    { key: 'fu', header: 'Followups Done', align: 'right' as const, render: (r: SalesDashboardActivityRow) => <span className="num">{r.followups_done}</span>, csvValue: (r: SalesDashboardActivityRow) => r.followups_done },
                    { key: 'notes', header: 'Field Visits / Notes', align: 'right' as const, render: (r: SalesDashboardActivityRow) => <span className="num">{r.field_notes}</span>, csvValue: (r: SalesDashboardActivityRow) => r.field_notes },
                    { key: 'pay', header: 'Payments Logged', align: 'right' as const, render: (r: SalesDashboardActivityRow) => <span className="num">{r.payments_logged}</span>, csvValue: (r: SalesDashboardActivityRow) => r.payments_logged },
                  ],
                },
              ] : []),
              {
                key: 'aging',
                label: 'Open Leads Aging',
                rows: data.reports.open_leads_aging,
                rowKey: (r) => r.bucket,
                csvFilename: 'open-leads-aging.csv',
                columns: [
                  { key: 'bucket', header: 'Age Bucket', render: (r) => <strong>{r.bucket}</strong>, csvValue: (r) => r.bucket },
                  { key: 'count', header: 'Open Leads', align: 'right', render: (r) => <span className="num">{r.count}</span>, csvValue: (r) => r.count },
                  { key: 'val', header: 'Pipeline Value', align: 'right', render: (r) => <strong className="num">{rupees(r.value_inr)}</strong>, csvValue: (r) => r.value_inr },
                ],
              },
              {
                key: 'lost',
                label: 'Lost Reason Report',
                rows: data.reports.lost_reasons,
                rowKey: (r) => r.reason,
                csvFilename: 'lost-reasons-report.csv',
                emptyTitle: 'No lost leads in range',
                emptyDescription: 'Lost deal reasons will be summarized here whenever a lead is marked Lost.',
                columns: [
                  { key: 'reason', header: 'Lost Reason', render: (r) => <strong>{r.reason}</strong>, csvValue: (r) => r.reason },
                  { key: 'count', header: 'Lost Deals', align: 'right', render: (r) => <span className="badge badge-red num">{r.count}</span>, csvValue: (r) => r.count },
                  { key: 'val', header: 'Lost Value', align: 'right', render: (r) => <span className="num">{rupees(r.value_inr)}</span>, csvValue: (r) => r.value_inr },
                ],
              },
            ]}
          />

          <TabbedReportCard
            tabs={[
              {
                key: 'product',
                label: 'Product Wise Report',
                rows: data.reports.product_wise,
                rowKey: (r) => `${r.product_id}-${r.code}`,
                csvFilename: 'product-wise-report.csv',
                columns: [
                  {
                    key: 'prod',
                    header: 'Product',
                    render: (r) => (
                      <div>
                        <strong>{r.name}</strong>
                        <div style={{ fontSize: 11, color: '#64748b' }}>{r.code} · {r.category}</div>
                      </div>
                    ),
                    csvValue: (r) => `${r.code} - ${r.name}`,
                  },
                  { key: 'total', header: 'Total', align: 'right', render: (r) => <span className="num">{r.total}</span>, csvValue: (r) => r.total },
                  { key: 'open', header: 'Open', align: 'right', render: (r) => <span className="num">{r.open}</span>, csvValue: (r) => r.open },
                  { key: 'won', header: 'Won', align: 'right', render: (r) => <span className="badge badge-green num">{r.won}</span>, csvValue: (r) => r.won },
                  { key: 'lost', header: 'Lost', align: 'right', render: (r) => <span className="num">{r.lost}</span>, csvValue: (r) => r.lost },
                  { key: 'pipe', header: 'Open Pipeline', align: 'right', render: (r) => <span className="num">{rupees(r.pipeline_value_inr)}</span>, csvValue: (r) => r.pipeline_value_inr },
                  { key: 'won_val', header: 'Won Revenue', align: 'right', render: (r) => <strong className="num" style={{ color: '#15803d' }}>{rupees(r.won_value_inr)}</strong>, csvValue: (r) => r.won_value_inr },
                ],
              },
              {
                key: 'city',
                label: 'City Wise Report',
                rows: data.reports.city_wise,
                rowKey: (r) => r.city,
                csvFilename: 'city-wise-report.csv',
                columns: [
                  { key: 'city', header: 'City / Industrial Zone', render: (r) => <strong>{r.city}</strong>, csvValue: (r) => r.city },
                  { key: 'total', header: 'Total', align: 'right', render: (r) => <span className="num">{r.total}</span>, csvValue: (r) => r.total },
                  { key: 'open', header: 'Open', align: 'right', render: (r) => <span className="num">{r.open}</span>, csvValue: (r) => r.open },
                  { key: 'won', header: 'Won', align: 'right', render: (r) => <span className="badge badge-green num">{r.won}</span>, csvValue: (r) => r.won },
                  { key: 'lost', header: 'Lost', align: 'right', render: (r) => <span className="num">{r.lost}</span>, csvValue: (r) => r.lost },
                  { key: 'pipe', header: 'Open Pipeline', align: 'right', render: (r) => <span className="num">{rupees(r.pipeline_value_inr)}</span>, csvValue: (r) => r.pipeline_value_inr },
                  { key: 'won_val', header: 'Won Revenue', align: 'right', render: (r) => <strong className="num" style={{ color: '#15803d' }}>{rupees(r.won_value_inr)}</strong>, csvValue: (r) => r.won_value_inr },
                ],
              },
              {
                key: 'segment',
                label: 'Domestic vs Industrial',
                rows: data.reports.segment_wise,
                rowKey: (r) => r.segment,
                csvFilename: 'segment-wise-report.csv',
                columns: [
                  { key: 'seg', header: 'Account Segment', render: (r) => <StatusBadge status={r.segment} />, csvValue: (r) => r.segment },
                  { key: 'total', header: 'Total', align: 'right', render: (r) => <span className="num">{r.total}</span>, csvValue: (r) => r.total },
                  { key: 'open', header: 'Open', align: 'right', render: (r) => <span className="num">{r.open}</span>, csvValue: (r) => r.open },
                  { key: 'won', header: 'Won', align: 'right', render: (r) => <span className="badge badge-green num">{r.won}</span>, csvValue: (r) => r.won },
                  { key: 'lost', header: 'Lost', align: 'right', render: (r) => <span className="num">{r.lost}</span>, csvValue: (r) => r.lost },
                  { key: 'pipe', header: 'Open Pipeline', align: 'right', render: (r) => <span className="num">{rupees(r.pipeline_value_inr)}</span>, csvValue: (r) => r.pipeline_value_inr },
                  { key: 'won_val', header: 'Won Revenue', align: 'right', render: (r) => <strong className="num" style={{ color: '#15803d' }}>{rupees(r.won_value_inr)}</strong>, csvValue: (r) => r.won_value_inr },
                ],
              },
            ]}
          />
        </div>
      )}
    </div>
  );
}

type SalesDashboardFollowupRow = NonNullable<SalesDashboardData['reports']>['followup_by_person'][number];
type SalesDashboardActivityRow = NonNullable<SalesDashboardData['reports']>['activity_by_person'][number];
