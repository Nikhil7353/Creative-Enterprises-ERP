import React, { useCallback, useEffect, useState } from 'react';
import {
  CalendarClock,
  ChevronRight,
  Copy,
  Edit2,
  Info,
  LayoutGrid,
  List,
  Mail,
  MoreVertical,
  PhoneCall,
  Plus,
  Trash2,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import {
  CustomDatePicker,
  CustomTimePicker,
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
  ViewToggle,
} from '../../components/ui';
import { CompanyMatches, useCompanyCheck, type CompanyMatch } from './DuplicateCheck';
import type { CompanyItem, CompanyType, FollowUpItem, LeadItem, SalesContactItem } from '../../types/erp';
import {
  FollowupChip,
  PhoneLink,
  STAGE_TONE,
  WhatsAppGlyph,
  formatDate,
  isOpenLead,
  localToday,
  telHref,
  useCanDial,
  useCopyPhone,
  useNarrowScreen,
  whatsappHref,
} from './leadUi';
import { phoneProblem } from './QuickAddDialogs';

const CONTACT_FOLLOWUP_TYPES: FollowUpItem['followup_type'][] = [
  'Call',
  'WhatsApp',
  'Email',
  'Site Visit',
  'Demo / Meeting',
  'Quotation Followup',
];

const emptyContact = {
  company: '',
  company_name_text: '',
  company_type: 'Industrial' as CompanyType,
  first_name: '',
  last_name: '',
  designation: '',
  department: '',
  phone: '',
  whatsapp: '',
  email: '',
  date_of_birth: '',
  anniversary_date: '',
  country: 'India',
  state: '',
  city: 'Pune',
  pincode: '',
  address: '',
  linkedin_url: '',
  twitter_url: '',
  youtube_url: '',
  facebook_url: '',
  instagram_url: '',
  tags: '',
  alternate_phone_1: '',
  alternate_phone_2: '',
  is_primary: false,
  notes: '',
};

type ContactForm = typeof emptyContact;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Inline problems for the Edit contact form, keyed by field. */
function contactFormProblems(form: ContactForm): Record<string, string> {
  const problems: Record<string, string> = {};
  if (!form.first_name.trim() && !form.last_name.trim()) problems.first_name = 'Enter the contact’s name.';
  const phone = phoneProblem(form.phone);
  if (phone) problems.phone = phone;
  for (const field of ['whatsapp', 'alternate_phone_1', 'alternate_phone_2'] as const) {
    if (form[field].trim()) {
      const p = phoneProblem(form[field]);
      if (p) problems[field] = p;
    }
  }
  if (form.email.trim() && !EMAIL_RE.test(form.email.trim())) problems.email = 'Enter a valid email.';
  return problems;
}

function FieldError({ message }: { message?: string }) {
  return message ? <div className="field-error">{message}</div> : null;
}

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** Whether a lead belongs to this contact (as primary or as another contact). */
function leadHasContact(lead: LeadItem, contactId: number) {
  return lead.contact === contactId || (lead.additional_contacts || []).includes(contactId);
}

interface ContactMenuItem {
  key: 'followup' | 'call' | 'whatsapp' | 'email' | 'edit' | 'delete';
  label: string;
  icon: React.ReactNode;
  href?: string | null;
  external?: boolean;
  hint?: string;
  danger?: boolean;
  groupStart?: boolean;
}

export function SalesContactsPage() {
  const { showSuccess, showError } = useToast();
  const navigate = useNavigate();
  const canDial = useCanDial(); // phone/tablet: tel: links; computer: copy the number instead
  const copyPhone = useCopyPhone();
  const isNarrow = useNarrowScreen();
  const [contacts, setContacts] = useState<SalesContactItem[]>([]);
  const [companies, setCompanies] = useState<CompanyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [viewMode, setViewMode] = useState<'CARDS' | 'TABLE'>('CARDS');
  const [typeFilter, setTypeFilter] = useState<'ALL' | CompanyType>('ALL');
  const [search, setSearch] = useState('');
  const [hintOpen, setHintOpen] = useState(false);

  const [selected, setSelected] = useState<SalesContactItem | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<SalesContactItem | null>(null);
  const [form, setForm] = useState<ContactForm>({ ...emptyContact });
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [companySearchLoading, setCompanySearchLoading] = useState(false);
  const [newCompanyModalOpen, setNewCompanyModalOpen] = useState(false);
  const [savingCompany, setSavingCompany] = useState(false);
  const [newCompanyForm, setNewCompanyForm] = useState({
    name: '',
    company_type: 'Industrial' as CompanyType,
    city: 'Pune',
    phone: '',
    email: '',
  });
  const [actionMenu, setActionMenu] = useState<{
    contact: SalesContactItem;
    top: number;
    left: number;
  } | null>(null);
  const [followupTarget, setFollowupTarget] = useState<SalesContactItem | null>(null);
  const [followupForm, setFollowupForm] = useState({
    followup_type: 'Call' as FollowUpItem['followup_type'],
    subject: '',
    due_date: localToday(),
    due_time: '11:00',
  });
  const [followupSaving, setFollowupSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SalesContactItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Leads for the drawer's "Leads" list: loaded once, the first time a contact is opened.
  const [leads, setLeads] = useState<LeadItem[] | null>(null);
  const [leadsLoading, setLeadsLoading] = useState(false);
  const [leadsError, setLeadsError] = useState('');

  const handleCompanySearch = useCallback(async (q: string) => {
    setCompanySearchLoading(true);
    try {
      const results = await api.get<CompanyItem[]>(
        `/masters/customers/lookup/?limit=50${q ? `&q=${encodeURIComponent(q)}` : ''}`
      );
      setCompanies((prev) => {
        const byId = new Map<number, CompanyItem>();
        results.forEach((c) => byId.set(c.id, c));
        prev.forEach((c) => {
          if (!byId.has(c.id)) byId.set(c.id, c);
        });
        return Array.from(byId.values());
      });
    } catch {
      // keep loaded options on transient lookup error
    } finally {
      setCompanySearchLoading(false);
    }
  }, []);

  const companyCheck = useCompanyCheck(newCompanyForm, newCompanyModalOpen);

  function chooseMatch(match: CompanyMatch) {
    setCompanies((prev) => (prev.some((c) => c.id === match.id) ? prev : [match as unknown as CompanyItem, ...prev]));
    setForm((prev) => ({ ...prev, company: String(match.id), company_name_text: '', company_type: match.company_type, city: match.city || prev.city }));
    setNewCompanyModalOpen(false);
  }

  async function handleCreateQuickCompany(e: React.FormEvent) {
    e.preventDefault();
    const cleanName = newCompanyForm.name.trim();
    if (!cleanName || companyCheck.blocked) return;
    setSavingCompany(true);
    try {
      const created = await api.post<CompanyItem>('/masters/customers/', {
        name: cleanName,
        confirm_duplicate: companyCheck.confirmed,
        company_type: newCompanyForm.company_type,
        city: newCompanyForm.city.trim() || 'Pune',
        phone: newCompanyForm.phone.trim(),
        email: newCompanyForm.email.trim(),
        is_active: true,
      });
      setCompanies((prev) => [created, ...prev]);
      setForm((prev) => ({
        ...prev,
        company: String(created.id),
        company_name_text: '',
        company_type: created.company_type,
        country: created.country || prev.country,
        state: created.state || prev.state,
        city: created.city || prev.city,
      }));
      setNewCompanyModalOpen(false);
      setNewCompanyForm({ name: '', company_type: 'Industrial', city: 'Pune', phone: '', email: '' });
      showSuccess(`${created.name} added as ${created.code} and selected.`);
    } catch (err) {
      if (!companyCheck.take(err)) showError(err instanceof Error ? err.message : 'Unable to create company.');
    } finally {
      setSavingCompany(false);
    }
  }

  const loadData = async () => {
    setLoading(true);
    setError('');
    try {
      const [cts, comps] = await Promise.all([
        api.get<SalesContactItem[]>('/sales/crm/contacts/'),
        api.get<CompanyItem[]>('/masters/customers/lookup/?limit=50'),
      ]);
      setContacts(cts);
      setCompanies(comps);
      if (selected) {
        setSelected(cts.find((x) => x.id === selected.id) || null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load contacts.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const loadLeads = useCallback(async () => {
    setLeadsLoading(true);
    setLeadsError('');
    try {
      setLeads(await api.get<LeadItem[]>('/sales/crm/leads/'));
    } catch (err) {
      setLeadsError(err instanceof Error ? err.message : 'Could not load leads.');
    } finally {
      setLeadsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selected && leads === null && !leadsLoading && !leadsError) void loadLeads();
  }, [selected, leads, leadsLoading, leadsError, loadLeads]);

  useEffect(() => {
    if (!actionMenu) return undefined;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('[data-contact-action-surface]')) return;
      setActionMenu(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setActionMenu(null);
    };
    const closeOnViewportChange = () => setActionMenu(null);
    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    window.addEventListener('resize', closeOnViewportChange);
    window.addEventListener('scroll', closeOnViewportChange, true);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
      window.removeEventListener('resize', closeOnViewportChange);
      window.removeEventListener('scroll', closeOnViewportChange, true);
    };
  }, [actionMenu]);

  function openEdit(c: SalesContactItem) {
    setActionMenu(null);
    setEditing(c);
    const nameParts = c.full_name.trim().split(/\s+/);
    setForm({
      company: c.company ? String(c.company) : '',
      company_name_text: c.company_name_text || (!c.company ? c.company_name : ''),
      company_type: c.company_type,
      first_name: c.first_name || nameParts[0] || '',
      last_name: c.last_name || nameParts.slice(1).join(' '),
      designation: c.designation,
      department: c.department,
      phone: c.phone,
      whatsapp: c.whatsapp,
      email: c.email,
      date_of_birth: c.date_of_birth || '',
      anniversary_date: c.anniversary_date || '',
      country: c.country || 'India',
      state: c.state || '',
      city: c.city,
      pincode: c.pincode || '',
      address: c.address || '',
      linkedin_url: c.linkedin_url || '',
      twitter_url: c.twitter_url || '',
      youtube_url: c.youtube_url || '',
      facebook_url: c.facebook_url || '',
      instagram_url: c.instagram_url || '',
      tags: (c.tags || []).join(', '),
      alternate_phone_1: c.alternate_phone_1 || '',
      alternate_phone_2: c.alternate_phone_2 || '',
      is_primary: c.is_primary,
      notes: c.notes,
    });
    setFormErrors({});
    setModalOpen(true);
  }

  /** Change form fields and clear their errors. */
  function updateForm(patch: Partial<ContactForm>) {
    setForm((prev) => ({ ...prev, ...patch }));
    setFormErrors((prev) => {
      const next = { ...prev };
      Object.keys(patch).forEach((key) => delete next[key]);
      return next;
    });
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const problems = contactFormProblems(form);
    setFormErrors(problems);
    if (Object.keys(problems).length) return;
    setSaving(true);
    try {
      const firstName = form.first_name.trim();
      const lastName = form.last_name.trim();
      const payload = {
        company: form.company ? Number(form.company) : null,
        company_name_text: form.company ? '' : form.company_name_text.trim(),
        company_type: form.company_type,
        first_name: firstName,
        last_name: lastName,
        full_name: [firstName, lastName].filter(Boolean).join(' '),
        designation: form.designation.trim(),
        department: form.department.trim(),
        phone: form.phone.trim(),
        whatsapp: form.whatsapp.trim(),
        email: form.email.trim(),
        date_of_birth: form.date_of_birth || null,
        anniversary_date: form.anniversary_date || null,
        country: form.country.trim(),
        state: form.state.trim(),
        city: form.city.trim() || 'Pune',
        pincode: form.pincode.trim(),
        address: form.address.trim(),
        linkedin_url: form.linkedin_url.trim(),
        twitter_url: form.twitter_url.trim(),
        youtube_url: form.youtube_url.trim(),
        facebook_url: form.facebook_url.trim(),
        instagram_url: form.instagram_url.trim(),
        tags: [...new Set(form.tags.split(/[,\n]/).map((tag) => tag.trim()).filter(Boolean))],
        alternate_phone_1: form.alternate_phone_1.trim(),
        alternate_phone_2: form.alternate_phone_2.trim(),
        is_primary: form.is_primary,
        notes: form.notes.trim(),
      };
      if (editing) {
        await api.patch(`/sales/crm/contacts/${editing.id}/`, payload);
        showSuccess(`${payload.full_name} updated.`);
      } else {
        await api.post('/sales/crm/contacts/', payload);
        showSuccess(`${payload.full_name} added.`);
      }
      setModalOpen(false);
      await loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to save contact.');
    } finally {
      setSaving(false);
    }
  }

  function openFollowup(contact: SalesContactItem) {
    setActionMenu(null);
    setFollowupTarget(contact);
    setFollowupForm({
      followup_type: 'Call',
      subject: `Follow-up with ${contact.full_name}`,
      due_date: localToday(),
      due_time: '11:00',
    });
  }

  async function handleScheduleFollowup(e: React.FormEvent) {
    e.preventDefault();
    if (!followupTarget) return;
    setFollowupSaving(true);
    try {
      await api.post('/sales/crm/followups/', {
        lead: null,
        company: followupTarget.company,
        contact: followupTarget.id,
        followup_type: followupForm.followup_type,
        subject: followupForm.subject.trim(),
        due_date: followupForm.due_date,
        due_time: followupForm.due_time,
      });
      showSuccess(`Follow-up scheduled for ${followupTarget.full_name}.`);
      setFollowupTarget(null);
      await loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to schedule follow-up.');
    } finally {
      setFollowupSaving(false);
    }
  }

  async function handleDeleteContact() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete(`/sales/crm/contacts/${deleteTarget.id}/`);
      showSuccess(`${deleteTarget.full_name} deleted.`);
      if (selected?.id === deleteTarget.id) setSelected(null);
      setDeleteTarget(null);
      setActionMenu(null);
      await loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to delete contact.');
    } finally {
      setDeleting(false);
    }
  }

  const industrialCount = contacts.filter((c) => c.company_type === 'Industrial').length;
  const domesticCount = contacts.filter((c) => c.company_type === 'Domestic').length;

  const filtered = contacts.filter((c) => {
    if (typeFilter !== 'ALL' && c.company_type !== typeFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      const hay = `${c.full_name} ${c.company_name} ${c.designation} ${c.phone} ${c.whatsapp} ${c.email} ${c.city} ${(c.tags || []).join(' ')} ${(c.product_names || []).join(' ')}`.toLowerCase();
      const digits = search.replace(/\D/g, '');
      const phoneHit = digits.length >= 3 && `${c.phone} ${c.whatsapp}`.replace(/\D/g, '').includes(digits);
      if (!hay.includes(q) && !phoneHit) return false;
    }
    return true;
  });

  const showTable = viewMode === 'TABLE' && !isNarrow;

  function menuItems(c: SalesContactItem): ContactMenuItem[] {
    const tel = telHref(c.phone);
    const wa = whatsappHref(c.whatsapp || c.phone);
    const mail = c.email ? `mailto:${c.email}` : null;
    const phoneItem: ContactMenuItem = canDial || !tel
      ? { key: 'call', label: 'Call', icon: <PhoneCall size={16} />, href: tel, hint: tel ? undefined : 'No phone', groupStart: true }
      : { key: 'call', label: 'Copy number', icon: <Copy size={16} />, hint: c.phone, groupStart: true };
    return [
      { key: 'followup', label: 'Schedule follow-up', icon: <CalendarClock size={16} /> },
      phoneItem,
      { key: 'whatsapp', label: 'WhatsApp', icon: <WhatsAppGlyph />, href: wa, external: true, hint: wa ? undefined : 'No phone' },
      { key: 'email', label: 'Email', icon: <Mail size={16} />, href: mail, hint: mail ? undefined : 'No email' },
      { key: 'edit', label: 'Edit contact', icon: <Edit2 size={16} />, groupStart: true },
      { key: 'delete', label: 'Delete contact', icon: <Trash2 size={16} />, danger: true, groupStart: true },
    ];
  }

  function runMenuAction(key: ContactMenuItem['key'], c: SalesContactItem) {
    setActionMenu(null);
    if (key === 'followup') openFollowup(c);
    else if (key === 'edit') openEdit(c);
    else if (key === 'delete') setDeleteTarget(c);
    else if (key === 'call' && c.phone) void copyPhone(c.phone); // a button only on a computer
  }

  function toggleActionMenu(event: React.MouseEvent<HTMLButtonElement>, contact: SalesContactItem) {
    event.stopPropagation();
    if (actionMenu?.contact.id === contact.id) {
      setActionMenu(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const width = 232;
    const height = 300;
    setActionMenu({
      contact,
      top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - height - 8)),
      left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
    });
  }

  function renderActionTrigger(contact: SalesContactItem, className = 'lead-card-menu') {
    return (
      <button
        type="button"
        className={className}
        aria-label={`Actions for ${contact.full_name}`}
        aria-haspopup="menu"
        aria-expanded={actionMenu?.contact.id === contact.id}
        data-contact-action-surface
        onClick={(event) => toggleActionMenu(event, contact)}
      >
        <MoreVertical size={16} />
      </button>
    );
  }

  const roleLine = (c: SalesContactItem) => [c.designation, c.department].filter(Boolean).join(' · ');
  const companyLine = (c: SalesContactItem) => c.company_name || 'Individual';

  function renderProducts(c: SalesContactItem, inTable = false) {
    const names = c.product_names || [];
    if (!names.length) return null;
    return (
      <div className={inTable ? 'contact-products contact-products-cell' : 'contact-products'} title={names.join('\n')}>
        {!inTable && <><span className="contact-products-label">Interested in</span>{' '}</>}
        {names[0]}
        {names.length > 1 && <span className="lead-product-more"> +{names.length - 1} more</span>}
      </div>
    );
  }

  const selectedLeads = selected && leads ? leads.filter((ld) => leadHasContact(ld, selected.id)) : [];

  return (
    <div>
      <PageHeader
        title="Contacts"
        meta={
          !loading && (
            <span className="lead-summary">
              <strong>{plural(contacts.length, 'contact')}</strong>
              {' · '}{industrialCount} industrial · {domesticCount} domestic
            </span>
          )
        }
        actions={
          <>
            <span className="page-heading-hint">
              <button
                type="button"
                className="page-heading-info"
                aria-label="How to add a contact"
                aria-expanded={hintOpen}
                aria-controls="contact-add-hint"
                onClick={() => setHintOpen((v) => !v)}
                onBlur={() => setHintOpen(false)}
                onKeyDown={(e) => { if (e.key === 'Escape') setHintOpen(false); }}
              >
                <Info size={16} aria-hidden="true" />
              </button>
              {hintOpen && (
                <span id="contact-add-hint" role="note" className="page-heading-hint-pop">
                  To add a contact, create a lead: <strong>New Lead → Primary contact → Add New Contact</strong>.
                </span>
              )}
            </span>
            <Link to="/sales/leads?new=1" className="btn btn-primary">
              <Plus size={16} />
              <span>New Lead</span>
            </Link>
          </>
        }
      />

      {error && <ErrorBanner message={error} onRetry={loadData} />}

      <FilterBar
        tabs={(
          <TabPills
            ariaLabel="Contact segments"
            active={typeFilter}
            onChange={setTypeFilter}
            items={[
              { key: 'ALL', label: 'All Contacts', count: contacts.length },
              { key: 'Industrial', label: 'Industrial', count: industrialCount },
              { key: 'Domestic', label: 'Domestic', count: domesticCount },
            ]}
          />
        )}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search name, company, phone, product…"
        rightSlot={
          <>
            <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>{plural(filtered.length, 'contact')}</span>
            {!isNarrow && (
              <ViewToggle
                value={viewMode}
                onChange={setViewMode}
                options={[
                  { value: 'CARDS', label: 'Cards', icon: <LayoutGrid size={14} /> },
                  { value: 'TABLE', label: 'Table', icon: <List size={14} /> },
                ]}
              />
            )}
          </>
        }
      />

      {loading ? (
        <LoadingState label="Loading contacts…" />
      ) : filtered.length === 0 ? (
        <EmptyState
          title={contacts.length ? 'No contacts match your search' : 'No contacts yet'}
          description={contacts.length ? 'Try another name, number or company, or clear the filter.' : 'Contacts appear here when they are added from a lead.'}
          action={
            <Link to="/sales/leads?new=1" className="btn btn-primary">
              <Plus size={15} />
              <span>New Lead</span>
            </Link>
          }
        />
      ) : !showTable ? (
        <div className="contact-grid">
          {filtered.map((c) => (
            <div
              key={c.id}
              className="card contact-card"
              role="button"
              tabIndex={0}
              onClick={() => setSelected(c)}
              onKeyDown={(e) => {
                if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  setSelected(c);
                }
              }}
            >
              <div className="contact-card-top">
                <EntityAvatar name={c.full_name} />
                <div className="contact-card-id">
                  <div className="contact-card-name">
                    <span>{c.full_name}</span>
                    {c.is_primary && <span className="contact-primary" title="Primary contact for this company">Primary</span>}
                  </div>
                  {roleLine(c) && <div className="contact-card-role">{roleLine(c)}</div>}
                </div>
                <span onClick={(e) => e.stopPropagation()}>{renderActionTrigger(c)}</span>
              </div>

              <div className="contact-card-company">
                <span className="contact-card-company-name">{companyLine(c)}</span>
                <span className="contact-card-company-meta">
                  <StatusBadge status={c.company_type} />
                  {c.city && <span>{c.city}</span>}
                </span>
              </div>

              <div className="contact-card-reach" onClick={(e) => e.stopPropagation()}>
                {telHref(c.phone) && <PhoneLink phone={c.phone} />}
                {c.email && (
                  <a className="contact-email" href={`mailto:${c.email}`} title={`Email ${c.email}`}>
                    <Mail size={12} aria-hidden="true" /> {c.email}
                  </a>
                )}
              </div>

              {renderProducts(c)}

              <div className="contact-card-foot" onClick={(e) => e.stopPropagation()}>
                <button type="button" className="contact-leads-link" onClick={() => setSelected(c)}>
                  {plural(c.leads_count, 'lead')} <ChevronRight size={13} aria-hidden="true" />
                </button>
                <span className="contact-card-actions">
                  {whatsappHref(c.whatsapp || c.phone) && (
                    <a className="btn btn-secondary btn-sm contact-quick-btn" href={whatsappHref(c.whatsapp || c.phone)!} target="_blank" rel="noopener noreferrer">
                      <WhatsAppGlyph size={14} /> WhatsApp
                    </a>
                  )}
                  <button type="button" className="btn btn-secondary btn-sm contact-quick-btn" onClick={() => openFollowup(c)}>
                    <CalendarClock size={14} /> Follow-up
                  </button>
                </span>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="contact-table">
          <DataTable<SalesContactItem>
            rows={filtered}
            rowKey={(c) => c.id}
            onRowClick={(c) => setSelected(c)}
            columns={[
              {
                key: 'name',
                header: 'Contact',
                width: '26%',
                render: (c) => (
                  <div className="contact-table-id">
                    <EntityAvatar name={c.full_name} />
                    <div style={{ minWidth: 0 }}>
                      <div className="contact-card-name">
                        <span>{c.full_name}</span>
                        {c.is_primary && <span className="contact-primary">Primary</span>}
                      </div>
                      <div className="contact-card-role">{roleLine(c) || '—'}</div>
                    </div>
                  </div>
                ),
              },
              {
                key: 'company',
                header: 'Company',
                width: '25%',
                render: (c) => (
                  <div>
                    <div className="contact-table-company">{companyLine(c)}</div>
                    <div className="contact-card-company-meta">
                      <StatusBadge status={c.company_type} />
                      {c.city && <span>{c.city}</span>}
                    </div>
                  </div>
                ),
              },
              {
                key: 'reach',
                header: 'Phone & email',
                width: '22%',
                render: (c) => (
                  <div className="contact-table-reach" onClick={(e) => e.stopPropagation()}>
                    {telHref(c.phone) ? <PhoneLink phone={c.phone} /> : <span className="lead-empty">No phone</span>}
                    {c.email && <a className="contact-email" href={`mailto:${c.email}`}>{c.email}</a>}
                  </div>
                ),
              },
              {
                key: 'products',
                header: 'Interested in',
                width: '17%',
                render: (c) => renderProducts(c, true) || <span className="lead-empty">—</span>,
              },
              { key: 'leads', header: 'Leads', align: 'right', width: '6%', render: (c) => <span className="num">{c.leads_count}</span> },
              {
                key: 'actions',
                header: '',
                align: 'right',
                width: '4%',
                render: (c) => <span onClick={(e) => e.stopPropagation()}>{renderActionTrigger(c)}</span>,
              },
            ]}
          />
        </div>
      )}

      <DetailDrawer
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected?.full_name || ''}
        subtitle={selected ? [roleLine(selected), selected.company_name].filter(Boolean).join(' · ') || 'Contact' : ''}
        badge={
          selected ? (
            <>
              <StatusBadge status={selected.company_type} />
              {selected.is_primary && <span className="contact-primary">Primary</span>}
            </>
          ) : null
        }
        footer={
          selected ? (
            <div className="lead-drawer-footer">
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => openFollowup(selected)}>
                <CalendarClock size={14} />
                <span>Schedule follow-up</span>
              </button>
              <button type="button" className="btn btn-primary btn-sm lead-drawer-primary" onClick={() => openEdit(selected)}>
                <Edit2 size={14} />
                <span>Edit contact</span>
              </button>
              {renderActionTrigger(selected, 'btn btn-secondary btn-sm lead-drawer-more')}
            </div>
          ) : null
        }
      >
        {selected && (
          <>
            <div className="lead-contact-actions">
              {telHref(selected.phone) && !canDial ? (
                <button type="button" className="lead-contact-btn lead-contact-call" title={`Copy ${selected.phone}`} onClick={() => void copyPhone(selected.phone)}>
                  <Copy size={15} /> Copy number
                </button>
              ) : telHref(selected.phone) ? (
                <a className="lead-contact-btn lead-contact-call" href={telHref(selected.phone)!}>
                  <PhoneCall size={15} /> Call
                </a>
              ) : (
                <span className="lead-contact-btn is-disabled"><PhoneCall size={15} /> No phone</span>
              )}
              {whatsappHref(selected.whatsapp || selected.phone) ? (
                <a className="lead-contact-btn lead-contact-wa" href={whatsappHref(selected.whatsapp || selected.phone)!} target="_blank" rel="noopener noreferrer">
                  <WhatsAppGlyph size={15} /> WhatsApp
                </a>
              ) : (
                <span className="lead-contact-btn is-disabled"><WhatsAppGlyph size={15} /> No WhatsApp</span>
              )}
              {selected.email ? (
                <a className="lead-contact-btn" href={`mailto:${selected.email}`}>
                  <Mail size={15} /> Email
                </a>
              ) : (
                <span className="lead-contact-btn is-disabled"><Mail size={15} /> No email</span>
              )}
            </div>

            <div className="lead-details-card">
              {([
                ['Company', selected.company_name || 'Individual', false],
                ['City', [selected.city, selected.state].filter(Boolean).join(', '), false],
                ['Phone', telHref(selected.phone) ? <PhoneLink key="p" phone={selected.phone} /> : '', false],
                ['WhatsApp', selected.whatsapp && selected.whatsapp !== selected.phone ? selected.whatsapp : '', false],
                ['Email', selected.email ? <a key="e" className="contact-email" href={`mailto:${selected.email}`}>{selected.email}</a> : '', true],
                ['Other numbers', [selected.alternate_phone_1, selected.alternate_phone_2].filter(Boolean).join(' · '), true],
                ['Birthday', selected.date_of_birth ? formatDate(selected.date_of_birth) : '', false],
                ['Anniversary', selected.anniversary_date ? formatDate(selected.anniversary_date) : '', false],
                ['Address', [selected.address, selected.pincode].filter(Boolean).join(', '), true],
              ] as [string, React.ReactNode, boolean][])
                .filter(([, value]) => Boolean(value))
                .map(([label, value, wide]) => (
                  <div key={label} className={wide ? 'lead-detail-wide' : undefined}>
                    <div className="lead-detail-label">{label}</div>
                    <div className="lead-detail-value">{value}</div>
                  </div>
                ))}
              {selected.tags?.length > 0 && (
                <div className="lead-detail-wide">
                  <div className="lead-detail-label">Tags</div>
                  <div className="contact-tag-list">
                    {selected.tags.map((tag) => <span key={tag} className="contact-tag">{tag}</span>)}
                  </div>
                </div>
              )}
              {[selected.linkedin_url, selected.twitter_url, selected.youtube_url, selected.facebook_url, selected.instagram_url].some(Boolean) && (
                <div className="lead-detail-wide">
                  <div className="lead-detail-label">Profiles</div>
                  <div className="contact-tag-list">
                    {([
                      ['LinkedIn', selected.linkedin_url],
                      ['X', selected.twitter_url],
                      ['YouTube', selected.youtube_url],
                      ['Facebook', selected.facebook_url],
                      ['Instagram', selected.instagram_url],
                    ] as [string, string][]).filter(([, url]) => Boolean(url)).map(([label, url]) => (
                      <a key={label} className="contact-profile-link" href={url} target="_blank" rel="noopener noreferrer">{label}</a>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {(selected.product_names || []).length > 0 && (
              <div className="lead-notes-card">
                <div className="lead-section-label">Interested in</div>
                <div className="contact-tag-list" style={{ marginTop: 6 }}>
                  {(selected.product_names || []).map((name) => <span key={name} className="contact-tag">{name}</span>)}
                </div>
              </div>
            )}

            <div className="lead-notes-card">
              <div className="lead-section-label">Leads ({selected.leads_count})</div>
              {leadsLoading && !leads ? (
                <div className="lead-empty" style={{ marginTop: 6 }}>Loading leads…</div>
              ) : leadsError ? (
                <div className="contact-leads-error">
                  {leadsError}{' '}
                  <button type="button" className="lead-link-btn" onClick={() => void loadLeads()}>Try again</button>
                </div>
              ) : selectedLeads.length === 0 ? (
                <div className="lead-empty" style={{ marginTop: 6 }}>
                  {selected.leads_count ? 'These leads belong to colleagues, so they are not in your list.' : 'No leads yet.'}
                </div>
              ) : (
                <div className="contact-lead-list">
                  {selectedLeads.map((ld) => (
                    <button key={ld.id} type="button" className="contact-lead-row" onClick={() => navigate(`/sales/leads?lead=${ld.id}`)}>
                      <span className="contact-lead-main">
                        <span className="contact-lead-title">{ld.title}</span>
                        <span className="contact-lead-code">{ld.lead_code}</span>
                      </span>
                      <span className="contact-lead-side">
                        <span className={`lead-stage-chip stage-${STAGE_TONE[ld.stage]}`}>{ld.stage}</span>
                        {isOpenLead(ld) && <FollowupChip date={ld.next_followup_date} />}
                      </span>
                      <ChevronRight size={15} className="contact-lead-chevron" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              )}
            </div>

            {selected.notes && (
              <div className="lead-notes-card">
                <div className="lead-section-label">Notes</div>
                <div className="lead-notes-text">{selected.notes}</div>
              </div>
            )}

            {selected.created_by_name && (
              <div className="contact-added-by">
                Added by {selected.created_by_name} on {formatDate(selected.created_at.slice(0, 10))}
              </div>
            )}
          </>
        )}
      </DetailDrawer>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? `Edit contact: ${editing.full_name}` : 'Add contact'}>
        <form onSubmit={handleSave} noValidate style={{ display: 'grid', gap: 16 }}>
          <section className="lead-form-section">
            <h3 className="lead-form-heading"><span>1</span> Person</h3>
            <div className="form-grid">
              <div className={`field${formErrors.first_name ? ' has-error' : ''}`}>
                <label htmlFor="contact-first-name">First name *</label>
                <input id="contact-first-name" className="input" value={form.first_name} onChange={(e) => updateForm({ first_name: e.target.value })} />
                <FieldError message={formErrors.first_name} />
              </div>
              <div className="field">
                <label htmlFor="contact-last-name">Last name</label>
                <input id="contact-last-name" className="input" value={form.last_name} onChange={(e) => updateForm({ last_name: e.target.value })} />
              </div>
              <div className={`field${formErrors.phone ? ' has-error' : ''}`}>
                <label htmlFor="contact-phone">Mobile number *</label>
                <input id="contact-phone" type="tel" inputMode="tel" className="input num" placeholder="+91 98765 43210" value={form.phone} onChange={(e) => updateForm({ phone: e.target.value })} />
                <FieldError message={formErrors.phone} />
              </div>
              <div className={`field${formErrors.whatsapp ? ' has-error' : ''}`}>
                <label htmlFor="contact-whatsapp">WhatsApp <span className="field-optional">(if different)</span></label>
                <input id="contact-whatsapp" type="tel" inputMode="tel" className="input num" placeholder="Same as mobile" value={form.whatsapp} onChange={(e) => updateForm({ whatsapp: e.target.value })} />
                <FieldError message={formErrors.whatsapp} />
              </div>
              <div className={`field${formErrors.email ? ' has-error' : ''}`}>
                <label htmlFor="contact-email">Email</label>
                <input id="contact-email" type="email" className="input" placeholder="name@company.com" value={form.email} onChange={(e) => updateForm({ email: e.target.value })} />
                <FieldError message={formErrors.email} />
              </div>
              <div className="field">
                <label htmlFor="contact-designation">Designation</label>
                <input id="contact-designation" className="input" placeholder="e.g. Purchase Manager" value={form.designation} onChange={(e) => updateForm({ designation: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="contact-department">Department</label>
                <input id="contact-department" className="input" placeholder="e.g. Procurement" value={form.department} onChange={(e) => updateForm({ department: e.target.value })} />
              </div>
            </div>
          </section>

          <section className="lead-form-section">
            <h3 className="lead-form-heading"><span>2</span> Company</h3>
            <div className="form-grid">
              <div className="field">
                <label>Company <span className="field-optional">(leave empty for an individual)</span></label>
                <SelectDropdown
                  searchable
                  onSearch={handleCompanySearch}
                  searchLoading={companySearchLoading}
                  value={form.company}
                  onChange={(value) => {
                    const comp = companies.find((x) => String(x.id) === value);
                    updateForm({
                      company: value,
                      company_name_text: comp ? '' : form.company_name_text,
                      company_type: comp ? comp.company_type : form.company_type,
                      country: comp ? comp.country : form.country,
                      state: comp ? comp.state : form.state,
                      city: comp ? comp.city : form.city,
                    });
                  }}
                  options={[
                    ...(form.company && !companies.some((c) => String(c.id) === form.company)
                      ? [
                          {
                            value: form.company,
                            label: editing?.company_name || `Company #${form.company}`,
                            badge: form.company_type,
                          },
                        ]
                      : []),
                    ...companies.map((comp) => ({
                      value: String(comp.id),
                      label: comp.name,
                      badge: comp.company_type,
                      subtext: [comp.code, comp.city].filter(Boolean).join(' · ') || undefined,
                    })),
                  ]}
                  placeholder="-- Individual / Prospect --"
                  ariaLabel="Company"
                  footerAction={{
                    label: 'Add New Company',
                    onClick: (searchText) => {
                      setNewCompanyForm((prev) => ({
                        ...prev,
                        name: searchText || (!form.company ? form.company_name_text : ''),
                        company_type: form.company_type || 'Industrial',
                        city: form.city || 'Pune',
                      }));
                      setNewCompanyModalOpen(true);
                    },
                  }}
                />
              </div>
              <div className="field">
                <label>Segment{form.company && <span className="field-optional"> (from company)</span>}</label>
                <SelectDropdown
                  value={form.company_type}
                  disabled={Boolean(form.company)}
                  onChange={(value) => updateForm({ company_type: value as CompanyType })}
                  options={[
                    { value: 'Industrial', label: 'Industrial', badge: 'B2B' },
                    { value: 'Domestic', label: 'Domestic', badge: 'Retail' },
                  ]}
                  ariaLabel="Segment"
                />
              </div>
              {!form.company && (
                <div className="field">
                  <label htmlFor="contact-company-text">Company name <span className="field-optional">(if not listed)</span></label>
                  <input
                    id="contact-company-text"
                    className="input"
                    value={form.company_name_text}
                    onChange={(e) => updateForm({ company_name_text: e.target.value })}
                  />
                  <small className="muted" style={{ fontSize: 11 }}>
                    Saved on the contact only. Tax and address details belong to a company record.
                  </small>
                </div>
              )}
            </div>
            <label className="contact-check">
              <input
                type="checkbox"
                checked={form.is_primary}
                onChange={(e) => updateForm({ is_primary: e.target.checked })}
              />
              <span>Primary contact for this company</span>
            </label>
          </section>

          <section className="lead-form-section">
            <h3 className="lead-form-heading"><span>3</span> Address</h3>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="contact-city">City</label>
                <input id="contact-city" className="input" value={form.city} onChange={(e) => updateForm({ city: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="contact-state">State</label>
                <input id="contact-state" className="input" value={form.state} onChange={(e) => updateForm({ state: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="contact-pincode">Pincode</label>
                <input id="contact-pincode" className="input num" inputMode="numeric" value={form.pincode} onChange={(e) => updateForm({ pincode: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="contact-country">Country</label>
                <input id="contact-country" className="input" value={form.country} onChange={(e) => updateForm({ country: e.target.value })} />
              </div>
            </div>
            <div className="field">
              <label htmlFor="contact-address">Street address</label>
              <textarea id="contact-address" className="textarea" rows={2} value={form.address} onChange={(e) => updateForm({ address: e.target.value })} />
            </div>
          </section>

          <section className="lead-form-section">
            <h3 className="lead-form-heading"><span>4</span> Notes</h3>
            <div className="field">
              <label htmlFor="contact-notes" className="sr-only">Notes</label>
              <textarea id="contact-notes" className="textarea" rows={3} placeholder="Anything the team should know about this person" value={form.notes} onChange={(e) => updateForm({ notes: e.target.value })} />
            </div>
          </section>

          <details
            className="contact-more"
            open={Boolean(
              formErrors.alternate_phone_1 || formErrors.alternate_phone_2 || form.tags || form.alternate_phone_1 || form.alternate_phone_2
              || form.date_of_birth || form.anniversary_date || form.linkedin_url || form.twitter_url || form.youtube_url
              || form.facebook_url || form.instagram_url,
            ) || undefined}
          >
            <summary>More details <span className="field-optional">(other numbers, tags, birthday, profiles)</span></summary>
            <div className="contact-more-body">
              <div className="form-grid">
                <div className={`field${formErrors.alternate_phone_1 ? ' has-error' : ''}`}>
                  <label htmlFor="contact-alt-1">Other number 1</label>
                  <input id="contact-alt-1" type="tel" inputMode="tel" className="input num" placeholder="+91 98765 43210" value={form.alternate_phone_1} onChange={(e) => updateForm({ alternate_phone_1: e.target.value })} />
                  <FieldError message={formErrors.alternate_phone_1} />
                </div>
                <div className={`field${formErrors.alternate_phone_2 ? ' has-error' : ''}`}>
                  <label htmlFor="contact-alt-2">Other number 2</label>
                  <input id="contact-alt-2" type="tel" inputMode="tel" className="input num" placeholder="+91 98765 43210" value={form.alternate_phone_2} onChange={(e) => updateForm({ alternate_phone_2: e.target.value })} />
                  <FieldError message={formErrors.alternate_phone_2} />
                </div>
                <div className="field">
                  <label htmlFor="contact-tags">Tags <span className="field-optional">(comma-separated)</span></label>
                  <input id="contact-tags" className="input" placeholder="Decision maker, VIP" value={form.tags} onChange={(e) => updateForm({ tags: e.target.value })} />
                </div>
                <div className="field">
                  <label>Birthday</label>
                  <CustomDatePicker ariaLabel="Birthday" value={form.date_of_birth} onChange={(val) => updateForm({ date_of_birth: val })} />
                </div>
                <div className="field">
                  <label>Anniversary</label>
                  <CustomDatePicker ariaLabel="Anniversary" value={form.anniversary_date} onChange={(val) => updateForm({ anniversary_date: val })} />
                </div>
                <div className="field">
                  <label htmlFor="contact-linkedin">LinkedIn</label>
                  <input id="contact-linkedin" type="url" className="input" placeholder="https://linkedin.com/in/…" value={form.linkedin_url} onChange={(e) => updateForm({ linkedin_url: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="contact-x">Twitter / X</label>
                  <input id="contact-x" type="url" className="input" placeholder="https://x.com/…" value={form.twitter_url} onChange={(e) => updateForm({ twitter_url: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="contact-youtube">YouTube</label>
                  <input id="contact-youtube" type="url" className="input" placeholder="https://youtube.com/…" value={form.youtube_url} onChange={(e) => updateForm({ youtube_url: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="contact-facebook">Facebook</label>
                  <input id="contact-facebook" type="url" className="input" placeholder="https://facebook.com/…" value={form.facebook_url} onChange={(e) => updateForm({ facebook_url: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="contact-instagram">Instagram</label>
                  <input id="contact-instagram" type="url" className="input" placeholder="https://instagram.com/…" value={form.instagram_url} onChange={(e) => updateForm({ instagram_url: e.target.value })} />
                </div>
              </div>
            </div>
          </details>

          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving…' : editing ? 'Save changes' : 'Add contact'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={newCompanyModalOpen}
        onClose={() => setNewCompanyModalOpen(false)}
        title="Add New Company"
      >
        <form onSubmit={handleCreateQuickCompany} style={{ display: 'grid', gap: 14 }}>
          <div className="form-grid">
            <div className="field">
              <label>Company Name *</label>
              <input
                className="input"
                required
                autoFocus
                placeholder="e.g. Pune Precision Gears Pvt. Ltd."
                value={newCompanyForm.name}
                onChange={(e) => setNewCompanyForm({ ...newCompanyForm, name: e.target.value })}
              />
            </div>

            <div className="field">
              <label>Segment *</label>
              <SelectDropdown
                value={newCompanyForm.company_type}
                onChange={(val) => setNewCompanyForm({ ...newCompanyForm, company_type: val as CompanyType })}
                options={[
                  { value: 'Industrial', label: 'Industrial', badge: 'B2B' },
                  { value: 'Domestic', label: 'Domestic', badge: 'Retail' },
                ]}
                ariaLabel="New company segment"
              />
            </div>

            <div className="field">
              <label>City</label>
              <input
                className="input"
                placeholder="e.g. Pune"
                value={newCompanyForm.city}
                onChange={(e) => setNewCompanyForm({ ...newCompanyForm, city: e.target.value })}
              />
            </div>

            <div className="field">
              <label>Phone</label>
              <input
                className="input"
                placeholder="+91 ..."
                value={newCompanyForm.phone}
                onChange={(e) => setNewCompanyForm({ ...newCompanyForm, phone: e.target.value })}
              />
            </div>

            <div className="field">
              <label>Email</label>
              <input
                type="email"
                className="input"
                placeholder="contact@company.com"
                value={newCompanyForm.email}
                onChange={(e) => setNewCompanyForm({ ...newCompanyForm, email: e.target.value })}
              />
            </div>
          </div>

          <CompanyMatches check={companyCheck} onUse={chooseMatch} />
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>The serial number ({newCompanyForm.company_type === 'Domestic' ? 'DO' : 'IN'}-…) is given automatically.</p>

          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setNewCompanyModalOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={savingCompany || companyCheck.blocked}>
              {savingCompany ? 'Adding...' : 'Create & Select Company'}
            </button>
          </div>
        </form>
      </Modal>

      {actionMenu && (
        <div
          id={`contact-actions-${actionMenu.contact.id}`}
          className="lead-action-menu"
          role="menu"
          aria-label={`Actions for ${actionMenu.contact.full_name}`}
          data-contact-action-surface
          style={{ top: actionMenu.top, left: actionMenu.left }}
        >
          {menuItems(actionMenu.contact).map((item) => {
            const className = `lead-action-item${item.danger ? ' lead-action-item-danger' : ''}${item.groupStart ? ' lead-action-group-start' : ''}`;
            const content = (
              <>
                {item.icon}
                <span className="lead-action-label">{item.label}</span>
                {item.hint && <span className="lead-action-hint">{item.hint}</span>}
              </>
            );
            if (item.href !== undefined) {
              return (
                <a
                  key={item.key}
                  className={className}
                  role="menuitem"
                  href={item.href || undefined}
                  target={item.external ? '_blank' : undefined}
                  rel={item.external ? 'noopener noreferrer' : undefined}
                  aria-disabled={!item.href}
                  onClick={(event) => {
                    if (!item.href) {
                      event.preventDefault();
                      return;
                    }
                    setActionMenu(null);
                  }}
                >
                  {content}
                </a>
              );
            }
            return (
              <button
                key={item.key}
                type="button"
                className={className}
                role="menuitem"
                onClick={() => runMenuAction(item.key, actionMenu.contact)}
              >
                {content}
              </button>
            );
          })}
        </div>
      )}

      <Modal
        open={Boolean(followupTarget)}
        onClose={() => setFollowupTarget(null)}
        title={`Schedule follow-up${followupTarget ? `: ${followupTarget.full_name}` : ''}`}
      >
        <form onSubmit={handleScheduleFollowup} style={{ display: 'grid', gap: 14 }}>
          <div className="form-grid">
            <div className="field">
              <label>Type *</label>
              <SelectDropdown
                value={followupForm.followup_type}
                onChange={(val) => setFollowupForm({ ...followupForm, followup_type: val as FollowUpItem['followup_type'] })}
                options={CONTACT_FOLLOWUP_TYPES.map((type) => ({ value: type, label: type }))}
                ariaLabel="Follow-up type"
              />
            </div>
            <div className="field">
              <label>Date *</label>
              <CustomDatePicker
                ariaLabel="Follow-up date"
                value={followupForm.due_date}
                onChange={(val) => setFollowupForm({ ...followupForm, due_date: val })}
              />
            </div>
            <div className="field">
              <label>Time</label>
              <CustomTimePicker
                ariaLabel="Follow-up time"
                value={followupForm.due_time}
                onChange={(val) => setFollowupForm({ ...followupForm, due_time: val })}
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor="contact-followup-subject">What to do *</label>
            <input
              id="contact-followup-subject"
              className="input"
              required
              value={followupForm.subject}
              onChange={(event) => setFollowupForm({ ...followupForm, subject: event.target.value })}
            />
          </div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setFollowupTarget(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={followupSaving}>
              {followupSaving ? 'Scheduling…' : 'Schedule follow-up'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} title="Delete contact">
        <div style={{ display: 'grid', gap: 16 }}>
          <p style={{ margin: 0, fontSize: 14, color: '#334155' }}>
            Delete <strong>{deleteTarget?.full_name}</strong>? This cannot be undone.
            {deleteTarget && deleteTarget.leads_count > 0 && (
              <> {deleteTarget.leads_count === 1 ? 'Their lead stays' : `Their ${deleteTarget.leads_count} leads stay`}, but without this contact.</>
            )}
          </p>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setDeleteTarget(null)}>Cancel</button>
            <button type="button" className="btn btn-danger" disabled={deleting} onClick={handleDeleteContact}>
              {deleting ? 'Deleting…' : 'Delete contact'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
