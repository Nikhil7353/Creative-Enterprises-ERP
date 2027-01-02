/** Deal value, advance asked (% or ₹), advance received and remaining, on the Change Stage form and in the lead drawer. */
import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { IndianRupee, Percent, Truck } from 'lucide-react';
import { ApiError, api } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { CustomDatePicker, Modal } from '../../components/ui';
import type { LeadItem, LeadPaymentSummary } from '../../types/erp';
import { formatDate } from './leadUi';
import { PaidToField, UpiAppField } from './PaymentAccount';

export const DEAL_STAGES = ['Negotiation', 'Won'];
const QUICK_PERCENTS = [10, 25, 30, 50, 100];
const METHODS = ['NEFT', 'RTGS', 'UPI', 'Cheque', 'Cash'];

const inr = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(n || 0);
const num = (v: string | number | null | undefined) => {
  const n = Number(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const round2 = (n: number) => Math.round(n * 100) / 100;
const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export interface DealState {
  dealValue: string;
  mode: 'percent' | 'amount';
  percent: string;
  asked: string;
  recvAmount: string;
  recvMethod: string;
  recvRef: string;
  recvApp: string;
  recvTo: string;
  recvDate: string;
  deliveryDate: string;
}

export function initialDeal(lead: LeadItem): DealState {
  const s = lead.payment_summary;
  const deal = num(s?.deal_value_inr ?? lead.deal_value_inr);
  const asked = num(lead.advance_asked_inr);
  // ₹6,490 of ₹15,500 is 41.87…%: opening it as a rounded % would quietly change the amount on the next save.
  const exactPercent = !asked || round2((deal * num(lead.advance_percent)) / 100) === asked;
  return {
    dealValue: String(s?.deal_value_inr ?? lead.deal_value_inr ?? lead.estimated_value_inr ?? ''),
    mode: exactPercent ? 'percent' : 'amount',
    percent: lead.advance_percent ? String(Number(lead.advance_percent)) : '',
    asked: lead.advance_asked_inr ? String(Number(lead.advance_asked_inr)) : '',
    recvAmount: '',
    recvMethod: 'UPI',
    recvRef: '',
    recvApp: '',
    recvTo: '',
    recvDate: todayLocal(),
    deliveryDate: lead.estimated_delivery_date || '',
  };
}

/** Client-side checks that mirror the server; returns field → message. */
export function dealProblems(d: DealState, lead: LeadItem, withReceived: boolean): Record<string, string> {
  const e: Record<string, string> = {};
  const deal = num(d.dealValue);
  const already = num(lead.payment_summary?.received_inr);
  if (deal <= 0) e.dealValue = 'Enter the final deal value.';
  if (d.mode === 'percent' && d.percent !== '' && !(num(d.percent) > 0 && num(d.percent) <= 100)) e.advance = 'Advance must be between 1% and 100%.';
  if (d.mode === 'amount' && d.asked !== '' && (num(d.asked) <= 0 || num(d.asked) > deal)) e.advance = 'Advance must be more than ₹0 and not more than the deal value.';
  if (withReceived && d.recvAmount !== '') {
    const amt = num(d.recvAmount);
    if (amt <= 0) e.recvAmount = 'Enter the amount received.';
    else if (already + amt > deal + 0.001) e.recvAmount = `More than the ${inr(Math.max(deal - already, 0))} still remaining.`;
    if (!d.recvTo.trim()) e.recvTo = d.recvMethod === 'Cash' ? 'Say who took the cash.' : 'Say whose account received the money.';
    if (d.recvDate && d.recvDate > todayLocal()) e.recvDate = 'The payment date can’t be in the future.';
  }
  if (d.deliveryDate && d.deliveryDate < todayLocal() && d.deliveryDate !== lead.estimated_delivery_date) e.deliveryDate = 'The delivery date can’t be in the past.';
  return e;
}

export function dealPayload(d: DealState, withReceived: boolean, won: boolean) {
  const body: Record<string, unknown> = { deal_value_inr: d.dealValue, advance_mode: d.mode };
  if (d.mode === 'percent' && d.percent !== '') body.advance_percent = d.percent;
  if (d.mode === 'amount' && d.asked !== '') body.advance_asked_inr = d.asked;
  if (won) body.estimated_delivery_date = d.deliveryDate || null;
  if (withReceived && d.recvAmount !== '') {
    body.received = {
      amount_inr: d.recvAmount, method: d.recvMethod, reference_no: d.recvRef.trim(), payment_date: d.recvDate,
      upi_app: d.recvMethod === 'UPI' ? d.recvApp : '', paid_to: d.recvTo.trim(),
    };
  }
  return body;
}

/** Maps server field errors (deal_value_inr, received_amount_inr, …) to this form's fields. */
export function dealServerErrors(err: unknown): Record<string, string> {
  if (!(err instanceof ApiError) || !err.data || typeof err.data !== 'object') return {};
  const map: Record<string, string> = {
    deal_value_inr: 'dealValue', advance_percent: 'advance', advance_asked_inr: 'advance',
    received_amount_inr: 'recvAmount', received_reference_no: 'recvRef', received_payment_date: 'recvDate', received_method: 'recvRef',
    estimated_delivery_date: 'deliveryDate', paid_to: 'recvTo', upi_app: 'recvTo',
  };
  const out: Record<string, string> = {};
  Object.entries(err.data as Record<string, unknown>).forEach(([k, v]) => {
    if (map[k]) out[map[k]] = Array.isArray(v) ? v.join(' ') : String(v);
  });
  return out;
}

export function DealTermsFields({ lead, value, onChange, errors, withReceived, won }: {
  lead: LeadItem;
  value: DealState;
  onChange: (next: DealState) => void;
  errors: Record<string, string>;
  withReceived: boolean;
  won: boolean;
}) {
  const d = value;
  const deal = num(d.dealValue);
  const already = num(lead.payment_summary?.received_inr);
  const askedNow = d.mode === 'percent' ? round2((deal * num(d.percent)) / 100) : num(d.asked);
  const percentNow = d.mode === 'percent' ? num(d.percent) : deal ? round2((num(d.asked) / deal) * 100) : 0;
  const recv = withReceived ? num(d.recvAmount) : 0;
  const remaining = Math.max(deal - already - recv, 0);
  const advanceDue = Math.max(askedNow - already - recv, 0);
  const set = (patch: Partial<DealState>) => onChange({ ...d, ...patch });

  return (
    <fieldset className="deal-fields">
      <legend>Deal &amp; advance <span className="deal-gst">amounts include GST</span></legend>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="deal-value">Final deal value (₹) *</label>
          <input id="deal-value" className="input num" inputMode="decimal" value={d.dealValue} aria-invalid={Boolean(errors.dealValue)}
            onChange={(e) => set({ dealValue: e.target.value })} placeholder="e.g. 215000" />
          {errors.dealValue ? <div className="field-error">{errors.dealValue}</div>
            : num(lead.estimated_value_inr) > 0 && deal !== num(lead.estimated_value_inr) && (
              <span className="muted deal-hint">Estimated was {inr(num(lead.estimated_value_inr))}</span>
            )}
        </div>
        <div className="field">
          <label htmlFor="deal-advance">Advance asked</label>
          <div className="deal-advance-row">
            <div className="deal-mode" role="radiogroup" aria-label="Enter advance as">
              <button type="button" role="radio" aria-checked={d.mode === 'percent'} className={d.mode === 'percent' ? 'on' : ''}
                onClick={() => set({ mode: 'percent', percent: percentNow ? String(percentNow) : d.percent })} title="Enter as a percentage">
                <Percent size={13} />
              </button>
              <button type="button" role="radio" aria-checked={d.mode === 'amount'} className={d.mode === 'amount' ? 'on' : ''}
                onClick={() => set({ mode: 'amount', asked: askedNow ? String(askedNow) : d.asked })} title="Enter as an amount">
                <IndianRupee size={13} />
              </button>
            </div>
            {d.mode === 'percent' ? (
              <input id="deal-advance" className="input num" inputMode="decimal" value={d.percent} aria-invalid={Boolean(errors.advance)}
                // No advance is above 100%, so a bigger number is an amount in rupees.
                onChange={(e) => set(num(e.target.value) > 100 ? { mode: 'amount', asked: e.target.value } : { percent: e.target.value })} placeholder="e.g. 30" />
            ) : (
              <input id="deal-advance" className="input num" inputMode="decimal" value={d.asked} aria-invalid={Boolean(errors.advance)}
                onChange={(e) => set({ asked: e.target.value })} placeholder="e.g. 60000" />
            )}
          </div>
          {errors.advance ? <div className="field-error">{errors.advance}</div> : (
            <span className="muted deal-hint">
              {askedNow > 0 ? (d.mode === 'percent' ? `= ${inr(askedNow)}` : `= ${percentNow}% of the deal`) : 'Optional. Enter as % or ₹.'}
            </span>
          )}
          {d.mode === 'percent' && (
            <div className="deal-chips">
              {QUICK_PERCENTS.map((p) => (
                <button key={p} type="button" className={num(d.percent) === p ? 'on' : ''} onClick={() => set({ percent: String(p) })}>{p}%</button>
              ))}
            </div>
          )}
        </div>
      </div>

      {withReceived && (
        <div className="deal-received">
          <div className="deal-received-head">
            <strong>Advance received</strong>
            {advanceDue + recv > 0 && already < askedNow && (
              <button type="button" className="link-btn" style={{ color: 'var(--blue-primary)' }}
                onClick={() => set({ recvAmount: String(round2(Math.max(askedNow - already, 0))) })}>
                Same as advance asked ({inr(Math.max(askedNow - already, 0))})
              </button>
            )}
          </div>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="deal-recv">Amount client paid (₹)</label>
              <input id="deal-recv" className="input num" inputMode="decimal" value={d.recvAmount} aria-invalid={Boolean(errors.recvAmount)}
                onChange={(e) => set({ recvAmount: e.target.value })} placeholder="Leave blank if nothing paid yet" />
              {errors.recvAmount && <div className="field-error">{errors.recvAmount}</div>}
            </div>
            <div className="field">
              <label htmlFor="deal-method">Payment mode</label>
              <select id="deal-method" className="select" value={d.recvMethod} onChange={(e) => set({ recvMethod: e.target.value })}>
                {METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>
            {d.recvMethod === 'UPI' && <UpiAppField id="deal-upi-app" value={d.recvApp} onChange={(recvApp) => set({ recvApp })} />}
            <PaidToField id="deal-paid-to" value={d.recvTo} cash={d.recvMethod === 'Cash'} required={Boolean(d.recvAmount)}
              error={errors.recvTo} onChange={(recvTo) => set({ recvTo })} />
            <div className="field">
              <label htmlFor="deal-ref">UTR / cheque / UPI ref <span className="muted">(optional)</span></label>
              <input id="deal-ref" className="input" value={d.recvRef} aria-invalid={Boolean(errors.recvRef)}
                onChange={(e) => set({ recvRef: e.target.value })} placeholder="e.g. UTR123456789" />
              {errors.recvRef && <div className="field-error">{errors.recvRef}</div>}
            </div>
            <div className="field">
              <label>Payment date</label>
              <CustomDatePicker ariaLabel="Payment date" value={d.recvDate} onChange={(v) => set({ recvDate: v })} />
              {errors.recvDate && <div className="field-error">{errors.recvDate}</div>}
            </div>
          </div>
        </div>
      )}

      {won && (
        <div className="field deal-delivery-field">
          <label>Estimated delivery date <span className="muted">(optional)</span></label>
          <CustomDatePicker ariaLabel="Estimated delivery date" placeholder="Pick a date" value={d.deliveryDate}
            min={d.deliveryDate && d.deliveryDate < todayLocal() ? undefined : todayLocal()} onChange={(v) => set({ deliveryDate: v })} />
          {errors.deliveryDate && <div className="field-error">{errors.deliveryDate}</div>}
        </div>
      )}

      <dl className="deal-totals" aria-live="polite">
        <div><dt>Deal value</dt><dd className="num">{inr(deal)}</dd></div>
        <div><dt>Received{already > 0 ? ' (incl. earlier)' : ''}</dt><dd className="num ok">{inr(already + recv)}</dd></div>
        <div className="deal-remaining"><dt>Remaining</dt><dd className="num">{inr(remaining)}</dd></div>
      </dl>
      {Object.keys(errors).length > 0
        ? <p className="field-error" role="alert" style={{ margin: 0 }}>{recv > 0 ? 'The payment is not saved yet.' : 'Not saved yet.'} Fix the field marked in red, then save again.</p>
        : withReceived && recv > 0 && <p className="muted deal-hint" style={{ margin: 0 }}>After you press Save, the Owner checks this payment against the bank.</p>}
    </fieldset>
  );
}

/** Deal & payments card for the lead drawer. */
export function DealSummaryCard({ lead, onUpdated }: { lead: LeadItem; onUpdated: () => void }) {
  const s = lead.payment_summary as LeadPaymentSummary | null | undefined;
  const [open, setOpen] = useState(false);
  const closed = lead.stage === 'Lost';
  if (!s && !DEAL_STAGES.includes(lead.stage)) return null;

  const deal = num(s?.deal_value_inr);
  const received = num(s?.received_inr);
  const pct = deal ? Math.min(100, (received / deal) * 100) : 0;

  return (
    <div className="card deal-card">
      <div className="deal-card-head">
        <div style={{ fontWeight: 700, fontSize: 13 }}>Deal &amp; payments</div>
        {!closed && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(true)}>
            {s?.deal_value_inr ? 'Record payment / edit' : 'Add deal terms'}
          </button>
        )}
      </div>
      {lead.stage === 'Won' && (
        <div className={`deal-delivery${lead.estimated_delivery_date ? '' : ' empty'}`}>
          <Truck size={17} aria-hidden="true" />
          <span>Estimated delivery</span>
          {lead.estimated_delivery_date
            ? <strong>{formatDate(lead.estimated_delivery_date)}</strong>
            : <button type="button" className="deal-delivery-add" onClick={() => setOpen(true)}>Add date</button>}
        </div>
      )}
      {s?.deal_value_inr ? (
        <>
          <dl className="deal-card-rows">
            <div><dt>Deal value</dt><dd className="num">{inr(deal)}</dd></div>
            <div><dt>Advance asked</dt><dd className="num">{s.advance_asked_inr ? `${inr(num(s.advance_asked_inr))} · ${Number(s.advance_percent)}%` : '—'}</dd></div>
            <div><dt>Received</dt><dd className="num ok">{inr(received)}{num(s.pending_verification_inr) > 0 && <span className="deal-pending"> · {inr(num(s.pending_verification_inr))} awaiting verification</span>}</dd></div>
            <div className="deal-remaining"><dt>Remaining</dt><dd className="num">{inr(num(s.remaining_inr))}</dd></div>
          </dl>
          <div className="deal-bar" role="img" aria-label={`${Math.round(pct)}% received`}><span style={{ width: `${pct}%` }} /></div>
          <div className="deal-bar-label">{Math.round(pct)}% received{num(s.advance_due_inr) > 0 ? ` · advance still due ${inr(num(s.advance_due_inr))}` : ''}</div>
        </>
      ) : (
        <div className="muted" style={{ fontSize: 12.5 }}>
          {received > 0 ? <><strong className="num ok">{inr(received)} received.</strong> Add the deal value to see what is still due.</> : 'No deal value yet. Add it when the price is agreed.'}
        </div>
      )}
      {s && s.payments.length > 0 && (
        <ul className="deal-payments">
          {s.payments.slice(0, 4).map((p) => (
            <li key={p.id}>
              <span className="num">{p.date}</span>
              <span>{p.method}{p.paid_to ? ` to ${p.paid_to}` : ''}{p.reference_no ? ` · ${p.reference_no}` : ''}</span>
              <span className="num ok">{inr(num(p.amount_inr))}</span>
              <span className={`deal-status ${p.status === 'Verified' ? 'ok' : 'wait'}`}>{p.status === 'Verified' ? 'Verified' : 'Pending'}</span>
            </li>
          ))}
        </ul>
      )}
      {open && createPortal(
        <div className="modal-over-drawer">
          <DealUpdateModal lead={lead} open={open} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); onUpdated(); }} />
        </div>,
        document.body,
      )}
    </div>
  );
}

