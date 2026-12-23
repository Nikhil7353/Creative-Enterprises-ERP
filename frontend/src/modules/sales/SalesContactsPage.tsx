import React, { useCallback, useEffect, useState } from 'react';
import {
  Edit2,
  LayoutGrid,
  List,
  Mail,
  Phone,
  Plus,
  Star,
} from 'lucide-react';
import { api } from '../../api/client';
import { SalesActionIcon } from '../../components/ui/SalesActionIcon';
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
import type { CompanyItem, CompanyType, FollowUpItem, SalesContactItem } from '../../types/erp';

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

export function SalesContactsPage() {
  const { showSuccess, showError } = useToast();
  const [contacts, setContacts] = useState<SalesContactItem[]>([]);
  const [companies, setCompanies] = useState<CompanyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [viewMode, setViewMode] = useState<'CARDS' | 'TABLE'>('CARDS');
  const [typeFilter, setTypeFilter] = useState<'ALL' | CompanyType>('ALL');
  const [search, setSearch] = useState('');

  const [selected, setSelected] = useState<SalesContactItem | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<SalesContactItem | null>(null);
  const [form, setForm] = useState({ ...emptyContact });
  const [saving, setSaving] = useState(false);
  const [companySearchLoading, setCompanySearchLoading] = useState(false);
  const [newCompanyModalOpen, setNewCompanyModalOpen] = useState(false);
  const [savingCompany, setSavingCompany] = useState(false);
  const [newCompanyForm, setNewCompanyForm] = useState({
    name: '',
    code: '',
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
    due_date: new Date().toISOString().slice(0, 10),
    due_time: '11:00',
  });
  const [followupSaving, setFollowupSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SalesContactItem | null>(null);
  const [deleting, setDeleting] = useState(false);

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

  async function handleCreateQuickCompany(e: React.FormEvent) {
    e.preventDefault();
    const cleanName = newCompanyForm.name.trim();
    if (!cleanName) return;
    setSavingCompany(true);
    try {
      const autoCode =
        newCompanyForm.code.trim().toUpperCase() ||
        `CUST-${cleanName.replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase() || 'NEW'}-${String(Date.now()).slice(-4)}`;
      const created = await api.post<CompanyItem>('/masters/customers/', {
        name: cleanName,
        code: autoCode,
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
      setNewCompanyForm({ name: '', code: '', company_type: 'Industrial', city: 'Pune', phone: '', email: '' });
      showSuccess(`${created.name} added & selected.`);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to create company.');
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

  function openCreate() {
    setEditing(null);
    setForm({ ...emptyContact });
    setModalOpen(true);
  }

  function openEdit(c: SalesContactItem) {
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
    setModalOpen(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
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
        showSuccess(`Contact ${payload.full_name} updated.`);
      } else {
        await api.post('/sales/crm/contacts/', payload);
        showSuccess(`Contact ${payload.full_name} added.`);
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
      due_date: new Date().toISOString().slice(0, 10),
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
      showSuccess(`Contact ${deleteTarget.full_name} deleted.`);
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

  const filtered = contacts.filter((c) => {
    if (typeFilter !== 'ALL' && c.company_type !== typeFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      const hay = `${c.full_name} ${c.company_name} ${c.designation} ${c.phone} ${c.whatsapp} ${c.email} ${c.city} ${(c.tags || []).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const waLink = (num: string) => {
    const digits = (num || '').replace(/\D/g, '');
    return digits ? `https://wa.me/${digits}` : null;
  };
  const telLink = (num: string) => {
    const normalized = (num || '').trim().replace(/[^\d+]/g, '');
    return normalized ? `tel:${normalized}` : null;
  };

  function toggleActionMenu(event: React.MouseEvent<HTMLButtonElement>, contact: SalesContactItem) {
    event.stopPropagation();
    if (actionMenu?.contact.id === contact.id) {
      setActionMenu(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const width = 210;
    const height = 280;
    setActionMenu({
      contact,
      top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - height - 8)),
      left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
    });
  }

  function renderActionTrigger(contact: SalesContactItem) {
    return (
      <button
        type="button"
        className="btn btn-secondary btn-sm contact-action-trigger"
        aria-label={`Actions for ${contact.full_name}`}
        aria-haspopup="menu"
        aria-expanded={actionMenu?.contact.id === contact.id}
        data-contact-action-surface
        onClick={(event) => toggleActionMenu(event, contact)}
      >
        <SalesActionIcon action="more" />
      </button>
    );
  }

  return (
    <div>
      <PageHeader
        title="Contacts Directory"
        actions={
          <button type="button" className="btn btn-primary" onClick={openCreate}>
            <Plus size={16} />
            <span>Add Contact</span>
          </button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={loadData} />}

      <TabPills
        ariaLabel="Contact Segments"
        active={typeFilter}
        onChange={setTypeFilter}
        items={[
          { key: 'ALL', label: 'All Contacts', count: contacts.length },
          { key: 'Industrial', label: 'Industrial', count: contacts.filter((c) => c.company_type === 'Industrial').length },
          { key: 'Domestic', label: 'Domestic', count: contacts.filter((c) => c.company_type === 'Domestic').length },
        ]}
      />

      <FilterBar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search name, company, phone, email..."
        rightSlot={
          <>
            <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>{filtered.length} contacts</span>
            <ViewToggle
              value={viewMode}
              onChange={setViewMode}
              options={[
                { value: 'CARDS', label: 'Cards', icon: <LayoutGrid size={14} /> },
                { value: 'TABLE', label: 'Table', icon: <List size={14} /> },
              ]}
            />
          </>
        }
      />

      {loading ? (
        <LoadingState label="Loading contacts..." />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No contacts found"
          description="Add a client or prospect contact to track conversations and leads."
          action={
            <button type="button" className="btn btn-primary" onClick={openCreate}>
              <Plus size={15} />
              <span>Add Contact</span>
            </button>
          }
        />
      ) : viewMode === 'CARDS' ? (
        <div className="card-grid">
          {filtered.map((c) => (
            <div
              key={c.id}
              className="card"
              style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12, cursor: 'pointer' }}
              onClick={() => setSelected(c)}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'flex-start' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <EntityAvatar name={c.full_name} />
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14, color: '#0f172a', display: 'flex', alignItems: 'center', gap: 5 }}>
                      <span>{c.full_name}</span>
                      {c.is_primary && <Star size={13} color="#1d4ed8" fill="#1d4ed8" />}
                    </div>
                    <div style={{ fontSize: 12, color: '#64748b' }}>
                      {c.designation || 'Contact'} {c.department ? `· ${c.department}` : ''}
                    </div>
                  </div>
                </div>
                <StatusBadge status={c.company_type} />
              </div>

              <div style={{ fontSize: 13, fontWeight: 600, color: '#1e293b' }}>
                {c.company_name || 'Individual Prospect'} · <span className="muted" style={{ fontWeight: 400 }}>{c.city}</span>
              </div>

              <div style={{ display: 'grid', gap: 5, fontSize: 12, color: '#475569' }}>
                <a
                  className="contact-channel-link"
                  href={telLink(c.phone) || undefined}
                  onClick={(event) => event.stopPropagation()}
                >
                  <Phone size={13} />
                  <span>{c.phone}</span>
                </a>
                {c.email && (
                  <a
                    className="contact-channel-link"
                    href={`mailto:${c.email}`}
                    onClick={(event) => event.stopPropagation()}
                  >
                    <Mail size={13} />
                    <span>{c.email}</span>
                  </a>
                )}
              </div>

              <div
                style={{
                  marginTop: 'auto',
                  paddingTop: 10,
                  borderTop: '1px solid #f1f5f9',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
                onClick={(e) => e.stopPropagation()}
              >
                <span className="muted" style={{ fontSize: 12 }}>{c.leads_count} linked leads</span>
                {renderActionTrigger(c)}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <DataTable<SalesContactItem>
          rows={filtered}
          rowKey={(c) => c.id}
          onRowClick={(c) => setSelected(c)}
          columns={[
            {
              key: 'name',
              header: 'Contact',
              render: (c) => (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <EntityAvatar name={c.full_name} />
                  <div>
                    <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span>{c.full_name}</span>
                      {c.is_primary && <span className="badge badge-blue">Primary</span>}
                    </div>
                    <div style={{ fontSize: 12, color: '#64748b' }}>
                      {c.designation || '-'} {c.department ? `· ${c.department}` : ''}
                    </div>
                  </div>
                </div>
              ),
            },
            {
              key: 'company',
              header: 'Company',
              render: (c) => (
                <div>
                  <div style={{ fontWeight: 600 }}>{c.company_name || 'Individual Prospect'}</div>
                  <div style={{ marginTop: 4 }}><StatusBadge status={c.company_type} /></div>
                </div>
              ),
            },
            {
              key: 'reach',
              header: 'Phone & Email',
              render: (c) => (
                <div style={{ fontSize: 12 }}>
                  <div>
                    <a className="contact-channel-link" href={telLink(c.phone) || undefined} onClick={(event) => event.stopPropagation()}>
                      {c.phone}
                    </a>
                  </div>
                  {c.email && (
                    <div>
                      <a className="contact-channel-link muted" href={`mailto:${c.email}`} onClick={(event) => event.stopPropagation()}>
                        {c.email}
                      </a>
                    </div>
                  )}
                </div>
              ),
            },
            { key: 'city', header: 'City', render: (c) => c.city },
            { key: 'leads', header: 'Leads', align: 'right', render: (c) => <span className="num">{c.leads_count}</span> },
            {
              key: 'actions',
              header: 'Actions',
              align: 'right',
              render: (c) => renderActionTrigger(c),
            },
          ]}
        />
      )}

      <DetailDrawer
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected?.full_name || ''}
        subtitle={selected ? `${selected.designation || 'Contact'}${selected.company_name ? ` at ${selected.company_name}` : ''}` : ''}
        badge={selected ? <StatusBadge status={selected.company_type} /> : null}
        footer={
          selected ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => openEdit(selected)}>
              <Edit2 size={14} />
              <span>Edit Contact</span>
            </button>
          ) : null
        }
      >
        {selected && (
          <div className="card" style={{ padding: 14, display: 'grid', gap: 10 }}>
            <div><span className="muted">Company:</span> <strong>{selected.company_name || 'Individual Prospect'}</strong></div>
            <div><span className="muted">Department:</span> {selected.department || '-'}</div>
            <div><span className="muted">Phone:</span> <a href={`tel:${selected.phone}`}>{selected.phone}</a></div>
            <div>
              <span className="muted">WhatsApp:</span>{' '}
              {waLink(selected.whatsapp || selected.phone) ? (
                <a href={waLink(selected.whatsapp || selected.phone) || undefined} target="_blank" rel="noreferrer">
                  {selected.whatsapp || selected.phone}
                </a>
              ) : '-'}
            </div>
            <div><span className="muted">Email:</span> {selected.email ? <a href={`mailto:${selected.email}`}>{selected.email}</a> : '-'}</div>
            <div><span className="muted">Date of Birth:</span> {selected.date_of_birth || '-'}</div>
            <div><span className="muted">Anniversary:</span> {selected.anniversary_date || '-'}</div>
            <div><span className="muted">Address:</span> {[selected.address, selected.city, selected.state, selected.pincode, selected.country].filter(Boolean).join(', ') || '-'}</div>
            {(selected.alternate_phone_1 || selected.alternate_phone_2) && (
              <div><span className="muted">Alternate:</span> {[selected.alternate_phone_1, selected.alternate_phone_2].filter(Boolean).join(' · ')}</div>
            )}
            {selected.tags?.length > 0 && (
              <div><span className="muted">Tags:</span> {selected.tags.join(', ')}</div>
            )}
            {[
              ['LinkedIn', selected.linkedin_url],
              ['Twitter / X', selected.twitter_url],
              ['YouTube', selected.youtube_url],
              ['Facebook', selected.facebook_url],
              ['Instagram', selected.instagram_url],
            ].filter(([, url]) => Boolean(url)).map(([label, url]) => (
              <div key={label}>
                <span className="muted">{label}:</span>{' '}
                <a href={url} target="_blank" rel="noreferrer">{url}</a>
              </div>
            ))}
            <div><span className="muted">Linked Leads:</span> <strong>{selected.leads_count}</strong></div>
            {selected.notes && (
              <div style={{ paddingTop: 8, borderTop: '1px solid #f1f5f9', fontSize: 13 }}>
                <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>Notes</div>
                {selected.notes}
              </div>
            )}
          </div>
        )}
      </DetailDrawer>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? `Edit Contact: ${editing.full_name}` : 'Add Contact'}>
        <form onSubmit={handleSave} style={{ display: 'grid', gap: 14 }}>
          <section style={{ display: 'grid', gap: 10 }}>
            <h3 style={{ margin: 0, fontSize: 14 }}>Contact details</h3>
            <div className="form-grid">
              <div className="field">
                <label>First Name *</label>
                <input className="input" required value={form.first_name} onChange={(e) => setForm({ ...form, first_name: e.target.value })} />
              </div>
              <div className="field">
                <label>Last Name</label>
                <input className="input" value={form.last_name} onChange={(e) => setForm({ ...form, last_name: e.target.value })} />
              </div>
              <div className="field">
                <label>Existing Company (Optional)</label>
                <SelectDropdown
                  searchable
                  onSearch={handleCompanySearch}
                  searchLoading={companySearchLoading}
                  value={form.company}
                  onChange={(value) => {
                    const comp = companies.find((x) => String(x.id) === value);
                    setForm({
                      ...form,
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
                  ariaLabel="Existing company"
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
              {!form.company && (
                <div className="field">
                  <label>Company Name (if not listed)</label>
                  <input
                    className="input"
                    value={form.company_name_text}
                    onChange={(e) => setForm({ ...form, company_name_text: e.target.value })}
                  />
                  <small className="muted" style={{ fontSize: 11 }}>
                    Optional. This name is saved on the contact; company tax and address details belong to a Company record.
                  </small>
                </div>
              )}
              <div className="field">
                <label>Segment Type</label>
                <SelectDropdown
                  value={form.company_type}
                  disabled={Boolean(form.company)}
                  onChange={(value) => setForm({ ...form, company_type: value as CompanyType })}
                  options={[
                    { value: 'Industrial', label: 'Industrial', badge: 'B2B' },
                    { value: 'Domestic', label: 'Domestic', badge: 'Retail' },
                  ]}
                  ariaLabel="Segment type"
                />
              </div>
              <div className="field">
                <label>Email</label>
                <input type="email" className="input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </div>
              <div className="field">
                <label>Phone *</label>
                <input type="tel" className="input" placeholder="+91 98765 43210" required value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </div>
              <div className="field">
                <label>WhatsApp</label>
                <input type="tel" className="input" placeholder="+91 98765 43210" value={form.whatsapp} onChange={(e) => setForm({ ...form, whatsapp: e.target.value })} />
              </div>
              <div className="field">
                <label>Designation</label>
                <input className="input" value={form.designation} onChange={(e) => setForm({ ...form, designation: e.target.value })} />
              </div>
              <div className="field">
                <label>Department</label>
                <input className="input" value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} />
              </div>
              <div className="field">
                <label>Date of Birth</label>
                <CustomDatePicker
                  ariaLabel="Date of Birth"
                  value={form.date_of_birth}
                  onChange={(val) => setForm({ ...form, date_of_birth: val })}
                />
              </div>
              <div className="field">
                <label>Anniversary</label>
                <CustomDatePicker
                  ariaLabel="Anniversary"
                  value={form.anniversary_date}
                  onChange={(val) => setForm({ ...form, anniversary_date: val })}
                />
              </div>
            </div>
          </section>

          <section style={{ display: 'grid', gap: 10 }}>
            <h3 style={{ margin: 0, fontSize: 14 }}>Address details</h3>
            <div className="form-grid">
              <div className="field">
                <label>Country</label>
                <input className="input" value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} />
              </div>
              <div className="field">
                <label>State</label>
                <input className="input" value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} />
              </div>
              <div className="field">
                <label>City</label>
                <input className="input" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
              </div>
              <div className="field">
                <label>Pincode</label>
                <input className="input" value={form.pincode} onChange={(e) => setForm({ ...form, pincode: e.target.value })} />
              </div>
            </div>
            <div className="field">
              <label>Address</label>
              <textarea className="textarea" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
            </div>
          </section>

          <section style={{ display: 'grid', gap: 10 }}>
            <h3 style={{ margin: 0, fontSize: 14 }}>Social profiles</h3>
            <div className="form-grid">
              <div className="field">
                <label>LinkedIn</label>
                <input type="url" className="input" placeholder="https://linkedin.com/in/..." value={form.linkedin_url} onChange={(e) => setForm({ ...form, linkedin_url: e.target.value })} />
              </div>
              <div className="field">
                <label>Twitter / X</label>
                <input type="url" className="input" placeholder="https://x.com/..." value={form.twitter_url} onChange={(e) => setForm({ ...form, twitter_url: e.target.value })} />
              </div>
              <div className="field">
                <label>YouTube</label>
                <input type="url" className="input" placeholder="https://youtube.com/..." value={form.youtube_url} onChange={(e) => setForm({ ...form, youtube_url: e.target.value })} />
              </div>
              <div className="field">
                <label>Facebook</label>
                <input type="url" className="input" placeholder="https://facebook.com/..." value={form.facebook_url} onChange={(e) => setForm({ ...form, facebook_url: e.target.value })} />
              </div>
              <div className="field">
                <label>Instagram</label>
                <input type="url" className="input" placeholder="https://instagram.com/..." value={form.instagram_url} onChange={(e) => setForm({ ...form, instagram_url: e.target.value })} />
              </div>
            </div>
          </section>

          <section style={{ display: 'grid', gap: 10 }}>
            <h3 style={{ margin: 0, fontSize: 14 }}>Tags and alternate numbers</h3>
            <div className="form-grid">
              <div className="field">
                <label>Tags (comma-separated)</label>
                <input className="input" placeholder="Decision maker, VIP" value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} />
              </div>
              <div className="field">
                <label>Alternate Contact 1</label>
                <input type="tel" className="input" placeholder="+91 98765 43210" value={form.alternate_phone_1} onChange={(e) => setForm({ ...form, alternate_phone_1: e.target.value })} />
              </div>
              <div className="field">
                <label>Alternate Contact 2</label>
                <input type="tel" className="input" placeholder="+91 98765 43210" value={form.alternate_phone_2} onChange={(e) => setForm({ ...form, alternate_phone_2: e.target.value })} />
              </div>
            </div>
          </section>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600 }}>
            <input
              type="checkbox"
              checked={form.is_primary}
              onChange={(e) => setForm({ ...form, is_primary: e.target.checked })}
            />
            <span>Mark as Primary Contact for this Company</span>
          </label>

          <div className="field">
            <label>Notes</label>
            <textarea className="textarea" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>

          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving...' : editing ? 'Save Contact' : 'Add Contact'}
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
              <label>Company Code (Optional)</label>
              <input
                className="input"
                placeholder="Auto-generated if blank"
                value={newCompanyForm.code}
                onChange={(e) => setNewCompanyForm({ ...newCompanyForm, code: e.target.value })}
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

          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setNewCompanyModalOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={savingCompany}>
              {savingCompany ? 'Adding...' : 'Create & Select Company'}
            </button>
          </div>
        </form>
      </Modal>

      {actionMenu && (
        <div
          id={`contact-actions-${actionMenu.contact.id}`}
          className="contact-action-menu"
          role="menu"
          aria-label={`Actions for ${actionMenu.contact.full_name}`}
          data-contact-action-surface
          style={{ top: actionMenu.top, left: actionMenu.left }}
        >
          <button
            type="button"
            className="contact-action-item"
            role="menuitem"
            onClick={() => openFollowup(actionMenu.contact)}
          >
            <SalesActionIcon action="schedule" />
            <span>Add Follow Up</span>
          </button>
          <button
            type="button"
            className="contact-action-item"
            role="menuitem"
            onClick={() => {
              const contact = actionMenu.contact;
              setActionMenu(null);
              openEdit(contact);
            }}
          >
            <SalesActionIcon action="edit" />
            <span>Edit</span>
          </button>
          {actionMenu.contact.phone && (
            <a
              className="contact-action-item"
              role="menuitem"
              href={telLink(actionMenu.contact.phone) || undefined}
              onClick={() => setActionMenu(null)}
            >
              <SalesActionIcon action="call" />
              <span>Call</span>
            </a>
          )}
          {(actionMenu.contact.whatsapp || actionMenu.contact.phone) && waLink(actionMenu.contact.whatsapp || actionMenu.contact.phone) && (
            <a
              className="contact-action-item"
              role="menuitem"
              href={waLink(actionMenu.contact.whatsapp || actionMenu.contact.phone) || undefined}
              target="_blank"
              rel="noreferrer"
              onClick={() => setActionMenu(null)}
            >
              <SalesActionIcon action="whatsapp" />
              <span>Send WhatsApp</span>
            </a>
          )}
          {actionMenu.contact.email && (
            <a
              className="contact-action-item"
              role="menuitem"
              href={`mailto:${actionMenu.contact.email}`}
              onClick={() => setActionMenu(null)}
            >
              <SalesActionIcon action="email" />
              <span>Send Email</span>
            </a>
          )}
          <button
            type="button"
            className="contact-action-item contact-action-item-danger"
            role="menuitem"
            onClick={() => {
              setDeleteTarget(actionMenu.contact);
              setActionMenu(null);
            }}
          >
            <SalesActionIcon action="delete" />
            <span>Delete</span>
          </button>
        </div>
      )}

      <Modal
        open={Boolean(followupTarget)}
        onClose={() => setFollowupTarget(null)}
        title={`Add Follow Up${followupTarget ? `: ${followupTarget.full_name}` : ''}`}
      >
        <form onSubmit={handleScheduleFollowup} style={{ display: 'grid', gap: 14 }}>
          <div className="form-grid">
            <div className="field">
              <label>Follow-up Type *</label>
              <SelectDropdown
                value={followupForm.followup_type}
                onChange={(val) => setFollowupForm({ ...followupForm, followup_type: val as FollowUpItem['followup_type'] })}
                options={CONTACT_FOLLOWUP_TYPES.map((type) => ({ value: type, label: type }))}
                ariaLabel="Follow-up type"
              />
            </div>
            <div className="field">
              <label>Due Date *</label>
              <CustomDatePicker
                ariaLabel="Due Date"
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
            <label>Subject / Action Item *</label>
            <input
              className="input"
              required
              value={followupForm.subject}
              onChange={(event) => setFollowupForm({ ...followupForm, subject: event.target.value })}
            />
          </div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setFollowupTarget(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={followupSaving}>
              {followupSaving ? 'Scheduling...' : 'Schedule Follow Up'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} title="Delete Contact">
        <div style={{ display: 'grid', gap: 16 }}>
          <p style={{ margin: 0, fontSize: 14, color: '#334155' }}>
            Delete <strong>{deleteTarget?.full_name}</strong>? This action cannot be undone.
          </p>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setDeleteTarget(null)}>Cancel</button>
            <button type="button" className="btn btn-danger" disabled={deleting} onClick={handleDeleteContact}>
              {deleting ? 'Deleting...' : 'Delete Contact'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
