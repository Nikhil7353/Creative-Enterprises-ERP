import { useEffect, useState } from 'react';
import { CheckCircle2, Undo2 } from 'lucide-react';
import { api } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { Modal, formatINR } from '../../components/ui';
import type { QuotationItem } from '../../types/erp';

export type QuoteDecision = 'approve' | 'reject';

/** Tells the sidebar badge (and any open approvals list) to refresh. */
export function announceApprovalsChanged() {
  window.dispatchEvent(new Event('ce-erp-approvals-changed'));
}

/**
 * Owner's confirm step for a quotation: approve it, or send it back to Sales with a reason.
 */
export function QuotationDecisionDialog({
  quote,
  decision,
  onClose,
  onDone,
}: {
  quote: QuotationItem | null;
  decision: QuoteDecision;
  onClose: () => void;
  onDone: (updated: QuotationItem) => void;
}) {
  const { showSuccess, showError } = useToast();
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setReason('');
    setReasonError('');
  }, [quote?.id, decision]);

  if (!quote) return null;
  const ref = `${quote.quote_number} v${quote.version}`;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!quote) return;
    if (decision === 'reject' && reason.trim().length < 5) {
      setReasonError('Tell Sales what to change (at least 5 characters).');
      return;
    }
    setSaving(true);
    try {
      const updated =
        decision === 'approve'
          ? await api.post<QuotationItem>(`/sales/quotations/${quote.id}/approve/`, {})
          : await api.post<QuotationItem>(`/sales/quotations/${quote.id}/reject/`, { reason: reason.trim() });
      showSuccess(decision === 'approve' ? `${ref} approved. ${quote.created_by_name || 'Sales'} has been notified.` : `${ref} sent back to ${quote.created_by_name || 'Sales'}.`);
      announceApprovalsChanged();
      onDone(updated);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to save this decision.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open onClose={saving ? () => undefined : onClose} title={decision === 'approve' ? `Approve ${ref}?` : `Send ${ref} back`}>
      <form onSubmit={submit} style={{ display: 'grid', gap: 14 }}>
        <div className="decision-summary">
          <div>
            <div className="decision-summary-title">{quote.title}</div>
            <div className="muted" style={{ fontSize: 12.5 }}>
              {quote.customer_name} · {quote.project_code}
              {quote.created_by_name ? ` · by ${quote.created_by_name}` : ''}
            </div>
          </div>
          <div className="decision-summary-amount num">{formatINR(quote.selling_price_inr)}</div>
        </div>

        {decision === 'approve' ? (
          <p style={{ margin: 0, fontSize: 13, color: '#334155', lineHeight: 1.6 }}>
            Once approved, the price is locked and Sales can send this quotation to the customer.
          </p>
        ) : (
          <div className="field">
            <label htmlFor="reject-reason">What should Sales change? *</label>
            <textarea
              id="reject-reason"
              className="textarea"
              rows={4}
              autoFocus
              maxLength={1000}
              value={reason}
              aria-invalid={Boolean(reasonError)}
              aria-describedby={reasonError ? 'reject-reason-error' : undefined}
              placeholder="e.g. Price is below our margin. Add powder coating cost and resubmit."
              onChange={(e) => {
                setReason(e.target.value);
                if (reasonError) setReasonError('');
              }}
            />
            {reasonError && (
              <div id="reject-reason-error" className="field-error" role="alert">
                {reasonError}
              </div>
            )}
            <div className="muted" style={{ fontSize: 12 }}>
              The quotation goes back to Draft so Sales can edit and resubmit it.
            </div>
          </div>
        )}

        <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" className={`btn ${decision === 'approve' ? 'btn-success' : 'btn-warning'}`} disabled={saving}>
            {decision === 'approve' ? <CheckCircle2 size={15} /> : <Undo2 size={15} />}
            <span>{saving ? 'Saving…' : decision === 'approve' ? 'Approve quotation' : 'Send back to Sales'}</span>
          </button>
        </div>
      </form>
    </Modal>
  );
}
