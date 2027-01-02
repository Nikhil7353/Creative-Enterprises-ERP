import React, { useEffect, useState } from 'react';
import { AlertTriangle, ChevronRight, Copy, Edit2, Eye, Globe, Mail, MoreVertical, PhoneCall, Plus, Trash2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import { isOwner } from '../../config/rbac';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  DataTable,
  DetailDrawer,
  EmptyState,
  EntityAvatar,
  ErrorBanner,
  FilterBar,
  LoadingState,
  Modal,
  PageHeader,
  SelectDropdown,
  StatusBadge,
  TabPills,
  formatINR,
  formatINRShort,
} from '../../components/ui';
import { CompanyMatches, useCompanyCheck } from './DuplicateCheck';
import type { CompanyItem, CompanyType, LeadItem, SalesContactItem } from '../../types/erp';
import { formatDate,
  PhoneLink,
  STAGE_TONE,
  WhatsAppGlyph,
  telHref,
  useCanDial,
  useCopyPhone,
  useNarrowScreen,
  whatsappHref,
} from './leadUi';
import { phoneProblem } from './QuickAddDialogs';

const emptyCompany = {
  code: '',
  name: '',
  company_type: 'Industrial' as CompanyType,
  industry_segment: '',
  tax_name: '',
  contact_person: '',
  phone: '',
  email: '',
  gstin: '',
  country: 'India',
  state: '',
  city: 'Pune',
  pincode: '',
  address: '',
  billing_address: '',
  shipping_address: '',
  website: '',
  credit_limit_inr: '0.00',
  is_active: true,
};

type CompanyForm = typeof emptyCompany;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

function companyFormProblems(form: CompanyForm): Record<string, string> {
  const problems: Record<string, string> = {};
  if (!form.name.trim()) problems.name = 'Enter the company name.';
  const gstin = form.gstin.trim().toUpperCase();
  if (gstin && !GSTIN_RE.test(gstin)) problems.gstin = 'A GSTIN has 15 characters, e.g. 27AABCS1429B1Z5.';
  if (form.email.trim() && !EMAIL_RE.test(form.email.trim())) problems.email = 'Enter a valid email.';
  if (form.phone.trim()) {
    const p = phoneProblem(form.phone);
    if (p) problems.phone = p;
  }
  if (Number(form.credit_limit_inr || 0) < 0) problems.credit_limit_inr = 'The credit limit cannot be negative.';
  return problems;
}

/** What the printed quotation still needs from this company. */
function quotationGaps(c: CompanyItem): string[] {
  const gaps: string[] = [];
  if (c.company_type === 'Industrial' && !c.gstin) gaps.push('GSTIN');
  if (!c.state && !c.gstin) gaps.push('State');
  if (!c.billing_address && !c.address) gaps.push('Billing address');
  return gaps;
}

function FieldError({ message }: { message?: string }) {
  return message ? <div className="field-error">{message}</div> : null;
}

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function money(value: string | number) {
  return Number(value || 0);
}

