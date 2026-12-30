import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ChevronDown, Clock, Undo2 } from 'lucide-react';
import { api } from '../../api/client';
import { AdminHead, EmptyState, ErrorBanner, LoadingState, Panel, SegTabs, formatINR, formatINRShort, formatQty } from '../../components/ui';
import type { ApprovalsResponse, PendingApproval, QuotationItem } from '../../types/erp';
import { DecisionDialog, type Decision } from '../design/dialogs';
import { OwnerWaitingList } from '../design/pages';
import { QuotationDecisionDialog, type QuoteDecision } from './QuotationDecisionDialog';

function waitingText(hours: number) {
  if (hours < 1) return 'Just now';
  if (hours < 24) return `Waiting ${Math.floor(hours)}h`;
  const days = Math.floor(hours / 24);
  return `Waiting ${days} day${days === 1 ? '' : 's'}`;
}

function dateTime(iso: string | null) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

function marginOf(q: QuotationItem) {
  const price = Number(q.selling_price_inr || 0);
  const cost = Number(q.total_estimated_cost_inr || 0);
  if (!cost || !price) return null;
  return { amount: price - cost, pct: ((price - cost) / price) * 100 };
}

function PendingCard({ item, onDecide }: { item: PendingApproval; onDecide: (q: QuotationItem, d: QuoteDecision) => void }) {
  const [open, setOpen] = useState(false);
  const q = item.quotation;
  const margin = marginOf(q);
  const overdue = item.waiting_hours >= 24;
  const specs = [
    ['Dimensions', q.dimensions],
    ['Load capacity', q.load_capacity],
    ['Finish', q.finish],
    ['Wheels / castors', q.wheel_details],
  ].filter(([, v]) => v);

  return (
    <article className="card ad-approval">
      <div className="ad-approval-main">
        <div style={{ minWidth: 0 }}>
          <div className="ad-approval-top">
            <span className="num">{item.reference}</span>
            {q.lead_code && <span>· Lead <span className="num">{q.lead_code}</span></span>}
            <span className={`ad-tag ${overdue ? 'late' : 'warn'}`}><Clock size={11} aria-hidden="true" /> {waitingText(item.waiting_hours)}</span>
          </div>
          <h3 className="ad-approval-title">{item.title}</h3>
          <div className="ad-approval-sub">
            {item.counterparty} · {formatQty(q.quantity)} {q.unit_code} · from <strong>{item.requested_by || 'Sales'}</strong>, {dateTime(item.requested_at)}
          </div>
        </div>
        <div className="ad-approval-side">
          <div style={{ textAlign: 'right' }}>
            <div className="ad-approval-amount num" title={formatINR(item.amount_inr)}>{formatINRShort(item.amount_inr)}</div>
            {margin && (
              <div className={`ad-margin ${margin.pct < 15 ? 'low' : 'ok'}`} style={{ fontSize: 12, fontWeight: 650 }}>
                Margin {margin.pct.toFixed(1)}%
              </div>
            )}
          </div>
          <div className="ad-approval-actions">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onDecide(q, 'reject')}>
              <Undo2 size={14} /> Send back
            </button>
            <button type="button" className="btn btn-success btn-sm" onClick={() => onDecide(q, 'approve')}>
              <CheckCircle2 size={14} /> Approve
            </button>
          </div>
        </div>
      </div>

      {q.rejection_reason && (
        <div className="approval-history-note">
          <Undo2 size={13} aria-hidden="true" />
          <span>Resubmitted. Previously sent back by {q.rejected_by_name || 'Owner'}: “{q.rejection_reason}”</span>
        </div>
      )}

      <div className="ad-approval-foot">
        <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <ChevronDown size={14} style={{ transform: open ? 'rotate(180deg)' : undefined, transition: 'transform 0.15s ease' }} />
          {open ? 'Hide price & cost breakdown' : 'Price & cost breakdown'}
        </button>
        <span className="muted" style={{ marginLeft: 'auto', fontSize: 12 }}>{q.project_code}</span>
      </div>
      {open && (
        <dl className="ad-approval-details">
          <div><dt>Product</dt><dd>{q.product_name || q.title}</dd></div>
          <div><dt>Quantity</dt><dd className="num">{formatQty(q.quantity)} {q.unit_code}</dd></div>
          <div><dt>Unit price</dt><dd className="num">{Number(q.quantity) ? formatINR((Number(q.selling_price_inr) - q.extra_lines.reduce((t, x) => t + Number(x.amount), 0)) / Number(q.quantity)) : '—'}</dd></div>
          {q.extra_lines.map((x) => <div key={x.description}><dt>{x.description}</dt><dd className="num">{formatINR(x.amount)}</dd></div>)}
          <div><dt>Quote total</dt><dd className="num">{formatINR(item.amount_inr)}</dd></div>
          <div><dt>Material cost</dt><dd className="num">{formatINR(q.estimated_material_cost_inr)}</dd></div>
          <div><dt>Labour cost</dt><dd className="num">{formatINR(q.estimated_labor_cost_inr)}</dd></div>
          <div><dt>Outside processing</dt><dd className="num">{formatINR(q.estimated_outside_processing_cost_inr)}</dd></div>
          <div><dt>Total est. cost</dt><dd className="num">{formatINR(q.total_estimated_cost_inr)}</dd></div>
          <div><dt>Margin</dt><dd className={`num ad-margin ${!margin ? '' : margin.pct < 15 ? 'low' : 'ok'}`}>{margin ? `${margin.pct.toFixed(1)}% · ${formatINR(margin.amount)}` : 'No cost entered'}</dd></div>
          <div><dt>Delivery / validity</dt><dd>{q.promised_delivery_date ? new Date(`${q.promised_delivery_date}T12:00:00`).toLocaleDateString('en-IN') : '—'}</dd></div>
          {specs.map(([label, value]) => (
            <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
          ))}
          {q.notes && <div className="wide"><dt>Notes from Sales</dt><dd>{q.notes}</dd></div>}
        </dl>
      )}
    </article>
  );
}

