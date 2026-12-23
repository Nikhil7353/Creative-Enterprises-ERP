import React from 'react';
import type { LucideIcon } from 'lucide-react';

export type StatTone = 'blue' | 'green' | 'orange' | 'red' | 'slate';

const TONE_MAP: Record<StatTone, { bg: string; fg: string; accent: string; accentEnd: string; border: string; tint: string }> = {
  blue: { bg: 'rgba(239, 246, 255, 0.9)', fg: '#1d4ed8', accent: '#2563eb', accentEnd: '#60a5fa', border: 'rgba(147, 197, 253, 0.65)', tint: 'rgba(239, 246, 255, 0.42)' },
  green: { bg: 'rgba(236, 253, 245, 0.9)', fg: '#15803d', accent: '#16a34a', accentEnd: '#4ade80', border: 'rgba(134, 239, 172, 0.65)', tint: 'rgba(236, 253, 245, 0.42)' },
  orange: { bg: 'rgba(255, 244, 232, 0.9)', fg: '#c2410c', accent: '#ea580c', accentEnd: '#fb923c', border: 'rgba(253, 186, 116, 0.7)', tint: 'rgba(255, 244, 232, 0.48)' },
  red: { bg: 'rgba(254, 242, 242, 0.9)', fg: '#b91c1c', accent: '#dc2626', accentEnd: '#f87171', border: 'rgba(252, 165, 165, 0.65)', tint: 'rgba(254, 242, 242, 0.42)' },
  slate: { bg: 'rgba(241, 245, 249, 0.9)', fg: '#334155', accent: '#475569', accentEnd: '#94a3b8', border: 'rgba(203, 213, 225, 0.7)', tint: 'rgba(248, 250, 252, 0.5)' },
};

export function StatCard({
  label,
  value,
  sub,
  icon: Icon,
  tone = 'blue',
  alert = false,
  onClick,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  icon: LucideIcon;
  tone?: StatTone;
  alert?: boolean;
  onClick?: () => void;
}) {
  const palette = TONE_MAP[alert ? 'orange' : tone];
  return (
    <div
      className={`stat-card ${onClick ? 'clickable' : ''}`}
      style={{
        background: alert
          ? 'linear-gradient(155deg, rgba(255, 250, 245, 0.92) 0%, rgba(255, 244, 232, 0.78) 100%)'
          : '#ffffff',
      }}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
    >
      <span
        aria-hidden="true"
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: 3,
          background: `linear-gradient(90deg, ${palette.accent} 0%, ${palette.accentEnd} 100%)`,
          pointerEvents: 'none',
        }}
      />
      <div className="stat-card-top">
        <span className="kpi-label" style={{ color: alert ? '#c2410c' : undefined }}>
          {label}
        </span>
        <span
          className="stat-icon"
          style={{
            backgroundColor: palette.bg,
            color: palette.fg,
            border: `1px solid ${palette.border}`,
            boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.85)',
          }}
        >
          <Icon size={18} />
        </span>
      </div>
      <div className="kpi-value num" style={{ marginTop: 0 }}>
        {value}
      </div>
      {sub && <div style={{ fontSize: 12, color: alert ? '#c2410c' : '#475569' }}>{sub}</div>}
    </div>
  );
}