function DealUpdateModal({ lead, open, onClose, onSaved }: { lead: LeadItem; open: boolean; onClose: () => void; onSaved: () => void }) {
  const { showSuccess } = useToast();
  const [d, setD] = useState<DealState>(() => initialDeal(lead));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (open) { setD(initialDeal(lead)); setErrors({}); } }, [open, lead]);
  const withReceived = useMemo(() => lead.stage !== 'Lost', [lead.stage]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    const problems = dealProblems(d, lead, withReceived);
    setErrors(problems);
    if (Object.keys(problems).length) return;
    setSaving(true);
    try {
      await api.post(`/sales/crm/leads/${lead.id}/deal/`, dealPayload(d, withReceived, lead.stage === 'Won'));
      showSuccess(d.recvAmount ? `Payment of ${inr(num(d.recvAmount))} recorded for ${lead.lead_code}.` : `Deal terms saved for ${lead.lead_code}.`);
      onSaved();
    } catch (err) {
      const mapped = dealServerErrors(err);
      setErrors(Object.keys(mapped).length ? mapped : { dealValue: err instanceof Error ? err.message : 'Could not save.' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} onClose={() => !saving && onClose()} title={`Deal & payments: ${lead.lead_code}`}>
      <form onSubmit={submit} style={{ display: 'grid', gap: 14 }}>
        <DealTermsFields lead={lead} value={d} errors={errors}
          onChange={(next) => { setD(next); if (Object.keys(errors).length) setErrors(dealProblems(next, lead, withReceived)); }} withReceived={withReceived} won={lead.stage === 'Won'} />
        <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Delivery date of a won lead, for the board, the list and the phone cards. */
export function DeliveryLine({ lead }: { lead: LeadItem }) {
  if (lead.stage !== 'Won' || !lead.estimated_delivery_date) return null;
  const late = !lead.work_progress?.done && lead.estimated_delivery_date < todayLocal();
  return <div className={`delivery-line${late ? ' late' : ''}`}><Truck size={13} aria-hidden="true" /> {late ? 'Late, was' : 'Delivery'} {formatDate(lead.estimated_delivery_date)}</div>;
}

/** One line for lead cards: "Paid 30% · ₹1,40,000 due". */
export function DealCardLine({ lead }: { lead: LeadItem }) {
  const s = lead.payment_summary;
  if (!s?.deal_value_inr) return null;
  const deal = num(s.deal_value_inr);
  const received = num(s.received_inr);
  const remaining = num(s.remaining_inr);
  const pct = deal ? Math.round((received / deal) * 100) : 0;
  return (
    <div className={`deal-line ${remaining === 0 ? 'paid' : ''}`}>
      {remaining === 0 ? 'Fully paid' : `Paid ${pct}% · ${inr(remaining)} due`}
    </div>
  );
}
