import React from 'react';

const AVATAR_PALETTE = [
  { bg: '#dbeafe', fg: '#1e40af' },
  { bg: '#dcfce7', fg: '#166534' },
  { bg: '#ffedd5', fg: '#9a3412' },
  { bg: '#ede9fe', fg: '#5b21b6' },
  { bg: '#e0f2fe', fg: '#075985' },
  { bg: '#fce7f3', fg: '#9d174d' },
];

export function EntityAvatar({ name, size = 34 }: { name: string; size?: number }) {
  const clean = (name || '?').trim();
  const parts = clean.split(/\s+/);
  const initials =
    parts.length >= 2
      ? `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase()
      : clean.slice(0, 2).toUpperCase();
  let hash = 0;
  for (let i = 0; i < clean.length; i += 1) {
    hash = clean.charCodeAt(i) + ((hash << 5) - hash);
  }
  const color = AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
  return (
    <span
      className="entity-avatar"
      style={{
        width: size,
        height: size,
        fontSize: Math.max(10, Math.round(size * 0.36)),
        backgroundColor: color.bg,
        color: color.fg,
        border: '1px solid rgba(255, 255, 255, 0.85)',
        boxShadow: '0 1px 3px rgba(15, 23, 42, 0.08)',
      }}
    >
      {initials}
    </span>
  );
}

export function ViewToggle<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: Array<{ value: T; label: string; icon?: React.ReactNode }>;
  onChange: (val: T) => void;
}) {
  return (
    <div className="view-toggle" role="group">
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          className={`view-toggle-btn ${value === opt.value ? 'active' : ''}`}
          onClick={() => onChange(opt.value)}
        >
          {opt.icon}
          <span>{opt.label}</span>
        </button>
      ))}
    </div>
  );
}

export function ProgressMeter({
  value,
  max,
  color = '#1d4ed8',
  height = 8,
}: {
  value: number;
  max: number;
  color?: string;
  height?: number;
}) {
  const pct = max > 0 ? Math.min(100, Math.max(0, Math.round((value / max) * 100))) : 0;
  return (
    <div style={{ height, backgroundColor: '#f1f5f9', borderRadius: 999, overflow: 'hidden', width: '100%' }}>
      <div
        style={{
          width: `${value > 0 ? Math.max(4, pct) : 0}%`,
          height: '100%',
          backgroundColor: color,
          borderRadius: 999,
          transition: 'width 0.25s ease',
        }}
      />
    </div>
  );
}
