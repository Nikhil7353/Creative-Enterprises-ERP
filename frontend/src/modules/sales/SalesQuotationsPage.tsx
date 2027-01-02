import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  BadgeCheck, CalendarClock, CheckCircle2, Clock3, CopyPlus, Download, History, Pencil, Plus, Printer, ReceiptIndianRupee, Send, ThumbsUp, Trash2, Undo2, Users,
} from 'lucide-react';
import { ApiError, api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  CustomDatePicker, DataTable, DetailDrawer, EmptyState, ErrorBanner, FilterBar, LoadingState, Modal, PageHeader, SelectDropdown, StatusBadge,
} from '../../components/ui';
import type { LeadItem, ProductItem, QuotationItem, UnitItem } from '../../types/erp';
import { QuickProjectModal } from './QuickAddDialogs';
import { QuotationSettingsPanel } from './QuotationSettingsPanel';
import { downloadQuotationPdf, quotationFileName } from './quotationPdf';
import { MoreMenu } from './MoreMenu';
import { PaymentReceiptDialog } from './PaymentReceiptDialog';
import { isOwner } from '../../config/rbac';
import { QuotationDecisionDialog, announceApprovalsChanged, type QuoteDecision } from '../admin/QuotationDecisionDialog';
import { amountInWords } from './amountInWords';
import { formatDate, localToday, useNarrowScreen } from './leadUi';
import { Pager, pageOf } from './Pager';

type Quotation = QuotationItem;
interface Project { id: number; project_code: string; customer: number; customer_name: string; title: string; owner: number; owner_name: string; }
type Section = 'ALL' | 'MINE' | 'NEW' | 'SETTINGS';
type StatusFilter = '' | 'Draft' | 'SENT_BACK' | 'Submitted' | 'Approved' | 'Accepted';

const blankForm = {
  project: '', lead: '', product: '', title: '', size: '', quantity: '1', unit: '', rate: '', deliveryDate: '', notes: '',
  enquiry_ref: '', enquiry_date: '', delivery_term: '', despatch_mode: 'Transport', vendor_code: '',
  payment_mode: 'Bank Transfer, DD', payment_term: '', quote_validity: '', destination: '', ship_to: '',
};
type QuoteForm = typeof blankForm;
type ExtraLine = { description: string; amount: string };

const VALIDITY_CHOICES = ['7 days', '15 days', '30 days'];
const PERIODS = ['All time', 'Today', 'Yesterday', 'This week', 'Last week', 'This month', 'Last month', 'Pick dates'] as const;
type Period = typeof PERIODS[number];

const extrasTotal = (rows: Array<{ amount: string }>) => rows.reduce((total, row) => total + Number(row.amount || 0), 0);
const roundPaise = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

function asList<T>(response: unknown): T[] {
  if (Array.isArray(response)) return response as T[];
  if (response && typeof response === 'object') {
    const value = response as { results?: unknown; data?: unknown };
    if (Array.isArray(value.results)) return value.results as T[];
    if (Array.isArray(value.data)) return value.data as T[];
  }
  return [];
}

/** "₹25,000" for whole rupees, "₹25,000.50" otherwise. */
function rupees(value: string | number | null | undefined): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return '₹0';
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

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

