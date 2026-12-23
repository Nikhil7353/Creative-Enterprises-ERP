import React, { useEffect, useState } from 'react';
import { Building2, Edit2, Factory, Home, Plus } from 'lucide-react';
import { SalesActionIcon } from '../../components/ui/SalesActionIcon';
import { api } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import {
  DataTable,
  DetailDrawer,
  EntityAvatar,
  ErrorBanner,
  FilterBar,
  Modal,
  PageHeader,
  StatCard,
  StatusBadge,
  TabPills,
  formatINR,
} from '../../components/ui';
import type { CompanyItem, CompanyType, LeadItem, SalesContactItem } from '../../types/erp';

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

export function SalesCompaniesPage() {
  const { showSuccess, showError } = useToast();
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
  const [form, setForm] = useState({ ...emptyCompany });
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);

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

  function openCreate(defaultType: CompanyType = 'Industrial') {
    const nextNum = companies.reduce((highest, company) => {
      const match = /^CUST-(\d+)$/.exec(company.code);
      return match ? Math.max(highest, Number(match[1])) : highest;
    }, 0) + 1;
    setEditing(null);
    setForm({
      ...emptyCompany,
      code: `CUST-${String(nextNum).padStart(3, '0')}`,
      company_type: defaultType,
    });
    setModalOpen(true);
  }

  function openEdit(c: CompanyItem) {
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
    setModalOpen(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...form,
        code: form.code.trim().toUpperCase(),
        name: form.name.trim(),
        credit_limit_inr: Number(form.credit_limit_inr || 0).toFixed(2),
      };
      if (editing) {
        await api.patch(`/masters/customers/${editing.id}/`, payload);
        showSuccess(`${payload.name} updated.`);
      } else {
        await api.post('/masters/customers/', payload);
        showSuccess(`${payload.company_type} company ${payload.name} created.`);
      }
      setModalOpen(false);
      await loadCompanies();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to save company.');
    } finally {
      setSaving(false);
    }
  }

  async function deleteCompany(company: CompanyItem) {
    if (!window.confirm(`Are you sure you want to delete ${company.name} (${company.code})?`)) return;
    setDeletingId(company.id);
    try {
      await api.delete(`/masters/customers/${company.id}/`);
      setCompanies((current) => current.filter((item) => item.id !== company.id));
      setSelected((current) => current?.id === company.id ? null : current);
      showSuccess(`${company.name} deleted.`);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to delete company.');
    } finally {
      setDeletingId(null);
    }
  }

  const domesticCount = companies.filter((c) => c.company_type === 'Domestic').length;
  const industrialCount = companies.filter((c) => c.company_type === 'Industrial').length;

  const filtered = companies.filter((c) => {
    if (typeTab !== 'ALL' && c.company_type !== typeTab) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      const hay = `${c.code} ${c.name} ${c.industry_segment} ${c.city} ${c.gstin} ${c.contact_person}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const companyContacts = selected ? contacts.filter((ct) => ct.company === selected.id) : [];
  const companyLeads = selected ? leads.filter((ld) => ld.company === selected.id) : [];

  return (
    <div>
      <PageHeader
        title="Companies — Domestic & Industrial"
        actions={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => openCreate('Domestic')}>
              <Home size={15} /><span>Add Domestic</span>
            </button>
            <button type="button" className="btn btn-primary" onClick={() => openCreate('Industrial')}>
              <Plus size={15} /><span>Add Industrial</span>
            </button>
          </>
        }
      />

      {error && <ErrorBanner message={error} onRetry={loadCompanies} />}

      <div className="kpi-grid">
        <StatCard
          label="Total Companies"
          value={companies.length}
          sub="Click any row for 360° profile"
          icon={Building2}
          tone="slate"
          onClick={() => setTypeTab('ALL')}
        />
        <StatCard
          label="Industrial Accounts"
          value={industrialCount}
          sub="MIDC factories, 3PL & warehouses"
          icon={Factory}
          tone="blue"
          onClick={() => setTypeTab('Industrial')}
        />
        <StatCard
          label="Domestic Accounts"
          value={domesticCount}
          sub="Societies, villas & retail showrooms"
          icon={Home}
          tone="orange"
          onClick={() => setTypeTab('Domestic')}
        />
      </div>

      <TabPills
        ariaLabel="Company Classification"
        active={typeTab}
        onChange={setTypeTab}
        items={[
          { key: 'ALL', label: 'All Companies', count: companies.length },
          { key: 'Industrial', label: 'Industrial', count: industrialCount },
          { key: 'Domestic', label: 'Domestic', count: domesticCount },
        ]}
      />

      <FilterBar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search company name, code, GSTIN, city, segment..."
        rightSlot={
          <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>
            Showing {filtered.length} accounts
          </span>
        }
      />

      <DataTable<CompanyItem>
        rows={filtered}
        rowKey={(c) => c.id}
        loading={loading}
        loadingLabel="Loading companies..."
        onRowClick={(c) => setSelected(c)}
        emptyTitle="No companies found"
        emptyDescription="Add a Domestic or Industrial company to start tracking contacts, leads, and orders."
        emptyAction={
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => openCreate(typeTab === 'Domestic' ? 'Domestic' : 'Industrial')}
          >
            <Building2 size={15} />
            <span>Add Company</span>
          </button>
        }
        columns={[
          {
            key: 'company',
            header: 'Company',
            render: (c) => (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <EntityAvatar name={c.name} />
                <div>
                  <div style={{ fontWeight: 700, color: '#0f172a' }}>{c.name}</div>
                  <div style={{ fontSize: 12, color: '#64748b' }}>
                    {c.code}
                    {c.industry_segment ? ` · ${c.industry_segment}` : ''}
                  </div>
                </div>
              </div>
            ),
          },
          {
            key: 'type',
            header: 'Classification',
            render: (c) => <StatusBadge status={c.company_type} />,
          },
          {
            key: 'contact',
            header: 'Primary Contact',
            render: (c) => (
              <div>
                <div style={{ fontWeight: 600 }}>{c.contact_person || '-'}</div>
                <div style={{ fontSize: 12, color: '#475569' }}>{c.phone}</div>
              </div>
            ),
          },
          {
            key: 'city',
            header: 'City & GSTIN',
            render: (c) => (
              <div>
                <div>{c.city}</div>
                <div style={{ fontSize: 11, color: '#64748b' }}>{c.gstin || 'No GSTIN'}</div>
              </div>
            ),
          },
          {
            key: 'activity',
            header: 'CRM Activity',
            render: (c) => (
              <div style={{ fontSize: 12 }}>
                <strong>{c.leads_count}</strong> leads · <strong>{c.contacts_count}</strong> contacts ·{' '}
                <strong>{c.orders_count}</strong> orders
              </div>
            ),
          },
          {
            key: 'billing',
            header: 'Billed / Paid',
            align: 'right',
            render: (c) => (
              <div className="num" style={{ fontSize: 12 }}>
                <div>Billed: <strong>{formatINR(c.total_billed_inr)}</strong></div>
                <div style={{ color: '#15803d' }}>Paid: {formatINR(c.total_paid_inr)}</div>
              </div>
            ),
          },
          {
            key: 'actions',
            header: 'Actions',
            render: (c) => (
              <div style={{ display: 'flex', gap: 6 }} onClick={(event) => event.stopPropagation()}>
                <button type="button" className="btn btn-secondary btn-sm" title="View details" aria-label={`View details for ${c.name}`} onClick={() => setSelected(c)}>
                  <SalesActionIcon action="view" />
                </button>
                <button type="button" className="btn btn-secondary btn-sm" title="Edit" aria-label={`Edit ${c.name}`} onClick={() => openEdit(c)}>
                  <SalesActionIcon action="edit" />
                </button>
                <button type="button" className="btn btn-danger btn-sm" title="Delete" aria-label={`Delete ${c.name}`} disabled={deletingId !== null} onClick={() => deleteCompany(c)}>
                  <SalesActionIcon action="delete" />
                </button>
              </div>
            ),
          },
        ]}
      />

      <DetailDrawer
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected?.name || ''}
        subtitle={selected ? `${selected.code} · ${selected.industry_segment || 'General'} · ${selected.city}` : ''}
        badge={selected ? <StatusBadge status={selected.company_type} /> : null}
        footer={
          selected ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => openEdit(selected)}>
              <Edit2 size={14} />
              <span>Edit Company</span>
            </button>
          ) : null
        }
      >
        {selected && (
          <>
            <div className="form-grid">
              <div className="card" style={{ padding: 12 }}>
                <div className="muted" style={{ fontSize: 11, fontWeight: 600 }}>TOTAL BILLED / PAID</div>
                <div className="num" style={{ fontSize: 16, fontWeight: 700, marginTop: 4 }}>
                  {formatINR(selected.total_billed_inr)}
                </div>
                <div className="num" style={{ fontSize: 12, color: '#15803d' }}>
                  Paid: {formatINR(selected.total_paid_inr)}
                </div>
              </div>
              <div className="card" style={{ padding: 12 }}>
                <div className="muted" style={{ fontSize: 11, fontWeight: 600 }}>CREDIT LIMIT &amp; GSTIN</div>
                <div className="num" style={{ fontSize: 16, fontWeight: 700, marginTop: 4 }}>
                  {formatINR(selected.credit_limit_inr)}
                </div>
                <div style={{ fontSize: 12, color: '#475569' }}>{selected.gstin || 'Unregistered / Domestic'}</div>
              </div>
            </div>

            <div className="card" style={{ padding: 14, display: 'grid', gap: 6, fontSize: 13 }}>
              <div style={{ fontWeight: 700 }}>Account Details</div>
              <div><span className="muted">Primary Contact:</span> {selected.contact_person || '-'} ({selected.phone || '-'})</div>
              <div><span className="muted">Email:</span> {selected.email || '-'}</div>
              <div><span className="muted">Tax Name:</span> {selected.tax_name || '-'}</div>
              <div><span className="muted">Website:</span> {selected.website || '-'}</div>
              <div><span className="muted">Address:</span> {[selected.address, selected.city, selected.state, selected.pincode, selected.country].filter(Boolean).join(', ') || '-'}</div>
              <div><span className="muted">Billing Address:</span> {selected.billing_address || '-'}</div>
              <div><span className="muted">Shipping Address:</span> {selected.shipping_address || '-'}</div>
            </div>

            <div className="card" style={{ padding: 14 }}>
              <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>
                Linked Contacts ({companyContacts.length})
              </div>
              {companyContacts.length === 0 ? (
                <div className="muted" style={{ fontSize: 12 }}>No contacts linked yet.</div>
              ) : (
                <div style={{ display: 'grid', gap: 8 }}>
                  {companyContacts.map((ct) => (
                    <div key={ct.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                      <div>
                        <strong>{ct.full_name}</strong> · <span className="muted">{ct.designation || 'Contact'}</span>
                      </div>
                      <span>{ct.phone}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="card" style={{ padding: 14 }}>
              <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>
                Linked Leads ({companyLeads.length})
              </div>
              {companyLeads.length === 0 ? (
                <div className="muted" style={{ fontSize: 12 }}>No leads linked yet.</div>
              ) : (
                <div style={{ display: 'grid', gap: 8 }}>
                  {companyLeads.map((ld) => (
                    <div key={ld.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                      <div>
                        <strong>{ld.lead_code}</strong> · {ld.title}
                      </div>
                      <div className="row-actions">
                        <StatusBadge status={ld.stage} />
                        <strong className="num">{formatINR(ld.estimated_value_inr)}</strong>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </DetailDrawer>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? `Edit ${editing.name}` : 'Add Company'}>
        <form onSubmit={handleSave} style={{ display: 'grid', gap: 14 }}>
          <div className="form-grid">
            <div className="field">
              <label>Company Code *</label>
              <input className="input" required value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
            </div>
            <div className="field">
              <label>Company Type *</label>
              <select className="select" value={form.company_type} onChange={(e) => setForm({ ...form, company_type: e.target.value as CompanyType })}>
                <option value="Industrial">Industrial</option>
                <option value="Domestic">Domestic</option>
              </select>
            </div>
            <div className="field">
              <label>Company / Account Name *</label>
              <input className="input" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div className="field">
              <label>Tax Name</label>
              <input className="input" value={form.tax_name} onChange={(e) => setForm({ ...form, tax_name: e.target.value })} />
            </div>
            <div className="field">
              <label>Website</label>
              <input type="url" className="input" placeholder="https://example.com" value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} />
            </div>
            <div className="field">
              <label>Segment / Industry</label>
              <input
                className="input"
                placeholder={form.company_type === 'Domestic' ? 'Residential / Retail Showroom' : 'Automotive / Logistics / Pharma'}
                value={form.industry_segment}
                onChange={(e) => setForm({ ...form, industry_segment: e.target.value })}
              />
            </div>
            <div className="field">
              <label>Primary Contact Person</label>
              <input className="input" value={form.contact_person} onChange={(e) => setForm({ ...form, contact_person: e.target.value })} />
            </div>
            <div className="field">
              <label>Phone</label>
              <input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </div>
            <div className="field">
              <label>Email</label>
              <input type="email" className="input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </div>
            <div className="field">
              <label>GSTIN</label>
              <input className="input" placeholder="27..." value={form.gstin} onChange={(e) => setForm({ ...form, gstin: e.target.value })} />
            </div>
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
            <div className="field">
              <label>Credit Limit (INR)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                className="input"
                value={form.credit_limit_inr}
                onChange={(e) => setForm({ ...form, credit_limit_inr: e.target.value })}
              />
            </div>
          </div>

          <div className="field">
            <label>Registered / Other Address</label>
            <textarea className="textarea" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          </div>

          <div className="field">
            <label>Billing Address</label>
            <textarea className="textarea" value={form.billing_address} onChange={(e) => setForm({ ...form, billing_address: e.target.value })} />
          </div>

          <div className="field">
            <label>Shipping Address</label>
            <textarea className="textarea" value={form.shipping_address} onChange={(e) => setForm({ ...form, shipping_address: e.target.value })} />
          </div>

          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving...' : editing ? 'Save Company' : 'Create Company'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
