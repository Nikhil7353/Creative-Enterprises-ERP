import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Clock3 } from 'lucide-react';

/** "14:30" -> { hour12: 2, minute: 30, period: 'PM' } */
function parseTime(value: string): { hour12: number; minute: number; period: 'AM' | 'PM' } | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(value || '');
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h > 23 || m > 59) return null;
  return { hour12: h % 12 === 0 ? 12 : h % 12, minute: m, period: h >= 12 ? 'PM' : 'AM' };
}

function toValue(hour12: number, minute: number, period: 'AM' | 'PM'): string {
  const h24 = (hour12 % 12) + (period === 'PM' ? 12 : 0);
  return `${String(h24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

export function formatTime12(value: string): string {
  const t = parseTime(value);
  if (!t) return '';
  return `${t.hour12}:${String(t.minute).padStart(2, '0')} ${t.period}`;
}

const HOURS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const MINUTES = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];
/** Common slots for calls and meetings during working hours. */
const QUICK_TIMES = ['09:30', '11:00', '12:30', '14:00', '15:30', '17:00'];

const PANEL_WIDTH = 300;

/**
 * Time field with a dropdown panel: quick slots, hour and minute grids and AM/PM.
 * The value stays in 24-hour "HH:MM" form, the same as <input type="time">.
 */
export function CustomTimePicker({
  value,
  onChange,
  ariaLabel,
  placeholder = 'Select time',
  clearable = true,
  style,
}: {
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  placeholder?: string;
  clearable?: boolean;
  style?: React.CSSProperties;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; placeAbove: boolean } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const parsed = parseTime(value);
  // Until a time is chosen, the panel starts from a sensible working-hours default.
  const current = parsed || { hour12: 11, minute: 0, period: 'AM' as const };
  const isCustomMinute = parsed !== null && !MINUTES.includes(parsed.minute);

  const place = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const panelHeight = panelRef.current?.offsetHeight || 360;
    const spaceBelow = window.innerHeight - rect.bottom;
    const placeAbove = spaceBelow < panelHeight + 12 && rect.top > spaceBelow;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - PANEL_WIDTH - 8));
    const top = placeAbove ? Math.max(8, rect.top - panelHeight - 6) : rect.bottom + 6;
    setPos({ top, left, placeAbove });
  }, []);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!triggerRef.current?.contains(target) && !panelRef.current?.contains(target)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, place]);

  // Move focus into the panel so keyboard users land on the selected hour.
  useEffect(() => {
    if (!open) return;
    const id = window.requestAnimationFrame(() => {
      panelRef.current?.querySelector<HTMLButtonElement>('.time-picker-cell.selected, .time-picker-cell')?.focus();
    });
    return () => window.cancelAnimationFrame(id);
  }, [open]);

  function update(next: Partial<typeof current>) {
    const merged = { ...current, ...next };
    onChange(toValue(merged.hour12, merged.minute, merged.period));
  }

  function setNow() {
    const now = new Date();
    const rounded = Math.round(now.getMinutes() / 5) * 5;
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), rounded);
    onChange(`${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`);
  }

  /** Arrow keys move between cells of a grid of `cols` columns. */
  function onGridKeyDown(event: React.KeyboardEvent<HTMLDivElement>, cols: number) {
    const keys: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols };
    if (!(event.key in keys)) return;
    const cells = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button'));
    const idx = cells.indexOf(document.activeElement as HTMLButtonElement);
    if (idx < 0) return;
    event.preventDefault();
    cells[Math.max(0, Math.min(cells.length - 1, idx + keys[event.key]))]?.focus();
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`input custom-date-trigger time-picker-trigger${open ? ' open' : ''}`}
        style={style}
        aria-label={`${ariaLabel}${value ? `: ${formatTime12(value)}` : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className={value ? 'num' : 'custom-date-placeholder'}>{value ? formatTime12(value) : placeholder}</span>
        <Clock3 size={15} color="#64748b" aria-hidden="true" style={{ flexShrink: 0 }} />
      </button>

      {open &&
        createPortal(
          <div
            ref={panelRef}
            className={`time-picker-panel${pos?.placeAbove ? ' above' : ''}`}
            role="dialog"
            aria-label={`${ariaLabel} picker`}
            style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999, width: PANEL_WIDTH }}
          >
            <div className="time-picker-head">
              <div className="time-picker-readout num" aria-live="polite">
                {parsed ? (
                  <>
                    {parsed.hour12}:{String(parsed.minute).padStart(2, '0')}
                    <span>{parsed.period}</span>
                  </>
                ) : (
                  <span className="time-picker-empty">No time set</span>
                )}
              </div>
              <div className="time-picker-period" role="group" aria-label="AM or PM">
                {(['AM', 'PM'] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    className={parsed && current.period === p ? 'active' : ''}
                    aria-pressed={Boolean(parsed) && current.period === p}
                    onClick={() => update({ period: p })}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>

            <div className="time-picker-section-label">Quick pick</div>
            <div className="time-picker-quick">
              {QUICK_TIMES.map((t) => (
                <button
                  key={t}
                  type="button"
                  className={`time-picker-chip num${value === t ? ' selected' : ''}`}
                  aria-pressed={value === t}
                  onClick={() => {
                    onChange(t);
                    setOpen(false);
                    triggerRef.current?.focus();
                  }}
                >
                  {formatTime12(t)}
                </button>
              ))}
            </div>

            <div className="time-picker-columns">
              <div>
                <div className="time-picker-section-label">Hour</div>
                <div className="time-picker-grid" role="group" aria-label="Hour" onKeyDown={(e) => onGridKeyDown(e, 4)}>
                  {HOURS.map((h) => (
                    <button
                      key={h}
                      type="button"
                      className={`time-picker-cell num${parsed && parsed.hour12 === h ? ' selected' : ''}`}
                      aria-pressed={Boolean(parsed) && parsed?.hour12 === h}
                      aria-label={`${h} o'clock`}
                      onClick={() => update({ hour12: h })}
                    >
                      {h}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div className="time-picker-section-label">
                  Minute{isCustomMinute && <span className="time-picker-custom-min"> · :{String(parsed?.minute).padStart(2, '0')}</span>}
                </div>
                <div className="time-picker-grid" role="group" aria-label="Minute" onKeyDown={(e) => onGridKeyDown(e, 4)}>
                  {MINUTES.map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`time-picker-cell num${parsed && parsed.minute === m ? ' selected' : ''}`}
                      aria-pressed={Boolean(parsed) && parsed?.minute === m}
                      aria-label={`${m} minutes`}
                      onClick={() => update({ minute: m })}
                    >
                      :{String(m).padStart(2, '0')}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="time-picker-footer">
              {clearable && (
                <button type="button" className="time-picker-link" onClick={() => onChange('')} disabled={!value}>
                  Clear
                </button>
              )}
              <button type="button" className="time-picker-link" onClick={setNow}>
                Now
              </button>
              <button
                type="button"
                className="time-picker-done"
                onClick={() => {
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
              >
                Done
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
