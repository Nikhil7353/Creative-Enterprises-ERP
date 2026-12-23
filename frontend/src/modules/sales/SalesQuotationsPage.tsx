import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, FileText, Pencil, Plus, Search, Send, Settings2, ThumbsUp, Undo2 } from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { CustomDatePicker, EmptyState, ErrorBanner, LoadingState, PageHeader, SelectDropdown, StatusBadge } from '../../components/ui';
import type { ProductItem, QuotationItem, QuoteStatus, UnitItem } from '../../types/erp';
import { isOwner } from '../../config/rbac';
import { QuotationDecisionDialog, announceApprovalsChanged, type QuoteDecision } from '../admin/QuotationDecisionDialog';

type Quotation = QuotationItem;
interface Project { id: number; project_code: string; customer: number; customer_name: string; title: string; owner: number; owner_name: string; }
type Section = 'NEW' | 'ALL' | 'MINE' | 'SETTINGS';

const blankForm = { project: '', product: '', quantity: '1', unit: '', price: '', validity: '', notes: '', reference: '' };
const quoteStatuses: QuoteStatus[] = ['Draft', 'Submitted', 'Approved', 'Accepted', 'Superseded', 'Rejected'];

function asList<T>(response: unknown): T[] {
  if (Array.isArray(response)) return response as T[];
  if (response && typeof response === 'object') {
    const value = response as { results?: unknown; data?: unknown };
    if (Array.isArray(value.results)) return value.results as T[];
    if (Array.isArray(value.data)) return value.data as T[];
  }
  return [];
}

function money(value: string | number) {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(value || 0));
}

