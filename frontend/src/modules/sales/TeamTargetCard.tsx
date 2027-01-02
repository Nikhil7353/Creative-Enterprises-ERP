/** Salespeople against the month's target: one line each, adding up day by day. Shown when there are two or more. */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, ChevronLeft, ChevronRight } from 'lucide-react';
import { ApiError, api } from '../../api/client';
import { Modal, formatINRShort } from '../../components/ui';
import { useToast } from '../../context/ToastContext';

interface Person {
  user_id: number;
  name: string;
  amount_inr: string;
  count: number;
  percent: number | null;
  points: { day: number; amount: number; count: number }[];
}
interface TeamTarget {
  month_label: string;
  short_label: string;
  days: number;
  is_current: boolean;
  target_inr: string | null;
  can_set: boolean;
  people: Person[];
}

// Checked for colour-blind readers in this order; a person keeps their colour from month to month.
const COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
const HEIGHT = 250;
const rupees = (n: number | string) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
const leadsText = (n: number) => `${n} lead${n === 1 ? '' : 's'}`;

/** Round steps for the left scale: 1, 2 or 5 × a power of ten. */
function scale(max: number) {
  max = max || 100000; // nothing won and no target yet: still show a sensible scale
  const rough = max / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].find((m) => m * power >= rough)! * power;
  const top = Math.ceil(max / step) * step;
  return { top, ticks: Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step) };
}

export function TeamTargetCard() {
  const { showSuccess } = useToast();
  const [data, setData] = useState<TeamTarget | null>(null);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState('');
  const [amountError, setAmountError] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    api.get<TeamTarget>(`/sales/crm/team-target/?offset=${offset}`)
      .then((next) => { setData(next); setFailed(false); })
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  }, [offset]);

  useEffect(() => {
    load();
    window.addEventListener('ce-erp-refresh', load);
    return () => window.removeEventListener('ce-erp-refresh', load);
  }, [load]);

  async function saveTarget(e: React.FormEvent) {
    e.preventDefault();
    if (!(Number(amount) >= 1)) { setAmountError('Enter the target in rupees, e.g. 700000.'); return; }
    setSaving(true);
    try {
      setData(await api.post<TeamTarget>('/sales/crm/team-target/', { amount_inr: amount }));
      setEditing(false);
      showSuccess(`Target set to ${rupees(amount)} for each salesperson.`);
    } catch (err) {
      setAmountError(err instanceof ApiError ? err.message : 'Could not save the target. Try again.');
    } finally {
      setSaving(false);
    }
  }

  if (!data || data.people.length < 2) {
    return failed && !data ? (
      <div className="card team-target"><p className="muted">The sales target graph could not be loaded. <button type="button" className="lead-link-btn" onClick={load}>Try again</button></p></div>
    ) : null;
  }
  const target = data.target_inr ? Number(data.target_inr) : 0;

  return (
    <section className="card team-target" aria-labelledby="team-target-h" aria-busy={loading}>
      <div className="team-target-head">
        <div>
          <h2 id="team-target-h">Sales target: {data.month_label}</h2>
          <span className="muted">{target ? `${rupees(target)} for each salesperson, counted from won leads` : 'No target set yet. Counted from won leads.'}</span>
        </div>
        <div className="row-actions" style={{ gap: 8 }}>
          <button type="button" className="btn btn-secondary btn-sm" aria-label="Previous month" onClick={() => setOffset((n) => n + 1)}><ChevronLeft size={16} /></button>
          <button type="button" className="btn btn-secondary btn-sm" aria-label="Next month" disabled={offset === 0} onClick={() => setOffset((n) => Math.max(0, n - 1))}><ChevronRight size={16} /></button>
          {data.can_set && data.is_current && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => { setAmount(target ? String(target) : ''); setAmountError(''); setEditing(true); }}>
              {target ? 'Change target' : 'Set target'}
            </button>
          )}
        </div>
      </div>

      <ul className="team-target-people">
        {data.people.map((p, i) => {
          const left = target - Number(p.amount_inr);
          return (
            <li key={p.user_id}>
              <span className="team-target-key" style={{ background: COLORS[i % COLORS.length] }} aria-hidden="true" />
              <span className="team-target-name">{p.name}</span>
              <strong className="num">{rupees(p.amount_inr)}</strong>
              <span className="muted">{leadsText(p.count)} won</span>
              {target > 0 && (left <= 0
                ? <span className="team-target-done"><CheckCircle2 size={14} aria-hidden="true" /> Target reached ({p.percent}%)</span>
                : <span className="muted">{p.percent}% · {rupees(left)} to go</span>)}
            </li>
          );
        })}
      </ul>

      <div style={{ opacity: loading ? 0.55 : 1 }}><TargetChart data={data} target={target} /></div>

      {/* Drawn on the page, not in the card: a card keeps anything inside its own edges. */}
      {createPortal(<Modal open={editing} onClose={() => { if (!saving) setEditing(false); }} title="Sales target">
        <form onSubmit={saveTarget} noValidate style={{ display: 'grid', gap: 14 }}>
          <div className="field">
            <label htmlFor="team-target-amount">Target for each salesperson, per month (₹)</label>
            <input id="team-target-amount" className="input num" inputMode="numeric" autoFocus maxLength={12} placeholder="e.g. 700000" value={amount}
              onChange={(e) => { setAmount(e.target.value.replace(/\D/g, '')); setAmountError(''); }} />
            {amountError ? <span className="field-error" role="alert">{amountError}</span>
              : <small className="lead-contact-hint">{amount ? <strong>{rupees(amount)}</strong> : 'Same target for everyone.'} It applies from {data.month_label} until you change it. Earlier months keep their own target.</small>}
          </div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setEditing(false)} disabled={saving}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save target'}</button>
          </div>
        </form>
      </Modal>, document.body)}
    </section>
  );
}

