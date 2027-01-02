/** Receipts for one lead (or one customer, for a quotation without a lead). Opened from the ⋮ menus. */
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, IndianRupee } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import { Modal, formatINR } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import type { SalesPaymentCollectionItem } from '../../types/erp';
import { formatDate } from './leadUi';
import { downloadReceipt } from './quotationPdf';

export interface ReceiptFor { lead: number | null; leadCode: string; customer: number | null; customerName: string }

export function PaymentReceiptDialog({ target, onClose }: { target: ReceiptFor; onClose: () => void }) {
  const navigate = useNavigate();
  const { showError } = useToast();
  const [payments, setPayments] = useState<SalesPaymentCollectionItem[] | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState<number | null>(null);

  useEffect(() => {
    if (!target.lead && !target.customer) { setPayments([]); return; }
    api.get<SalesPaymentCollectionItem[]>(`/sales/crm/payments/?${target.lead ? `lead=${target.lead}` : `customer=${target.customer}`}`)
      .then(setPayments)
      .catch((err) => setError(err instanceof Error ? err.message : 'The payments could not be loaded.'));
  }, [target]);

  async function save(payment: SalesPaymentCollectionItem) {
    setSaving(payment.id);
    try {
      await downloadReceipt(payment);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to make the receipt. Try again.');
    } finally {
      setSaving(null);
    }
  }

  function record() {
    const params = new URLSearchParams({ record: '1' });
    if (target.customer) params.set('customer', String(target.customer));
    if (target.lead) params.set('lead', String(target.lead));
    navigate(`/sales/payments?${params}`);
  }

  return createPortal(
    <div className="modal-over-drawer">
      <Modal open onClose={onClose} title={`Payment receipt: ${target.leadCode || target.customerName}`}>
        <div style={{ display: 'grid', gap: 14 }}>
          {error ? <p className="field-error" role="alert">{error}</p>
            : !payments ? <p className="muted">Loading payments…</p>
              : payments.length === 0 ? (
                <p style={{ margin: 0 }}>No payment is recorded {target.lead ? 'on this lead' : 'for this customer'} yet. Record the payment first, then its receipt is ready to download.</p>
              ) : (
                <ul className="receipt-list">
                  {payments.map((p) => (
                    <li key={p.id}>
                      <span>
                        <strong className="num">{formatINR(p.amount_inr)}</strong>
                        <span className="muted">{formatDate(p.payment_date)} · {p.method_label}{p.paid_to ? ` to ${p.paid_to}` : ''}{p.reference_no ? ` · ${p.reference_no}` : ''}</span>
                        {p.status !== 'Verified' && <span className="receipt-note">Not verified yet. The receipt says it depends on the bank credit.</span>}
                      </span>
                      <button type="button" className="btn btn-primary btn-sm" disabled={saving !== null} onClick={() => void save(p)} aria-label={`Download receipt ${p.collection_number}`}>
                        <Download size={14} /> {saving === p.id ? 'Making…' : 'Receipt'}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>Close</button>
            <button type="button" className={`btn ${payments && payments.length ? 'btn-secondary' : 'btn-primary'}`} onClick={record}><IndianRupee size={15} /> Record a payment</button>
          </div>
        </div>
      </Modal>
    </div>,
    document.body,
  );
}