export function SalesQuotationsPage() {
  const { user } = useAuth();
  const { showSuccess, showError } = useToast();
  const [section, setSection] = useState<Section>('NEW');
  const [quotes, setQuotes] = useState<Quotation[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [units, setUnits] = useState<UnitItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [createdFilter, setCreatedFilter] = useState('');
  const [dateRange, setDateRange] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [form, setForm] = useState(blankForm);
  const [editing, setEditing] = useState<Quotation | null>(null);
  const [submitAfterSave, setSubmitAfterSave] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [decision, setDecision] = useState<{ quote: Quotation; decision: QuoteDecision } | null>(null);
  const ownerView = isOwner(user);

  async function loadData() {
    setLoading(true);
    setError('');
    try {
      const [quoteRows, projectRows, productRows, unitRows] = await Promise.all([
        api.get<Quotation[]>('/sales/quotations/'),
        api.get<Project[]>('/projects/list/'),
        api.get<ProductItem[]>('/masters/products/'),
        api.get<UnitItem[]>('/masters/units/'),
      ]);
      setQuotes(asList<Quotation>(quoteRows));
      setProjects(asList<Project>(projectRows));
      setProducts(asList<ProductItem>(productRows).filter((product) => product.is_active));
      setUnits(asList<UnitItem>(unitRows));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load quotations.');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void loadData(); }, []);

  const chosenProject = projects.find((project) => String(project.id) === form.project);
  const chosenProduct = products.find((product) => String(product.id) === form.product);
  const unitOptions = units;
  const filteredQuotes = useMemo(() => {
    const query = search.trim().toLowerCase();
    const now = new Date();
    return quotes.filter((quote) => {
      const matchesMine = section !== 'MINE' || quote.created_by === user?.id;
      const matchesStatus = !statusFilter || quote.status === statusFilter;
      const matchesCreated = !createdFilter || String(quote.customer) === createdFilter;
      const createdAt = new Date(quote.created_at);
      const days = (now.getTime() - createdAt.getTime()) / 86400000;
      const matchesRange = dateRange === 'ALL' || (dateRange === 'TODAY' ? createdAt.toDateString() === now.toDateString()
        : dateRange === 'YESTERDAY' ? days >= 1 && days < 2
          : dateRange === 'WEEK' ? days < 7
            : dateRange === 'MONTH' ? createdAt.getMonth() === now.getMonth() && createdAt.getFullYear() === now.getFullYear()
              : dateRange === 'LAST_MONTH' ? new Date(now.getFullYear(), now.getMonth() - 1, 1) <= createdAt && createdAt < new Date(now.getFullYear(), now.getMonth(), 1)
                : dateRange === 'CUSTOM' ? (!dateFrom || createdAt >= new Date(`${dateFrom}T00:00:00`)) && (!dateTo || createdAt < new Date(`${dateTo}T23:59:59`))
                  : true);
      const matchesSearch = !query || [quote.quote_number, quote.title, quote.customer_name, quote.project_code].some((value) => value.toLowerCase().includes(query));
      return matchesMine && matchesStatus && matchesCreated && matchesRange && matchesSearch;
    });
  }, [quotes, projects, search, statusFilter, createdFilter, dateRange, dateFrom, dateTo, section, user?.id]);

  function updateProduct(productId: string) {
    const product = products.find((item) => String(item.id) === productId);
    setForm((current) => ({ ...current, product: productId, unit: product ? String(product.unit) : current.unit,
      price: product ? (Number(product.base_selling_price_inr) * Number(current.quantity || 1)).toFixed(2) : current.price }));
  }

  async function createQuotation(event: React.FormEvent) {
    event.preventDefault();
    if (!chosenProject) {
      showError('Choose a project to link this quotation to.');
      return;
    }
    if (!form.unit) {
      showError('Choose a unit of measure.');
      return;
    }
    setSaving(true);
    try {
      const body = {
        project: Number(form.project), customer: chosenProject.customer,
        product: form.product ? Number(form.product) : null,
        title: chosenProduct?.name || form.reference.trim() || chosenProject.title,
        quantity: Number(form.quantity).toFixed(3),
        unit: Number(form.unit), selling_price_inr: Number(form.price).toFixed(2),
        promised_delivery_date: form.validity || null, notes: form.notes.trim(),
      };
      let result = editing
        ? await api.patch<Quotation>(`/sales/quotations/${editing.id}/`, body)
        : await api.post<Quotation>('/sales/quotations/', body);
      if (submitAfterSave) {
        result = await api.post<Quotation>(`/sales/quotations/${result.id}/submit/`, {});
        announceApprovalsChanged();
      }
      setQuotes((current) => (editing ? current.map((q) => (q.id === result.id ? result : q)) : [result, ...current]));
      const ref = `${result.quote_number} v${result.version}`;
      showSuccess(submitAfterSave ? `${ref} sent to the Owner for approval.` : `${ref} saved as a draft.`);
      setForm(blankForm);
      setEditing(null);
      setSection('ALL');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to create quotation.');
    } finally {
      setSaving(false);
    }
  }

  const set = (key: keyof typeof blankForm, value: string) => setForm((current) => ({ ...current, [key]: value }));

  function startEdit(quote: Quotation) {
    setEditing(quote);
    setForm({
      project: String(quote.project),
      product: quote.product ? String(quote.product) : '',
      quantity: String(Number(quote.quantity)),
      unit: String(quote.unit),
      price: String(Number(quote.selling_price_inr)),
      validity: quote.promised_delivery_date || '',
      notes: quote.notes || '',
      reference: quote.product ? '' : quote.title,
    });
    setSection('NEW');
  }

  function cancelEdit() {
    setEditing(null);
    setForm(blankForm);
    setSection('ALL');
  }

  async function runAction(quote: Quotation, action: 'submit' | 'accept') {
    setBusyId(quote.id);
    try {
      const updated = await api.post<Quotation>(`/sales/quotations/${quote.id}/${action}/`, {});
      setQuotes((current) => current.map((q) => (q.id === updated.id ? updated : q)));
      const ref = `${updated.quote_number} v${updated.version}`;
      if (action === 'submit') {
        showSuccess(`${ref} sent to the Owner for approval.`);
        announceApprovalsChanged();
      } else {
        showSuccess(`${ref} marked as accepted by the customer.`);
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to update this quotation.');
    } finally {
      setBusyId(null);
    }
  }

  function statusNote(quote: Quotation) {
    if (quote.status === 'Submitted') return <span className="quote-note wait">Waiting for Owner approval</span>;
    if (quote.status === 'Draft' && quote.rejection_reason)
      return <span className="quote-note back" title={quote.rejection_reason}>Sent back: {quote.rejection_reason}</span>;
    if (quote.status === 'Approved' && quote.approved_by_name) return <span className="quote-note ok">Approved by {quote.approved_by_name}</span>;
    return null;
  }

  function rowActions(quote: Quotation) {
    const busy = busyId === quote.id;
    const canEditDraft = quote.status === 'Draft' && (ownerView || quote.created_by === user?.id);
    return (
      <div className="quote-actions">
        {canEditDraft && (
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
        {quote.status === 'Approved' && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void runAction(quote, 'accept')} disabled={busy} title="The customer accepted this quotation">
            <ThumbsUp size={13} /> Customer accepted
          </button>
        )}
      </div>
    );
  }
  const sections: Array<{ id: Section; label: string }> = [
    { id: 'NEW', label: 'New Quotation' }, { id: 'ALL', label: 'All Quotation' },
    { id: 'MINE', label: 'My Quotation' }, { id: 'SETTINGS', label: 'Settings' },
  ];

  return <div className="sales-quotations">
    <PageHeader title={section === 'NEW' ? (editing ? `Edit ${editing.quote_number} v${editing.version}` : 'Create Quotation') : section === 'SETTINGS' ? 'Quotation Settings' : 'Quotations'}
      icon={FileText} actions={section !== 'NEW' && section !== 'SETTINGS' ? <button type="button" className="btn btn-primary" onClick={() => setSection('NEW')}><Plus size={15} /> New Quotation</button> : undefined} />
    <nav className="quotation-subnav" aria-label="Quotation pages">
      {sections.map((item) => <button type="button" key={item.id} className={section === item.id ? 'active' : ''}
        onClick={() => { if (item.id !== 'NEW') setEditing(null); setSection(item.id); }}>{item.label}</button>)}
    </nav>
    {error && <ErrorBanner message={error} onRetry={loadData} />}
    {section === 'NEW' && <form className="card quotation-form" onSubmit={createQuotation}>
      {editing?.rejection_reason && <div className="quote-sent-back" role="note">
        <Undo2 size={16} aria-hidden="true" />
        <div><strong>Sent back by {editing.rejected_by_name || 'the Owner'}</strong><span>{editing.rejection_reason}</span></div>
      </div>}
      <div className="quotation-form-grid">
        <label className="field"><span>Project / Customer *</span><SelectDropdown value={form.project} onChange={(value) => set('project', value)}
          placeholder="Select approved project" searchable ariaLabel="Project / customer"
          options={projects.map((project) => ({ value: String(project.id), label: `${project.customer_name} · ${project.project_code} · ${project.title}` }))} /></label>
        <label className="field"><span>Currency</span><div className="quotation-static-field">INR — Indian Rupee</div></label>
        <div className="quotation-meta"><span>Quotation No</span><strong>Assigned on save</strong><span>Version</span><strong>#1</strong></div>
        <label className="field"><span>Reference No</span><input className="input" value={form.reference} onChange={(event) => set('reference', event.target.value)} placeholder="Optional reference" /></label>
        <label className="field"><span>Validity / Delivery Date</span><CustomDatePicker ariaLabel="Quotation validity date" value={form.validity} onChange={(value) => set('validity', value)} /></label>
        <label className="field"><span>Project</span><div className="quotation-static-field">{chosenProject?.project_code || 'Select a customer project'}</div></label>
      </div>
      <div className="quotation-lines-wrap"><table className="quotation-lines"><thead><tr><th>#</th><th>Product Details</th><th>Qty</th><th>Unit</th><th>Price (INR)</th><th>Total</th></tr></thead>
        <tbody><tr><td>1</td><td><SelectDropdown value={form.product} onChange={updateProduct} placeholder="Select product or enter general enquiry" searchable ariaLabel="Product"
          options={products.map((product) => ({ value: String(product.id), label: `${product.code} — ${product.name}` }))} /></td>
          <td><input className="input" type="number" min="0.001" step="0.001" required value={form.quantity} onChange={(event) => {
            const quantity = event.target.value;
            setForm((current) => ({ ...current, quantity, price: chosenProduct ? (Number(chosenProduct.base_selling_price_inr) * Number(quantity || 0)).toFixed(2) : current.price }));
          }} /></td>
          <td><SelectDropdown value={form.unit} onChange={(value) => set('unit', value)} placeholder="Unit" ariaLabel="Unit of measure"
            options={unitOptions.map((unit) => ({ value: String(unit.id), label: `${unit.code} — ${unit.name}` }))} /></td>
          <td><input className="input" type="number" min="0.01" step="0.01" required value={form.price} onChange={(event) => set('price', event.target.value)} /></td>
          <td className="quotation-line-total">{money(form.price)}</td>
        </tr></tbody></table></div>
      <div className="quotation-bottom-grid">
        <label className="field"><span>Notes</span><textarea className="textarea" maxLength={500} value={form.notes} onChange={(event) => set('notes', event.target.value)} /></label>
        <section className="quotation-summary"><h2>Total Summary</h2><p>Total Amount <strong>{money(form.price)}</strong></p>
          <p>Discount <strong>{money(0)}</strong></p><p>Taxable Amount <strong>{money(form.price)}</strong></p>
          <p>Tax <strong>{money(0)}</strong></p><hr /><p className="grand-total">Grand Total <strong>{money(form.price)}</strong></p></section>
      </div>
      <div className="quotation-submit">
        {editing && <button type="button" className="btn btn-secondary" onClick={cancelEdit} disabled={saving}>Cancel</button>}
        <button type="submit" className="btn btn-secondary" disabled={saving || !projects.length || !units.length} onClick={() => setSubmitAfterSave(false)}>
          {saving && !submitAfterSave ? 'Saving…' : 'Save draft'}
        </button>
        {!ownerView && <button type="submit" className="btn btn-primary" disabled={saving || !projects.length || !units.length} onClick={() => setSubmitAfterSave(true)}>
          <Send size={14} /> {saving && submitAfterSave ? 'Sending…' : editing?.rejection_reason ? 'Save & resubmit for approval' : 'Save & submit for approval'}
        </button>}
      </div>
      {!ownerView && <p className="muted quote-approval-hint">Every quotation needs the Owner's approval before it can be sent to the customer.</p>}
      {!loading && !projects.length && <p className="muted">A project must exist before its quotation can be created.</p>}
    </form>}
    {(section === 'ALL' || section === 'MINE') && <>
      <div className="quotation-stats">{['All', 'Draft', 'Submitted', 'Approved', 'Accepted'].map((status) => <button key={status} type="button"
        className={statusFilter === (status === 'All' ? '' : status) ? 'selected' : ''} onClick={() => setStatusFilter(status === 'All' ? '' : status)}>
        <span>{status}</span><strong>{status === 'All' ? quotes.length : quotes.filter((quote) => quote.status === status).length}</strong></button>)}</div>
      <div className="quotation-date-tabs">{[['TODAY','Today'],['YESTERDAY','Yesterday'],['WEEK','This Week'],['MONTH','This Month'],['LAST_MONTH','Last Month'],['ALL','All Time'],['CUSTOM','Custom']] .map(([key,label]) =>
        <button type="button" key={key} className={dateRange === key ? 'active' : ''} onClick={() => setDateRange(key)}>{label}</button>)}</div>
      {dateRange === 'CUSTOM' && <div className="quotation-custom-dates">
        <label className="row-actions" style={{ gap: 6 }}>From <CustomDatePicker compact ariaLabel="Quotation start date" value={dateFrom} max={dateTo || undefined} onChange={setDateFrom} /></label>
        <label className="row-actions" style={{ gap: 6 }}>To <CustomDatePicker compact ariaLabel="Quotation end date" value={dateTo} min={dateFrom || undefined} onChange={setDateTo} /></label>
      </div>}
      <div className="card quotation-filters">
        <label className="quotation-search"><Search size={16}/><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search quotation, customer, project…" /></label>
        <SelectDropdown value={createdFilter} onChange={setCreatedFilter} placeholder="Quote To" ariaLabel="Quote to"
          options={Array.from(new Map(quotes.map((quote) => [quote.customer, quote.customer_name])).entries()).map(([id,name]) => ({ value: String(id), label: name }))} />
        <SelectDropdown value={statusFilter} onChange={setStatusFilter} placeholder="All Statuses" ariaLabel="Status" defaultValue=""
          options={[{value:'',label:'All Statuses'}, ...quoteStatuses.map((status) => ({value:status,label:status}))]} />
        <span className="muted">{filteredQuotes.length} quotations</span>
      </div>
      {loading ? <LoadingState label="Loading quotations…" /> : filteredQuotes.length ? <div className="card table-wrap"><table className="erp-table"><thead><tr>
        <th>#No</th><th>Rev No</th><th>Quote To</th><th>Project</th><th>Validity</th><th>Created On</th><th>Status</th><th className="num">Amount</th><th style={{ textAlign: 'right' }}>Actions</th>
      </tr></thead><tbody>{filteredQuotes.map((quote) => <tr key={quote.id}><td><strong>{quote.quote_number}</strong></td><td>v{quote.version}</td>
        <td>{quote.customer_name}</td><td>{quote.project_code}<br/><span className="muted">{quote.title}</span></td>
        <td>{quote.promised_delivery_date || '—'}</td><td>{new Date(quote.created_at).toLocaleDateString('en-IN')}</td>
        <td><div className="quote-status"><StatusBadge status={quote.status} />{statusNote(quote)}</div></td><td className="num">{money(quote.selling_price_inr)}</td>
        <td style={{ textAlign: 'right' }}>{rowActions(quote)}</td></tr>)}</tbody></table></div>
        : <div className="card"><EmptyState title="No quotations found" description={section === 'MINE' ? 'You have not created any quotations yet.' : 'Create a quotation to get started.'}
          action={<button type="button" className="btn btn-primary" onClick={() => setSection('NEW')}><Plus size={15}/> New Quotation</button>} /></div>}
    </>}
    {section === 'SETTINGS' && <div className="card quotation-settings"><div className="quotation-settings-heading"><Settings2 size={19}/><strong>Quotation configuration</strong></div>
      <div><strong>Currency</strong><span>INR — Indian Rupee</span></div><div><strong>Quotation numbering</strong><span>Generated automatically when a quotation is saved</span></div>
      <div><strong>Approval workflow</strong><span>Draft → Submitted → Approved by Owner → Accepted by customer. The Owner can send a quotation back to Draft with a reason.</span></div><p className="muted">Company logo, tax rules, charges, and terms are managed by the finance configuration and are not available in the current quotation API.</p>
    </div>}
    {decision && <QuotationDecisionDialog quote={decision.quote} decision={decision.decision} onClose={() => setDecision(null)}
      onDone={(updated) => { setQuotes((current) => current.map((q) => (q.id === updated.id ? updated : q))); setDecision(null); }} />}
  </div>;
}
