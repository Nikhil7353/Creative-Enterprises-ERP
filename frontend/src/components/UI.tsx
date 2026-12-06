import React from 'react';
import { AlertTriangle, CheckCircle2, Info, Loader2, X } from 'lucide-react';

export function StatusBadge({ status }: { status: string }) {
  const s = (status || '').toLowerCase();
  let cls = 'badge badge-slate';
  if (
    s.includes('approved') ||
    s.includes('accepted') ||
    s.includes('completed') ||
    s.includes('paid') && !s.includes('partially') ||
    s.includes('received') && !s.includes('partially') ||
    s.includes('delivered') ||
    s.includes('closed') ||
    s.includes('on track')
  ) {
    cls = 'badge badge-green';
  } else if (
    s.includes('blocked') ||
    s.includes('overdue') ||
    s.includes('hold') ||
    s.includes('shortage') ||
    s.includes('rejected') ||
    s.includes('at risk') ||
    s.includes('due today') ||
    s.includes('alert')
  ) {
    cls = 'badge badge-orange';
  } else if (
    s.includes('review') ||
    s.includes('pending') ||
    s.includes('due soon') ||
    s.includes('partially') ||
    s.includes('rework') ||
    s.includes('draft') ||
    s.includes('submitted')
  ) {
    cls = 'badge badge-orange';
  } else if (
    s.includes('active') ||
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
    <div
      className="card"
      style={{ padding: 36, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, color: '#475569' }}
    >
      <Loader2 size={18} className="spin" />
      <span>{label}</span>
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
        border: '1px dashed #cbd5e1',
        borderRadius: 8,
        backgroundColor: '#fafcff',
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
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        gap: 16,
        flexWrap: 'wrap',
        marginBottom: 18,
      }}
    >
      <div>
        <h1 style={{ margin: 0, fontSize: 21, fontWeight: 700, color: '#0f172a' }}>{title}</h1>
        {subtitle && <div style={{ marginTop: 3, fontSize: 13, color: '#475569' }}>{subtitle}</div>}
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
  if (!open) return null;
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={title}>
      <div className="modal-panel">
        <div className="card-header">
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
