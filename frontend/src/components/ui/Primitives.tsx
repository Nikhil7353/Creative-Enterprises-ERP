import React, { useEffect } from 'react';
import { AlertTriangle, CheckCircle2, Info, Loader2, X, type LucideIcon } from 'lucide-react';

export function StatusBadge({ status }: { status: string }) {
  const s = (status || '').toLowerCase();
  let cls = 'badge badge-slate';
  if (
    s.includes('approved') ||
    s.includes('accepted') ||
    s.includes('completed') ||
    s === 'won' ||
    s === 'done' ||
    s === 'verified' ||
    s === 'collected' ||
    s === 'paid' ||
    (s.includes('received') && !s.includes('partially')) ||
    s.includes('delivered') ||
    s.includes('closed') ||
    s.includes('on track')
  ) {
    cls = 'badge badge-green';
  } else if (
    s === 'lost' ||
    s === 'urgent' ||
    s === 'critical' ||
    s.includes('blocked') ||
    s.includes('overdue') ||
    s.includes('hold') ||
    s.includes('shortage') ||
    s.includes('rejected') ||
    s.includes('at risk') ||
    s.includes('due today') ||
    s.includes('alert')
  ) {
    cls = 'badge badge-red';
  } else if (
    s === 'high' ||
    s === 'negotiation' ||
    s === 'proposal sent' ||
    s === 'domestic' ||
    s.includes('review') ||
    s.includes('pending') ||
    s.includes('due soon') ||
    s.includes('partially') ||
    s.includes('rework') ||
    s.includes('rescheduled') ||
    s.includes('draft') ||
    s.includes('submitted')
  ) {
    cls = 'badge badge-orange';
  } else if (
    s === 'industrial' ||
    s === 'to do' ||
    s === 'in review' ||
    s === 'qualified' ||
    s === 'contacted' ||
    s === 'active' ||
    s.includes('progress') ||
    s.includes('released') ||
    s.includes('confirmed') ||
    s.includes('issued') ||
    s.includes('dispatched') ||
    s.includes('ready') ||
    s.includes('new')
  ) {
    cls = 'badge badge-blue';
  }
  return <span className={cls}>{status}</span>;
}

export function TimingBadge({
  timingState,
  deltaDays,
  isBlocked,
  atRisk,
}: {
  timingState: string;
  deltaDays?: number | null;
  isBlocked?: boolean;
  atRisk?: boolean;
}) {
  let dueText = '';
  if (deltaDays !== null && deltaDays !== undefined && timingState !== 'Completed' && timingState !== 'Cancelled') {
    if (deltaDays < 0) {
      const d = Math.abs(deltaDays);
      dueText = `Overdue by ${d} ${d === 1 ? 'day' : 'days'}`;
    } else if (deltaDays === 0) {
      dueText = 'Due today';
    } else if (deltaDays === 1) {
      dueText = 'Due in 1 day';
    } else {
      dueText = `Due in ${deltaDays} days`;
    }
  }

  const badges: string[] = [];
  if (isBlocked) badges.push('Blocked');
  if (timingState === 'Overdue') {
    badges.push('Overdue');
  } else if (timingState === 'Due Today') {
    badges.push('Due Today');
  } else if (atRisk) {
    badges.push('At Risk');
  } else if (!isBlocked) {
    badges.push(timingState);
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 3, alignItems: 'flex-start' }}>
      <span style={{ display: 'inline-flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
        {badges.map((b) => (
          <StatusBadge key={b} status={b} />
        ))}
      </span>
      {dueText && <span style={{ fontSize: 12, color: '#475569', fontWeight: 500 }}>{dueText}</span>}
    </div>
  );
}

