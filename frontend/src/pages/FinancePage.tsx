import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, newIdempotencyKey } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { EmptyState, ErrorBanner, LoadingState, Modal, PageHeader, StatusBadge, formatINR, formatQty } from '../components/UI';

interface InvoiceRow {
  id: number;
  invoice_number: string;
  sales_order: number;
  order_number: string;
  customer_name: string;
  unit_code: string;
  billed_qty: string;
  subtotal_inr: string;
  gst_amount_inr: string;
  total_amount_inr: string;
  paid_amount_inr: string;
  open_balance_inr: string;
  status: string;
  issued_date: string;
  due_date: string | null;
}

export function FinancePage() {
  const { hasRole } = useAuth();
  const { showSuccess, showError } = useToast();
  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [orders, setOrders] = useState<Array<{ id: number; order_number: string; customer_name: string; shipped_qty: string; unit_code: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [invForm, setInvForm] = useState({ sales_order: '', billed_qty: '' });
  const [payModal, setPayModal] = useState<InvoiceRow | null>(null);
  const [payForm, setPayForm] = useState({ amount_inr: '', method: 'NEFT', reference_no: '' });

  const loadFinance = useCallback(async () => {
    setError('');
    try {
      const [invs, ords] = await Promise.all([
        api.get<InvoiceRow[]>('/finance/invoices/'),
        api.get<Array<{ id: number; order_number: string; customer_name: string; shipped_qty: string; unit_code: string }>>('/sales/orders/'),
      ]);
      setInvoices(invs);
      setOrders(ords);
      if (ords[0] && !invForm.sales_order) setInvForm((f) => ({ ...f, sales_order: String(ords[0].id) }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load finance data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadFinance();
  }, [loadFinance]);

  async function createInvoice(e: React.FormEvent) {
    e.preventDefault();
    try {
      const inv = await api.post<InvoiceRow>(
        '/finance/invoices/',
        { sales_order: Number(invForm.sales_order), billed_qty: invForm.billed_qty },
        newIdempotencyKey('fin-inv')
      );
      showSuccess(`Demo Invoice ${inv.invoice_number} issued (${formatINR(inv.total_amount_inr)}).`);
      setInvForm((f) => ({ ...f, billed_qty: '' }));
      loadFinance();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Invoice creation failed');
    }
  }

  async function submitPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!payModal) return;
    try {
      await api.post(
        '/finance/payments/',
        { invoice: payModal.id, ...payForm },
        newIdempotencyKey('fin-pay')
      );
      showSuccess(`Payment posted against ${payModal.invoice_number}.`);
      setPayModal(null);
      loadFinance();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Payment failed');
    }
  }

  return (
    <div>
      <PageHeader
        title="Finance, Billing &amp; Payments"
        subtitle="Create sample bills for shipped items, record partial or full payments, and check order costs."
      />

      <div className="demo-banner" style={{ marginBottom: 16 }}>
        <span>DEMO BILLING — Sample bills for walkthrough only (not connected to live Tally or GST portal)</span>
      </div>

      {error && <ErrorBanner message={error} onRetry={loadFinance} />}

      {loading ? (
        <LoadingState label="Loading demo invoices..." />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {hasRole('Finance') && orders.length > 0 && (
            <div className="card">
              <div className="card-header"><h2 className="card-title">Create Bill (For Shipped Items)</h2></div>
              <form className="card-body form-grid" onSubmit={createInvoice} style={{ alignItems: 'end' }}>
                <div className="field">
                  <label>Sales Order</label>
                  <select className="select" value={invForm.sales_order} onChange={(e) => setInvForm({ ...invForm, sales_order: e.target.value })}>
                    {orders.map((o) => (
                      <option key={o.id} value={o.id}>{o.order_number} — {o.customer_name} (Shipped: {formatQty(o.shipped_qty, o.unit_code)})</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Billed Qty</label>
                  <input type="number" step="0.001" min="0.001" className="input" value={invForm.billed_qty} onChange={(e) => setInvForm({ ...invForm, billed_qty: e.target.value })} required />
                </div>
                <div>
                  <button type="submit" className="btn btn-primary">Create Sample Bill (18% GST)</button>
                </div>
              </form>
            </div>
          )}

          <div className="card">
            <div className="card-header"><h2 className="card-title">Bills &amp; Balance Due</h2></div>
            {invoices.length === 0 ? (
              <div className="card-body"><EmptyState title="No demo invoices yet" description="Dispatch units first, then create a demo invoice linked to shipped quantities." /></div>
            ) : (
              <div className="table-wrap">
                <table className="erp-table">
                  <thead><tr><th>Bill #</th><th>Order</th><th>Customer</th><th>Billed Qty</th><th>Total (INR)</th><th>Paid</th><th>Balance Due</th><th>Status</th><th></th></tr></thead>
                  <tbody>
                    {invoices.map((inv) => (
                      <tr key={inv.id} className={Number(inv.open_balance_inr) > 0 ? 'row-exception' : undefined}>
                        <td style={{ fontWeight: 700 }}>{inv.invoice_number}</td>
                        <td><Link to={`/orders/${inv.sales_order}?tab=finance`}>{inv.order_number}</Link></td>
                        <td>{inv.customer_name}</td>
                        <td className="num">{formatQty(inv.billed_qty, inv.unit_code)}</td>
                        <td className="num" style={{ fontWeight: 700 }}>{formatINR(inv.total_amount_inr)}</td>
                        <td className="num">{formatINR(inv.paid_amount_inr)}</td>
                        <td className="num" style={{ fontWeight: 700 }}>{formatINR(inv.open_balance_inr)}</td>
                        <td><StatusBadge status={inv.status} /></td>
                        <td>
                          {Number(inv.open_balance_inr) > 0 && hasRole('Finance') && (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => {
                                setPayModal(inv);
                                setPayForm({ amount_inr: inv.open_balance_inr, method: 'NEFT', reference_no: `UTR-${Date.now().toString().slice(-6)}` });
                              }}
                            >
                              Record Payment
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      <Modal open={Boolean(payModal)} onClose={() => setPayModal(null)} title={`Record Payment — ${payModal?.invoice_number}`}>
        <form onSubmit={submitPayment} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="field"><label>Amount (INR) — Open: {formatINR(payModal?.open_balance_inr)}</label><input type="number" step="0.01" className="input" value={payForm.amount_inr} onChange={(e) => setPayForm({ ...payForm, amount_inr: e.target.value })} required /></div>
          <div className="form-grid">
            <div className="field">
              <label>Method</label>
              <select className="select" value={payForm.method} onChange={(e) => setPayForm({ ...payForm, method: e.target.value })}>
                <option value="NEFT">NEFT</option>
                <option value="RTGS">RTGS</option>
                <option value="UPI">UPI</option>
                <option value="Cheque">Cheque</option>
              </select>
            </div>
            <div className="field"><label>Reference / UTR No.</label><input className="input" value={payForm.reference_no} onChange={(e) => setPayForm({ ...payForm, reference_no: e.target.value })} /></div>
          </div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setPayModal(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Post Payment</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
