import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, ChevronLeft, ChevronRight, Pencil } from 'lucide-react';

function toIsoDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatDate(value: string) {
  if (!value) return '';
  const [year, month, day] = value.split('-');
  return `${day}-${month}-${year}`;
}

export function CustomDatePicker({
  value,
  onChange,
  ariaLabel,
  placeholder = 'dd-mm-yyyy',
  min,
  max,
  compact = false,
  style,
}: {
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  placeholder?: string;
  min?: string;
  max?: string;
  compact?: boolean;
  style?: React.CSSProperties;
}) {
  const [open, setOpen] = useState(false);
  const [pendingDate, setPendingDate] = useState('');
  const [manualEntry, setManualEntry] = useState(false);
  const [choosingYear, setChoosingYear] = useState(false);
  const [entryValue, setEntryValue] = useState('');
  const [month, setMonth] = useState(() => {
    if (!value) return new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const [year, monthNumber] = value.split('-').map(Number);
    return new Date(year, monthNumber - 1, 1);
  });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const calendarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!triggerRef.current?.contains(target) && !calendarRef.current?.contains(target)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const firstWeekday = new Date(month.getFullYear(), month.getMonth(), 1).getDay();
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const today = toIsoDate(new Date());
  const chosenDate = pendingDate ? new Date(`${pendingDate}T12:00:00`) : new Date();
  const longDate = new Intl.DateTimeFormat('en', { weekday: 'short', month: 'short', day: 'numeric' }).format(chosenDate);
  const maxYear = new Date().getFullYear() + 10;
  const years = Array.from({ length: maxYear - 1945 + 1 }, (_, index) => maxYear - index);
  const monthLabel = new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' }).format(month);
  const cells = Array.from({ length: 42 }, (_, index) => {
    const day = index - firstWeekday + 1;
    const date = new Date(month.getFullYear(), month.getMonth(), day);
    return { date, day, inMonth: day > 0 && day <= daysInMonth };
  });

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`input custom-date-trigger${compact ? ' compact' : ''}`}
        style={style}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setPendingDate(value || today);
          setManualEntry(false);
          setChoosingYear(false);
          setEntryValue(value ? formatDate(value) : '');
          if (value) {
            const [y, m] = value.split('-').map(Number);
            if (y && m) setMonth(new Date(y, m - 1, 1));
          } else {
            setMonth(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
          }
          setOpen(true);
        }}
      >
        <span className={value ? '' : 'custom-date-placeholder'}>{value ? formatDate(value) : placeholder}</span>
        <CalendarDays size={15} color="#64748b" aria-hidden="true" style={{ flexShrink: 0 }} />
      </button>
      {open && createPortal(
        <div className="custom-date-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
          <div ref={calendarRef} className="custom-date-dialog" role="dialog" aria-modal="true" aria-label={`${ariaLabel} picker`}>
            <section className="custom-date-summary">
              <span>Select date</span>
              <strong>{pendingDate ? longDate : 'No date selected'}</strong>
              <span style={{ fontSize: 12, opacity: 0.78, marginTop: 4 }}>
                {pendingDate ? pendingDate.slice(0, 4) : ''}
              </span>
              <button
                type="button"
                aria-label={manualEntry ? 'Show calendar' : 'Enter date manually'}
                onClick={() => {
                  setManualEntry((current) => !current);
                  setEntryValue(pendingDate ? formatDate(pendingDate) : '');
                }}
              >
                {manualEntry ? <CalendarDays size={18} /> : <Pencil size={18} />}
              </button>
            </section>
            <section className="custom-date-content">
              {manualEntry ? (
                <div className="custom-date-manual">
                  <label htmlFor="custom-date-entry">Enter date (DD-MM-YYYY or YYYY-MM-DD)</label>
                  <input
                    id="custom-date-entry"
                    autoFocus
                    className="input"
                    placeholder="DD-MM-YYYY"
                    value={entryValue}
                    onChange={(event) => {
                      const next = event.target.value;
                      setEntryValue(next);
                      const dmy = next.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
                      const ymd = next.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
                      if (dmy) {
                        const date = new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]));
                        if (date.getFullYear() === Number(dmy[3]) && date.getMonth() === Number(dmy[2]) - 1 && date.getDate() === Number(dmy[1])) {
                          setPendingDate(toIsoDate(date));
                          setMonth(new Date(date.getFullYear(), date.getMonth(), 1));
                        }
                      } else if (ymd) {
                        const date = new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]));
                        if (date.getFullYear() === Number(ymd[1]) && date.getMonth() === Number(ymd[2]) - 1 && date.getDate() === Number(ymd[3])) {
                          setPendingDate(toIsoDate(date));
                          setMonth(new Date(date.getFullYear(), date.getMonth(), 1));
                        }
                      }
                    }}
                  />
                </div>
              ) : (
                <>
                  <div className="custom-calendar-header">
                    <button type="button" className="custom-calendar-month" onClick={() => setChoosingYear((current) => !current)}>
                      {monthLabel} ▾
                    </button>
                    <div>
                      <button type="button" aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>
                        <ChevronLeft size={18} />
                      </button>
                      <button type="button" aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>
                        <ChevronRight size={18} />
                      </button>
                    </div>
                  </div>
                  {!choosingYear && (
                    <>
                      <div className="custom-calendar-grid custom-calendar-weekdays" aria-hidden="true">
                        {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((day) => <span key={day}>{day}</span>)}
                      </div>
                      <div className="custom-calendar-grid">
                        {cells.map(({ date, day, inMonth }, index) => {
                          const isoDate = toIsoDate(date);
                          const outOfBounds = (min && isoDate < min) || (max && isoDate > max);
                          return (
                            <button
                              key={index}
                              type="button"
                              disabled={!inMonth || Boolean(outOfBounds)}
                              aria-pressed={isoDate === pendingDate}
                              className={`custom-calendar-day${inMonth ? '' : ' outside'}${isoDate === pendingDate ? ' selected' : ''}${isoDate === today ? ' today' : ''}`}
                              onClick={() => setPendingDate(isoDate)}
                            >
                              {day}
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}
                  {choosingYear && (
                    <div className="custom-calendar-years">
                      {years.map((year) => (
                        <button
                          type="button"
                          key={year}
                          className={year === month.getFullYear() ? 'selected' : ''}
                          onClick={() => {
                            setMonth(new Date(year, month.getMonth(), 1));
                            setChoosingYear(false);
                          }}
                        >
                          {year}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
              <footer className="custom-date-actions">
                <button type="button" className="custom-date-clear" onClick={() => { onChange(''); setOpen(false); }}>Clear</button>
                <button type="button" className="custom-date-clear" style={{ marginRight: 0 }} onClick={() => { setPendingDate(today); setMonth(new Date(new Date().getFullYear(), new Date().getMonth(), 1)); }}>Today</button>
                <button type="button" className="custom-date-cancel" onClick={() => setOpen(false)}>Cancel</button>
                <button type="button" className="custom-date-ok" onClick={() => { onChange(pendingDate); setOpen(false); }}>OK</button>
              </footer>
            </section>
          </div>
        </div>, document.body,
      )}
    </>
  );
}
