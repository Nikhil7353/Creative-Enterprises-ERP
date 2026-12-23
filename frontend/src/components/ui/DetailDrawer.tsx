import React, { useEffect } from 'react';
import { X } from 'lucide-react';

export function DetailDrawer({
  open,
  onClose,
  title,
  subtitle,
  badge,
  footer,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  badge?: React.ReactNode;
  footer?: React.ReactNode;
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
      className="drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="drawer-panel">
        <div
          className="card-header"
          style={{
            padding: '16px 20px',
            backgroundColor: 'rgba(248, 250, 252, 0.78)',
            backdropFilter: 'blur(10px)',
          }}
        >
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h2 className="card-title" style={{ fontSize: 16 }}>
                {title}
              </h2>
              {badge}
            </div>
            {subtitle && <div style={{ fontSize: 12, color: '#64748b', marginTop: 3 }}>{subtitle}</div>}
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} aria-label="Close drawer">
            <X size={16} />
          </button>
        </div>

        <div className="drawer-body">{children}</div>

        {footer && (
          <div
            style={{
              padding: '12px 20px',
              borderTop: '1px solid rgba(203, 213, 225, 0.65)',
              backgroundColor: 'rgba(248, 250, 252, 0.82)',
              backdropFilter: 'blur(10px)',
              display: 'flex',
              justifyContent: 'flex-end',
              gap: 8,
              flexWrap: 'wrap',
            }}
          >
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
