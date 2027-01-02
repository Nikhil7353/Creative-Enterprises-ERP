/** How far a won order has come, from confirmed to delivered. */
import { useState } from 'react';
import { CheckCircle2, ChevronRight } from 'lucide-react';
import { api } from '../../api/client';
import { SelectDropdown } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import type { LeadItem } from '../../types/erp';
import { formatDate } from './leadUi';

/** The thin bar on the board, the list and the phone cards. */
export function WorkProgressLine({ lead }: { lead: LeadItem }) {
  const p = lead.work_progress;
  if (!p) return null;
  return (
    <div className={`work-line${p.done ? ' done' : ''}`} title={`${p.step}, step ${p.index + 1} of ${p.steps.length}`}>
      <span className="work-bar" role="img" aria-label={`Order progress ${p.percent}%`}><span style={{ width: `${p.percent}%` }} /></span>
      <span>{p.step} · {p.percent}%</span>
    </div>
  );
}

/** The full steps in the lead card, with the button that moves the order on. */
export function WorkProgressCard({ lead, onUpdated }: { lead: LeadItem; onUpdated: () => void }) {
  const { showSuccess, showError } = useToast();
  const [saving, setSaving] = useState(false);
  const p = lead.work_progress;
  if (!p) return null;
  const next = p.steps[p.index + 1];

  async function move(step: string) {
    if (step === p!.step) return;
    setSaving(true);
    try {
      await api.post(`/sales/crm/leads/${lead.id}/work_step/`, { step });
      showSuccess(`${lead.lead_code}: ${step}.`);
      onUpdated();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to update the progress. Try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={`card work-card${p.done ? ' done' : ''}`}>
      <div className="work-card-head">
        <strong>Order progress</strong>
        <span className="num">{p.percent}%</span>
      </div>
      <div className="work-bar" role="progressbar" aria-valuenow={p.percent} aria-valuemin={0} aria-valuemax={100} aria-label="Order progress"><span style={{ width: `${p.percent}%` }} /></div>
      <ol className="work-steps">
        {p.steps.map((step, i) => (
          <li key={step} className={i < p.index || p.done ? 'past' : i === p.index ? 'now' : ''} aria-current={i === p.index ? 'step' : undefined}>
            {i < p.index || p.done ? <CheckCircle2 size={15} aria-hidden="true" /> : <span className="work-dot" aria-hidden="true" />}
            <span>{step}</span>
          </li>
        ))}
      </ol>
      <div className="work-card-foot">
        <span className="muted">{p.changed_at ? `Since ${formatDate(p.changed_at.slice(0, 10))}` : 'Not started yet'}</span>
        <SelectDropdown ariaLabel="Set the order step" value={p.step} highlightWhenSet={false} disabled={saving}
          options={p.steps.map((step) => ({ value: step, label: step }))} onChange={(step) => void move(step)} />
        {next && (
          <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={() => void move(next)}>
            {saving ? 'Saving…' : <>Move to {next} <ChevronRight size={14} /></>}
          </button>
        )}
      </div>
    </div>
  );
}