export function LoadingState({ label = 'Loading records...' }: { label?: string }) {
  return (
    <div className="card" style={{ padding: 24, display: 'grid', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: '#475569', fontSize: 13, fontWeight: 600 }}>
        <Loader2 size={16} className="spin" color="#1d4ed8" />
        <span>{label}</span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
        <div className="skeleton-box" style={{ height: 74 }} />
        <div className="skeleton-box" style={{ height: 74 }} />
        <div className="skeleton-box" style={{ height: 74 }} />
        <div className="skeleton-box" style={{ height: 74 }} />
      </div>
      <div className="skeleton-box" style={{ height: 18, width: '62%' }} />
      <div className="skeleton-box" style={{ height: 18, width: '88%' }} />
      <div className="skeleton-box" style={{ height: 18, width: '74%' }} />
    </div>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="exception-box" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <AlertTriangle size={18} />
        <span>{message}</span>
      </div>
      {onRetry && (
        <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div
      style={{
        padding: '32px 20px',
        textAlign: 'center',
        border: '1px dashed rgba(148, 163, 184, 0.55)',
        borderRadius: 12,
        backgroundColor: 'rgba(255, 255, 255, 0.65)',
        backdropFilter: 'blur(8px)',
      }}
    >
      <Info size={22} color="#64748b" />
      <div style={{ fontWeight: 600, marginTop: 8, color: '#0f172a' }}>{title}</div>
      <div style={{ fontSize: 13, color: '#475569', marginTop: 4, maxWidth: 460, marginInline: 'auto' }}>
        {description}
      </div>
      {action && <div style={{ marginTop: 14 }}>{action}</div>}
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
  icon: Icon,
  eyebrow,
  meta,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  icon?: LucideIcon;
  eyebrow?: React.ReactNode;
  meta?: React.ReactNode;
}) {
  return (
    <div
      className="page-heading"
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 16,
        flexWrap: 'wrap',
        marginBottom: 16,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, minWidth: 0 }}>
        {Icon && (
          <div
            style={{
              width: 44,
              height: 44,
              borderRadius: 12,
              background: 'linear-gradient(135deg, rgba(37, 99, 235, 0.14) 0%, rgba(59, 130, 246, 0.06) 100%)',
              border: '1px solid rgba(147, 197, 253, 0.65)',
              boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.85), 0 4px 12px rgba(29, 78, 216, 0.08)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#1d4ed8',
              flexShrink: 0,
            }}
          >
            <Icon size={20} />
          </div>
        )}
        <div style={{ minWidth: 0 }}>
          {eyebrow && <div style={{ marginBottom: 4 }}>{eyebrow}</div>}
          <h1
            style={{
              margin: 0,
              fontSize: 20,
              fontWeight: 800,
              letterSpacing: '-0.02em',
              color: '#fff',
            }}
          >
            {title}
          </h1>
          {subtitle && (
            <div style={{ marginTop: 3, fontSize: 13, color: '#eaf7ff', fontWeight: 500 }}>{subtitle}</div>
          )}
          {meta && <div style={{ marginTop: 6 }}>{meta}</div>}
        </div>
      </div>
      {actions && <div className="row-actions">{actions}</div>}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel">
        <div className="card-header" style={{ backgroundColor: 'rgba(248, 250, 252, 0.72)' }}>
          <h2 className="card-title">{title}</h2>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} aria-label="Close modal">
            <X size={16} />
          </button>
        </div>
        <div className="card-body">{children}</div>
      </div>
    </div>
  );
}

export function SuccessNotice({ message }: { message: string }) {
  return (
    <div
      style={{
        backgroundColor: '#ecfdf5',
        border: '1px solid #86efac',
        color: '#15803d',
        padding: '10px 14px',
        borderRadius: 6,
        fontSize: 13,
        fontWeight: 600,
        display: 'flex',
        alignItems: 'center',
        gap: 8,
      }}
    >
      <CheckCircle2 size={16} />
      <span>{message}</span>
    </div>
  );
}

export function formatINR(value: string | number | null | undefined): string {
  const num = Number(value ?? 0);
  if (Number.isNaN(num)) return '₹0.00';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function formatQty(value: string | number | null | undefined, unit = ''): string {
  const num = Number(value ?? 0);
  if (Number.isNaN(num)) return `0 ${unit}`.trim();
  const str = Number.isInteger(num) ? num.toString() : num.toFixed(3).replace(/\.?0+$/, '');
  return unit ? `${str} ${unit}` : str;
}
