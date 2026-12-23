import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Download,
  GitCompareArrows,
  LineChart,
  Maximize2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { api } from '../../api/client';
import { Modal, formatINR } from './Primitives';

export interface AnalyticsPoint {
  label: string;
  amount: number;
  count: number;
  extra?: string;
  prev_amount?: number | null;
  prev_count?: number | null;
}

export type TrendMetric = 'won' | 'leads' | 'source';
export type TrendRange = '7d' | '1m' | '3m' | '6m' | '12m';

export interface TrendConfig {
  /** Which series the dashboard trend API returns. */
  metric: TrendMetric;
  /** Extra filters as a query string (source, company_type, assigned_to, company, stage). */
  filters?: string;
  defaultRange?: TrendRange;
  /** Shown when the period has nothing, e.g. "No won deals". */
  emptyText?: string;
}

interface TrendResponse {
  granularity: 'day' | 'week' | 'month' | 'category';
  period_label: string;
  previous_label: string;
  is_current: boolean;
  points: AnalyticsPoint[];
  totals: { count: number; amount: number };
  previous_totals: { count: number; amount: number };
}

const RANGE_OPTIONS: { value: TrendRange; label: string; title: string }[] = [
  { value: '7d', label: '7D', title: 'Last 7 days' },
  { value: '1m', label: '1M', title: 'One calendar month' },
  { value: '3m', label: '3M', title: '3 months, by week' },
  { value: '6m', label: '6M', title: '6 months, by month' },
  { value: '12m', label: '12M', title: '12 months, by month' },
];

const GRANULARITY_TEXT: Record<TrendResponse['granularity'], string> = {
  day: 'By day',
  week: 'By week',
  month: 'By month',
  category: 'By source',
};

const PREV_COLOR = '#94a3b8';

type ChartMode = 'BAR' | 'LINE';
type MetricMode = 'AMOUNT' | 'COUNT';

function compactNum(val: number, isCurrency: boolean): string {
  if (val === 0) return isCurrency ? '₹0' : '0';
  if (isCurrency) {
    if (val >= 10000000) return `₹${(val / 10000000).toFixed(1)}Cr`;
    if (val >= 100000) return `₹${(val / 100000).toFixed(1)}L`;
    if (val >= 1000) return `₹${(val / 1000).toFixed(1)}k`;
    return `₹${Math.round(val)}`;
  }
  return Number.isInteger(val) ? String(val) : val.toFixed(1);
}

/** Round a maximum up to 1, 2, 2.5 or 5 × 10ⁿ so axis ticks land on clean values. */
function niceMax(v: number): number {
  if (v <= 0) return 1;
  const exp = 10 ** Math.floor(Math.log10(v));
  const f = v / exp;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * exp;
}

