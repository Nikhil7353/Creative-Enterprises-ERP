import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, type LucideIcon } from 'lucide-react';

/** ₹16.1 L / ₹2.35 Cr for summaries; amounts under a lakh stay exact (₹62,500). */
export function formatINRShort(value: string | number | null | undefined): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return '₹0';
  const sign = n < 0 ? '−' : '';
  const a = Math.abs(n);
  const trim = (x: number, d: number) => (Math.round(x * 10 ** d + 1e-6) / 10 ** d).toFixed(d).replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1');
  if (a >= 1e7) return `${sign}₹${trim(a / 1e7, 2)} Cr`;
  if (a >= 1e5) return `${sign}₹${trim(a / 1e5, 2)} L`;
  return `${sign}₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(a)}`;
}

export function exactINR(value: string | number | null | undefined): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 }).format(Number(value ?? 0));
}

/** Money shown short, exact on hover. */
export function Money({ value, className = '' }: { value: string | number | null | undefined; className?: string }) {
  return (
    <span className={`num ${className}`} title={exactINR(value)}>
      {formatINRShort(value)}
    </span>
  );
}

/** Slim page header that sits on the shell gradient instead of a separate banner box. */
export function AdminHead({
  title,
  subtitle,
  actions,
  meta,
}: {
  title: string;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  meta?: React.ReactNode;
}) {
  return (
    <header className="ad-head">
      <div className="ad-head-text">
        <h1>
          {title}
          {meta && <span className="ad-head-meta">{meta}</span>}
        </h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {actions && <div className="ad-head-actions">{actions}</div>}
    </header>
  );
}

export type MetricTone = 'default' | 'good' | 'warn' | 'bad';

export interface MetricItem {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  tone?: MetricTone;
  onClick?: () => void;
  active?: boolean;
}

/** One card, metrics side by side. 4 across on desktop, 2×2 on narrow screens: never 3 + 1. */
export function MetricStrip({ items, label }: { items: MetricItem[]; label?: string }) {
  return (
    <section className={`card ad-metrics cols-${items.length}`} aria-label={label}>
      {items.map((m) => {
        const body = (
          <>
            <span className="ad-metric-label">
              {m.tone && m.tone !== 'default' && <span className={`ad-dot ${m.tone}`} aria-hidden="true" />}
              {m.label}
            </span>
            <span className={`ad-metric-value num ${m.tone === 'bad' ? 'bad' : m.tone === 'warn' ? 'warn' : ''}`}>{m.value}</span>
            {m.sub && <span className="ad-metric-sub">{m.sub}</span>}
          </>
        );
        return m.onClick ? (
          <button key={m.label} type="button" className={`ad-metric clickable ${m.active ? 'active' : ''}`} onClick={m.onClick} aria-pressed={m.active}>
            {body}
          </button>
        ) : (
          <div key={m.label} className="ad-metric">{body}</div>
        );
      })}
    </section>
  );
}

/** Standard white panel with a one-line header. */
export function Panel({
  title,
  icon: Icon,
  count,
  link,
  action,
  children,
  className = '',
  flush = false,
}: {
  title: React.ReactNode;
  icon?: LucideIcon;
  count?: number;
  link?: { to: string; label: string };
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  flush?: boolean;
}) {
  return (
    <section className={`card ad-panel ${className}`}>
      <header className="ad-panel-head">
        <h2>
          {Icon && <Icon size={15} aria-hidden="true" />}
          {title}
          {count != null && count > 0 && <span className="ad-count">{count}</span>}
        </h2>
        {action}
        {link && (
          <Link to={link.to} className="ad-panel-link">
            {link.label} <ArrowRight size={13} />
          </Link>
        )}
      </header>
      <div className={flush ? '' : 'ad-panel-body'}>{children}</div>
    </section>
  );
}

/** Segmented tabs with counts, used for every list filter in Admin. */
export function SegTabs<T extends string>({
  value,
  onChange,
  tabs,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  tabs: Array<{ key: T; label: string; count?: number; tone?: 'late' | '' }>;
  label: string;
}) {
  return (
    <div className="ad-seg" role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.key} type="button" role="tab" aria-selected={value === t.key} className={value === t.key ? 'active' : ''} onClick={() => onChange(t.key)}>
          {t.label}
          {t.count != null && t.count > 0 && <span className={`ad-seg-count ${t.tone || ''}`}>{t.count}</span>}
        </button>
      ))}
    </div>
  );
}
