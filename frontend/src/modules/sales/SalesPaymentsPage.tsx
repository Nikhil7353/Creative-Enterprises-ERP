import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BadgeCheck, CalendarClock, CheckCircle2, Clock3, Download, FileText, IndianRupee, Plus, Tag, Wallet } from 'lucide-react';
import { ApiError, api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  CustomDatePicker,
  DataTable,
  DetailDrawer,
  EmptyState,
  ErrorBanner,
  FilterBar,
  LoadingState,
  Modal,
  PageHeader,
  ProgressMeter,
  SelectDropdown,
  StatCard,
  TabPills,
} from '../../components/ui';
import type { CompanyItem, InvoiceItem, LeadItem, SalesPaymentCollectionItem, SalesPaymentsOverview } from '../../types/erp';
import { amountInWords } from './amountInWords';
import { formatDate, localToday, useNarrowScreen } from './leadUi';
import { Pager, pageOf } from './Pager';
import { downloadReceipt } from './quotationPdf';
import { PaidToField, UpiAppField } from './PaymentAccount';

type PaymentType = SalesPaymentCollectionItem['payment_type'];
type Method = SalesPaymentCollectionItem['method'];
type Status = SalesPaymentCollectionItem['status'];
type InvoiceRow = InvoiceItem & { customer?: number };

const PAYMENT_TYPES: PaymentType[] = ['Booking Advance', 'Invoice Payment', 'Milestone Payment'];
const PAYMENT_METHODS: Method[] = ['NEFT', 'RTGS', 'UPI', 'Cheque', 'Cash'];

const REFERENCE_LABEL: Record<Method, { label: string; noun: string; placeholder: string }> = {
  NEFT: { label: 'UTR number', noun: 'UTR number', placeholder: 'e.g. SBIN425361234567' },
  RTGS: { label: 'UTR number', noun: 'UTR number', placeholder: 'e.g. HDFCR52026122512345' },
  UPI: { label: 'UPI reference', noun: 'UPI reference', placeholder: '12-digit UPI reference' },
  Cheque: { label: 'Cheque number', noun: 'cheque number', placeholder: 'e.g. 004512, Bank of Maharashtra' },
  Cash: { label: 'Receipt number', noun: 'receipt number', placeholder: 'Optional' },
};

const PERIODS = ['All time', 'Today', 'Yesterday', 'This week', 'Last week', 'This month', 'Last month', 'Pick dates'] as const;
type Period = typeof PERIODS[number];

function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(y, m - 1, d + n);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function periodRange(period: Period, today: string): [string, string] {
  const [y, m, d] = today.split('-').map(Number);
  const weekday = (new Date(y, m - 1, d).getDay() + 6) % 7;
  const monthStart = `${y}-${String(m).padStart(2, '0')}-01`;
  if (period === 'Today') return [today, today];
  if (period === 'Yesterday') return [addDays(today, -1), addDays(today, -1)];
  if (period === 'This week') return [addDays(today, -weekday), today];
  if (period === 'Last week') return [addDays(today, -weekday - 7), addDays(today, -weekday - 1)];
  if (period === 'This month') return [monthStart, today];
  if (period === 'Last month') {
    const end = addDays(monthStart, -1);
    return [`${end.slice(0, 8)}01`, end];
  }
  return ['', ''];
}

/** "₹25,000" for whole rupees, "₹25,000.50" otherwise. */
function rupees(value: string | number | null | undefined): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return '₹0';
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

