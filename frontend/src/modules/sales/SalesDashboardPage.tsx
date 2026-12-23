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
  FilterX,
  IndianRupee,
  Kanban,
  Layers,
  Megaphone,
  Plus,
  Target,
  TrendingUp,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import {
  ActivityTimeline,
  AnalyticsCard,
  CustomDatePicker,
  DataTable,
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
  formatINR,
} from '../../components/ui';
import type { LeadItem, SalesDashboardData } from '../../types/erp';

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

export function SalesDashboardPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState<SalesDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [dateRange, setDateRange] = useState<string>('all_time');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [companyType, setCompanyType] = useState<string>('');
  const [sourceFilter, setSourceFilter] = useState<string>('');
  const [stageFilter, setStageFilter] = useState<string>('');
  const [assignedTo, setAssignedTo] = useState<string>('');
  const [companyId, setCompanyId] = useState<string>('');

  const buildQuery = () => {
    const params = new URLSearchParams();
    params.set('date_range', dateRange);
    if (dateRange === 'custom') {
      if (dateFrom) params.set('date_from', dateFrom);
      if (dateTo) params.set('date_to', dateTo);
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
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load Sales & Marketing dashboard.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (dateRange === 'custom' && !dateFrom && !dateTo) return;
    loadDashboard();
  }, [dateRange, dateFrom, dateTo, companyType, sourceFilter, stageFilter, assignedTo, companyId]);

  useEffect(() => {
    const onRefresh = () => loadDashboard();
    window.addEventListener('ce-erp-refresh', onRefresh);
    return () => window.removeEventListener('ce-erp-refresh', onRefresh);
  }, []);

  function resetFilters() {
    setDateRange('all_time');
    setDateFrom('');
    setDateTo('');
    setCompanyType('');
    setSourceFilter('');
    setStageFilter('');
    setAssignedTo('');
    setCompanyId('');
  }

  const hasActiveFilters = Boolean(
    dateRange !== 'all_time' || companyType || sourceFilter || stageFilter || assignedTo || companyId
  );

  if (loading && !data) return <LoadingState label="Loading Sales & Marketing analytics..." />;
  if (error && !data) return <ErrorBanner message={error} onRetry={loadDashboard} />;
  if (!data) return null;

  const { kpis, summary_strip, series, stage_breakdown, upcoming_followups, hot_leads, recent_logs, filter_options } = data;
  const maxStageVal = Math.max(1, ...stage_breakdown.map((s) => Number(s.value_inr || 0)));

  const teamPerf = series?.salesperson_performance || [];
  const showTeamLeaderboard = teamPerf.length > 1;
  const showSalespersonFilter = (filter_options?.salespeople || []).length > 1;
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

  const hr = new Date().getHours();
  const greeting = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';

  return (
    <div className="sales-overview">
      <header className="overview-heading">
        <div>
          <h1>{greeting}, {user?.full_name || user?.username}</h1>
        </div>
        <div className="overview-status">
          <span>Live CRM</span>
          <span>{strip.open.count} Active Deals</span>
          {kpis.overdue_followups > 0 ? (
            <Link className="badge badge-orange" to="/sales/followups">
              {kpis.overdue_followups} Overdue {kpis.overdue_followups === 1 ? 'Followup' : 'Followups'}
            </Link>
          ) : <span>Followups On Track</span>}
        </div>
      <div className="row-actions" style={{ gap: 8 }}>
        <Link to="/sales/leads?new=1" className="btn btn-primary btn-sm">
          <Plus size={15} />
          <span>New Lead</span>
        </Link>
        <Link to="/sales/tasks" className="btn btn-secondary btn-sm">
          <Kanban size={15} />
          <span>Tasks ({kpis.open_tasks ?? 0})</span>
        </Link>
        <Link to="/sales/followups" className="btn btn-secondary btn-sm">
          <CalendarClock size={15} />
          <span>Followups</span>
        </Link>
        <Link to="/sales/payments" className="btn btn-secondary btn-sm">
          <IndianRupee size={15} />
          <span>Payments</span>
        </Link>
      </div>
      </header>

      {error && <ErrorBanner message={error} onRetry={loadDashboard} />}

      {/* Compact Single-Row Filter Toolbar */}
      <div className="card" style={{ padding: '8px 12px', marginBottom: 10 }}>
        <div className="row-actions" style={{ justifyContent: 'space-between', gap: 10 }}>
          <div className="row-actions" style={{ flex: 1, gap: 8 }}>
            <SelectDropdown
              ariaLabel="Date range"
              icon={Calendar}
              labelPrefix="Period"
              value={dateRange}
              defaultValue="all_time"
              minWidth={168}
              onChange={setDateRange}
              options={DATE_PRESETS.map((p) => ({ value: p.key, label: p.label }))}
            />

            {dateRange === 'custom' && (
              <div className="row-actions" style={{ gap: 6 }}>
                <CustomDatePicker
                  compact
                  ariaLabel="Period start date"
                  value={dateFrom}
                  max={dateTo || undefined}
                  onChange={setDateFrom}
                />
                <span className="muted" style={{ fontSize: 12 }}>to</span>
                <CustomDatePicker
                  compact
                  ariaLabel="Period end date"
                  value={dateTo}
                  min={dateFrom || undefined}
                  onChange={setDateTo}
                />
              </div>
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
              options={[
                { value: '', label: 'All Stages' },
                ...(filter_options?.stages || []).map((st) => ({ value: st, label: st })),
              ]}
            />

            <SelectDropdown
              ariaLabel="Source"
              icon={Megaphone}
              value={sourceFilter}
              minWidth={150}
              onChange={setSourceFilter}
              options={[
                { value: '', label: 'All Sources' },
                ...(filter_options?.sources || []).map((src) => ({ value: src, label: src })),
              ]}
            />

            {showSalespersonFilter && (
              <SelectDropdown
                ariaLabel="Salesperson"
                icon={UserCheck}
                value={assignedTo}
                minWidth={165}
                onChange={setAssignedTo}
                options={[
                  { value: '', label: 'All Salespeople' },
                  ...(filter_options?.salespeople || []).map((sp) => ({ value: String(sp.id), label: sp.name })),
                ]}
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
                ...(filter_options?.companies || []).map((c) => ({
                  value: String(c.id),
                  label: c.name,
                  badge: c.company_type,
                })),
              ]}
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="badge badge-slate num" style={{ height: 28, padding: '0 10px', fontSize: 11 }}>
              {strip.total.count} {strip.total.count === 1 ? 'lead' : 'leads'} in view
            </span>
            {hasActiveFilters && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={resetFilters}>
                <FilterX size={14} />
                <span>Reset All</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 4-Card Lead Status Summary Strip */}
      <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))', marginBottom: 12 }}>
        <StatCard label={`Total Leads (${strip.total.count})`} value={formatINR(strip.total.value_inr)} sub={`${strip.total.pct}% of filtered pipeline`} icon={Target} tone="blue" onClick={() => navigate('/sales/leads')} />
        <StatCard label={`Open Pipeline (${strip.open.count})`} value={formatINR(strip.open.value_inr)} sub={`${strip.open.pct}% active in funnel`} icon={TrendingUp} tone="orange" onClick={() => navigate('/sales/leads')} />
        <StatCard label={`Lost Deals (${strip.lost.count})`} value={formatINR(strip.lost.value_inr)} sub={`${strip.lost.pct}% loss ratio`} icon={XCircle} tone="red" onClick={() => navigate('/sales/leads')} />
        <StatCard label={`Won Deals (${strip.won.count})`} value={formatINR(strip.won.value_inr)} sub={`${strip.won.pct}% win conversion`} icon={CheckCircle2} tone="green" onClick={() => navigate('/sales/leads')} />
      </div>

      {/* Slim Operations Pulse Strip (Unifies Followups, Companies, Tasks, Collections in one clean bar) */}
      <div
        className="card"
        style={{
          padding: '8px 10px',
          marginBottom: 10,
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 190px), 1fr))',
          gap: 8,
        }}
      >
        <Link
          to="/sales/followups"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            textDecoration: 'none',
            color: 'inherit',
            padding: '7px 10px',
            borderRadius: 9,
            border: kpis.overdue_followups > 0 ? '1px solid rgba(253, 186, 116, 0.7)' : '1px solid rgba(226, 232, 240, 0.65)',
            backgroundColor: kpis.overdue_followups > 0 ? 'rgba(255, 244, 232, 0.78)' : 'rgba(248, 250, 252, 0.55)',
          }}
        >
          <CalendarClock size={18} color={kpis.overdue_followups > 0 ? '#c2410c' : '#1d4ed8'} />
          <div>
            <div style={{ fontSize: 11, fontWeight: 600, color: '#64748b' }}>FOLLOWUPS</div>
            <div style={{ fontSize: 13, fontWeight: 700, color: kpis.overdue_followups > 0 ? '#c2410c' : '#0f172a' }}>
              {kpis.pending_followups} pending · {kpis.overdue_followups} overdue
            </div>
          </div>
        </Link>

        <Link
          to="/sales/companies"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            textDecoration: 'none',
            color: 'inherit',
            padding: '7px 10px',
            borderRadius: 9,
            border: '1px solid rgba(226, 232, 240, 0.65)',
            backgroundColor: 'rgba(248, 250, 252, 0.55)',
          }}
        >
          <Building2 size={18} color="#334155" />
          <div>
            <div style={{ fontSize: 11, fontWeight: 600, color: '#64748b' }}>COMPANIES ({kpis.total_companies})</div>
            <div style={{ fontSize: 13, fontWeight: 700, color: '#0f172a' }}>
              {kpis.industrial_companies} Industrial · {kpis.domestic_companies} Domestic
            </div>
          </div>
        </Link>

        <Link
          to="/sales/tasks"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            textDecoration: 'none',
            color: 'inherit',
            padding: '7px 10px',
            borderRadius: 9,
            border: '1px solid rgba(226, 232, 240, 0.65)',
            backgroundColor: 'rgba(248, 250, 252, 0.55)',
          }}
        >
          <Kanban size={18} color="#1d4ed8" />
          <div>
            <div style={{ fontSize: 11, fontWeight: 600, color: '#64748b' }}>SPRINT TASKS</div>
            <div style={{ fontSize: 13, fontWeight: 700, color: '#0f172a' }}>
              {kpis.open_tasks ?? 0} open on board
            </div>
          </div>
        </Link>

        <Link
          to="/sales/payments"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            textDecoration: 'none',
            color: 'inherit',
            padding: '7px 10px',
            borderRadius: 9,
            border: '1px solid rgba(226, 232, 240, 0.65)',
            backgroundColor: 'rgba(248, 250, 252, 0.55)',
          }}
        >
          <IndianRupee size={18} color="#15803d" />
          <div>
            <div style={{ fontSize: 11, fontWeight: 600, color: '#64748b' }}>COLLECTIONS · RECEIVABLES</div>
            <div className="num" style={{ fontSize: 13, fontWeight: 700, color: '#15803d' }}>
              {formatINR(kpis.sales_collections_inr)} <span className="muted" style={{ fontWeight: 500 }}>· {formatINR(kpis.open_receivables_inr)} due</span>
            </div>
          </div>
        </Link>
      </div>

      {/* 3-Card Interactive Analytics Row */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))',
          gap: 16,
          marginBottom: 16,
        }}
      >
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
      </div>

      {/* Multi-Salesperson Leaderboard (shown only when >1 salesperson exists) */}
      {showTeamLeaderboard && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="card-header">
            <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <Award size={16} color="#15803d" />
              <span>Team Performance &amp; Contribution</span>
            </h2>
            <span className="muted" style={{ fontSize: 12 }}>{teamPerf.length} salespeople</span>
          </div>
          <div className="card-body" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))', gap: 12 }}>
            {teamPerf.map((sp, idx) => (
              <div
                key={sp.user_id}
                style={{
                  padding: 12,
                  borderRadius: 8,
                  border: '1px solid #dbe3ee',
                  backgroundColor: '#fafcff',
                  display: 'grid',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: '#64748b' }}>#{idx + 1}</span>
                    <EntityAvatar name={sp.name} />
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 13 }}>{sp.name}</div>
                      <div style={{ fontSize: 12, color: '#475569' }}>
                        {sp.won_count} won / {sp.total_leads} leads
                      </div>
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div className="num" style={{ fontWeight: 700, color: '#15803d' }}>{formatINR(sp.won_amount)}</div>
                    <span className="badge badge-green" style={{ fontSize: 10 }}>{sp.amount_share_pct}% Share</span>
                  </div>
                </div>
                <ProgressMeter value={sp.won_amount || sp.open_amount} max={maxTeamWon} color="#15803d" height={7} />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tabbed Execution & Product/Territory Breakdown Reports */}
      {data.reports && (
        <div style={{ display: 'grid', gap: 16, marginBottom: 16 }}>
          <TabbedReportCard
            tabs={[
              {
                key: 'followup',
                label: 'Follow Up Report',
                rows: data.reports.followup_by_person,
                rowKey: (r) => r.user_id,
                csvFilename: 'followup-report.csv',
                emptyTitle: 'No followups in range',
                columns: [
                  { key: 'name', header: 'Salesperson', render: (r) => <strong>{r.name}</strong>, csvValue: (r) => r.name },
                  { key: 'total', header: 'Total', align: 'right', render: (r) => <span className="num">{r.total}</span>, csvValue: (r) => r.total },
                  { key: 'open', header: 'Open', align: 'right', render: (r) => <span className="num">{r.open}</span>, csvValue: (r) => r.open },
                  { key: 'completed', header: 'Completed', align: 'right', render: (r) => <span className="num" style={{ color: '#15803d', fontWeight: 600 }}>{r.completed}</span>, csvValue: (r) => r.completed },
                  { key: 'today', header: 'Due Today', align: 'right', render: (r) => <span className="num">{r.today}</span>, csvValue: (r) => r.today },
                  {
                    key: 'overdue',
                    header: 'Overdue',
                    align: 'right',
                    render: (r) => (
                      <span className={`badge ${r.overdue > 0 ? 'badge-red' : 'badge-green'} num`}>
                        {r.overdue}
                      </span>
                    ),
                    csvValue: (r) => r.overdue,
                  },
                  { key: 'upcoming', header: 'Upcoming', align: 'right', render: (r) => <span className="num">{r.upcoming}</span>, csvValue: (r) => r.upcoming },
                ],
              },
              {
                key: 'activity',
                label: 'Activity Report',
                rows: data.reports.activity_by_person,
                rowKey: (r) => r.user_id,
                csvFilename: 'activity-report.csv',
                emptyTitle: 'No CRM activity logged yet',
                columns: [
                  { key: 'name', header: 'Team Member', render: (r) => <strong>{r.name}</strong>, csvValue: (r) => r.name },
                  { key: 'total', header: 'Total Actions', align: 'right', render: (r) => <strong className="num">{r.total_actions}</strong>, csvValue: (r) => r.total_actions },
                  { key: 'leads', header: 'Lead Updates', align: 'right', render: (r) => <span className="num">{r.lead_updates}</span>, csvValue: (r) => r.lead_updates },
                  { key: 'fu', header: 'Followups Done', align: 'right', render: (r) => <span className="num">{r.followups_done}</span>, csvValue: (r) => r.followups_done },
                  { key: 'notes', header: 'Field Visits / Notes', align: 'right', render: (r) => <span className="num">{r.field_notes}</span>, csvValue: (r) => r.field_notes },
                  { key: 'pay', header: 'Payments Logged', align: 'right', render: (r) => <span className="num">{r.payments_logged}</span>, csvValue: (r) => r.payments_logged },
                ],
              },
              {
                key: 'aging',
                label: 'Open Leads Aging',
                rows: data.reports.open_leads_aging,
                rowKey: (r) => r.bucket,
                csvFilename: 'open-leads-aging.csv',
                columns: [
                  { key: 'bucket', header: 'Age Bucket', render: (r) => <strong>{r.bucket}</strong>, csvValue: (r) => r.bucket },
                  { key: 'count', header: 'Open Leads', align: 'right', render: (r) => <span className="num">{r.count}</span>, csvValue: (r) => r.count },
                  { key: 'val', header: 'Pipeline Value', align: 'right', render: (r) => <strong className="num">{formatINR(r.value_inr)}</strong>, csvValue: (r) => r.value_inr },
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
                  { key: 'val', header: 'Lost Value', align: 'right', render: (r) => <span className="num">{formatINR(r.value_inr)}</span>, csvValue: (r) => r.value_inr },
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
                  { key: 'pipe', header: 'Open Pipeline', align: 'right', render: (r) => <span className="num">{formatINR(r.pipeline_value_inr)}</span>, csvValue: (r) => r.pipeline_value_inr },
                  { key: 'won_val', header: 'Won Revenue', align: 'right', render: (r) => <strong className="num" style={{ color: '#15803d' }}>{formatINR(r.won_value_inr)}</strong>, csvValue: (r) => r.won_value_inr },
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
                  { key: 'pipe', header: 'Open Pipeline', align: 'right', render: (r) => <span className="num">{formatINR(r.pipeline_value_inr)}</span>, csvValue: (r) => r.pipeline_value_inr },
                  { key: 'won_val', header: 'Won Revenue', align: 'right', render: (r) => <strong className="num" style={{ color: '#15803d' }}>{formatINR(r.won_value_inr)}</strong>, csvValue: (r) => r.won_value_inr },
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
                  { key: 'pipe', header: 'Open Pipeline', align: 'right', render: (r) => <span className="num">{formatINR(r.pipeline_value_inr)}</span>, csvValue: (r) => r.pipeline_value_inr },
                  { key: 'won_val', header: 'Won Revenue', align: 'right', render: (r) => <strong className="num" style={{ color: '#15803d' }}>{formatINR(r.won_value_inr)}</strong>, csvValue: (r) => r.won_value_inr },
                ],
              },
            ]}
          />
        </div>
      )}

      {/* Balanced 2-Column Row: Pipeline Funnel + Priority Open Leads */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))',
          gap: 16,
          marginBottom: 16,
        }}
      >
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Pipeline Stage Funnel</h2>
            <Link to="/sales/leads" className="btn btn-secondary btn-sm">
              <span>Kanban Board</span>
              <ArrowRight size={14} />
            </Link>
          </div>
          <div className="card-body" style={{ display: 'grid', gap: 11 }}>
            {stage_breakdown.map((st) => (
              <div key={st.stage}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 4 }}>
                  <span style={{ fontWeight: 600 }}>
                    {st.label} <span className="muted">({st.count})</span>
                  </span>
                  <span className="num" style={{ fontWeight: 600 }}>{formatINR(st.value_inr)}</span>
                </div>
                <ProgressMeter
                  value={Number(st.value_inr || 0)}
                  max={maxStageVal}
                  color={st.stage === 'Won' ? '#15803d' : st.stage === 'Lost' ? '#b91c1c' : '#1d4ed8'}
                  height={8}
                />
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Priority Open Leads</h2>
            <Link to="/sales/leads" className="btn btn-secondary btn-sm">
              <span>All Leads</span>
              <ArrowRight size={14} />
            </Link>
          </div>
          <DataTable<LeadItem>
            rows={hot_leads}
            rowKey={(r) => r.id}
            onRowClick={() => navigate('/sales/leads')}
            emptyTitle="No open leads"
            emptyDescription="No matching open leads in this filter."
            columns={[
              {
                key: 'lead',
                header: 'Lead',
                render: (ld) => (
                  <div style={{ minWidth: 175 }}>
                    <div style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{ld.lead_code}</div>
                    <div style={{ fontSize: 12, color: '#475569', lineHeight: 1.35 }}>{ld.title}</div>
                  </div>
                ),
              },
              {
                key: 'company',
                header: 'Company',
                render: (ld) => (
                  <div>
                    <div style={{ fontWeight: 600 }}>{ld.company_display_name || '-'}</div>
                    <div style={{ marginTop: 3 }}><StatusBadge status={ld.company_type} /></div>
                  </div>
                ),
              },
              { key: 'stage', header: 'Stage', render: (ld) => <StatusBadge status={ld.stage} /> },
              {
                key: 'val',
                header: 'Value',
                align: 'right',
                render: (ld) => <span className="num" style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{formatINR(ld.estimated_value_inr)}</span>,
              },
            ]}
          />
        </div>
      </div>

      {/* Balanced 2-Column Execution Row: Followups + Activity Feed */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))', gap: 16 }}>
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Upcoming &amp; Overdue Followups</h2>
            <Link to="/sales/followups" className="btn btn-secondary btn-sm">
              <span>Queue</span>
              <ArrowRight size={14} />
            </Link>
          </div>
          <div className="card-body">
            {upcoming_followups.length === 0 ? (
              <EmptyState title="All caught up" description="No pending follow-ups in your schedule." />
            ) : (
              <div style={{ display: 'grid', gap: 10 }}>
                {upcoming_followups.slice(0, 5).map((fu) => (
                  <div
                    key={fu.id}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 10,
                      border: '1px solid #dce6ec',
                      backgroundColor: '#fff',
                      display: 'flex',
                      justifyContent: 'space-between',
                      gap: 10,
                      alignItems: 'flex-start',
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span className="badge badge-blue">{fu.followup_type}</span>
                        <strong style={{ fontSize: 13 }}>{fu.subject}</strong>
                      </div>
                      <div style={{ fontSize: 12, color: '#475569', marginTop: 4 }}>
                        {fu.company_name || 'Prospect'}
                        {fu.contact_name ? ` · ${fu.contact_name}` : ''}
                        {` · ${fu.due_date}${fu.due_time ? ` ${fu.due_time}` : ''}`}
                      </div>
                    </div>
                    <TimingBadge timingState={fu.timing_state} deltaDays={fu.delta_days} />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Recent Activity Feed (What You Did)</h2>
            <Link to="/sales/logs" className="btn btn-secondary btn-sm">
              <span>Timeline</span>
              <ArrowRight size={14} />
            </Link>
          </div>
          <div className="card-body">
            <ActivityTimeline logs={recent_logs.slice(0, 5)} />
          </div>
        </div>
      </div>
    </div>
  );
}