function SvgBarOrLine({
  points,
  metric,
  mode,
  color,
  height = 205,
  showPrevious,
  currentLabel,
  previousLabel,
}: {
  points: AnalyticsPoint[];
  metric: MetricMode;
  mode: ChartMode;
  color: string;
  height?: number;
  showPrevious: boolean;
  currentLabel?: string;
  previousLabel?: string;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const uid = useId().replace(/:/g, '');
  const gradAreaId = `area-${uid}`;
  const gradBarId = `bar-${uid}`;
  const values = points.map((p) => (metric === 'AMOUNT' ? p.amount : p.count));
  const prevValues = points.map((p) => {
    if (!showPrevious) return null;
    const v = metric === 'AMOUNT' ? p.prev_amount : p.prev_count;
    return v === null || v === undefined ? null : v;
  });
  const rawMax = Math.max(0, ...values, ...prevValues.map((v) => v ?? 0));
  const countStep = rawMax <= 4 ? 1 : Math.ceil(niceMax(rawMax) / 4);
  const maxVal =
    metric === 'COUNT' ? (rawMax <= 4 ? Math.max(2, Math.ceil(rawMax)) : countStep * 4) : niceMax(rawMax);

  const width = 490;
  const padL = 58;
  const padR = 28;
  const padT = 28;
  const padB = 38;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const yTicks =
    metric === 'COUNT' && maxVal <= 4
      ? Array.from({ length: maxVal + 1 }, (_, i) => i / maxVal)
      : [0, 0.25, 0.5, 0.75, 1];
  const stepX = points.length > 1 ? plotW / (points.length - 1) : plotW / 2;
  const yFor = (val: number) => padT + plotH - (val / maxVal) * plotH;
  const labelEvery = points.length <= 8 ? 1 : Math.ceil(points.length / 7);
  const showValueLabels = points.length <= 8;

  const lineCoords = points.map((p, idx) => {
    const val = values[idx];
    const x = points.length === 1 ? padL + plotW / 2 : padL + idx * stepX;
    return { x, y: yFor(val), val, label: p.label };
  });

  const polylineStr = lineCoords.map((c) => `${c.x},${c.y}`).join(' ');
  const areaStr =
    lineCoords.length > 0
      ? `${lineCoords[0].x},${padT + plotH} ${polylineStr} ${lineCoords[lineCoords.length - 1].x},${padT + plotH}`
      : '';
  const prevPolyline = lineCoords
    .map((c, idx) => (prevValues[idx] === null ? null : `${c.x},${yFor(prevValues[idx] as number)}`))
    .filter(Boolean)
    .join(' ');

  const barSlotW = points.length > 0 ? plotW / points.length : plotW;
  const barW = Math.min(36, Math.max(4, barSlotW * 0.6));
  const fmt = (v: number) => (metric === 'AMOUNT' ? formatINR(v) : `${v}`);

  const hovered = hoverIdx !== null ? points[hoverIdx] : null;
  const hoveredPrev = hoverIdx !== null ? prevValues[hoverIdx] : null;

  return (
    <div style={{ position: 'relative' }}>
      {hovered && (
        <div
          style={{
            position: 'absolute',
            top: 2,
            right: 8,
            padding: '5px 11px',
            borderRadius: 8,
            backgroundColor: 'rgba(15, 39, 66, 0.9)',
            color: '#ffffff',
            fontSize: 11,
            fontWeight: 600,
            pointerEvents: 'none',
            zIndex: 5,
            lineHeight: 1.5,
          }}
        >
          <div>
            {hovered.label}: {fmt(values[hoverIdx as number])}
            {metric === 'COUNT' ? ' leads' : ''}
          </div>
          {hoveredPrev !== null && (
            <div style={{ fontWeight: 500, opacity: 0.8 }}>
              {previousLabel ? `${previousLabel}: ` : 'Previous: '}
              {fmt(hoveredPrev)}
            </div>
          )}
        </div>
      )}

      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: '100%', height: 'auto', display: 'block' }}
        role="img"
        aria-label={`${currentLabel || 'Chart'}: ${points.length} points`}
      >
        <defs>
          <linearGradient id={gradAreaId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.28" />
            <stop offset="100%" stopColor={color} stopOpacity="0.02" />
          </linearGradient>
          <linearGradient id={gradBarId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.98" />
            <stop offset="100%" stopColor={color} stopOpacity="0.72" />
          </linearGradient>
        </defs>
        {yTicks.map((t) => {
          const y = padT + plotH - t * plotH;
          return (
            <g key={t}>
              <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#e2e8f0" strokeDasharray="3 3" />
              <text x={padL - 8} y={y + 3.5} textAnchor="end" fontSize="10" fill="#64748b">
                {compactNum(metric === 'COUNT' ? Math.round(maxVal * t) : maxVal * t, metric === 'AMOUNT')}
              </text>
            </g>
          );
        })}

        {mode === 'LINE' && lineCoords.length > 0 && (
          <>
            <polygon points={areaStr} fill={`url(#${gradAreaId})`} />
            {prevPolyline && (
              <polyline
                fill="none"
                stroke={PREV_COLOR}
                strokeWidth={1.8}
                strokeDasharray="5 4"
                strokeLinejoin="round"
                points={prevPolyline}
              />
            )}
            <polyline fill="none" stroke={color} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" points={polylineStr} />
            {hoverIdx !== null && lineCoords[hoverIdx] && (
              <line
                x1={lineCoords[hoverIdx].x}
                y1={padT}
                x2={lineCoords[hoverIdx].x}
                y2={padT + plotH}
                stroke={color}
                strokeOpacity={0.35}
                strokeDasharray="3 3"
              />
            )}
            {lineCoords.map((c, idx) => (
              <g
                key={`${c.label}-${idx}`}
                onMouseEnter={() => setHoverIdx(idx)}
                onMouseLeave={() => setHoverIdx(null)}
                style={{ cursor: 'pointer' }}
              >
                <rect x={c.x - Math.max(stepX, 8) / 2} y={padT} width={Math.max(stepX, 8)} height={plotH} fill="transparent" />
                <circle
                  cx={c.x}
                  cy={c.y}
                  r={hoverIdx === idx ? 5.5 : points.length > 16 ? 2.4 : 3.8}
                  fill="#ffffff"
                  stroke={color}
                  strokeWidth={2.2}
                />
                {c.val > 0 && showValueLabels && (
                  <text
                    x={c.x}
                    y={c.y - 10}
                    textAnchor={idx === points.length - 1 ? 'end' : idx === 0 ? 'start' : 'middle'}
                    fontSize="10"
                    fontWeight="600"
                    fill="#0f172a"
                  >
                    {compactNum(c.val, metric === 'AMOUNT')}
                  </text>
                )}
                {(idx % labelEvery === 0 || idx === points.length - 1) && (
                  <text x={c.x} y={height - 12} textAnchor="middle" fontSize="9.5" fill="#64748b">
                    {c.label.length > 13 ? `${c.label.slice(0, 12)}…` : c.label}
                  </text>
                )}
              </g>
            ))}
          </>
        )}

        {mode === 'BAR' &&
          points.map((p, idx) => {
            const val = values[idx];
            const prev = prevValues[idx];
            const barH = Math.max(val > 0 ? 4 : 0, (val / maxVal) * plotH);
            const x = padL + idx * barSlotW + (barSlotW - barW) / 2;
            const y = padT + plotH - barH;
            return (
              <g
                key={`${p.label}-${idx}`}
                onMouseEnter={() => setHoverIdx(idx)}
                onMouseLeave={() => setHoverIdx(null)}
                style={{ cursor: 'pointer' }}
              >
                <rect x={padL + idx * barSlotW} y={padT} width={barSlotW} height={plotH} fill="transparent" />
                <rect
                  x={x}
                  y={y}
                  width={barW}
                  height={barH}
                  rx={Math.min(5, barW / 3)}
                  fill={`url(#${gradBarId})`}
                  fillOpacity={hoverIdx === idx ? 1 : 0.88}
                />
                {prev !== null && prev > 0 && (
                  <line
                    x1={x - 3}
                    x2={x + barW + 3}
                    y1={yFor(prev)}
                    y2={yFor(prev)}
                    stroke={PREV_COLOR}
                    strokeWidth={2}
                    strokeDasharray="4 2"
                  />
                )}
                {val > 0 && showValueLabels && (
                  <text x={x + barW / 2} y={y - 6} textAnchor="middle" fontSize="10" fontWeight="600" fill="#0f172a">
                    {compactNum(val, metric === 'AMOUNT')}
                  </text>
                )}
                {(idx % labelEvery === 0 || idx === points.length - 1) && (
                  <text x={x + barW / 2} y={height - 12} textAnchor="middle" fontSize="9.5" fill="#64748b">
                    {p.label.length > 13 ? `${p.label.slice(0, 12)}…` : p.label}
                  </text>
                )}
              </g>
            );
          })}
      </svg>
    </div>
  );
}

function DeltaBadge({ current, previous, previousLabel }: { current: number; previous: number; previousLabel: string }) {
  if (current === 0 && previous === 0) return null;
  const base = { fontSize: 11, padding: '2px 8px', borderRadius: 999, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 4 } as const;
  if (previous === 0) {
    return (
      <span style={{ ...base, background: '#ecfdf5', color: '#047857' }} title={`Nothing in ${previousLabel}`} aria-label={`New: nothing in ${previousLabel}`}>
        <TrendingUp size={12} aria-hidden="true" /> New
      </span>
    );
  }
  const pct = ((current - previous) / previous) * 100;
  const up = pct >= 0;
  return (
    <span
      style={{ ...base, background: up ? '#ecfdf5' : '#fef2f2', color: up ? '#047857' : '#b91c1c' }}
      title={`Compared with ${previousLabel}`}
      aria-label={`${up ? 'Up' : 'Down'} ${Math.abs(pct).toFixed(1)}% compared with ${previousLabel}`}
    >
      {up ? <TrendingUp size={12} aria-hidden="true" /> : <TrendingDown size={12} aria-hidden="true" />}
      {up ? '+' : ''}
      {Math.abs(pct) >= 100 ? Math.round(pct) : pct.toFixed(1)}%
    </span>
  );
}

export function AnalyticsCard({
  title,
  subtitle,
  points: staticPoints = [],
  color = '#1d4ed8',
  amountLabel = 'Amount',
  countLabel = 'Count',
  defaultMode = 'BAR',
  defaultMetric = 'AMOUNT',
  csvFilename = 'report.csv',
  trend,
}: {
  title: string;
  subtitle?: string;
  points?: AnalyticsPoint[];
  color?: string;
  amountLabel?: string;
  countLabel?: string;
  defaultMode?: ChartMode;
  defaultMetric?: MetricMode;
  csvFilename?: string;
  /** Loads its own data from the dashboard trend API, with range buttons, period navigation and comparison. */
  trend?: TrendConfig;
}) {
  const [mode, setMode] = useState<ChartMode>(defaultMode);
  const [metric, setMetric] = useState<MetricMode>(defaultMetric);
  const [expanded, setExpanded] = useState(false);

  const [range, setRange] = useState<TrendRange>(trend?.defaultRange || '1m');
  const [offset, setOffset] = useState(0);
  const [compare, setCompare] = useState(true);
  const [trendData, setTrendData] = useState<TrendResponse | null>(null);
  const [trendLoading, setTrendLoading] = useState(false);
  const [trendError, setTrendError] = useState('');
  const requestSeq = useRef(0);

  const trendMetric = trend?.metric;
  const trendFilters = trend?.filters || '';

  const loadTrend = useCallback(() => {
    if (!trendMetric) return;
    const seq = ++requestSeq.current;
    const params = new URLSearchParams(trendFilters);
    params.set('metric', trendMetric);
    params.set('range', range);
    params.set('offset', String(offset));
    setTrendLoading(true);
    setTrendError('');
    api
      .get<TrendResponse>(`/sales/crm/dashboard/trend/?${params.toString()}`)
      .then((res) => {
        if (seq === requestSeq.current) setTrendData(res);
      })
      .catch((err) => {
        if (seq === requestSeq.current) setTrendError(err instanceof Error ? err.message : 'Unable to load this chart.');
      })
      .finally(() => {
        if (seq === requestSeq.current) setTrendLoading(false);
      });
  }, [trendMetric, trendFilters, range, offset]);

  useEffect(() => {
    loadTrend();
  }, [loadTrend]);

  useEffect(() => {
    if (!trendMetric) return undefined;
    window.addEventListener('ce-erp-refresh', loadTrend);
    return () => window.removeEventListener('ce-erp-refresh', loadTrend);
  }, [trendMetric, loadTrend]);

  const points = trend ? trendData?.points || [] : staticPoints;
  const showPrevious = Boolean(trend && compare && trendData);
  const totalAmount = trend && trendData ? trendData.totals.amount : points.reduce((s, p) => s + p.amount, 0);
  const totalCount = trend && trendData ? trendData.totals.count : points.reduce((s, p) => s + p.count, 0);
  const periodLabel = trendData?.period_label || '';
  const previousLabel = trendData?.previous_label || '';
  const hasData = points.some((p) => p.amount > 0 || p.count > 0);
  const hasPreviousData = showPrevious && points.some((p) => (p.prev_amount || 0) > 0 || (p.prev_count || 0) > 0);

  function changeRange(next: TrendRange) {
    setRange(next);
    setOffset(0);
  }

  function downloadCsv() {
    const withPrev = Boolean(trend && trendData);
    const header =
      `Label,${countLabel},${amountLabel} (INR)` +
      (withPrev ? `,${countLabel} (${previousLabel}),${amountLabel} (${previousLabel}) (INR)` : '') +
      '\n';
    const body = points
      .map((p) => {
        const base = `"${p.label.replace(/"/g, '""')}",${p.count},${p.amount.toFixed(2)}`;
        if (!withPrev) return base;
        return `${base},${p.prev_count ?? ''},${p.prev_amount === null || p.prev_amount === undefined ? '' : p.prev_amount.toFixed(2)}`;
      })
      .join('\n');
    const blob = new Blob([header + body], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = trend && periodLabel ? csvFilename.replace(/\.csv$/, `-${periodLabel.replace(/[^A-Za-z0-9]+/g, '-')}.csv`) : csvFilename;
    a.click();
    URL.revokeObjectURL(url);
  }

  const renderContent = (height: number) => {
    if (trend && trendError) {
      return (
        <div style={{ padding: '36px 16px', textAlign: 'center', fontSize: 13, color: '#b91c1c' }}>
          {trendError}{' '}
          <button type="button" className="btn btn-secondary btn-sm" onClick={loadTrend} style={{ marginLeft: 6 }}>
            Retry
          </button>
        </div>
      );
    }
    if (trend && !trendData) {
      return (
        <div style={{ height: height - 40, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, color: '#64748b' }}>
          Loading…
        </div>
      );
    }
    if (!hasData && !hasPreviousData) {
      return (
        <div style={{ minHeight: height - 60, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6, textAlign: 'center', padding: '24px 16px' }}>
          <BarChart3 size={22} color="#94a3b8" aria-hidden="true" />
          <div style={{ fontSize: 13, fontWeight: 600, color: '#334155' }}>
            {trend ? `${trend.emptyText || 'No data'} in ${periodLabel}` : 'No data in the selected date or filter range.'}
          </div>
          {trend && (
            <div style={{ fontSize: 12, color: '#64748b' }}>Use ‹ to look at earlier periods or pick a longer range.</div>
          )}
        </div>
      );
    }
    return (
      <div style={{ opacity: trendLoading ? 0.55 : 1, transition: 'opacity 0.15s ease' }}>
        <SvgBarOrLine
          points={points}
          metric={metric}
          mode={mode}
          color={color}
          height={height}
          showPrevious={showPrevious}
          currentLabel={periodLabel}
          previousLabel={previousLabel}
        />
        {trend && trendData && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', fontSize: 11, color: '#64748b', padding: '4px 6px 0' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 10, height: 10, borderRadius: 2, background: color, display: 'inline-block' }} aria-hidden="true" />
              {periodLabel}
            </span>
            {showPrevious && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 14, borderTop: `2px dashed ${PREV_COLOR}`, display: 'inline-block' }} aria-hidden="true" />
                {previousLabel}
              </span>
            )}
            <span style={{ marginLeft: 'auto' }}>{GRANULARITY_TEXT[trendData.granularity]}</span>
          </div>
        )}
      </div>
    );
  };

  const renderPeriodNav = () =>
    trend ? (
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', width: '100%' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ minHeight: 28, padding: '3px 6px' }}
            onClick={() => setOffset((o) => o + 1)}
            aria-label={`Show the period before ${periodLabel || 'this one'}`}
            title="Previous period"
          >
            <ChevronLeft size={14} />
          </button>
          <span style={{ fontSize: 12.5, fontWeight: 700, color: '#0f172a', minWidth: 92, textAlign: 'center' }} aria-live="polite">
            {periodLabel || '…'}
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ minHeight: 28, padding: '3px 6px' }}
            onClick={() => setOffset((o) => Math.max(0, o - 1))}
            disabled={offset === 0}
            aria-label="Show the next period"
            title={offset === 0 ? 'This is the latest period' : 'Next period'}
          >
            <ChevronRight size={14} />
          </button>
          {offset > 1 && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ minHeight: 28, padding: '3px 8px', fontSize: 11 }}
              onClick={() => setOffset(0)}
            >
              Latest
            </button>
          )}
        </div>
        <div className="view-toggle" role="group" aria-label="Time range">
          {RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className={`view-toggle-btn ${range === opt.value ? 'active' : ''}`}
              onClick={() => changeRange(opt.value)}
              aria-pressed={range === opt.value}
              title={opt.title}
              style={{ padding: '4px 8px' }}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>
    ) : null;

  const renderControls = () => (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', width: '100%' }}>
      <div className="view-toggle">
        <button
          type="button"
          className={`view-toggle-btn ${metric === 'AMOUNT' ? 'active' : ''}`}
          onClick={() => setMetric('AMOUNT')}
          aria-pressed={metric === 'AMOUNT'}
        >
          {amountLabel}
        </button>
        <button
          type="button"
          className={`view-toggle-btn ${metric === 'COUNT' ? 'active' : ''}`}
          onClick={() => setMetric('COUNT')}
          aria-pressed={metric === 'COUNT'}
        >
          {countLabel}
        </button>
      </div>

      <div className="row-actions" style={{ gap: 5 }}>
        <div className="view-toggle">
          <button
            type="button"
            className={`view-toggle-btn ${mode === 'BAR' ? 'active' : ''}`}
            onClick={() => setMode('BAR')}
            aria-pressed={mode === 'BAR'}
            title="Bar Chart"
          >
            <BarChart3 size={13} />
          </button>
          <button
            type="button"
            className={`view-toggle-btn ${mode === 'LINE' ? 'active' : ''}`}
            onClick={() => setMode('LINE')}
            aria-pressed={mode === 'LINE'}
            title="Line Chart"
          >
            <LineChart size={13} />
          </button>
        </div>

        {trend && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{
              minHeight: 28,
              padding: '3px 8px',
              ...(compare ? { background: '#eff6ff', borderColor: '#bfdbfe', color: '#1d4ed8' } : {}),
            }}
            onClick={() => setCompare((c) => !c)}
            aria-pressed={compare}
            title={compare ? 'Hide previous period' : 'Compare with previous period'}
          >
            <GitCompareArrows size={13} />
          </button>
        )}
        <button type="button" className="btn btn-secondary btn-sm" style={{ minHeight: 28, padding: '3px 8px' }} onClick={downloadCsv} title="Export CSV">
          <Download size={13} />
        </button>
        <button type="button" className="btn btn-secondary btn-sm" style={{ minHeight: 28, padding: '3px 8px' }} onClick={() => setExpanded(true)} title="Expand">
          <Maximize2 size={13} />
        </button>
      </div>
    </div>
  );

  const renderTotal = () => (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
      <span className="badge badge-slate num" style={{ fontSize: 11 }} title={periodLabel ? `Total for ${periodLabel}` : undefined}>
        {metric === 'AMOUNT' ? formatINR(totalAmount) : `${totalCount} total`}
      </span>
      {trend && trendData && compare && (
        <DeltaBadge
          current={metric === 'AMOUNT' ? trendData.totals.amount : trendData.totals.count}
          previous={metric === 'AMOUNT' ? trendData.previous_totals.amount : trendData.previous_totals.count}
          previousLabel={previousLabel}
        />
      )}
    </div>
  );

  return (
    <>
      <div className="card">
        <div className="card-header" style={{ padding: '12px 16px', flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
            <div>
              <h3 className="card-title">{title}</h3>
              {subtitle && <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>{subtitle}</div>}
            </div>
            {renderTotal()}
          </div>
          {renderControls()}
          {renderPeriodNav()}
        </div>
        <div className="card-body" style={{ padding: '10px 12px 12px' }}>
          {renderContent(205)}
        </div>
      </div>

      <Modal open={expanded} onClose={() => setExpanded(false)} title={title}>
        <div style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
            {subtitle ? <div className="muted" style={{ fontSize: 12 }}>{subtitle}</div> : <span />}
            {renderTotal()}
          </div>
          {renderControls()}
          {renderPeriodNav()}
          {renderContent(310)}
        </div>
      </Modal>
    </>
  );
}
