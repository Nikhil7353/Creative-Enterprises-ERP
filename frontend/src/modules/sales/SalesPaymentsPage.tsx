import React, { useEffect, useState } from 'react';
import { CheckCircle2, FileText, IndianRupee, Plus, Wallet } from 'lucide-react';
import { api } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import {
  CustomDatePicker,
  DataTable,
  DetailDrawer,
  ErrorBanner,
  FilterBar,
  LoadingState,
  Modal,
  PageHeader,
  ProgressMeter,
  StatCard,
  StatusBadge,
  TabPills,
  formatINR,
} from '../../components/ui';
import type { CompanyItem, InvoiceItem, LeadItem, SalesPaymentCollectionItem, SalesPaymentsOverview } from '../../types/erp';

const PAYMENT_TYPES: Array<SalesPaymentCollectionItem['payment_type']> = [
  'Booking Advance',
  'Invoice Payment',
  'Milestone Payment',
];
const PAYMENT_METHODS: Array<SalesPaymentCollectionItem['method']> = ['NEFT', 'RTGS', 'UPI', 'Cheque', 'Cash'];

export function SalesPaymentsPage() {
  const { showSuccess, showError } = useToast();
  const [overview, setOverview] = useState<SalesPaymentsOverview | null>(null);
  const [companies, setCompanies] = useState<CompanyItem[]>([]);
  const [leads, setLeads] = useState<LeadItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [tab, setTab] = useState<'COLLECTIONS' | 'INVOICES'>('COLLECTIONS');
  const [search, setSearch] = useState('');

  const [selectedCollection, setSelectedCollection] = useState<SalesPaymentCollectionItem | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({
    customer: '',
    lead: '',
    invoice: '',
    payment_type: 'Booking Advance' as SalesPaymentCollectionItem['payment_type'],
    amount_inr: '',
    payment_date: new Date().toISOString().slice(0, 10),
    method: 'NEFT' as SalesPaymentCollectionItem['method'],
    reference_no: '',
    notes: '',
  });
  const [saving, setSaving] = useState(false);

  const loadData = async () => {
    setLoading(true);
    setError('');
    try {
      const [ov, comps, lds] = await Promise.all([
        api.get<SalesPaymentsOverview>('/sales/crm/payments/overview/'),
        api.get<CompanyItem[]>('/masters/customers/'),
        api.get<LeadItem[]>('/sales/crm/leads/'),
      ]);
      setOverview(ov);
      setCompanies(comps);
      setLeads(lds);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load payment records.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  async function handleRecordCollection(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const created = await api.post<SalesPaymentCollectionItem>('/sales/crm/payments/', {
        customer: Number(form.customer),
        lead: form.lead ? Number(form.lead) : null,
        invoice: form.invoice ? Number(form.invoice) : null,
        payment_type: form.payment_type,
        amount_inr: Number(form.amount_inr).toFixed(2),
        payment_date: form.payment_date,
        method: form.method,
        reference_no: form.reference_no.trim(),
        notes: form.notes.trim(),
      });
      showSuccess(`Payment ${created.collection_number} recorded (${formatINR(created.amount_inr)}).`);
      setModalOpen(false);
      setForm({ ...form, amount_inr: '', reference_no: '', notes: '' });
      await loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to record payment.');
    } finally {
      setSaving(false);
    }
  }

  if (loading && !overview) return <LoadingState label="Loading payments & receivables..." />;
  if (error && !overview) return <ErrorBanner message={error} onRetry={loadData} />;
  if (!overview) return null;

  const { kpis, collections, invoices } = overview;
  const totalInvoicedNum = Number(kpis.total_invoiced_inr || 0);
  const totalPaidNum = Number(kpis.total_invoice_paid_inr || 0);
  const recoveryPct = totalInvoicedNum > 0 ? Math.round((totalPaidNum / totalInvoicedNum) * 100) : 0;

  const filteredCollections = collections.filter((c) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return `${c.collection_number} ${c.customer_name} ${c.reference_no} ${c.method} ${c.payment_type}`.toLowerCase().includes(q);
  });

  const filteredInvoices = invoices.filter((inv) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return `${inv.invoice_number} ${inv.customer_name} ${inv.order_number} ${inv.status}`.toLowerCase().includes(q);
  });

  return (
    <div>
      <PageHeader
        title="Payments & Customer Receivables"
        actions={
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setForm((prev) => ({
                ...prev,
                customer: prev.customer || (companies[0] ? String(companies[0].id) : ''),
              }));
              setModalOpen(true);
            }}
          >
            <Plus size={16} />
            <span>Record Payment Collection</span>
          </button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={loadData} />}

      <div className="kpi-grid">
        <StatCard
          label="Sales Collections"
          value={formatINR(kpis.sales_collections_inr)}
          sub={`${kpis.collections_count} payment receipts`}
          icon={Wallet}
          tone="green"
          onClick={() => setTab('COLLECTIONS')}
        />
        <StatCard
          label="Total Invoiced"
          value={formatINR(kpis.total_invoiced_inr)}
          sub={`${kpis.invoices_count} customer invoices`}
          icon={FileText}
          tone="blue"
          onClick={() => setTab('INVOICES')}
        />
        <StatCard
          label="Invoice Payments Received"
          value={formatINR(kpis.total_invoice_paid_inr)}
          sub={`${recoveryPct}% invoice recovery`}
          icon={CheckCircle2}
          tone="green"
          onClick={() => setTab('INVOICES')}
        />
        <StatCard
          label="Open Receivables"
          value={formatINR(kpis.open_receivables_inr)}
          sub="Pending customer balance"
          icon={IndianRupee}
          alert={Number(kpis.open_receivables_inr) > 0}
          tone="orange"
          onClick={() => setTab('INVOICES')}
        />
      </div>

      {/* Collection Recovery Meter */}
      <div className="card" style={{ padding: '12px 16px', marginBottom: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
          <span>Invoice Collection Progress</span>
          <span className="num">
            {formatINR(totalPaidNum)} of {formatINR(totalInvoicedNum)} ({recoveryPct}%)
          </span>
        </div>
        <ProgressMeter value={totalPaidNum} max={Math.max(1, totalInvoicedNum)} color="#15803d" height={9} />
      </div>

      <TabPills
        ariaLabel="Payment Views"
        active={tab}
        onChange={setTab}
        items={[
          { key: 'COLLECTIONS', label: 'Sales Collections', count: collections.length },
          { key: 'INVOICES', label: 'Customer Invoices & Balances', count: invoices.length },
        ]}
      />

      <FilterBar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search receipt, company, UTR, invoice..."
      />

      {tab === 'COLLECTIONS' ? (
        <DataTable<SalesPaymentCollectionItem>
          rows={filteredCollections}
          rowKey={(c) => c.id}
          onRowClick={(c) => setSelectedCollection(c)}
          emptyTitle="No payment collections recorded"
          emptyDescription="Record booking advances, milestone payments, or invoice receipts collected from customers."
          emptyAction={
            <button type="button" className="btn btn-primary" onClick={() => setModalOpen(true)}>
              <IndianRupee size={15} />
              <span>Record Payment</span>
            </button>
          }
          columns={[
            { key: 'num', header: 'Receipt #', render: (c) => <strong>{c.collection_number}</strong> },
            {
              key: 'cust',
              header: 'Company',
              render: (c) => (
                <div>
                  <div style={{ fontWeight: 600 }}>{c.customer_name}</div>
                  <div style={{ marginTop: 4 }}><StatusBadge status={c.customer_type} /></div>
                </div>
              ),
            },
            {
              key: 'type',
              header: 'Type & Link',
              render: (c) => (
                <div>
                  <div>{c.payment_type}</div>
                  <div style={{ fontSize: 12, color: '#64748b' }}>{c.lead_code || c.order_number || c.invoice_number || '-'}</div>
                </div>
              ),
            },
            { key: 'date', header: 'Date', render: (c) => <span className="num">{c.payment_date}</span> },
            {
              key: 'method',
              header: 'Method & Ref',
              render: (c) => (
                <div>
                  <div style={{ fontWeight: 600 }}>{c.method}</div>
                  <div style={{ fontSize: 12, color: '#475569' }}>{c.reference_no || '-'}</div>
                </div>
              ),
            },
            {
              key: 'amt',
              header: 'Amount',
              align: 'right',
              render: (c) => <span className="num" style={{ fontWeight: 700, color: '#15803d' }}>{formatINR(c.amount_inr)}</span>,
            },
            { key: 'status', header: 'Status', render: (c) => <StatusBadge status={c.status} /> },
          ]}
        />
      ) : (
        <DataTable<InvoiceItem>
          rows={filteredInvoices}
          rowKey={(inv) => inv.id}
          emptyTitle="No customer invoices yet"
          emptyDescription="Invoices generated by Finance appear here with live balances."
          columns={[
            { key: 'inv', header: 'Invoice #', render: (inv) => <strong>{inv.invoice_number}</strong> },
            { key: 'cust', header: 'Customer', render: (inv) => <span style={{ fontWeight: 600 }}>{inv.customer_name}</span> },
            {
              key: 'ord',
              header: 'Order / Project',
              render: (inv) => (
                <div>
                  <div>{inv.order_number}</div>
                  <div style={{ fontSize: 11, color: '#64748b' }}>{inv.project_code}</div>
                </div>
              ),
            },
            {
              key: 'dates',
              header: 'Issued / Due',
              render: (inv) => (
                <div style={{ fontSize: 12 }}>
                  <div>Issued: {inv.issued_date}</div>
                  <div className="muted">Due: {inv.due_date || '-'}</div>
                </div>
              ),
            },
            { key: 'total', header: 'Total (Incl. GST)', align: 'right', render: (inv) => <span className="num" style={{ fontWeight: 600 }}>{formatINR(inv.total_amount_inr)}</span> },
            { key: 'paid', header: 'Paid', align: 'right', render: (inv) => <span className="num" style={{ color: '#15803d' }}>{formatINR(inv.paid_amount_inr)}</span> },
            {
              key: 'bal',
              header: 'Open Balance',
              align: 'right',
              render: (inv) => (
                <span className="num" style={{ fontWeight: 700, color: Number(inv.open_balance_inr) > 0 ? '#C2410C' : '#15803d' }}>
                  {formatINR(inv.open_balance_inr)}
                </span>
              ),
            },
            { key: 'status', header: 'Status', render: (inv) => <StatusBadge status={inv.status} /> },
          ]}
        />
      )}

      <DetailDrawer
        open={Boolean(selectedCollection)}
        onClose={() => setSelectedCollection(null)}
        title={selectedCollection ? `Receipt ${selectedCollection.collection_number}` : ''}
        subtitle={selectedCollection?.customer_name}
        badge={selectedCollection ? <StatusBadge status={selectedCollection.status} /> : null}
      >
        {selectedCollection && (
          <>
            <div className="card" style={{ padding: 14 }}>
              <div className="muted" style={{ fontSize: 11, fontWeight: 600 }}>AMOUNT COLLECTED</div>
              <div className="num" style={{ fontSize: 22, fontWeight: 700, color: '#15803d', marginTop: 4 }}>
                {formatINR(selectedCollection.amount_inr)}
              </div>
              <div style={{ fontSize: 12, color: '#475569', marginTop: 4 }}>
                {selectedCollection.payment_type} via <strong>{selectedCollection.method}</strong> on {selectedCollection.payment_date}
              </div>
            </div>
            <div className="card" style={{ padding: 14, display: 'grid', gap: 8, fontSize: 13 }}>
              <div><span className="muted">Company:</span> <strong>{selectedCollection.customer_name}</strong> ({selectedCollection.customer_type})</div>
              <div><span className="muted">Reference / UTR:</span> {selectedCollection.reference_no || '-'}</div>
              <div><span className="muted">Linked Lead:</span> {selectedCollection.lead_code || '-'}</div>
              <div><span className="muted">Linked Order:</span> {selectedCollection.order_number || '-'}</div>
              <div><span className="muted">Linked Invoice:</span> {selectedCollection.invoice_number || '-'}</div>
              <div><span className="muted">Recorded By:</span> {selectedCollection.recorded_by_name || '-'}</div>
              {selectedCollection.notes && (
                <div style={{ paddingTop: 8, borderTop: '1px solid #f1f5f9' }}>{selectedCollection.notes}</div>
              )}
            </div>
          </>
        )}
      </DetailDrawer>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Record Customer Payment Collection">
        <form onSubmit={handleRecordCollection} style={{ display: 'grid', gap: 14 }}>
          <div className="form-grid">
            <div className="field">
              <label>Company / Customer *</label>
              <select className="select" required value={form.customer} onChange={(e) => setForm({ ...form, customer: e.target.value })}>
                <option value="">-- Select Company --</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>{c.name} ({c.company_type})</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Payment Type *</label>
              <select
                className="select"
                value={form.payment_type}
                onChange={(e) => setForm({ ...form, payment_type: e.target.value as SalesPaymentCollectionItem['payment_type'] })}
              >
                {PAYMENT_TYPES.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Amount (INR) *</label>
              <input
                type="number"
                step="0.01"
                min="1"
                required
                className="input"
                value={form.amount_inr}
                onChange={(e) => setForm({ ...form, amount_inr: e.target.value })}
              />
            </div>
            <div className="field">
              <label>Payment Method *</label>
              <select
                className="select"
                value={form.method}
                onChange={(e) => setForm({ ...form, method: e.target.value as SalesPaymentCollectionItem['method'] })}
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Payment Date *</label>
              <CustomDatePicker
                ariaLabel="Payment Date"
                value={form.payment_date}
                onChange={(val) => setForm({ ...form, payment_date: val })}
              />
            </div>
            <div className="field">
              <label>Reference / UTR / Cheque No.</label>
              <input className="input" placeholder="UTR or Cheque #" value={form.reference_no} onChange={(e) => setForm({ ...form, reference_no: e.target.value })} />
            </div>
            <div className="field">
              <label>Linked Lead (Optional)</label>
              <select className="select" value={form.lead} onChange={(e) => setForm({ ...form, lead: e.target.value })}>
                <option value="">-- None --</option>
                {leads.map((l) => (
                  <option key={l.id} value={l.id}>{l.lead_code} — {l.title}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Linked Invoice (Optional)</label>
              <select className="select" value={form.invoice} onChange={(e) => setForm({ ...form, invoice: e.target.value })}>
                <option value="">-- None --</option>
                {invoices.map((inv) => (
                  <option key={inv.id} value={inv.id}>{inv.invoice_number} (Open: {formatINR(inv.open_balance_inr)})</option>
                ))}
              </select>
            </div>
          </div>

          <div className="field">
            <label>Notes</label>
            <textarea className="textarea" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>

          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Recording...' : 'Record Payment'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