/** The local calendar day of a timestamp, as YYYY-MM-DD. */
function localDay(iso: string): string {
  const date = new Date(iso);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function when(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

const ref = (quote: Quotation) => `${quote.quote_number} v${quote.version}`;
const isSentBack = (quote: Quotation) => quote.status === 'Draft' && Boolean(quote.rejection_reason);

export function SalesQuotationsPage() {
  const { user } = useAuth();
  const { showSuccess, showError } = useToast();
  const ownerView = isOwner(user);
  const isPhone = useNarrowScreen(640);
  const today = localToday();
  const [searchParams, setSearchParams] = useSearchParams();

  const [section, setSection] = useState<Section>('ALL');
  const [quotes, setQuotes] = useState<Quotation[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [units, setUnits] = useState<UnitItem[]>([]);
  const [leads, setLeads] = useState<LeadItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('');
  const [customerFilter, setCustomerFilter] = useState('');
  const [period, setPeriod] = useState<Period>('All time');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [onDay, setOnDay] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const [form, setForm] = useState<QuoteForm>(blankForm);
  const [extras, setExtras] = useState<ExtraLine[]>([]);
  const [editing, setEditing] = useState<Quotation | null>(null);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [sendingForApproval, setSendingForApproval] = useState(false);
  const [quickProject, setQuickProject] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [savingPdf, setSavingPdf] = useState<number | null>(null);
  const [receiptQuote, setReceiptQuote] = useState<Quotation | null>(null);
  const [decision, setDecision] = useState<{ quote: Quotation; decision: QuoteDecision } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Quotation | null>(null);
  const [confirmRevise, setConfirmRevise] = useState<Quotation | null>(null);
  const deepLinkDone = useRef(false);

  async function loadData() {
    setLoading(true);
    setError('');
    try {
      const [quoteRows, projectRows, productRows, unitRows, leadRows] = await Promise.all([
        api.get<Quotation[]>('/sales/quotations/'),
        api.get<Project[]>('/projects/list/'),
        api.get<ProductItem[]>('/masters/products/'),
        api.get<UnitItem[]>('/masters/units/'),
        api.get<LeadItem[]>('/sales/crm/leads/').catch(() => [] as LeadItem[]),
      ]);
      setQuotes(asList<Quotation>(quoteRows));
      setProjects(asList<Project>(projectRows));
      setProducts(asList<ProductItem>(productRows).filter((product) => product.is_active));
      setUnits(asList<UnitItem>(unitRows));
      setLeads(asList<LeadItem>(leadRows));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load quotations.');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void loadData(); }, []);

  function replaceQuote(updated: Quotation) {
    setQuotes((current) => current.map((q) => (q.id === updated.id ? updated : q)));
  }

  /* ---------- deep links: ?quote=<id> opens it, ?new=1&lead=<id> starts a quotation for that lead ---------- */

  useEffect(() => {
    if (loading || deepLinkDone.current) return;
    const quoteParam = searchParams.get('quote');
    const leadParam = searchParams.get('lead');
    const wantsNew = searchParams.get('new') === '1';
    if (!quoteParam && !wantsNew) return;
    deepLinkDone.current = true;
    if (quoteParam) {
      const found = quotes.find((q) => String(q.id) === quoteParam);
      if (found) {
        setSection('ALL');
        setSelectedId(found.id);
      } else {
        showError('That quotation was deleted or is not in your list.');
      }
    } else {
      const lead = leads.find((l) => String(l.id) === leadParam);
      startNew(lead ? fromLead(lead) : undefined);
      if (leadParam && !lead) showError('That lead is not in your list, so the quotation starts empty.');
    }
    setSearchParams({}, { replace: true });
  }, [loading, quotes, leads, searchParams]);

  function fromLead(lead: LeadItem): QuoteForm {
    const companyProjects = lead.company ? projects.filter((p) => p.customer === lead.company) : [];
    const firstProductLine = lead.product_lines?.find((line) => line.product) || null;
    const productId = lead.product || firstProductLine?.product || null;
    const product = products.find((item) => item.id === productId);
    const customLine = !productId ? lead.product_lines?.find((line) => !line.product && line.product_name) || null : null;
    const quantity = String(Number(firstProductLine?.quantity || customLine?.quantity || lead.quantity || 1) || 1);
    const singleLine = (lead.product_lines?.length || 0) <= 1;
    const rate = singleLine && Number(lead.estimated_value_inr) > 0
      ? String(roundPaise(Number(lead.estimated_value_inr) / Number(quantity)))
      : firstProductLine?.unit_price_inr ? String(Number(firstProductLine.unit_price_inr))
        : product ? String(Number(product.base_selling_price_inr)) : '';
    return {
      ...blankForm,
      project: companyProjects.length === 1 ? String(companyProjects[0].id) : '',
      lead: String(lead.id),
      product: product ? String(product.id) : '',
      title: product?.name || customLine?.product_name || lead.title,
      quantity,
      unit: product ? String(product.unit) : '',
      rate,
      notes: `Created from lead ${lead.lead_code}.`,
    };
  }

  /* ---------- the form ---------- */

  const chosenProject = projects.find((project) => String(project.id) === form.project);
  const chosenLead = leads.find((lead) => String(lead.id) === form.lead);
  const mainTotal = roundPaise(Number(form.quantity || 0) * Number(form.rate || 0));
  const grandTotal = roundPaise(mainTotal + extrasTotal(extras));
  const leadOptions = chosenProject ? leads.filter((lead) => !lead.company || lead.company === chosenProject.customer) : leads;
  const leadCompanyHasNoProject = Boolean(chosenLead?.company && !form.project
    && !projects.some((p) => p.customer === chosenLead.company));
  const keepOldDeliveryDate = Boolean(editing?.promised_delivery_date && editing.promised_delivery_date < today
    && form.deliveryDate === editing.promised_delivery_date);

  function update(patch: Partial<QuoteForm>) {
    setForm((current) => ({ ...current, ...patch }));
    setFormErrors((current) => {
      const keys = Object.keys(patch).filter((key) => key in current);
      if (!keys.length) return current;
      const next = { ...current };
      keys.forEach((key) => delete next[key]);
      return next;
    });
  }

  function pickProject(projectId: string) {
    const project = projects.find((p) => String(p.id) === projectId);
    const leadStillFits = !chosenLead || !chosenLead.company || !project || chosenLead.company === project.customer;
    update({ project: projectId, lead: leadStillFits ? form.lead : '' });
  }

  function pickLead(leadId: string) {
    const lead = leads.find((l) => String(l.id) === leadId);
    const patch: Partial<QuoteForm> = { lead: leadId };
    if (lead?.company && (!chosenProject || chosenProject.customer !== lead.company)) {
      const companyProjects = projects.filter((p) => p.customer === lead.company);
      patch.project = companyProjects.length === 1 ? String(companyProjects[0].id) : '';
    }
    update(patch);
  }

  function pickProduct(productId: string) {
    const product = products.find((item) => String(item.id) === productId);
    update({
      product: productId,
      unit: product ? String(product.unit) : form.unit,
      title: product ? product.name : form.title,
      rate: product ? String(Number(product.base_selling_price_inr)) : form.rate,
    });
  }

  function startNew(prefill?: QuoteForm) {
    // A fresh form every time, so an edit that was left half-way can never be saved as a copy.
    if (prefill || editing) {
      setForm(prefill || blankForm);
      setExtras([]);
    }
    setEditing(null);
    setFormErrors({});
    setSelectedId(null);
    setSection('NEW');
  }

  function startEdit(quote: Quotation) {
    setEditing(quote);
    setForm({
      project: String(quote.project),
      lead: quote.lead ? String(quote.lead) : '',
      product: quote.product ? String(quote.product) : '',
      quantity: String(Number(quote.quantity)),
      unit: String(quote.unit),
      title: quote.title,
      size: quote.dimensions || '',
      rate: String(roundPaise((Number(quote.selling_price_inr) - extrasTotal(quote.extra_lines)) / (Number(quote.quantity) || 1))),
      deliveryDate: quote.promised_delivery_date || '',
      notes: quote.notes || '',
      enquiry_ref: quote.enquiry_ref, enquiry_date: quote.enquiry_date || '', delivery_term: quote.delivery_term,
      despatch_mode: quote.despatch_mode, vendor_code: quote.vendor_code, payment_mode: quote.payment_mode,
      payment_term: quote.payment_term, quote_validity: quote.quote_validity, destination: quote.destination, ship_to: quote.ship_to,
    });
    setExtras(quote.extra_lines.map((row) => ({ description: row.description, amount: String(Number(row.amount)) })));
    setFormErrors({});
    setSelectedId(null);
    setSection('NEW');
  }

  function leaveForm(next: Section) {
    if (editing) {
      setEditing(null);
      setForm(blankForm);
      setExtras([]);
      setFormErrors({});
    }
    setSection(next);
  }

  function formProblems() {
    const problems: Record<string, string> = {};
    if (!form.project) problems.project = 'Pick the customer project this quotation is for.';
    if (!form.title.trim()) problems.title = 'Write the item description that prints on the quotation.';
    if (!(Number(form.quantity) > 0)) problems.quantity = 'More than 0';
    if (!form.unit) problems.unit = 'Pick a unit';
    if (!(Number(form.rate) > 0)) problems.rate = 'More than 0';
    extras.forEach((row, index) => {
      if (!row.description.trim() || !(Number(row.amount) > 0)) problems[`extra_${index}`] = 'Every extra line needs a description and an amount.';
    });
    if (form.deliveryDate && form.deliveryDate < today && !keepOldDeliveryDate) {
      problems.promised_delivery_date = 'The promised delivery date cannot be in the past.';
    }
    return problems;
  }

  async function saveQuotation(event: React.FormEvent) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const andSubmit = submitter?.value === 'submit';
    const problems = formProblems();
    setFormErrors(problems);
    if (Object.keys(problems).length || !chosenProject) {
      showError('Some details need fixing. They are marked in red.');
      return;
    }
    setSaving(true);
    setSendingForApproval(andSubmit);
    try {
      const body = {
        project: chosenProject.id, customer: chosenProject.customer,
        lead: form.lead ? Number(form.lead) : null,
        product: form.product ? Number(form.product) : null,
        title: form.title.trim(), dimensions: form.size.trim(),
        quantity: Number(form.quantity).toFixed(3),
        unit: Number(form.unit), selling_price_inr: grandTotal.toFixed(2),
        extra_lines: extras.map((row) => ({ description: row.description.trim(), amount: Number(row.amount).toFixed(2) })),
        promised_delivery_date: form.deliveryDate || null, notes: form.notes.trim(),
        enquiry_ref: form.enquiry_ref.trim(), enquiry_date: form.enquiry_date || null, delivery_term: form.delivery_term.trim(),
        despatch_mode: form.despatch_mode.trim(), vendor_code: form.vendor_code.trim(), payment_mode: form.payment_mode.trim(),
        payment_term: form.payment_term.trim(), quote_validity: form.quote_validity.trim(), destination: form.destination.trim(),
        ship_to: form.ship_to.trim(),
      };
      let result = editing
        ? await api.patch<Quotation>(`/sales/quotations/${editing.id}/`, body)
        : await api.post<Quotation>('/sales/quotations/', body);
      if (andSubmit) {
        result = await api.post<Quotation>(`/sales/quotations/${result.id}/submit/`, {});
        announceApprovalsChanged();
      }
      setQuotes((current) => (current.some((q) => q.id === result.id) ? current.map((q) => (q.id === result.id ? result : q)) : [result, ...current]));
      showSuccess(andSubmit ? `${ref(result)} sent to the Owner for approval.` : `${ref(result)} saved as a draft.`);
      setForm(blankForm);
      setExtras([]);
      setEditing(null);
      setSection('ALL');
      setSelectedId(result.id);
    } catch (err) {
      const data = err instanceof ApiError && err.data && typeof err.data === 'object' ? err.data as Record<string, unknown> : {};
      const fields: Record<string, string> = {};
      Object.entries(data).forEach(([key, val]) => { if (Array.isArray(val) && val.length) fields[key] = String(val[0]); });
      if (fields.dimensions) fields.size = fields.dimensions;
      setFormErrors(fields);
      showError(err instanceof Error ? err.message : 'Unable to save the quotation.');
    } finally {
      setSaving(false);
    }
  }

  /* ---------- actions on a quotation ---------- */

  async function runAction(quote: Quotation, action: 'submit' | 'accept') {
    setBusyId(quote.id);
    try {
      const updated = await api.post<Quotation>(`/sales/quotations/${quote.id}/${action}/`, {});
      replaceQuote(updated);
      if (action === 'submit') {
        showSuccess(`${ref(updated)} sent to the Owner for approval.`);
        announceApprovalsChanged();
      } else {
        showSuccess(`${ref(updated)} marked as accepted by the customer.`);
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to update this quotation.');
    } finally {
      setBusyId(null);
    }
  }

  async function savePdf(quote: Quotation) {
    setSavingPdf(quote.id);
    try {
      await downloadQuotationPdf(quote.id, quotationFileName(quote.quote_number, quote.version, quote.customer_name));
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to make the PDF. Try again.');
    } finally {
      setSavingPdf(null);
    }
  }

  async function deleteQuote(quote: Quotation) {
    setBusyId(quote.id);
    try {
      await api.delete(`/sales/quotations/${quote.id}/`);
      setQuotes((current) => current.filter((q) => q.id !== quote.id));
      if (selectedId === quote.id) setSelectedId(null);
      showSuccess(`Draft ${ref(quote)} deleted.`);
      setConfirmDelete(null);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to delete this draft.');
    } finally {
      setBusyId(null);
    }
  }

  async function reviseQuote(quote: Quotation) {
    setBusyId(quote.id);
    try {
      const revision = await api.post<Quotation>(`/sales/quotations/${quote.id}/create_revision/`, {});
      setQuotes((current) => [revision, ...current.map((q) => (q.id === quote.id ? { ...q, status: 'Superseded' as const } : q))]);
      setConfirmRevise(null);
      showSuccess(`${ref(revision)} is ready to edit. Send it for approval when it is done.`);
      startEdit(revision);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to make a new version.');
    } finally {
      setBusyId(null);
    }
  }

  /* ---------- the list ---------- */

  const latestVersion = useMemo(() => {
    const map = new Map<string, number>();
    quotes.forEach((q) => map.set(q.quote_number, Math.max(map.get(q.quote_number) || 0, q.version)));
    return map;
  }, [quotes]);
  const isLatest = (quote: Quotation) => latestVersion.get(quote.quote_number) === quote.version;
  const versionsOf = (quote: Quotation) => quotes.filter((q) => q.quote_number === quote.quote_number).sort((a, b) => b.version - a.version);

  const canEditDraft = (quote: Quotation) => quote.status === 'Draft' && (ownerView || quote.created_by === user?.id);
  const canDelete = (quote: Quotation) => quote.status === 'Draft'
    && (ownerView || (quote.created_by === user?.id && !quote.submitted_at));
  const canRevise = (quote: Quotation) => (quote.status === 'Approved' || quote.status === 'Accepted')
    && !quote.converted_order_id && isLatest(quote);

  const [dateFrom, dateTo] = onDay ? [onDay, onDay] : period === 'Pick dates' ? [customFrom, customTo] : periodRange(period, today);

  // Everything except the status filter, so the top cards can count each status.
  const baseRows = useMemo(() => {
    const query = search.trim().toLowerCase();
    return quotes.filter((quote) => {
      if (!isLatest(quote)) return false;
      if (section === 'MINE' && quote.created_by !== user?.id) return false;
      if (customerFilter && String(quote.customer) !== customerFilter) return false;
      const day = localDay(quote.created_at);
      if (dateFrom && day < dateFrom) return false;
      if (dateTo && day > dateTo) return false;
      if (query) {
        const hay = [quote.quote_number, quote.title, quote.customer_name, quote.project_code, quote.lead_code, quote.created_by_name, quote.enquiry_ref]
          .join(' ').toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
  }, [quotes, latestVersion, section, user?.id, customerFilter, dateFrom, dateTo, search]);

  const matchesStatus = (quote: Quotation, status: StatusFilter) => (!status ? true
    : status === 'SENT_BACK' ? isSentBack(quote) : quote.status === status);
  const rows = baseRows.filter((quote) => matchesStatus(quote, statusFilter));
  const visibleRows = pageOf(rows, page, pageSize);
  useEffect(() => { setPage(1); }, [section, statusFilter, customerFilter, dateFrom, dateTo, search]);

  const filtersOn = Boolean(statusFilter || customerFilter || period !== 'All time' || onDay || search);
  function clearFilters() {
    setStatusFilter('');
    setCustomerFilter('');
    setPeriod('All time');
    setCustomFrom('');
    setCustomTo('');
    setOnDay('');
    setSearch('');
  }

  const latestAll = quotes.filter(isLatest);
  const waitingForOwner = latestAll.filter((q) => q.status === 'Submitted');
  const sentBackToMe = latestAll.filter((q) => isSentBack(q) && q.created_by === user?.id);
  const customers = Array.from(new Map(quotes.map((q) => [q.customer, q.customer_name])).entries())
    .sort((a, b) => a[1].localeCompare(b[1]));

  function statusNote(quote: Quotation) {
    if (quote.status === 'Submitted') return <span className="quote-note wait">{ownerView ? 'Needs your approval' : 'Waiting for Owner approval'}</span>;
    if (isSentBack(quote)) return <span className="quote-note back" title={quote.rejection_reason}>Sent back: {quote.rejection_reason}</span>;
    if (quote.status === 'Approved' && quote.approved_by_name) return <span className="quote-note ok">Approved by {quote.approved_by_name}</span>;
    if (quote.status === 'Accepted') return <span className="quote-note ok">Customer accepted</span>;
    return null;
  }

  function leadLink(quote: Quotation) {
    if (!quote.lead_code) return null;
    return quote.lead
      ? <Link className="pay-lead-link" to={`/sales/leads?lead=${quote.lead}`} onClick={(e) => e.stopPropagation()}>{quote.lead_code}</Link>
      : <span>{quote.lead_code}</span>;
  }

  function actions(quote: Quotation, place: 'row' | 'drawer') {
    const busy = busyId === quote.id;
    const printable = quote.status === 'Approved' || quote.status === 'Accepted';
    return (
      <div className={place === 'row' ? 'quote-actions' : 'quote-actions quote-drawer-actions'} onClick={(e) => e.stopPropagation()}>
        <a className="btn btn-secondary btn-sm" href={`/sales/quotations/${quote.id}/print`} target="_blank" rel="noreferrer">
          <Printer size={13} /> {printable ? 'Print' : 'Preview'}
        </a>
        {printable && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void savePdf(quote)} disabled={savingPdf !== null} aria-label={`Download PDF of ${ref(quote)}`}>
            <Download size={13} /> {savingPdf === quote.id ? 'Making…' : 'PDF'}
          </button>
        )}
        {canEditDraft(quote) && (
          <>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => startEdit(quote)} disabled={busy}>
              <Pencil size={13} /> Edit
            </button>
            {ownerView ? (
              <button type="button" className="btn btn-success btn-sm" onClick={() => setDecision({ quote, decision: 'approve' })} disabled={busy}>
                <CheckCircle2 size={13} /> Approve
              </button>
            ) : (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => void runAction(quote, 'submit')} disabled={busy}>
                <Send size={13} /> {quote.rejection_reason ? 'Resubmit' : 'Submit'}
              </button>
            )}
          </>
        )}
        {quote.status === 'Submitted' && ownerView && (
          <>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDecision({ quote, decision: 'reject' })}>
              <Undo2 size={13} /> Send back
            </button>
            <button type="button" className="btn btn-success btn-sm" onClick={() => setDecision({ quote, decision: 'approve' })}>
              <CheckCircle2 size={13} /> Approve
            </button>
          </>
        )}
        {quote.status === 'Approved' && isLatest(quote) && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void runAction(quote, 'accept')} disabled={busy} title="The customer accepted this quotation">
            <ThumbsUp size={13} /> Customer accepted
          </button>
        )}
        <MoreMenu label={`More options for ${ref(quote)}`} items={[
          { key: 'receipt', label: 'Payment receipt', icon: <ReceiptIndianRupee size={16} />, onSelect: () => setReceiptQuote(quote) },
          ...(canRevise(quote) ? [{ key: 'revise', label: 'Revise as new version', icon: <CopyPlus size={16} />, onSelect: () => setConfirmRevise(quote) }] : []),
          ...(canDelete(quote) ? [{ key: 'delete', label: 'Delete draft', icon: <Trash2 size={16} />, danger: true, onSelect: () => setConfirmDelete(quote) }] : []),
        ]} />
      </div>
    );
  }

  const selected = quotes.find((q) => q.id === selectedId) || null;

  function historyOf(quote: Quotation) {
    const steps: Array<{ at: string | null; text: string; tone: string; detail?: string }> = [
      { at: quote.created_at, text: `${quote.version > 1 ? `Version ${quote.version} made` : 'Created'} by ${quote.created_by_name || 'someone'}`, tone: 'plain' },
    ];
    if (quote.rejected_at) {
      steps.push({ at: quote.rejected_at, text: `Sent back by ${quote.rejected_by_name || 'the Owner'}`, tone: 'back', detail: quote.rejection_reason || undefined });
    }
    if (quote.submitted_at) {
      const resent = quote.rejected_at && quote.submitted_at > quote.rejected_at;
      steps.push({ at: quote.submitted_at, text: resent ? 'Sent for approval again' : 'Sent for approval', tone: 'wait' });
    }
    if (quote.approved_at) steps.push({ at: quote.approved_at, text: `Approved by ${quote.approved_by_name || 'the Owner'}`, tone: 'ok' });
    steps.sort((a, b) => (a.at || '').localeCompare(b.at || ''));
    if (quote.status === 'Accepted') steps.push({ at: null, text: 'Customer accepted', tone: 'ok' });
    if (quote.status === 'Superseded') steps.push({ at: null, text: 'Replaced by a newer version', tone: 'plain' });
    return steps;
  }

  /* ---------- render ---------- */

  const allSections: Array<{ id: Section; label: string }> = [
    { id: 'ALL', label: 'All quotations' }, { id: 'MINE', label: 'My quotations' },
    { id: 'NEW', label: editing ? `Editing ${ref(editing)}` : 'New quotation' }, { id: 'SETTINGS', label: 'Settings' },
  ];
  const sections = allSections.filter((item) => item.id !== 'NEW' || section === 'NEW'); // the header button opens the form; the tab only shows while it is open
  const listView = section === 'ALL' || section === 'MINE';
  const subnav = <nav className="quotation-subnav" aria-label="Quotation pages">
    {sections.map((item) => <button type="button" key={item.id} className={section === item.id ? 'active' : ''}
      aria-current={section === item.id ? 'page' : undefined}
      onClick={() => (item.id === 'NEW' ? (section !== 'NEW' && startNew()) : leaveForm(item.id))}>{item.label}</button>)}
  </nav>;
  const title = section === 'NEW' ? (editing ? `Edit ${ref(editing)}` : 'New quotation') : section === 'SETTINGS' ? 'Quotation settings' : 'Quotations';
  const statCards: Array<{ key: StatusFilter; label: string; sub?: string }> = [
    { key: '', label: 'All' },
    { key: 'Draft', label: 'Draft' },
    { key: 'Submitted', label: ownerView ? 'Needs approval' : 'Waiting for Owner' },
    { key: 'Approved', label: 'Approved' },
    { key: 'Accepted', label: 'Accepted' },
  ];

  return <div className="sales-quotations">
    <PageHeader
      title={title}
      meta={listView && !loading ? (
          <span className="lead-summary">
            <strong>{baseRows.length === 1 ? '1 quotation' : `${baseRows.length} quotations`}</strong>
            {' · '}{rupees(baseRows.reduce((s, q) => s + Number(q.selling_price_inr), 0))}
            {(ownerView ? waitingForOwner.length : sentBackToMe.length) > 0 && ' · '}
            {(ownerView ? waitingForOwner.length : sentBackToMe.length) === 0 ? null : ownerView ? (
              <button type="button" className="pay-summary-pending" aria-pressed={statusFilter === 'Submitted'}
                onClick={() => { setSection('ALL'); setStatusFilter((v) => (v === 'Submitted' ? '' : 'Submitted')); }}>
                {waitingForOwner.length} waiting for your approval ({rupees(waitingForOwner.reduce((s, q) => s + Number(q.selling_price_inr), 0))})
              </button>
            ) : (
              <button type="button" className="pay-summary-pending" aria-pressed={statusFilter === 'SENT_BACK'}
                onClick={() => setStatusFilter((v) => (v === 'SENT_BACK' ? '' : 'SENT_BACK'))}>
                {sentBackToMe.length} sent back to you
              </button>
            )}
          </span>
      ) : undefined}
      actions={section === 'ALL' || section === 'MINE'
        ? <button type="button" className="btn btn-primary" onClick={() => startNew()}><Plus size={15} /> New quotation</button>
        : undefined}
    />
    {!listView && subnav}
    {error && <ErrorBanner message={error} onRetry={loadData} />}

    {section === 'NEW' && <form className="card quotation-form" onSubmit={saveQuotation} noValidate>
      {editing?.rejection_reason && <div className="quote-sent-back" role="note">
        <Undo2 size={16} aria-hidden="true" />
        <div><strong>Sent back by {editing.rejected_by_name || 'the Owner'}</strong><span>{editing.rejection_reason}</span></div>
      </div>}

      <section className="lead-form-section">
        <h3 className="lead-form-heading"><span>1</span> Customer</h3>
        <div className="quotation-form-grid">
          <div className="field">
            <span>Project / customer *</span>
            <SelectDropdown value={form.project} onChange={pickProject} highlightWhenSet={false}
              placeholder={projects.length ? 'Pick the customer project…' : 'No projects yet'} searchable ariaLabel="Project / customer"
              options={projects.map((project) => ({ value: String(project.id), label: project.customer_name, subtext: `${project.project_code} · ${project.title}`,
                keywords: `${project.project_code} ${project.title}` }))}
              footerAction={{ label: 'Add new project', onClick: (searchText) => setQuickProject(searchText || '') }} />
            {formErrors.project ? <small className="field-error">{formErrors.project}</small>
              : leadCompanyHasNoProject && <small className="muted">{chosenLead?.company_display_name || chosenLead?.company_name} has no project yet. Use “Add new project” in this list.</small>}
          </div>
          <div className="field">
            <span>Lead <span className="muted">(optional)</span></span>
            <SelectDropdown value={form.lead} onChange={pickLead} searchable ariaLabel="Lead"
              placeholder={chosenProject && leadOptions.length === 0 ? 'No leads for this company' : 'Link it to a lead…'}
              options={leadOptions.map((lead) => ({ value: String(lead.id), label: `${lead.lead_code} — ${lead.title}`,
                subtext: chosenProject ? lead.stage : (lead.company_display_name || lead.company_name), keywords: `${lead.company_display_name} ${lead.company_name}` }))} />
            {formErrors.lead && <small className="field-error">{formErrors.lead}</small>}
          </div>
          <div className="quotation-meta">
            <span>Quotation no.</span><strong>{editing ? editing.quote_number : 'Given when you save'}</strong>
            <span>Version</span><strong>v{editing ? editing.version : 1}</strong>
          </div>
          <label className="field"><span>Customer's enquiry ref</span><input className="input" maxLength={80} value={form.enquiry_ref} onChange={(e) => update({ enquiry_ref: e.target.value })} placeholder="Their enquiry or RFQ number" /></label>
          <label className="field"><span>Enquiry date</span><CustomDatePicker ariaLabel="Enquiry date" value={form.enquiry_date} max={today} onChange={(value) => update({ enquiry_date: value })} /></label>
        </div>
      </section>

      <section className="lead-form-section">
        <h3 className="lead-form-heading"><span>2</span> Items</h3>
        <div className="quotation-lines-wrap"><table className="quotation-lines"><thead><tr><th>#</th><th>Product description / services</th><th>Qty</th><th>Unit</th><th>Rate (₹)</th><th>Total</th></tr></thead>
          <tbody><tr><td>1</td><td><div className="quotation-item">
              <SelectDropdown value={form.product} onChange={pickProduct} placeholder="Pick a product, or just type below" searchable ariaLabel="Product"
                options={products.map((product) => ({ value: String(product.id), label: `${product.code} — ${product.name}`, subtext: rupees(product.base_selling_price_inr) }))} />
              <input className="input" maxLength={200} value={form.title} onChange={(e) => update({ title: e.target.value })} aria-label="Description printed on the quotation"
                aria-invalid={Boolean(formErrors.title)} placeholder="Description, e.g. MS Waterjet pump Cabin *" />
              {formErrors.title && <small className="field-error">{formErrors.title}</small>}
              <input className="input" maxLength={160} value={form.size} onChange={(e) => update({ size: e.target.value })} aria-label="Size or specification" placeholder="Size, e.g. 8 X 4.5 X 7 Feet" />
            </div></td>
            <td><input className="input" type="number" min="0.001" step="0.001" aria-label="Quantity" aria-invalid={Boolean(formErrors.quantity)} value={form.quantity} onChange={(e) => update({ quantity: e.target.value })} />
              {formErrors.quantity && <small className="field-error">{formErrors.quantity}</small>}</td>
            <td><SelectDropdown value={form.unit} onChange={(value) => update({ unit: value })} placeholder="Unit" ariaLabel="Unit of measure" highlightWhenSet={false}
              options={units.map((unit) => ({ value: String(unit.id), label: `${unit.code} — ${unit.name}` }))} />
              {formErrors.unit && <small className="field-error">{formErrors.unit}</small>}</td>
            <td><input className="input" type="number" min="0.01" step="0.01" aria-label="Rate per unit" aria-invalid={Boolean(formErrors.rate)} value={form.rate} onChange={(e) => update({ rate: e.target.value })} />
              {formErrors.rate && <small className="field-error">{formErrors.rate}</small>}</td>
            <td className="quotation-line-total">{rupees(mainTotal)}</td>
          </tr>
          {extras.map((row, index) => <tr key={index}><td>{index + 2}</td>
            <td colSpan={3}><input className="input" maxLength={200} value={row.description} aria-label={`Line ${index + 2} description`} placeholder="e.g. Transport Charges"
              aria-invalid={Boolean(formErrors[`extra_${index}`])}
              onChange={(e) => { setExtras((current) => current.map((x, i) => (i === index ? { ...x, description: e.target.value } : x))); update({}); }} />
              {formErrors[`extra_${index}`] && <small className="field-error">{formErrors[`extra_${index}`]}</small>}</td>
            <td><input className="input" type="number" min="0.01" step="0.01" value={row.amount} aria-label={`Line ${index + 2} amount`}
              onChange={(e) => setExtras((current) => current.map((x, i) => (i === index ? { ...x, amount: e.target.value } : x)))} /></td>
            <td className="quotation-line-total"><span className="quotation-extra-total">{rupees(row.amount)}
              <button type="button" className="btn btn-secondary btn-sm" aria-label={`Remove line ${index + 2}`} onClick={() => setExtras((current) => current.filter((_, i) => i !== index))}><Trash2 size={13} /></button></span></td></tr>)}
          </tbody></table></div>
        <div className="row-actions" style={{ gap: 8 }}>
          <button type="button" className="btn btn-secondary btn-sm" disabled={extras.length >= 20} onClick={() => setExtras((current) => [...current, { description: 'Transport Charges', amount: '' }])}><Plus size={13} /> Add transport</button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={extras.length >= 20} onClick={() => setExtras((current) => [...current, { description: '', amount: '' }])}><Plus size={13} /> Add other line</button>
        </div>
      </section>

      <section className="lead-form-section">
        <h3 className="lead-form-heading"><span>3</span> Terms printed on the quotation</h3>
        <div className="quotation-form-grid">
          <div className="field">
            <span>Quote validity</span>
            <input className="input" maxLength={80} value={form.quote_validity} onChange={(e) => update({ quote_validity: e.target.value })} placeholder="e.g. 15 days" />
            <div className="pay-date-chips">
              {VALIDITY_CHOICES.map((choice) => <button key={choice} type="button" className={`lead-quick-chip${form.quote_validity === choice ? ' active' : ''}`}
                onClick={() => update({ quote_validity: choice })}>{choice}</button>)}
            </div>
          </div>
          <div className="field">
            <span>Promised delivery date</span>
            <CustomDatePicker ariaLabel="Promised delivery date" value={form.deliveryDate} min={keepOldDeliveryDate ? undefined : today}
              onChange={(value) => update({ deliveryDate: value })} />
            {(formErrors.promised_delivery_date || formErrors.deliveryDate) && <small className="field-error">{formErrors.promised_delivery_date || formErrors.deliveryDate}</small>}
          </div>
          <label className="field"><span>Delivery term</span><input className="input" maxLength={120} value={form.delivery_term} onChange={(e) => update({ delivery_term: e.target.value })} placeholder="e.g. 2 weeks from PO" /></label>
          <label className="field"><span>Despatch mode</span><input className="input" maxLength={80} value={form.despatch_mode} onChange={(e) => update({ despatch_mode: e.target.value })} /></label>
          <label className="field"><span>Payment mode</span><input className="input" maxLength={80} value={form.payment_mode} onChange={(e) => update({ payment_mode: e.target.value })} /></label>
          <label className="field"><span>Payment term</span><input className="input" maxLength={160} value={form.payment_term} onChange={(e) => update({ payment_term: e.target.value })} placeholder="e.g. 50% advance, 50% before despatch" /></label>
          <label className="field"><span>Vendor code</span><input className="input" maxLength={60} value={form.vendor_code} onChange={(e) => update({ vendor_code: e.target.value })} placeholder="Our code in the customer's system" /></label>
          <label className="field"><span>Destination</span><input className="input" maxLength={120} value={form.destination} onChange={(e) => update({ destination: e.target.value })} placeholder="e.g. Chakan, Pune" /></label>
          <label className="field quotation-wide"><span>Ship to</span><textarea className="textarea" rows={2} value={form.ship_to} onChange={(e) => update({ ship_to: e.target.value })} placeholder="Leave blank if it is the customer's own address" /></label>
        </div>
      </section>

      <section className="lead-form-section">
        <h3 className="lead-form-heading"><span>4</span> Notes and total</h3>
        <div className="quotation-bottom-grid">
          <label className="field"><span>Internal notes (not printed)</span><textarea className="textarea" maxLength={500} value={form.notes} onChange={(e) => update({ notes: e.target.value })} placeholder="Anything the Owner should know when approving" /></label>
          <section className="quotation-summary"><h2>Total</h2><p>Main item <strong>{rupees(mainTotal)}</strong></p>
            {extras.length > 0 && <p>Other lines <strong>{rupees(extrasTotal(extras))}</strong></p>}
            <hr /><p className="grand-total">Total <strong>{rupees(grandTotal)}</strong></p>
            {grandTotal > 0 && <p className="quote-words">{amountInWords(grandTotal)}</p>}
            {formErrors.selling_price_inr && <small className="field-error">{formErrors.selling_price_inr}</small>}
            <p>GST is not added here.</p></section>
        </div>
      </section>

      <div className="quotation-submit">
        <button type="button" className="btn btn-secondary" onClick={() => leaveForm('ALL')} disabled={saving}>{editing ? 'Cancel' : 'Back to list'}</button>
        <button type="submit" value="draft" className="btn btn-secondary" disabled={saving || !units.length}>
          {saving && !sendingForApproval ? 'Saving…' : 'Save draft'}
        </button>
        {!ownerView && <button type="submit" value="submit" className="btn btn-primary" disabled={saving || !units.length}>
          <Send size={14} /> {saving && sendingForApproval ? 'Sending…' : editing?.rejection_reason ? 'Save & resubmit for approval' : 'Save & send for approval'}
        </button>}
      </div>
      {!ownerView && <p className="muted quote-approval-hint">Every quotation needs the Owner's approval before it can be sent to the customer.</p>}
      {ownerView && <p className="muted quote-approval-hint">Save it as a draft, then approve it from the list.</p>}
      {!loading && !projects.length && <p className="muted">No projects yet. Use “Add new project” in the Project / customer list to create one.</p>}
    </form>}

    {(section === 'ALL' || section === 'MINE') && <>
      <div className="quotation-stats stat-strip">{statCards.map((card) => {
        const cardRows = baseRows.filter((quote) => matchesStatus(quote, card.key));
        return <button key={card.key || 'all'} type="button" aria-pressed={statusFilter === card.key}
          className={statusFilter === card.key ? 'selected' : ''} onClick={() => setStatusFilter(card.key)}>
          <span>{card.label}</span><strong>{cardRows.length}</strong>
          <small className="num">{rupees(cardRows.reduce((s, q) => s + Number(q.selling_price_inr), 0))}</small></button>;
      })}</div>

      <FilterBar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search quotation, customer, project, lead…"
        tabs={subnav}
        activeFilters={[customerFilter, statusFilter, period !== 'All time' ? period : '', onDay].filter(Boolean).length}
        filters={<>
          <SelectDropdown ariaLabel="Customer" icon={Users} value={customerFilter} defaultValue="" searchable minWidth={170}
            onChange={setCustomerFilter} options={[{ value: '', label: 'Any customer' }, ...customers.map(([id, name]) => ({ value: String(id), label: name }))]} />
          <SelectDropdown ariaLabel="Status" icon={BadgeCheck} value={statusFilter} defaultValue="" searchable={false} minWidth={150}
            onChange={(v) => setStatusFilter(v as StatusFilter)}
            options={[{ value: '', label: 'Any status' }, { value: 'Draft', label: 'Draft' }, { value: 'SENT_BACK', label: 'Sent back' },
              { value: 'Submitted', label: ownerView ? 'Needs approval' : 'Waiting for Owner' }, { value: 'Approved', label: 'Approved' }, { value: 'Accepted', label: 'Accepted' }]} />
          <SelectDropdown ariaLabel="When" icon={CalendarClock} value={period} defaultValue="All time" searchable={false} minWidth={140}
            onChange={(v) => { setPeriod(v as Period); if (v !== 'All time') setOnDay(''); }}
            options={PERIODS.map((p) => ({ value: p, label: p === 'Pick dates' ? 'Pick dates…' : p }))} />
          {period === 'Pick dates' && <>
            <label className="row-actions act-range">From <CustomDatePicker compact ariaLabel="From date" value={customFrom} max={customTo || today} onChange={setCustomFrom} /></label>
            <label className="row-actions act-range">To <CustomDatePicker compact ariaLabel="To date" value={customTo} min={customFrom || undefined} max={today} onChange={setCustomTo} /></label>
          </>}
          {period !== 'Pick dates' && <CustomDatePicker compact ariaLabel="Made on this day" placeholder="On a day…" value={onDay} max={today}
            onChange={(d) => { setOnDay(d); if (d) setPeriod('All time'); }} />}
          {filtersOn && <button type="button" className="btn btn-secondary btn-sm" onClick={clearFilters}>Clear</button>}
        </>}
        rightSlot={<span className="muted pay-shown">{rows.length} shown · {rupees(rows.reduce((s, q) => s + Number(q.selling_price_inr), 0))}</span>}
      />

      {loading ? <LoadingState label="Loading quotations…" />
        : baseRows.length === 0 && !filtersOn ? <div className="card"><EmptyState title={section === 'MINE' ? 'You have not made any quotations yet' : 'No quotations yet'}
          description="Make a quotation for a customer project. Sales sends it to the Owner for approval, then prints it for the customer."
          action={<button type="button" className="btn btn-primary" onClick={() => startNew()}><Plus size={15} /> New quotation</button>} /></div>
        : rows.length === 0 ? <div className="card"><EmptyState title="No quotations match" description="Nothing matches these filters."
          action={<button type="button" className="btn btn-secondary" onClick={clearFilters}>Clear filters</button>} /></div>
        : isPhone ? <ul className="pay-list">
          {visibleRows.map((quote) => {
            const older = versionsOf(quote).length - 1;
            return <li key={quote.id}>
              <button type="button" className="pay-card" onClick={() => setSelectedId(quote.id)}>
                <span className="pay-card-top">
                  <strong className="pay-card-company">{quote.customer_name}</strong>
                  <strong className="num pay-amount">{rupees(quote.selling_price_inr)}</strong>
                </span>
                <span className="pay-card-meta">{quote.title}</span>
                <span className="pay-card-foot">
                  <span className="pay-card-code">{ref(quote)}{older > 0 ? ` · ${older} older` : ''} · {formatDate(localDay(quote.created_at))}</span>
                  <StatusBadge status={isSentBack(quote) ? 'Sent back' : quote.status} />
                </span>
              </button>
            </li>;
          })}
        </ul>
        : <DataTable<Quotation>
          rows={visibleRows}
          rowKey={(q) => q.id}
          onRowClick={(q) => setSelectedId(q.id)}
          columns={[
            { key: 'no', header: 'Quotation', render: (q) => {
              const older = versionsOf(q).length - 1;
              return <span className="pay-company"><strong>{q.quote_number}</strong>
                <span className="pay-sub">v{q.version}{older > 0 ? ` · ${older} older` : ''}</span></span>;
            } },
            { key: 'cust', header: 'Customer', render: (q) => <span className="pay-company"><strong>{q.customer_name}</strong>
              <span className="pay-sub">{q.project_code} · {q.title}{q.lead_code && <> · {leadLink(q)}</>}</span></span> },
            { key: 'made', header: 'Made', render: (q) => <span className="pay-company"><span>{formatDate(localDay(q.created_at))}</span>
              {(ownerView || q.created_by !== user?.id) && <span className="pay-sub">{q.created_by_name || '—'}</span>}
              {q.quote_validity && <span className="pay-sub">Valid {q.quote_validity}</span>}</span> },
            { key: 'status', header: 'Status', render: (q) => <div className="quote-status"><StatusBadge status={isSentBack(q) ? 'Sent back' : q.status} />{statusNote(q)}</div> },
            { key: 'amt', header: 'Amount', align: 'right', render: (q) => <strong className="num pay-amount">{rupees(q.selling_price_inr)}</strong> },
            { key: 'act', header: '', align: 'right', render: (q) => actions(q, 'row') },
          ]}
        />}
      {!loading && rows.length > 0 && <Pager page={page} pageSize={pageSize} total={rows.length} onPage={setPage} onPageSize={setPageSize} noun="quotations" />}
    </>}

    {section === 'SETTINGS' && <QuotationSettingsPanel canEdit={ownerView} />}

    <DetailDrawer
      open={Boolean(selected)}
      onClose={() => setSelectedId(null)}
      title={selected ? `${ref(selected)} · ${rupees(selected.selling_price_inr)}` : ''}
      subtitle={selected ? `${selected.customer_name} · ${selected.project_code}` : undefined}
      badge={selected ? <StatusBadge status={isSentBack(selected) ? 'Sent back' : selected.status} /> : null}
      footer={selected ? <div className="lead-drawer-footer">{actions(selected, 'drawer')}</div> : null}
    >
      {selected && (() => {
        const q = selected;
        const extraSum = extrasTotal(q.extra_lines);
        const mainAmount = Number(q.selling_price_inr) - extraSum;
        const rate = mainAmount / (Number(q.quantity) || 1);
        const terms: Array<[string, string]> = ([
          ['Quote validity', q.quote_validity], ['Delivery term', q.delivery_term], ['Despatch mode', q.despatch_mode],
          ['Payment mode', q.payment_mode], ['Payment term', q.payment_term], ['Vendor code', q.vendor_code], ['Destination', q.destination],
        ] as Array<[string, string]>).filter(([, value]) => Boolean(value));
        const versions = versionsOf(q);
        return <>
          <div className="lead-details-card pay-amount-card">
            <div className="lead-detail-label">Quotation total (GST extra)</div>
            <div className="pay-big num">{rupees(q.selling_price_inr)}</div>
            <div className="pay-words">{amountInWords(q.selling_price_inr)}</div>
          </div>

          {q.status === 'Submitted' && <div className="pay-wait-note"><Clock3 size={15} aria-hidden="true" />
            {ownerView ? <span>{q.created_by_name || 'Sales'} sent this for approval. Approve it, or send it back with what to change.</span>
              : <span>Waiting for the Owner to approve. You'll get a notification when it is approved or sent back.</span>}</div>}
          {isSentBack(q) && <div className="quote-sent-back" role="note"><Undo2 size={16} aria-hidden="true" />
            <div><strong>Sent back by {q.rejected_by_name || 'the Owner'}</strong><span>{q.rejection_reason}</span></div></div>}
          {q.status === 'Superseded' && <div className="pay-wait-note"><History size={15} aria-hidden="true" /><span>This is an old version. The newest is v{latestVersion.get(q.quote_number)}.</span></div>}

          <div className="lead-details-card">
            <div><div className="lead-detail-label">Customer</div><div className="lead-detail-value">{q.customer_name}</div></div>
            <div><div className="lead-detail-label">Project</div><div className="lead-detail-value">{q.project_code}</div></div>
            {q.lead_code && <div><div className="lead-detail-label">Lead</div><div className="lead-detail-value">{leadLink(q)}</div></div>}
            {q.promised_delivery_date && <div><div className="lead-detail-label">Promised delivery</div><div className="lead-detail-value">{formatDate(q.promised_delivery_date)}</div></div>}
            {q.enquiry_ref && <div><div className="lead-detail-label">Enquiry ref</div><div className="lead-detail-value">{q.enquiry_ref}{q.enquiry_date ? ` · ${formatDate(q.enquiry_date)}` : ''}</div></div>}
            <div className="lead-detail-wide"><div className="lead-detail-label">Made by</div>
              <div className="lead-detail-value">{q.created_by_name || '—'}<span className="muted"> · {when(q.created_at)}</span></div></div>
          </div>

          <div className="lead-section-label">Items</div>
          <div className="quote-items">
            <div className="quote-item-row">
              <div><strong>{q.title}</strong>{q.dimensions && <span className="pay-sub">{q.dimensions}</span>}
                <span className="pay-sub">{Number(q.quantity)} {q.unit_code} × {rupees(roundPaise(rate))}</span></div>
              <strong className="num">{rupees(roundPaise(mainAmount))}</strong>
            </div>
            {q.extra_lines.map((line, index) => <div className="quote-item-row" key={index}>
              <div>{line.description}</div><strong className="num">{rupees(line.amount)}</strong></div>)}
            <div className="quote-item-row quote-item-total"><div>Total</div><strong className="num">{rupees(q.selling_price_inr)}</strong></div>
          </div>

          {(terms.length > 0 || q.ship_to) && <>
            <div className="lead-section-label">Printed terms</div>
            <div className="lead-details-card">
              {terms.map(([label, value]) => <div key={label}><div className="lead-detail-label">{label}</div><div className="lead-detail-value">{value}</div></div>)}
              {q.ship_to && <div className="lead-detail-wide"><div className="lead-detail-label">Ship to</div><div className="lead-detail-value quote-pre">{q.ship_to}</div></div>}
            </div>
          </>}

          {q.notes && <>
            <div className="lead-section-label">Internal notes</div>
            <div className="lead-notes-card"><p className="lead-notes-text">{q.notes}</p></div>
          </>}

          <div className="lead-section-label">History</div>
          <ol className="quote-history">
            {historyOf(q).map((step, index) => <li key={index} className={`is-${step.tone}`}>
              <span className="quote-history-dot" aria-hidden="true" />
              <div><strong>{step.text}</strong>{step.at && <span className="pay-sub">{when(step.at)}</span>}
                {step.detail && <span className="quote-history-detail">“{step.detail}”</span>}</div>
            </li>)}
          </ol>

          {versions.length > 1 && <>
            <div className="lead-section-label">All versions</div>
            <ul className="quote-versions">
              {versions.map((v) => <li key={v.id}>
                <button type="button" className={v.id === q.id ? 'active' : ''} onClick={() => setSelectedId(v.id)} aria-current={v.id === q.id}>
                  <span><strong>v{v.version}</strong> · {formatDate(localDay(v.created_at))}</span>
                  <span className="num">{rupees(v.selling_price_inr)}</span>
                  <StatusBadge status={v.status === 'Superseded' ? 'Replaced' : v.status} />
                </button>
              </li>)}
            </ul>
          </>}
        </>;
      })()}
    </DetailDrawer>

    {decision && <QuotationDecisionDialog quote={decision.quote} decision={decision.decision} onClose={() => setDecision(null)}
      onDone={(updated) => { replaceQuote(updated); setDecision(null); }} />}

    {receiptQuote && (
      <PaymentReceiptDialog onClose={() => setReceiptQuote(null)}
        target={{ lead: receiptQuote.lead, leadCode: receiptQuote.lead_code || '', customer: receiptQuote.customer, customerName: receiptQuote.customer_name }} />
    )}
    <Modal open={Boolean(confirmDelete)} onClose={() => { if (busyId === null) setConfirmDelete(null); }} title={confirmDelete ? `Delete draft ${ref(confirmDelete)}?` : ''}>
      {confirmDelete && <div style={{ display: 'grid', gap: 14 }}>
        <p style={{ margin: 0 }}>{confirmDelete.title} for {confirmDelete.customer_name}, {rupees(confirmDelete.selling_price_inr)}. This cannot be undone.</p>
        <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-secondary" onClick={() => setConfirmDelete(null)} disabled={busyId !== null}>Keep it</button>
          <button type="button" className="btn btn-danger" onClick={() => void deleteQuote(confirmDelete)} disabled={busyId !== null}>
            <Trash2 size={14} /> {busyId === confirmDelete.id ? 'Deleting…' : 'Delete draft'}
          </button>
        </div>
      </div>}
    </Modal>

    <Modal open={Boolean(confirmRevise)} onClose={() => { if (busyId === null) setConfirmRevise(null); }} title={confirmRevise ? `Make version ${(latestVersion.get(confirmRevise.quote_number) || 1) + 1} of ${confirmRevise.quote_number}?` : ''}>
      {confirmRevise && <div style={{ display: 'grid', gap: 14 }}>
        <p style={{ margin: 0 }}>
          v{confirmRevise.version} will be marked as replaced. The new version starts as a draft with the same details, so you can change the price or terms
          {ownerView ? ' and approve it again.' : ' and send it to the Owner for approval again.'}
        </p>
        <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-secondary" onClick={() => setConfirmRevise(null)} disabled={busyId !== null}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={() => void reviseQuote(confirmRevise)} disabled={busyId !== null}>
            <CopyPlus size={14} /> {busyId === confirmRevise.id ? 'Making…' : 'Make new version'}
          </button>
        </div>
      </div>}
    </Modal>

    <QuickProjectModal open={quickProject !== null} initialTitle={quickProject || ''} ownerId={user?.id}
      onClose={() => setQuickProject(null)}
      onCreated={(project) => {
        setProjects((current) => [{ ...project, owner: user?.id ?? 0, owner_name: user?.full_name || '' } as Project, ...current]);
        update({ project: String(project.id) });
        setQuickProject(null);
      }} />
  </div>;
}