function daysBetween(from: string, to: string): number {
  const [ay, am, ad] = from.split('-').map(Number);
  const [by, bm, bd] = to.split('-').map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

/** A deliberate choice, so a payment is not left off its lead by mistake. */
const NO_LEAD = 'none';
/** Filter choice for payments saved before account names were kept. */
const NO_NAME = '__none';

const emptyForm = {
  customer: '',
  lead: '',
  invoice: '',
  payment_type: 'Booking Advance' as PaymentType,
  amount_inr: '',
  payment_date: '',
  method: 'NEFT' as Method,
  upi_app: '',
  paid_to: '',
  reference_no: '',
  notes: '',
};

export function SalesPaymentsPage() {
  const { user } = useAuth();
  const isOwner = Boolean(user?.roles.includes('Owner'));
  const { showSuccess, showError } = useToast();
  const isPhone = useNarrowScreen(640);
  const today = localToday();

  const [overview, setOverview] = useState<SalesPaymentsOverview | null>(null);
  const [companies, setCompanies] = useState<CompanyItem[]>([]);
  const [leads, setLeads] = useState<LeadItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [tab, setTab] = useState<'PAYMENTS' | 'INVOICES'>('PAYMENTS');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'' | Status>('');
  const [typeFilter, setTypeFilter] = useState<'' | PaymentType>('');
  const [accountFilter, setAccountFilter] = useState('');
  const [editDetails, setEditDetails] = useState<{ upi_app: string; paid_to: string; reference_no: string } | null>(null);
  const [detailErrors, setDetailErrors] = useState<Record<string, string>>({});
  const [period, setPeriod] = useState<Period>('All time');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [onDay, setOnDay] = useState('');
  const [page, setPage] = useState(1);
  const [invoicePage, setInvoicePage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const [selected, setSelected] = useState<SalesPaymentCollectionItem | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({ ...emptyForm });
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [linkTo, setLinkTo] = useState('');
  const [savingReceipt, setSavingReceipt] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();

  useEffect(() => { setLinkTo(''); setEditDetails(null); }, [selected?.id]);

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
      setSelected((current) => (current ? ov.collections.find((c) => c.id === current.id) || null : null));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load payments.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  /* ---------- the form ---------- */

  function openRecord(prefill: Partial<typeof emptyForm> = {}) {
    setForm({ ...emptyForm, payment_date: today, ...prefill });
    setFormErrors({});
    setModalOpen(true);
  }

  // "Record a payment" in a lead's or quotation's receipt window comes here with the customer filled in.
  useEffect(() => {
    if (loading || !searchParams.get('record')) return;
    const leadId = searchParams.get('lead') || '';
    const lead = leads.find((l) => String(l.id) === leadId);
    openRecord({ customer: searchParams.get('customer') || (lead?.company ? String(lead.company) : ''), lead: lead ? leadId : '' });
    setSearchParams({}, { replace: true });
  }, [loading, leads, searchParams]); // eslint-disable-line react-hooks/exhaustive-deps

  async function saveReceipt(payment: SalesPaymentCollectionItem) {
    setSavingReceipt(true);
    try {
      await downloadReceipt(payment);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to make the receipt. Try again.');
    } finally {
      setSavingReceipt(false);
    }
  }

  function recordForInvoice(inv: InvoiceRow) {
    const customerId = inv.customer ?? companies.find((c) => c.name === inv.customer_name)?.id;
    openRecord({
      customer: customerId ? String(customerId) : '',
      invoice: String(inv.id),
      payment_type: 'Invoice Payment',
      amount_inr: Number(inv.open_balance_inr) > 0 ? String(Number(inv.open_balance_inr)) : '',
    });
  }

  function updateForm(patch: Partial<typeof emptyForm>) {
    setForm((current) => ({ ...current, ...patch }));
    setFormErrors((current) => {
      const keys = Object.keys(patch).filter((key) => key in current);
      if (!keys.length) return current;
      const next = { ...current };
      keys.forEach((key) => delete next[key]);
      return next;
    });
  }

  const invoices = (overview?.invoices || []) as InvoiceRow[];
  const collections = overview?.collections || [];

  const companyLeads = form.customer ? leads.filter((l) => String(l.company) === form.customer) : leads;
  const companyInvoices = form.customer
    ? invoices.filter((inv) => (inv.customer != null ? String(inv.customer) === form.customer
      : inv.customer_name === companies.find((c) => String(c.id) === form.customer)?.name))
    : [];
  const sameReference = form.reference_no.trim()
    ? collections.find((c) => c.reference_no && c.reference_no.trim().toLowerCase() === form.reference_no.trim().toLowerCase())
    : undefined;

  function formProblems() {
    const problems: Record<string, string> = {};
    if (!form.customer) problems.customer = 'Pick the company that paid.';
    else if (!form.lead && !form.invoice && companyLeads.length > 0) problems.lead = 'Pick the lead this money is for, or choose “Not for a lead”.';
    const amount = Number(form.amount_inr);
    if (!form.amount_inr.trim() || !Number.isFinite(amount)) problems.amount_inr = 'Enter the amount received.';
    else if (amount <= 0) problems.amount_inr = 'The amount must be more than zero.';
    if (!form.payment_date) problems.payment_date = 'Pick the date the money came in.';
    else if (form.payment_date > today) problems.payment_date = 'The date cannot be in the future.';
    if (!form.paid_to.trim()) problems.paid_to = form.method === 'Cash' ? 'Say who took the cash.' : 'Say whose account received the money.';
    return problems;
  }

  async function saveDetails(e: React.FormEvent) {
    e.preventDefault();
    if (!selected || !editDetails) return;
    setSaving(true);
    try {
      const updated = await api.post<SalesPaymentCollectionItem>(`/sales/crm/payments/${selected.id}/details/`, editDetails);
      showSuccess(`${updated.collection_number} updated.`);
      setSelected(updated);
      setEditDetails(null);
      await loadData();
    } catch (err) {
      const data = err instanceof ApiError && err.data && typeof err.data === 'object' ? err.data as Record<string, unknown> : {};
      const fields: Record<string, string> = {};
      Object.entries(data).forEach(([key, val]) => { fields[key] = Array.isArray(val) ? String(val[0]) : String(val); });
      setDetailErrors(fields);
      if (!fields.paid_to && !fields.reference_no) showError(err instanceof Error ? err.message : 'Unable to save the details.');
    } finally {
      setSaving(false);
    }
  }

  async function linkLead(payment: SalesPaymentCollectionItem) {
    setSaving(true);
    try {
      const updated = await api.post<SalesPaymentCollectionItem>(`/sales/crm/payments/${payment.id}/link_lead/`, { lead: Number(linkTo) });
      showSuccess(`${rupees(updated.amount_inr)} now shows on ${updated.lead_code}.`);
      setSelected(updated);
      await loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to link this payment.');
    } finally {
      setSaving(false);
    }
  }

  async function handleRecord(e: React.FormEvent) {
    e.preventDefault();
    const problems = formProblems();
    setFormErrors(problems);
    if (Object.keys(problems).length) return;
    setSaving(true);
    try {
      const created = await api.post<SalesPaymentCollectionItem>('/sales/crm/payments/', {
        customer: Number(form.customer),
        lead: Number(form.lead) || null,
        invoice: form.invoice ? Number(form.invoice) : null,
        payment_type: form.payment_type,
        amount_inr: Number(form.amount_inr).toFixed(2),
        payment_date: form.payment_date,
        method: form.method,
        upi_app: form.method === 'UPI' ? form.upi_app : '',
        paid_to: form.paid_to.trim(),
        reference_no: form.reference_no.trim(),
        notes: form.notes.trim(),
      });
      showSuccess(created.status === 'Pending Verification'
        ? `${rupees(created.amount_inr)} recorded as ${created.collection_number}. The Owner will verify it.`
        : `${rupees(created.amount_inr)} recorded as ${created.collection_number}.`);
      setModalOpen(false);
      setSelected(created); // its receipt can be downloaded from here
      await loadData();
    } catch (err) {
      const data = err instanceof ApiError && err.data && typeof err.data === 'object' ? err.data as Record<string, unknown> : {};
      const fields: Record<string, string> = {};
      Object.entries(data).forEach(([key, val]) => { if (Array.isArray(val) && val.length) fields[key] = String(val[0]); });
      setFormErrors(fields);
      showError(err instanceof Error ? err.message : 'Unable to record the payment.');
    } finally {
      setSaving(false);
    }
  }

  /* ---------- lists ---------- */

  const [dateFrom, dateTo] = onDay ? [onDay, onDay] : period === 'Pick dates' ? [customFrom, customTo] : periodRange(period, today);

  const filteredPayments = useMemo(() => collections.filter((c) => {
    if (statusFilter && c.status !== statusFilter) return false;
    if (typeFilter && c.payment_type !== typeFilter) return false;
    if (accountFilter && (accountFilter === NO_NAME ? c.paid_to : c.paid_to !== accountFilter)) return false;
    if (dateFrom && c.payment_date < dateFrom) return false;
    if (dateTo && c.payment_date > dateTo) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const hay = `${c.collection_number} ${c.customer_name} ${c.reference_no} ${c.method_label} ${c.paid_to} ${c.payment_type} ${c.lead_code} ${c.invoice_number} ${c.notes}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }), [collections, statusFilter, typeFilter, accountFilter, dateFrom, dateTo, search]);

  const filteredInvoices = invoices
    .filter((inv) => {
      if (!search.trim()) return true;
      const q = search.trim().toLowerCase();
      return `${inv.invoice_number} ${inv.customer_name} ${inv.order_number} ${inv.project_code} ${inv.status}`.toLowerCase().includes(q);
    })
    .sort((a, b) => Number(b.open_balance_inr) - Number(a.open_balance_inr) || (a.due_date || '').localeCompare(b.due_date || ''));

  const paymentFiltersOn = Boolean(statusFilter || typeFilter || accountFilter || period !== 'All time' || onDay || search);

  // Any filter change starts again at page 1.
  useEffect(() => { setPage(1); }, [statusFilter, typeFilter, accountFilter, dateFrom, dateTo, search]);
  useEffect(() => { setInvoicePage(1); }, [search]);
  const visiblePayments = pageOf(filteredPayments, page, pageSize);
  const visibleInvoices = pageOf(filteredInvoices, invoicePage, pageSize);
  function clearFilters() {
    setStatusFilter('');
    setTypeFilter('');
    setAccountFilter('');
    setPeriod('All time');
    setCustomFrom('');
    setCustomTo('');
    setOnDay('');
    setSearch('');
  }

  function statusLabel(status: Status) {
    if (status === 'Pending Verification') return isOwner ? 'To verify' : 'Waiting for Owner';
    if (status === 'Verified') return 'Verified';
    return 'Received';
  }

  function StatusPill({ status }: { status: Status }) {
    const tone = status === 'Pending Verification' ? 'is-pending' : status === 'Verified' ? 'is-verified' : 'is-received';
    const Icon = status === 'Pending Verification' ? Clock3 : BadgeCheck;
    return <span className={`pay-status ${tone}`}><Icon size={12} aria-hidden="true" />{statusLabel(status)}</span>;
  }

  function leadLink(c: SalesPaymentCollectionItem) {
    if (!c.lead_code) return null;
    return c.lead
      ? <Link className="pay-lead-link" to={`/sales/leads?lead=${c.lead}`} onClick={(e) => e.stopPropagation()}>{c.lead_code}</Link>
      : <span>{c.lead_code}</span>;
  }

  if (loading && !overview) return <LoadingState label="Loading payments…" />;
  if (error && !overview) return <ErrorBanner message={error} onRetry={loadData} />;
  if (!overview) return null;

  const { kpis } = overview;
  const pending = collections.filter((c) => c.status === 'Pending Verification');
  const pendingTotal = pending.reduce((sum, c) => sum + Number(c.amount_inr), 0);
  const invoicedNum = Number(kpis.total_invoiced_inr || 0);
  const paidNum = Number(kpis.total_invoice_paid_inr || 0);
  const recoveryPct = invoicedNum > 0 ? Math.round((paidNum / invoicedNum) * 100) : 0;
  const openReceivable = Number(kpis.open_receivables_inr || 0);
  const ref = REFERENCE_LABEL[form.method];
  const sel = selected;
  const accountNames = [...new Set(collections.map((c) => c.paid_to).filter(Boolean))].sort();
  const canEditDetails = Boolean(sel && (isOwner || sel.status !== 'Verified'));
  const linkable = sel && !sel.lead ? leads.filter((l) => l.company === sel.customer) : [];
  const tabPills = (
    <TabPills
      ariaLabel="Payments or invoices"
      active={tab}
      onChange={setTab}
      items={[
        { key: 'PAYMENTS', label: 'Payments received', count: collections.length },
        { key: 'INVOICES', label: 'Invoices', count: invoices.length },
      ]}
    />
  );

  return (
    <div>
      <PageHeader
        title="Payments"
        meta={
          <span className="lead-summary">
            <strong>{collections.length === 1 ? '1 payment' : `${collections.length} payments`}</strong>
            {' · '}{rupees(kpis.sales_collections_inr)} received
            {openReceivable > 0 && <>{' · '}{rupees(kpis.open_receivables_inr)} due</>}
            {pending.length > 0 && (
              <>
                {' · '}
                {isOwner ? (
                  <Link className="pay-summary-pending" to="/admin/receivables">{pending.length} to verify ({rupees(pendingTotal)})</Link>
                ) : (
                  <button type="button" className="pay-summary-pending" aria-pressed={statusFilter === 'Pending Verification'}
                    onClick={() => { setTab('PAYMENTS'); setStatusFilter((v) => (v === 'Pending Verification' ? '' : 'Pending Verification')); }}>
                    {pending.length} waiting for Owner
                  </button>
                )}
              </>
            )}
          </span>
        }
        actions={
          <button type="button" className="btn btn-primary" onClick={() => openRecord()}>
            <Plus size={16} aria-hidden="true" />
            <span>Record payment</span>
          </button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={loadData} />}

      <div className="kpi-grid pay-kpis stat-strip">
        <StatCard
          label="Payments received"
          value={rupees(kpis.sales_collections_inr)}
          sub={pending.length
            ? `${kpis.collections_count} payment${kpis.collections_count === 1 ? '' : 's'} · ${pending.length} ${isOwner ? 'to verify' : 'waiting for Owner'}`
            : `${kpis.collections_count} payment${kpis.collections_count === 1 ? '' : 's'}`}
          icon={Wallet}
          tone="green"
          onClick={() => setTab('PAYMENTS')}
        />
        <StatCard
          label="Order value"
          value={rupees(kpis.order_value_inr)}
          sub="Agreed with customers"
          icon={CheckCircle2}
          tone="blue"
        />
        <StatCard
          label="Still due"
          value={rupees(kpis.open_receivables_inr)}
          sub={openReceivable > 0 ? 'Customers still have to pay' : 'Nothing pending'}
          icon={IndianRupee}
          alert={openReceivable > 0}
          tone="orange"
        />
        <StatCard
          label="Invoiced"
          value={rupees(kpis.total_invoiced_inr)}
          sub={invoicedNum > 0 ? `${kpis.invoices_count} invoice${kpis.invoices_count === 1 ? '' : 's'} · ${recoveryPct}% paid` : 'No invoices yet'}
          icon={FileText}
          tone="blue"
          onClick={() => setTab('INVOICES')}
        />
      </div>

      {tab === 'PAYMENTS' ? (
        <>
          <FilterBar
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search company, receipt, UTR, lead…"
            tabs={tabPills}
            activeFilters={[statusFilter, typeFilter, accountFilter, period !== 'All time' ? period : '', onDay].filter(Boolean).length}
            filters={
              <>
                <SelectDropdown
                  ariaLabel="Status"
                  icon={BadgeCheck}
                  value={statusFilter}
                  defaultValue=""
                  searchable={false}
                  minWidth={150}
                  onChange={(v) => setStatusFilter(v as '' | Status)}
                  options={[
                    { value: '', label: 'Any status' },
                    { value: 'Pending Verification', label: isOwner ? 'To verify' : 'Waiting for Owner' },
                    { value: 'Verified', label: 'Verified' },
                    { value: 'Collected', label: 'Received' },
                  ]}
                />
                <SelectDropdown
                  ariaLabel="Kind of payment"
                  icon={Tag}
                  value={typeFilter}
                  defaultValue=""
                  searchable={false}
                  minWidth={150}
                  onChange={(v) => setTypeFilter(v as '' | PaymentType)}
                  options={[{ value: '', label: 'Any kind' }, ...PAYMENT_TYPES.map((t) => ({ value: t, label: t }))]}
                />
                {accountNames.length > 0 && (
                  <SelectDropdown
                    ariaLabel="Account"
                    icon={Wallet}
                    value={accountFilter}
                    defaultValue=""
                    searchable={accountNames.length > 6}
                    minWidth={150}
                    onChange={setAccountFilter}
                    options={[{ value: '', label: 'Any account' }, ...accountNames.map((n) => ({ value: n, label: n })),
                      ...(collections.some((c) => !c.paid_to) ? [{ value: NO_NAME, label: 'Not recorded' }] : [])]}
                  />
                )}
                <SelectDropdown
                  ariaLabel="When"
                  icon={CalendarClock}
                  value={period}
                  defaultValue="All time"
                  searchable={false}
                  minWidth={140}
                  onChange={(v) => { setPeriod(v as Period); if (v !== 'All time') setOnDay(''); }}
                  options={PERIODS.map((p) => ({ value: p, label: p === 'Pick dates' ? 'Pick dates…' : p }))}
                />
                {period === 'Pick dates' && (
                  <>
                    <label className="row-actions act-range">
                      From
                      <CustomDatePicker compact ariaLabel="From date" value={customFrom} max={customTo || today} onChange={setCustomFrom} />
                    </label>
                    <label className="row-actions act-range">
                      To
                      <CustomDatePicker compact ariaLabel="To date" value={customTo} min={customFrom || undefined} max={today} onChange={setCustomTo} />
                    </label>
                  </>
                )}
                {period !== 'Pick dates' && (
                  <CustomDatePicker compact ariaLabel="On this day" placeholder="On a day…" value={onDay} max={today}
                    onChange={(d) => { setOnDay(d); if (d) setPeriod('All time'); }} />
                )}
                {paymentFiltersOn && <button type="button" className="btn btn-secondary btn-sm" onClick={clearFilters}>Clear</button>}
              </>
            }
            rightSlot={
              <span className="muted pay-shown">
                {filteredPayments.length} shown · {rupees(filteredPayments.reduce((s, c) => s + Number(c.amount_inr), 0))}
              </span>
            }
          />

          {collections.length === 0 ? (
            <EmptyState
              title="No payments recorded yet"
              description="When a customer pays a booking advance or an invoice, record it here with the name of the account it reached."
              action={<button type="button" className="btn btn-primary" onClick={() => openRecord()}><IndianRupee size={15} /><span>Record payment</span></button>}
            />
          ) : filteredPayments.length === 0 ? (
            <EmptyState
              title="No payments match"
              description="Nothing matches these filters."
              action={<button type="button" className="btn btn-secondary" onClick={clearFilters}>Clear filters</button>}
            />
          ) : isPhone ? (
            <ul className="pay-list">
              {visiblePayments.map((c) => (
                <li key={c.id}>
                  <button type="button" className="pay-card" onClick={() => setSelected(c)}>
                    <span className="pay-card-top">
                      <strong className="pay-card-company">{c.customer_name}</strong>
                      <strong className="num pay-amount">{rupees(c.amount_inr)}</strong>
                    </span>
                    <span className="pay-card-meta">
                      {c.payment_type} · {c.method_label}{c.paid_to ? ` to ${c.paid_to}` : ''} · {formatDate(c.payment_date)}
                    </span>
                    <span className="pay-card-foot">
                      <span className="pay-card-code">{c.collection_number}{c.lead_code ? ` · ${c.lead_code}` : ''}</span>
                      <StatusPill status={c.status} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <DataTable<SalesPaymentCollectionItem>
              rows={visiblePayments}
              rowKey={(c) => c.id}
              onRowClick={(c) => setSelected(c)}
              columns={[
                {
                  key: 'date',
                  header: 'Date',
                  render: (c) => <span className="pay-date">{formatDate(c.payment_date)}</span>,
                },
                {
                  key: 'company',
                  header: 'Company',
                  render: (c) => (
                    <span className="pay-company">
                      <strong>{c.customer_name}</strong>
                      <span className="pay-sub">{c.collection_number}{c.lead_code && <> · {leadLink(c)}</>}{c.invoice_number && ` · ${c.invoice_number}`}</span>
                    </span>
                  ),
                },
                { key: 'type', header: 'Kind', render: (c) => <span className="pay-kind">{c.payment_type}</span> },
                {
                  key: 'method',
                  header: 'Paid by',
                  render: (c) => (
                    <span className="pay-method">
                      <strong>{c.method_label}</strong>
                      {c.paid_to && <span className="pay-sub">to {c.paid_to}</span>}
                      {c.reference_no && <span className="pay-sub">{c.reference_no}</span>}
                    </span>
                  ),
                },
                ...(isOwner ? [{
                  key: 'by',
                  header: 'Recorded by',
                  render: (c: SalesPaymentCollectionItem) => <span className="pay-kind">{c.recorded_by_name || '—'}</span>,
                }] : []),
                {
                  key: 'amt',
                  header: 'Amount',
                  align: 'right',
                  render: (c) => <strong className="num pay-amount">{rupees(c.amount_inr)}</strong>,
                },
                { key: 'status', header: 'Status', render: (c) => <StatusPill status={c.status} /> },
              ]}
            />
          )}
          <Pager page={page} pageSize={pageSize} total={filteredPayments.length} onPage={setPage} onPageSize={setPageSize} noun="payments" />
        </>
      ) : (
        <>
          {invoices.length > 0 && (
            <div className="pay-invoice-summary">
              <div className="pay-invoice-figures">
                <span>Invoice collection</span>
                <span className="num">{rupees(paidNum)} of {rupees(invoicedNum)} ({recoveryPct}%)</span>
              </div>
              <ProgressMeter value={paidNum} max={Math.max(1, invoicedNum)} color="#15803d" height={8} />
            </div>
          )}
          <FilterBar search={search} onSearchChange={setSearch} searchPlaceholder="Search invoice, company, order…" tabs={tabPills} />
          <DataTable<InvoiceRow>
            rows={visibleInvoices}
            rowKey={(inv) => inv.id}
            emptyTitle="No invoices yet"
            emptyDescription="Invoices made by Finance for your orders show here with what is still due."
            columns={[
              {
                key: 'inv',
                header: 'Invoice',
                render: (inv) => (
                  <span className="pay-company">
                    <strong>{inv.invoice_number}</strong>
                    <span className="pay-sub">{inv.order_number}{inv.project_code ? ` · ${inv.project_code}` : ''}</span>
                  </span>
                ),
              },
              { key: 'cust', header: 'Company', render: (inv) => <span className="pay-kind">{inv.customer_name}</span> },
              {
                key: 'due',
                header: 'Due',
                render: (inv) => {
                  const late = inv.due_date && Number(inv.open_balance_inr) > 0 ? daysBetween(inv.due_date, today) : 0;
                  return (
                    <span className="pay-company">
                      <span>{inv.due_date ? formatDate(inv.due_date) : '—'}</span>
                      {late > 0
                        ? <span className="pay-late">{late} day{late === 1 ? '' : 's'} late</span>
                        : <span className="pay-sub">Issued {formatDate(inv.issued_date)}</span>}
                    </span>
                  );
                },
              },
              { key: 'total', header: 'Total (with GST)', align: 'right', render: (inv) => <span className="num">{rupees(inv.total_amount_inr)}</span> },
              { key: 'paid', header: 'Received', align: 'right', render: (inv) => <span className="num pay-green">{rupees(inv.paid_amount_inr)}</span> },
              {
                key: 'bal',
                header: 'Still due',
                align: 'right',
                render: (inv) => (
                  <strong className={`num ${Number(inv.open_balance_inr) > 0 ? 'pay-orange' : 'pay-green'}`}>
                    {Number(inv.open_balance_inr) > 0 ? rupees(inv.open_balance_inr) : 'Paid'}
                  </strong>
                ),
              },
              {
                key: 'act',
                header: '',
                render: (inv) => (Number(inv.open_balance_inr) > 0 ? (
                  <button type="button" className="btn btn-secondary btn-sm pay-row-btn" onClick={() => recordForInvoice(inv)}>
                    <Plus size={13} aria-hidden="true" /> Record payment
                  </button>
                ) : null),
              },
            ]}
          />
          <Pager page={invoicePage} pageSize={pageSize} total={filteredInvoices.length} onPage={setInvoicePage} onPageSize={setPageSize} noun="invoices" />
        </>
      )}

      <DetailDrawer
        open={Boolean(sel)}
        onClose={() => setSelected(null)}
        title={sel ? `${rupees(sel.amount_inr)} from ${sel.customer_name}` : ''}
        subtitle={sel ? `${sel.collection_number} · ${sel.payment_type}` : undefined}
        badge={sel ? <StatusPill status={sel.status} /> : null}
        footer={sel ? (
          <div className="lead-drawer-footer">
            <button type="button" className="btn btn-secondary" disabled={savingReceipt} onClick={() => void saveReceipt(sel)}>
              <Download size={14} aria-hidden="true" /> {savingReceipt ? 'Making…' : 'Download receipt'}
            </button>
            {isOwner && sel.status === 'Pending Verification' && (
              <Link className="btn btn-primary lead-drawer-primary" to="/admin/receivables">
                <BadgeCheck size={14} aria-hidden="true" /> Verify in Receivables
              </Link>
            )}
          </div>
        ) : null}
      >
        {sel && (
          <>
            <div className="lead-details-card pay-amount-card">
              <div className="lead-detail-label">Amount received</div>
              <div className="pay-big num">{rupees(sel.amount_inr)}</div>
              <div className="pay-words">{amountInWords(sel.amount_inr)}</div>
            </div>

            {sel.status === 'Pending Verification' && (
              <div className="pay-wait-note">
                <Clock3 size={15} aria-hidden="true" />
                {isOwner
                  ? <span>Recorded by {sel.recorded_by_name || 'a salesperson'}. Check it against the bank statement, then verify it in Receivables.</span>
                  : <span>Waiting for the Owner to check this against the bank. You'll get a notification when it is verified.</span>}
              </div>
            )}

            <div className="lead-details-card">
              <div><div className="lead-detail-label">Date</div><div className="lead-detail-value">{formatDate(sel.payment_date)}</div></div>
              <div><div className="lead-detail-label">Paid by</div><div className="lead-detail-value">{sel.method_label}</div></div>
              <div><div className="lead-detail-label">{sel.method === 'Cash' ? 'Cash received by' : 'Paid to'}</div><div className="lead-detail-value">{sel.paid_to || 'Not recorded'}</div></div>
              <div><div className="lead-detail-label">{REFERENCE_LABEL[sel.method]?.label || 'Reference'}</div><div className="lead-detail-value">{sel.reference_no || 'Not added yet'}</div></div>
              {sel.lead_code && <div><div className="lead-detail-label">Lead</div><div className="lead-detail-value">{leadLink(sel)}</div></div>}
              {sel.order_number && <div><div className="lead-detail-label">Order</div><div className="lead-detail-value">{sel.order_number}</div></div>}
              {sel.invoice_number && <div><div className="lead-detail-label">Invoice</div><div className="lead-detail-value">{sel.invoice_number}</div></div>}
              <div className="lead-detail-wide">
                <div className="lead-detail-label">Recorded by</div>
                <div className="lead-detail-value">{sel.recorded_by_name || '—'}<span className="muted"> · {new Date(sel.created_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span></div>
              </div>
            </div>

            {canEditDetails && (editDetails ? (
              <form className="pay-details-form" onSubmit={saveDetails} noValidate>
                {sel.method === 'UPI' && <UpiAppField id="edit-upi-app" value={editDetails.upi_app} onChange={(upi_app) => setEditDetails({ ...editDetails, upi_app })} />}
                <PaidToField id="edit-paid-to" value={editDetails.paid_to} cash={sel.method === 'Cash'} required error={detailErrors.paid_to}
                  onChange={(paid_to) => setEditDetails({ ...editDetails, paid_to })} />
                <div className="field">
                  <label htmlFor="edit-ref">{REFERENCE_LABEL[sel.method]?.label || 'Reference'} <span className="muted">(optional)</span></label>
                  <input id="edit-ref" className="input" value={editDetails.reference_no} placeholder={REFERENCE_LABEL[sel.method]?.placeholder}
                    onChange={(e) => setEditDetails({ ...editDetails, reference_no: e.target.value })} />
                  {detailErrors.reference_no && <small className="field-error">{detailErrors.reference_no}</small>}
                </div>
                <div className="row-actions" style={{ gap: 8 }}>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditDetails(null)}>Cancel</button>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>{saving ? 'Saving…' : 'Save details'}</button>
                </div>
              </form>
            ) : (
              <button type="button" className="lead-link-btn pay-edit-details"
                onClick={() => { setDetailErrors({}); setEditDetails({ upi_app: sel.upi_app, paid_to: sel.paid_to, reference_no: sel.reference_no }); }}>
                {sel.reference_no && sel.paid_to ? 'Correct these details' : `Add ${[!sel.paid_to && 'account name', !sel.reference_no && (REFERENCE_LABEL[sel.method]?.noun || 'reference')].filter(Boolean).join(' and ')}`}
              </button>
            ))}

            {!sel.lead && linkable.length > 0 && (
              <div className="pay-link">
                <div><strong>Not linked to a lead</strong><p>That is why the lead still shows ₹0 received. Pick the lead this money is for.</p></div>
                <SelectDropdown ariaLabel="Lead for this payment" value={linkTo} placeholder="Pick the lead…" searchable
                  options={linkable.map((l) => ({ value: String(l.id), label: `${l.lead_code} — ${l.title}`, subtext: l.stage }))} onChange={setLinkTo} />
                <button type="button" className="btn btn-primary btn-sm" disabled={!linkTo || saving} onClick={() => void linkLead(sel)}>{saving ? 'Linking…' : 'Link payment'}</button>
              </div>
            )}

            {sel.notes && (
              <>
                <div className="lead-section-label">Notes</div>
                <div className="lead-notes-card"><p className="lead-notes-text">{sel.notes}</p></div>
              </>
            )}
          </>
        )}
      </DetailDrawer>

      <Modal open={modalOpen} onClose={() => { if (!saving) setModalOpen(false); }} title="Record payment">
        <form onSubmit={handleRecord} noValidate className="lead-form">
          <section className="lead-form-section">
            <h3 className="lead-form-heading"><span>1</span> Who paid</h3>
            <div className="form-grid">
              <div className="field">
                <label>Company *</label>
                <SelectDropdown
                  ariaLabel="Company"
                  value={form.customer}
                  placeholder="Pick the company…"
                  searchable
                  options={companies.map((c) => ({ value: String(c.id), label: c.name, subtext: c.company_type }))}
                  onChange={(value) => {
                    const theirs = leads.filter((l) => String(l.company) === value && l.stage !== 'Lost');
                    const keep = theirs.some((l) => String(l.id) === form.lead) ? form.lead : '';
                    updateForm({ customer: value, lead: keep || (theirs.length === 1 ? String(theirs[0].id) : ''), invoice: '' });
                  }}
                />
                {formErrors.customer && <small className="field-error">{formErrors.customer}</small>}
              </div>
              <div className="field">
                <label>Lead{companyLeads.length > 0 && !form.invoice && form.customer ? ' *' : <span className="muted"> (optional)</span>}</label>
                <SelectDropdown
                  ariaLabel="Lead"
                  value={form.lead}
                  placeholder={form.customer && companyLeads.length === 0 ? 'No leads for this company' : 'Pick the lead…'}
                  searchable
                  options={[...(form.customer && companyLeads.length ? [{ value: NO_LEAD, label: 'Not for a lead', subtext: 'It will not show as paid on any lead', keywords: 'none other' }] : []), ...companyLeads.map((l) => ({
                    value: String(l.id),
                    label: `${l.lead_code} — ${l.title}`,
                    subtext: form.customer ? l.stage : (l.company_display_name || l.company_name),
                    keywords: `${l.company_display_name} ${l.company_name}`,
                  }))]}
                  onChange={(value) => {
                    const lead = leads.find((l) => String(l.id) === value);
                    updateForm({ lead: value, ...(lead?.company && !form.customer ? { customer: String(lead.company) } : {}) });
                  }}
                />
                {formErrors.lead && <small className="field-error">{formErrors.lead}</small>}
              </div>
            </div>
            <div className="form-grid">
              <div className="field">
                <label>Kind of payment *</label>
                <SelectDropdown ariaLabel="Kind of payment" value={form.payment_type} searchable={false} highlightWhenSet={false}
                  options={PAYMENT_TYPES.map((t) => ({ value: t, label: t }))}
                  onChange={(value) => updateForm({ payment_type: value as PaymentType })} />
              </div>
              {(companyInvoices.length > 0 || form.payment_type === 'Invoice Payment') && (
                <div className="field">
                  <label>Invoice {form.payment_type !== 'Invoice Payment' && <span className="muted">(optional)</span>}</label>
                  <SelectDropdown
                    ariaLabel="Invoice"
                    value={form.invoice}
                    placeholder={!form.customer ? 'Pick the company first' : companyInvoices.length ? 'Pick the invoice…' : 'No invoices for this company'}
                    disabled={!companyInvoices.length}
                    options={companyInvoices.map((inv) => ({
                      value: String(inv.id),
                      label: inv.invoice_number,
                      subtext: `${rupees(inv.open_balance_inr)} still due`,
                    }))}
                    onChange={(value) => updateForm({ invoice: value })}
                  />
                  {formErrors.invoice && <small className="field-error">{formErrors.invoice}</small>}
                </div>
              )}
            </div>
          </section>

          <section className="lead-form-section">
            <h3 className="lead-form-heading"><span>2</span> The payment</h3>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="pay-amount">Amount received *</label>
                <div className="prod-rupee-input">
                  <span aria-hidden="true">₹</span>
                  <input id="pay-amount" className="input" type="number" inputMode="decimal" min="0" step="0.01" placeholder="e.g. 25000"
                    value={form.amount_inr} aria-invalid={Boolean(formErrors.amount_inr)}
                    onChange={(e) => updateForm({ amount_inr: e.target.value })} />
                </div>
                {formErrors.amount_inr
                  ? <small className="field-error">{formErrors.amount_inr}</small>
                  : Number(form.amount_inr) > 0 && <small className="pay-words-hint">{amountInWords(form.amount_inr)}</small>}
              </div>
              <div className="field">
                <label>Date received *</label>
                <CustomDatePicker ariaLabel="Date received" value={form.payment_date} max={today}
                  onChange={(value) => updateForm({ payment_date: value })} />
                <div className="pay-date-chips">
                  <button type="button" className={`lead-quick-chip${form.payment_date === today ? ' active' : ''}`} onClick={() => updateForm({ payment_date: today })}>Today</button>
                  <button type="button" className={`lead-quick-chip${form.payment_date === addDays(today, -1) ? ' active' : ''}`} onClick={() => updateForm({ payment_date: addDays(today, -1) })}>Yesterday</button>
                </div>
                {formErrors.payment_date && <small className="field-error">{formErrors.payment_date}</small>}
              </div>
            </div>
            <div className="field">
              <label id="pay-method-label">Paid by *</label>
              <div className="pay-methods" role="radiogroup" aria-labelledby="pay-method-label">
                {PAYMENT_METHODS.map((m) => (
                  <button key={m} type="button" role="radio" aria-checked={form.method === m}
                    className={`pay-method-chip${form.method === m ? ' active' : ''}`}
                    onClick={() => updateForm({ method: m, reference_no: form.reference_no })}>
                    {m}
                  </button>
                ))}
              </div>
            </div>
            <div className="form-grid">
              {form.method === 'UPI' && <UpiAppField id="pay-upi-app" value={form.upi_app} onChange={(upi_app) => updateForm({ upi_app })} />}
              <PaidToField id="pay-paid-to" value={form.paid_to} cash={form.method === 'Cash'} required error={formErrors.paid_to}
                onChange={(paid_to) => updateForm({ paid_to })} />
            </div>
            <div className="field">
              <label htmlFor="pay-ref">{ref.label} <span className="muted">(optional, you can add it later)</span></label>
              <input id="pay-ref" className="input" placeholder={ref.placeholder} value={form.reference_no}
                aria-invalid={Boolean(formErrors.reference_no)}
                onChange={(e) => updateForm({ reference_no: e.target.value })} />
              {formErrors.reference_no && <small className="field-error">{formErrors.reference_no}</small>}
              {!formErrors.reference_no && sameReference && (
                <small className="pay-dup-warning">
                  {sameReference.collection_number} ({rupees(sameReference.amount_inr)}, {sameReference.customer_name}) already has this reference. Make sure it is not recorded twice.
                </small>
              )}
            </div>
            <div className="field">
              <label htmlFor="pay-notes">Notes</label>
              <textarea id="pay-notes" className="textarea" rows={2} placeholder="e.g. 50% advance against PO 4512"
                value={form.notes} onChange={(e) => updateForm({ notes: e.target.value })} />
            </div>
          </section>

          {!isOwner && (
            <p className="act-form-hint">The Owner checks every payment against the bank before it is marked verified.</p>
          )}

          <div className="row-actions product-form-footer">
            <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => setModalOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Record payment'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