export function AdminApprovalsPage() {
  const [data, setData] = useState<ApprovalsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'PENDING' | 'RECENT'>('PENDING');
  const [dialog, setDialog] = useState<{ quote: QuotationItem; decision: QuoteDecision } | null>(null);

  const [designDecision, setDesignDecision] = useState<Decision | null>(null);

  const load = useCallback(() => {
    setError('');
    api
      .get<ApprovalsResponse>('/admin/approvals/')
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load approvals.'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
    window.addEventListener('ce-erp-approvals-changed', load);
    window.addEventListener('ce-erp-refresh', load);
    return () => {
      window.removeEventListener('ce-erp-approvals-changed', load);
      window.removeEventListener('ce-erp-refresh', load);
    };
  }, [load]);

  const pending = data?.pending || [];
  const design = data?.design || [];
  const waiting = pending.length + design.length;
  const recent = data?.recent || [];
  const pendingTotal = pending.reduce((t, p) => t + Number(p.amount_inr || 0), 0);

  return (
    <div className="ad-page">
      <AdminHead
        title="Approvals"
        subtitle={
          waiting
            ? [
                pending.length && `${pending.length} quote${pending.length === 1 ? '' : 's'} waiting, ${formatINRShort(pendingTotal)} in total`,
                design.length && `${design.length} from Design`,
              ].filter(Boolean).join(' · ')
            : 'Nothing waiting. Quotations, drawings and BOMs appear here as soon as they are sent to you.'
        }
      />

      <div className="ad-toolbar">
        <SegTabs
          label="Approvals"
          value={tab}
          onChange={setTab}
          tabs={[
            { key: 'PENDING', label: 'Waiting for you', count: waiting, tone: [...pending, ...design].some((p) => p.waiting_hours >= 24) ? 'late' : '' },
            { key: 'RECENT', label: 'Recently decided', count: recent.length },
          ]}
        />
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}
      {loading && !data ? (
        <LoadingState label="Loading approvals…" />
      ) : tab === 'PENDING' ? (
        waiting ? (
          <div className="ad-page" style={{ gap: 12 }}>
            {design.length > 0 && (
              <Panel title="From Design" count={design.length} flush>
                <OwnerWaitingList rows={design} canDecide onDecide={setDesignDecision} />
              </Panel>
            )}
            {pending.map((item) => (
              <PendingCard key={`${item.kind}-${item.id}`} item={item} onDecide={(quote, decision) => setDialog({ quote, decision })} />
            ))}
          </div>
        ) : (
          <div className="card">
            <EmptyState title="You're all caught up" description="Quotations, drawings and BOMs appear here as soon as they are sent to you." />
          </div>
        )
      ) : recent.length ? (
        <div className="card">
          <ul className="decision-list">
            {recent.map((r) => (
              <li key={`${r.kind}-${r.id}-${r.decided_at}`}>
                <span className={`decision-pill ${r.decision === 'Approved' ? 'ok' : 'back'}`}>{r.decision}</span>
                <div className="decision-text">
                  <div><strong className="num">{r.reference}</strong> · {r.title}</div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {r.counterparty} · {r.decided_by} · {dateTime(r.decided_at)}
                  </div>
                  {r.note && <div className="decision-note">“{r.note}”</div>}
                </div>
                <div className="num decision-amount">{formatINR(r.amount_inr)}</div>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="card">
          <EmptyState title="No decisions yet" description="Approved and sent-back quotations will be listed here." />
        </div>
      )}

      {designDecision && <DecisionDialog decision={designDecision} onClose={() => setDesignDecision(null)} onDone={() => { setDesignDecision(null); load(); }} />}

      {dialog && (
        <QuotationDecisionDialog
          quote={dialog.quote}
          decision={dialog.decision}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            load();
          }}
        />
      )}
    </div>
  );
}