function TargetChart({ data, target }: { data: TeamTarget; target: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [day, setDay] = useState<number | null>(null);

  useEffect(() => {
    if (!box.current) return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => setDay(null), [data]);

  const { people, days } = data;
  const lastDay = people[0].points.length;
  const { top, ticks } = scale(Math.max(target, ...people.map((p) => Number(p.amount_inr))));
  const named = width >= 560 && people.length <= 4;
  const area = { left: 52, right: named ? 96 : 14, top: 22, bottom: 26 };
  const innerW = Math.max(width - area.left - area.right, 1);
  const innerH = HEIGHT - area.top - area.bottom;
  const x = (d: number) => area.left + ((d - 1) / (days - 1)) * innerW;
  const y = (v: number) => area.top + innerH - (v / top) * innerH;
  const dayLabels = [1, 5, 10, 15, 20, 25, days];

  // Names beside the line ends, pushed apart when two people are close.
  const ends = people.map((p, i) => ({ i, name: p.name.split(' ')[0], at: y(Number(p.amount_inr)) })).sort((a, b) => a.at - b.at);
  ends.forEach((end, n) => { if (n) end.at = Math.max(end.at, ends[n - 1].at + 15); });
  const spill = ends.length ? ends[ends.length - 1].at - (area.top + innerH) : 0;
  if (spill > 0) ends.forEach((end, n) => { end.at = Math.min(end.at, area.top + innerH - (ends.length - 1 - n) * 15); });

  const pick = (clientX: number) => {
    const rect = box.current!.getBoundingClientRect();
    const d = Math.round(((clientX - rect.left - area.left) / innerW) * (days - 1)) + 1;
    setDay(Math.min(lastDay, Math.max(1, d)));
  };
  const onKey = (e: React.KeyboardEvent) => {
    const move = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!move) return;
    e.preventDefault();
    setDay((d) => Math.min(lastDay, Math.max(1, d === null ? lastDay : d + move)));
  };
  const summary = `${data.month_label}. ${people.map((p) => `${p.name} ${rupees(p.amount_inr)} from ${leadsText(p.count)}`).join(', ')}.${target ? ` Target ${rupees(target)}.` : ''} Use the left and right arrow keys to read each day.`;

  return (
    <div ref={box} className="team-target-chart" tabIndex={0} role="group" aria-label={summary} onKeyDown={onKey} onBlur={() => setDay(null)}
      onPointerMove={(e) => pick(e.clientX)} onPointerDown={(e) => pick(e.clientX)} onPointerLeave={() => setDay(null)}>
      {width > 0 && (
        <svg width={width} height={HEIGHT} aria-hidden="true">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={area.left} x2={area.left + innerW} y1={y(t)} y2={y(t)} stroke={t ? '#e8edf2' : '#b6c2ce'} />
              <text x={area.left - 8} y={y(t) + 4} textAnchor="end">{t ? formatINRShort(t) : '₹0'}</text>
            </g>
          ))}
          {dayLabels.map((d) => <text key={d} x={x(d)} y={HEIGHT - 6} textAnchor="middle">{d === 1 ? `1 ${data.short_label}` : d}</text>)}
          {day !== null && <line x1={x(day)} x2={x(day)} y1={area.top} y2={area.top + innerH} stroke="#94a3b8" />}
          {target > 0 && (
            <g>
              <line x1={area.left} x2={area.left + innerW} y1={y(target)} y2={y(target)} stroke="#334155" strokeWidth={1.5} strokeDasharray="6 5" />
              <text x={area.left + 4} y={y(target) - 6} className="team-target-label">Target {formatINRShort(target)}</text>
            </g>
          )}
          {people.map((p, i) => (
            <polyline key={p.user_id} fill="none" stroke={COLORS[i % COLORS.length]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round"
              points={p.points.map((pt) => `${x(pt.day)},${y(pt.amount)}`).join(' ')} />
          ))}
          {people.map((p, i) => {
            const pt = p.points[(day ?? lastDay) - 1];
            return <circle key={p.user_id} cx={x(pt.day)} cy={y(pt.amount)} r={5} fill={COLORS[i % COLORS.length]} stroke="#fff" strokeWidth={2} />;
          })}
          {named && ends.map((end) => <text key={end.i} x={x(lastDay) + 10} y={end.at + 4} className="team-target-label">{end.name}</text>)}
        </svg>
      )}
      {day !== null && (
        <div className="team-target-tip" role="status" style={x(day) > width / 2 ? { right: width - x(day) + 12 } : { left: x(day) + 12 }}>
          <span className="muted">Up to {day} {data.short_label}</span>
          {people.map((p, i) => (
            <div key={p.user_id}>
              <span className="team-target-key" style={{ background: COLORS[i % COLORS.length] }} />
              <strong className="num">{rupees(p.points[day - 1].amount)}</strong>
              <span className="muted">{p.name.split(' ')[0]} · {leadsText(p.points[day - 1].count)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