export function SalesCompaniesPage() {
  const { showSuccess, showError } = useToast();
  const navigate = useNavigate();
  const canDial = useCanDial();
  const copyPhone = useCopyPhone();
  const isNarrow = useNarrowScreen();
  const [companies, setCompanies] = useState<CompanyItem[]>([]);
  const [contacts, setContacts] = useState<SalesContactItem[]>([]);
  const [leads, setLeads] = useState<LeadItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [typeTab, setTypeTab] = useState<'ALL' | CompanyType>('ALL');
  const [search, setSearch] = useState('');

  const [selected, setSelected] = useState<CompanyItem | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CompanyItem | null>(null);
  const { user } = useAuth();
  const ownerView = isOwner(user);
  const [form, setForm] = useState<CompanyForm>({ ...emptyCompany });
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<CompanyItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [actionMenu, setActionMenu] = useState<{ company: CompanyItem; top: number; left: number } | null>(null);

  const loadCompanies = async () => {
    setLoading(true);
    setError('');
    try {
      const [comps, cts, lds] = await Promise.all([
        api.get<CompanyItem[]>('/masters/customers/'),
        api.get<SalesContactItem[]>('/sales/crm/contacts/'),
        api.get<LeadItem[]>('/sales/crm/leads/'),
      ]);
      setCompanies(comps);
      setContacts(cts);
      setLeads(lds);
      if (selected) {
        setSelected(comps.find((c) => c.id === selected.id) || null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load companies.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCompanies();
  }, []);

  useEffect(() => {
    if (!actionMenu) return undefined;
    const close = (event: Event) => {
      if (event instanceof PointerEvent && event.target instanceof Element && event.target.closest('[data-company-action-surface]')) return;
      setActionMenu(null);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setActionMenu(null); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [actionMenu]);

  function openCreate(defaultType: CompanyType = 'Industrial') {
    setEditing(null);
    setForm({
      ...emptyCompany,
      company_type: defaultType,
    });
    setFormErrors({});
    setModalOpen(true);
  }

  function openEdit(c: CompanyItem) {
    setActionMenu(null);
    setEditing(c);
    setForm({
      code: c.code,
      name: c.name,
      company_type: c.company_type,
      industry_segment: c.industry_segment || '',
      tax_name: c.tax_name || '',
      contact_person: c.contact_person || '',
      phone: c.phone || '',
      email: c.email || '',
      gstin: c.gstin || '',
      country: c.country || 'India',
      state: c.state || '',
      city: c.city || 'Pune',
      pincode: c.pincode || '',
      address: c.address || '',
      billing_address: c.billing_address || '',
      shipping_address: c.shipping_address || '',
      website: c.website || '',
      credit_limit_inr: c.credit_limit_inr || '0.00',
      is_active: c.is_active,
    });
    setFormErrors({});
    setModalOpen(true);
  }

  function updateForm(patch: Partial<CompanyForm>) {
    setForm((prev) => ({ ...prev, ...patch }));
    setFormErrors((prev) => {
      const next = { ...prev };
      Object.keys(patch).forEach((key) => delete next[key]);
      return next;
    });
  }

  const companyCheck = useCompanyCheck(
    { name: form.name, phone: form.phone, email: form.email, city: form.city, company_type: form.company_type, gstin: form.gstin },
    modalOpen && !editing,
  );

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const problems = companyFormProblems(form);
    setFormErrors(problems);
    if (Object.keys(problems).length || companyCheck.blocked) return;
    setSaving(true);
    try {
      const payload = {
        ...form,
        code: editing ? editing.code : '', // a new company gets its serial number from the server
        name: form.name.trim(),
        gstin: form.gstin.trim().toUpperCase(),
        credit_limit_inr: Number(form.credit_limit_inr || 0).toFixed(2),
      };
      if (editing) {
        await api.patch(`/masters/customers/${editing.id}/`, payload);
        showSuccess(`${payload.name} updated.`);
      } else {
        const created = await api.post<CompanyItem>('/masters/customers/', { ...payload, confirm_duplicate: companyCheck.confirmed });
        showSuccess(`${created.name} added as ${created.code}.`);
      }
      setModalOpen(false);
      await loadCompanies();
    } catch (err) {
      if (!companyCheck.take(err)) showError(err instanceof Error ? err.message : 'Unable to save company.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    const company = deleteTarget;
    setDeleting(true);
    try {
      await api.delete(`/masters/customers/${company.id}/`);
      setCompanies((current) => current.filter((item) => item.id !== company.id));
      setSelected((current) => (current?.id === company.id ? null : current));
      setDeleteTarget(null);
      showSuccess(`${company.name} deleted.`);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to delete company.');
    } finally {
      setDeleting(false);
    }
  }

  function toggleActionMenu(event: React.MouseEvent<HTMLButtonElement>, company: CompanyItem) {
    event.stopPropagation();
    if (actionMenu?.company.id === company.id) {
      setActionMenu(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const width = 220;
    const height = 170;
    setActionMenu({
      company,
      top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - height - 8)),
      left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
    });
  }

  function renderMenuTrigger(company: CompanyItem, className = 'lead-card-menu') {
    return (
      <button
        type="button"
        className={className}
        aria-label={`Actions for ${company.name}`}
        aria-haspopup="menu"
        aria-expanded={actionMenu?.company.id === company.id}
        data-company-action-surface
        onClick={(event) => toggleActionMenu(event, company)}
      >
        <MoreVertical size={16} />
      </button>
    );
  }

  const domesticCount = companies.filter((c) => c.company_type === 'Domestic').length;
  const industrialCount = companies.filter((c) => c.company_type === 'Industrial').length;
  const totalOrders = companies.reduce((sum, c) => sum + money(c.order_value_inr), 0);
  const totalDue = companies.reduce((sum, c) => sum + money(c.due_inr), 0);

  const filtered = companies.filter((c) => {
    if (typeTab !== 'ALL' && c.company_type !== typeTab) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      const hay = `${c.code} ${c.name} ${c.industry_segment} ${c.city} ${c.gstin} ${c.contact_person} ${c.email}`.toLowerCase();
      const digits = search.replace(/\D/g, '');
      const phoneHit = digits.length >= 3 && (c.phone || '').replace(/\D/g, '').includes(digits);
      if (!hay.includes(q) && !phoneHit) return false;
    }
    return true;
  });

  const companyContacts = selected ? contacts.filter((ct) => ct.company === selected.id) : [];
  const companyLeads = selected ? leads.filter((ld) => ld.company === selected.id) : [];

  const activityLine = (c: CompanyItem) => `${plural(c.leads_count, 'lead')} · ${plural(c.contacts_count, 'contact')}`;

  function renderBilling(c: CompanyItem) {
    const orders = money(c.order_value_inr);
    const received = money(c.received_inr);
    if (!orders) return received ? <span className="company-paid num">{formatINRShort(received)} received</span> : <span className="lead-empty">No orders yet</span>;
    const due = money(c.due_inr);
    return (
      <div className="company-billing num">
        <strong title={formatINR(orders)}>{formatINRShort(orders)}</strong>
        {due > 0
          ? <span className="company-due" title={formatINR(due)}>{formatINRShort(due)} due</span>
          : <span className="company-paid">Fully paid</span>}
      </div>
    );
  }

  function renderGstin(c: CompanyItem) {
    if (c.gstin) return <span className="company-gstin">{c.gstin}</span>;
    return c.company_type === 'Industrial'
      ? <span className="company-missing" title="Needed on the quotation">GSTIN missing</span>
      : <span className="lead-empty">Not registered</span>;
  }

  const selectedGaps = selected ? quotationGaps(selected) : [];
  const sameAddress = (a: string, b: string) => a.trim() && a.trim() === b.trim();

  return (
    <div>
      <PageHeader
        title="Companies"
        meta={
          !loading && (
            <span className="lead-summary">
              <strong>{companies.length === 1 ? '1 company' : `${companies.length} companies`}</strong>
              {' · '}{industrialCount} industrial · {domesticCount} domestic
              {totalOrders > 0 && <>{' · '}{formatINRShort(totalOrders)} in orders{totalDue > 0 && <>, {formatINRShort(totalDue)} due</>}</>}
            </span>
          )
        }
        actions={
          <button type="button" className="btn btn-primary" onClick={() => openCreate(typeTab === 'Domestic' ? 'Domestic' : 'Industrial')}>
            <Plus size={16} />
            <span>Add company</span>
          </button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={loadCompanies} />}

      <FilterBar
        tabs={(
          <TabPills
            ariaLabel="Company segments"
            active={typeTab}
            onChange={setTypeTab}
            items={[
              { key: 'ALL', label: 'All Companies', count: companies.length },
              { key: 'Industrial', label: 'Industrial', count: industrialCount },
              { key: 'Domestic', label: 'Domestic', count: domesticCount },
            ]}
          />
        )}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search name, code, GSTIN, city, phone…"
        rightSlot={
          <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>
            {filtered.length === 1 ? '1 company' : `${filtered.length} companies`}
          </span>
        }
      />

      {loading ? (
        <LoadingState label="Loading companies…" />
      ) : filtered.length === 0 ? (
        <EmptyState
          title={companies.length ? 'No companies match your search' : 'No companies yet'}
          description={companies.length ? 'Try another name, code or city, or clear the filter.' : 'Add a company to start tracking its contacts, leads and orders.'}
          action={
            <button type="button" className="btn btn-primary" onClick={() => openCreate(typeTab === 'Domestic' ? 'Domestic' : 'Industrial')}>
              <Plus size={15} />
              <span>Add company</span>
            </button>
          }
        />
      ) : isNarrow ? (
        <div className="lead-mobile-list">
          {filtered.map((c) => (
            <div
              key={c.id}
              className="lead-mobile-card"
              role="button"
              tabIndex={0}
              onClick={() => setSelected(c)}
              onKeyDown={(e) => { if (e.target === e.currentTarget && e.key === 'Enter') setSelected(c); }}
            >
              <div className="lead-mobile-head">
                <span className="lead-card-title">{c.name}</span>
                <span onClick={(e) => e.stopPropagation()}>{renderMenuTrigger(c)}</span>
              </div>
              <div className="contact-card-company-meta">
                <StatusBadge status={c.company_type} />
                <span>{[c.code, c.city].filter(Boolean).join(' · ')}</span>
              </div>
              {c.contact_person && (
                <div className="lead-card-meta" onClick={(e) => e.stopPropagation()}>
                  {c.contact_person}{' '}
                  {telHref(c.phone) && <PhoneLink phone={c.phone} />}
                </div>
              )}
              <div className="company-mobile-foot">
                <span className="lead-card-meta">{activityLine(c)}</span>
                {renderBilling(c)}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="company-table">
          <DataTable<CompanyItem>
            rows={filtered}
            rowKey={(c) => c.id}
            onRowClick={(c) => setSelected(c)}
            columns={[
              {
                key: 'company',
                header: 'Company',
                width: '28%',
                render: (c) => (
                  <div className="contact-table-id">
                    <EntityAvatar name={c.name} />
                    <div style={{ minWidth: 0 }}>
                      <div className="company-name">{c.name}</div>
                      <div className="contact-card-role">{[c.code, c.industry_segment].filter(Boolean).join(' · ')}</div>
                    </div>
                  </div>
                ),
              },
              {
                key: 'type',
                header: 'Segment',
                width: '12%',
                render: (c) => (
                  <div className="company-seg">
                    <StatusBadge status={c.company_type} />
                    <span className="contact-card-role">{c.city}</span>
                  </div>
                ),
              },
              {
                key: 'contact',
                header: 'Main contact',
                width: '17%',
                render: (c) => (
                  <div className="contact-table-reach" onClick={(e) => e.stopPropagation()}>
                    <span className="company-contact-name">{c.contact_person || <span className="lead-empty">—</span>}</span>
                    {telHref(c.phone) && <PhoneLink phone={c.phone} />}
                  </div>
                ),
              },
              { key: 'gstin', header: 'GSTIN', width: '14%', render: renderGstin },
              {
                key: 'activity',
                header: 'Activity',
                width: '13%',
                render: (c) => (
                  <div className="company-activity">
                    <span>{activityLine(c)}</span>
                    <span>{plural(c.orders_count, 'order')}</span>
                  </div>
                ),
              },
              { key: 'billing', header: 'Orders', align: 'right', width: '12%', render: renderBilling },
              {
                key: 'actions',
                header: '',
                align: 'right',
                width: '4%',
                render: (c) => <span onClick={(e) => e.stopPropagation()}>{renderMenuTrigger(c)}</span>,
              },
            ]}
          />
        </div>
      )}

      <DetailDrawer
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected?.name || ''}
        subtitle={selected ? [selected.code, selected.industry_segment, selected.city].filter(Boolean).join(' · ') : ''}
        badge={selected ? <StatusBadge status={selected.company_type} /> : null}
        footer={
          selected ? (
            <div className="lead-drawer-footer">
              <button type="button" className="btn btn-primary btn-sm lead-drawer-primary" onClick={() => openEdit(selected)}>
                <Edit2 size={14} />
                <span>Edit company</span>
              </button>
              {renderMenuTrigger(selected, 'btn btn-secondary btn-sm lead-drawer-more')}
            </div>
          ) : null
        }
      >
        {selected && (
          <>
            {selectedGaps.length > 0 && (
              <div className="company-gap-banner">
                <AlertTriangle size={16} aria-hidden="true" />
                <span>
                  Needed before the first quotation: <strong>{selectedGaps.join(', ')}</strong>.
                </span>
                <button type="button" className="lead-link-btn" onClick={() => openEdit(selected)}>Add now</button>
              </div>
            )}

            <div className="company-money">
              <div>
                <div className="lead-detail-label">Order value</div>
                <div className="company-money-value num">{formatINR(selected.order_value_inr)}</div>
              </div>
              <div>
                <div className="lead-detail-label">Received</div>
                <div className="company-money-value num company-paid">{formatINR(selected.received_inr)}</div>
              </div>
              <div>
                <div className="lead-detail-label">Still due</div>
                <div className={`company-money-value num${money(selected.due_inr) > 0 ? ' company-due' : ''}`}>
                  {formatINR(selected.due_inr)}
                </div>
              </div>
              <div>
                <div className="lead-detail-label">Credit limit</div>
                <div className="company-money-value num">{money(selected.credit_limit_inr) ? formatINR(selected.credit_limit_inr) : 'Not set'}</div>
              </div>
              {/* Otherwise order value minus received does not match what is due. */}
              {money(selected.received_inr) + money(selected.due_inr) - money(selected.order_value_inr) > 0.5 && (
                <p className="company-money-note">{formatINR(money(selected.received_inr) + money(selected.due_inr) - money(selected.order_value_inr))} was paid on a lead with no deal value. Add the deal value on that lead.</p>
              )}
            </div>

            {(selected.phone || selected.email) && (
              <div className="lead-contact-actions">
                {telHref(selected.phone) && !canDial ? (
                  <button type="button" className="lead-contact-btn lead-contact-call" onClick={() => void copyPhone(selected.phone)}>
                    <Copy size={15} /> Copy number
                  </button>
                ) : telHref(selected.phone) ? (
                  <a className="lead-contact-btn lead-contact-call" href={telHref(selected.phone)!}><PhoneCall size={15} /> Call</a>
                ) : (
                  <span className="lead-contact-btn is-disabled"><PhoneCall size={15} /> No phone</span>
                )}
                {whatsappHref(selected.phone) ? (
                  <a className="lead-contact-btn lead-contact-wa" href={whatsappHref(selected.phone)!} target="_blank" rel="noopener noreferrer">
                    <WhatsAppGlyph size={15} /> WhatsApp
                  </a>
                ) : (
                  <span className="lead-contact-btn is-disabled"><WhatsAppGlyph size={15} /> No WhatsApp</span>
                )}
                {selected.email ? (
                  <a className="lead-contact-btn" href={`mailto:${selected.email}`}><Mail size={15} /> Email</a>
                ) : (
                  <span className="lead-contact-btn is-disabled"><Mail size={15} /> No email</span>
                )}
              </div>
            )}

            <div className="lead-details-card">
              {([
                ['Main contact', selected.contact_person, false],
                ['Phone', telHref(selected.phone) ? <PhoneLink key="p" phone={selected.phone} /> : '', false],
                ['Email', selected.email ? <a key="e" className="contact-email" href={`mailto:${selected.email}`}>{selected.email}</a> : '', true],
                ['Website', selected.website ? <a key="w" className="contact-email" href={selected.website} target="_blank" rel="noopener noreferrer"><Globe size={12} aria-hidden="true" /> {selected.website.replace(/^https?:\/\//, '')}</a> : '', true],
                ['GSTIN', selected.gstin, false],
                ['Legal name', selected.tax_name, false],
                ['City', [selected.city, selected.state, selected.pincode].filter(Boolean).join(', '), false],
                ['Account owner', selected.assigned_to_name, false],
                ['Added by', [selected.created_by_name, selected.created_at ? formatDate(selected.created_at.slice(0, 10)) : ''].filter(Boolean).join(', '), false],
                ['Registered address', selected.address, true],
                ['Billing address', sameAddress(selected.billing_address, selected.address) ? 'Same as registered address' : selected.billing_address, true],
                ['Shipping address', sameAddress(selected.shipping_address, selected.billing_address || selected.address) ? 'Same as billing address' : selected.shipping_address, true],
              ] as [string, React.ReactNode, boolean][])
                .filter(([, value]) => Boolean(value))
                .map(([label, value, wide]) => (
                  <div key={label} className={wide ? 'lead-detail-wide' : undefined}>
                    <div className="lead-detail-label">{label}</div>
                    <div className="lead-detail-value">{value}</div>
                  </div>
                ))}
            </div>

            <div className="lead-notes-card">
              <div className="lead-section-label">Contacts ({companyContacts.length})</div>
              {companyContacts.length === 0 ? (
                <div className="lead-empty" style={{ marginTop: 6 }}>No contacts yet. Add one from a New Lead for this company.</div>
              ) : (
                <div className="company-contact-list">
                  {companyContacts.map((ct) => (
                    <div key={ct.id} className="company-contact-row">
                      <EntityAvatar name={ct.full_name} />
                      <div className="company-contact-main">
                        <div className="contact-card-name">
                          <span>{ct.full_name}</span>
                          {ct.is_primary && <span className="contact-primary">Primary</span>}
                        </div>
                        {ct.designation && <div className="contact-card-role">{ct.designation}</div>}
                      </div>
                      {telHref(ct.phone) && <PhoneLink phone={ct.phone} />}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="lead-notes-card">
              <div className="lead-section-label">Leads ({companyLeads.length})</div>
              {companyLeads.length === 0 ? (
                <div className="lead-empty" style={{ marginTop: 6 }}>
                  {selected.leads_count ? 'These leads belong to colleagues, so they are not in your list.' : 'No leads yet.'}
                </div>
              ) : (
                <div className="contact-lead-list">
                  {companyLeads.map((ld) => (
                    <button key={ld.id} type="button" className="contact-lead-row" onClick={() => navigate(`/sales/leads?lead=${ld.id}`)}>
                      <span className="contact-lead-main">
                        <span className="contact-lead-title">{ld.title}</span>
                        <span className="contact-lead-code">{ld.lead_code}</span>
                      </span>
                      <span className="contact-lead-side">
                        <span className={`lead-stage-chip stage-${STAGE_TONE[ld.stage]}`}>{ld.stage}</span>
                        <strong className="num company-lead-value">{formatINRShort(ld.value_inr)}</strong>
                      </span>
                      <ChevronRight size={15} className="contact-lead-chevron" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </DetailDrawer>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? `Edit company: ${editing.name}` : 'Add company'}>
        <form onSubmit={handleSave} noValidate style={{ display: 'grid', gap: 16 }}>
          <section className="lead-form-section">
            <h3 className="lead-form-heading"><span>1</span> Company</h3>
            <div className="form-grid">
              <div className={`field${formErrors.name ? ' has-error' : ''}`}>
                <label htmlFor="company-name">Company name *</label>
                <input id="company-name" className="input" placeholder="e.g. Pune Precision Gears Pvt. Ltd." value={form.name} onChange={(e) => updateForm({ name: e.target.value })} />
                <FieldError message={formErrors.name} />
              </div>
              <div className="field">
                <label>Segment *</label>
                <SelectDropdown
                  value={form.company_type}
                  onChange={(value) => updateForm({ company_type: value as CompanyType })}
                  options={[
                    { value: 'Industrial', label: 'Industrial', badge: 'B2B' },
                    { value: 'Domestic', label: 'Domestic', badge: 'Retail' },
                  ]}
                  ariaLabel="Segment"
                />
              </div>
              <div className="field">
                <label htmlFor="company-code">Serial number</label>
                <input id="company-code" className="input" readOnly value={editing ? editing.code : ''}
                  placeholder={`${form.company_type === 'Domestic' ? 'DO' : 'IN'}-… given when you save`} />
              </div>
              <div className="field">
                <label htmlFor="company-industry">Industry</label>
                <input
                  id="company-industry"
                  className="input"
                  placeholder={form.company_type === 'Domestic' ? 'e.g. Residential society, showroom' : 'e.g. Automotive, logistics, pharma'}
                  value={form.industry_segment}
                  onChange={(e) => updateForm({ industry_segment: e.target.value })}
                />
              </div>
            </div>
          </section>

          <section className="lead-form-section">
            <h3 className="lead-form-heading"><span>2</span> Main contact</h3>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="company-contact">Contact person</label>
                <input id="company-contact" className="input" value={form.contact_person} onChange={(e) => updateForm({ contact_person: e.target.value })} />
              </div>
              <div className={`field${formErrors.phone ? ' has-error' : ''}`}>
                <label htmlFor="company-phone">Phone</label>
                <input id="company-phone" type="tel" inputMode="tel" className="input num" placeholder="+91 98765 43210" value={form.phone} onChange={(e) => updateForm({ phone: e.target.value })} />
                <FieldError message={formErrors.phone} />
              </div>
              <div className={`field${formErrors.email ? ' has-error' : ''}`}>
                <label htmlFor="company-email">Email</label>
                <input id="company-email" type="email" className="input" placeholder="contact@company.com" value={form.email} onChange={(e) => updateForm({ email: e.target.value })} />
                <FieldError message={formErrors.email} />
              </div>
              <div className="field">
                <label htmlFor="company-website">Website</label>
                <input id="company-website" type="url" className="input" placeholder="https://example.com" value={form.website} onChange={(e) => updateForm({ website: e.target.value })} />
              </div>
            </div>
          </section>

          <section className="lead-form-section">
            <h3 className="lead-form-heading"><span>3</span> Tax &amp; credit</h3>
            <div className="form-grid">
              <div className={`field${formErrors.gstin ? ' has-error' : ''}`}>
                <label htmlFor="company-gstin">GSTIN{form.company_type === 'Industrial' && <span className="field-optional"> (needed on quotations)</span>}</label>
                <input id="company-gstin" className="input num" placeholder="27AABCS1429B1Z5" maxLength={15} value={form.gstin} onChange={(e) => updateForm({ gstin: e.target.value.toUpperCase() })} />
                <FieldError message={formErrors.gstin} />
              </div>
              <div className="field">
                <label htmlFor="company-tax-name">Legal name <span className="field-optional">(as on GST)</span></label>
                <input id="company-tax-name" className="input" value={form.tax_name} onChange={(e) => updateForm({ tax_name: e.target.value })} />
              </div>
              <div className={`field${formErrors.credit_limit_inr ? ' has-error' : ''}`}>
                <label htmlFor="company-credit">Credit limit (₹){!ownerView && <span className="field-optional"> (set by the Owner)</span>}</label>
                <input id="company-credit" type="number" step="0.01" min="0" className="input num" disabled={!ownerView} value={form.credit_limit_inr} onChange={(e) => updateForm({ credit_limit_inr: e.target.value })} />
                <FieldError message={formErrors.credit_limit_inr} />
              </div>
            </div>
          </section>

          <section className="lead-form-section">
            <h3 className="lead-form-heading"><span>4</span> Address</h3>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="company-city">City</label>
                <input id="company-city" className="input" value={form.city} onChange={(e) => updateForm({ city: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="company-state">State <span className="field-optional">(needed on quotations)</span></label>
                <input id="company-state" className="input" placeholder="e.g. Maharashtra" value={form.state} onChange={(e) => updateForm({ state: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="company-pincode">Pincode</label>
                <input id="company-pincode" className="input num" inputMode="numeric" value={form.pincode} onChange={(e) => updateForm({ pincode: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="company-country">Country</label>
                <input id="company-country" className="input" value={form.country} onChange={(e) => updateForm({ country: e.target.value })} />
              </div>
            </div>
            <div className="field">
              <label htmlFor="company-address">Registered address</label>
              <textarea id="company-address" className="textarea" rows={2} value={form.address} onChange={(e) => updateForm({ address: e.target.value })} />
            </div>
            <div className="field">
              <div className="company-address-label">
                <label htmlFor="company-billing">Billing address <span className="field-optional">(printed on quotations)</span></label>
                {form.address.trim() && form.billing_address.trim() !== form.address.trim() && (
                  <button type="button" className="lead-link-btn" onClick={() => updateForm({ billing_address: form.address })}>Same as registered</button>
                )}
              </div>
              <textarea id="company-billing" className="textarea" rows={2} value={form.billing_address} onChange={(e) => updateForm({ billing_address: e.target.value })} />
            </div>
            <div className="field">
              <div className="company-address-label">
                <label htmlFor="company-shipping">Shipping address</label>
                {(form.billing_address.trim() || form.address.trim()) && form.shipping_address.trim() !== (form.billing_address.trim() || form.address.trim()) && (
                  <button type="button" className="lead-link-btn" onClick={() => updateForm({ shipping_address: form.billing_address || form.address })}>Same as billing</button>
                )}
              </div>
              <textarea id="company-shipping" className="textarea" rows={2} value={form.shipping_address} onChange={(e) => updateForm({ shipping_address: e.target.value })} />
            </div>
          </section>

          <CompanyMatches check={companyCheck} useLabel="Open" onUse={(match) => {
            setModalOpen(false);
            setSelected(companies.find((c) => c.id === match.id) || null);
          }} />

          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving || companyCheck.blocked}>
              {saving ? 'Saving…' : editing ? 'Save changes' : 'Create company'}
            </button>
          </div>
        </form>
      </Modal>

      {actionMenu && (
        <div
          className="lead-action-menu"
          role="menu"
          aria-label={`Actions for ${actionMenu.company.name}`}
          data-company-action-surface
          style={{ top: actionMenu.top, left: actionMenu.left, width: 220 }}
        >
          <button type="button" className="lead-action-item" role="menuitem" onClick={() => { setSelected(actionMenu.company); setActionMenu(null); }}>
            <Eye size={16} /><span className="lead-action-label">View details</span>
          </button>
          <button type="button" className="lead-action-item" role="menuitem" onClick={() => openEdit(actionMenu.company)}>
            <Edit2 size={16} /><span className="lead-action-label">Edit company</span>
          </button>
          {ownerView && <button
            type="button"
            className="lead-action-item lead-action-item-danger lead-action-group-start"
            role="menuitem"
            onClick={() => { setDeleteTarget(actionMenu.company); setActionMenu(null); }}
          >
            <Trash2 size={16} /><span className="lead-action-label">Delete company</span>
          </button>}
        </div>
      )}

      <Modal open={Boolean(deleteTarget)} onClose={() => !deleting && setDeleteTarget(null)} title="Delete company">
        {deleteTarget && (
          <div style={{ display: 'grid', gap: 14 }}>
            <p style={{ margin: 0, fontSize: 14, color: '#334155' }}>
              Delete <strong>{deleteTarget.name}</strong> ({deleteTarget.code})? This cannot be undone.
            </p>
            {deleteTarget.orders_count > 0 ? (
              <div className="company-gap-banner">
                <AlertTriangle size={16} aria-hidden="true" />
                <span>This company has {plural(deleteTarget.orders_count, 'order')}, so it cannot be deleted.</span>
              </div>
            ) : (deleteTarget.leads_count > 0 || deleteTarget.contacts_count > 0) && (
              <div className="company-gap-banner">
                <AlertTriangle size={16} aria-hidden="true" />
                <span>
                  Its {[deleteTarget.leads_count ? plural(deleteTarget.leads_count, 'lead') : '', deleteTarget.contacts_count ? plural(deleteTarget.contacts_count, 'contact') : ''].filter(Boolean).join(' and ')} will stay, but without a company.
                </span>
              </div>
            )}
            <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-secondary" disabled={deleting} onClick={() => setDeleteTarget(null)}>Cancel</button>
              <button type="button" className="btn btn-danger" disabled={deleting || deleteTarget.orders_count > 0} onClick={handleDelete}>
                {deleting ? 'Deleting…' : 'Delete company'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
