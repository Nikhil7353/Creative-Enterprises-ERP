/** Small "Add New …" dialogs opened from a dropdown's footer button, so a form never dead-ends. */
import React, { useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { CustomDatePicker, Modal, SelectDropdown } from '../../components/ui';
import type { CompanyType } from '../../types/erp';

export interface LeadSourceItem {
  id: number;
  name: string;
  is_active: boolean;
  is_builtin: boolean;
}

export interface QuickContact {
  id: number;
  full_name: string;
  phone: string;
  email: string;
  company: number | null;
  company_type: CompanyType;
}

export interface QuickProject {
  id: number;
  project_code: string;
  customer: number;
  customer_name: string;
  title: string;
}

const FALLBACK_SOURCES = ['Cold Call', 'IndiaMART', 'Referral', 'Repeat Client', 'Trade Show', 'Walk-in', 'Website'];

/** Active lead sources from the server; falls back to the built-in list if the call fails. */
export function useLeadSources() {
  const [sources, setSources] = useState<string[]>(FALLBACK_SOURCES);
  const reload = useCallback(async () => {
    try {
      const rows = await api.get<LeadSourceItem[]>('/sales/crm/lead-sources/');
      if (rows.length) setSources(rows.map((r) => r.name));
    } catch {
      // keep the built-in list; the form still works
    }
  }, []);
  useEffect(() => { reload(); }, [reload]);
  const add = (name: string) => setSources((prev) => (prev.includes(name) ? prev : [...prev, name].sort((a, b) => a.localeCompare(b))));
  return { sources, add, reload };
}

export function fieldError(err: unknown, field: string): string {
  if (err instanceof ApiError && err.data && typeof err.data === 'object') {
    const value = (err.data as Record<string, unknown>)[field];
    if (Array.isArray(value)) return value.map(String).join(' ');
    if (typeof value === 'string') return value;
  }
  return '';
}

export function digitsOf(phone: string) {
  return phone.replace(/\D/g, '');
}

/** Same rule as the server: 10–13 digits, only digits, +, -, spaces and brackets. */
export function phoneProblem(phone: string): string {
  const value = phone.trim();
  if (!value) return 'Enter the mobile number.';
  if (/[^\d+\-\s()]/.test(value)) return 'Use digits only, with an optional +91 or 0.';
  const n = digitsOf(value).length;
  if (n < 10) return `That's ${n} digits; a mobile number has 10.`;
  if (n > 13) return 'Too many digits.';
  return '';
}

const last10 = (phone: string) => digitsOf(phone).slice(-10);

// ---------------------------------------------------------------- Add New Source

export function QuickSourceModal({ open, initialName, onClose, onCreated }: {
  open: boolean;
  initialName: string;
  onClose: () => void;
  onCreated: (name: string) => void;
}) {
  const { showSuccess } = useToast();
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) { setName(initialName); setError(''); }
  }, [open, initialName]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    const clean = name.replace(/\s+/g, ' ').trim();
    if (clean.length < 2) { setError('Enter at least 2 characters.'); return; }
    setSaving(true);
    try {
      const created = await api.post<LeadSourceItem>('/sales/crm/lead-sources/', { name: clean });
      showSuccess(`Lead source "${created.name}" added and selected.`);
      onCreated(created.name);
    } catch (err) {
      setError(fieldError(err, 'name') || (err instanceof Error ? err.message : 'Could not add the source.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} onClose={() => !saving && onClose()} title="Add New Lead Source">
      <form onSubmit={submit} style={{ display: 'grid', gap: 14 }}>
        <div className="field">
          <label htmlFor="quick-source-name">Source name *</label>
          <input
            id="quick-source-name"
            className="input"
            autoFocus
            maxLength={60}
            placeholder="e.g. Justdial, Facebook Ads, Dealer referral"
            value={name}
            aria-invalid={Boolean(error)}
            onChange={(e) => { setName(e.target.value); setError(''); }}
          />
          {error ? <div className="field-error">{error}</div> : (
            <span className="muted" style={{ fontSize: 11 }}>Everyone in Sales will see it in the source list.</span>
          )}
        </div>
        <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Adding…' : 'Add & select'}</button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- Add New Contact

export function QuickContactModal({ open, initialName, company, companyName, companyType, knownContacts, asOther = false, onClose, onCreated, onUseExisting }: {
  open: boolean;
  initialName: string;
  /** Opened from "Other contacts", so it does not become the primary contact. */
  asOther?: boolean;
  company: string;
  companyName: string;
  companyType: CompanyType;
  knownContacts: QuickContact[];
  onClose: () => void;
  onCreated: (contact: QuickContact) => void;
  onUseExisting: (contactId: number) => void;
}) {
  const { showSuccess } = useToast();
  const [form, setForm] = useState({ full_name: '', phone: '', email: '', designation: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [existingId, setExistingId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    const looksLikePhone = /^[\d+\s()-]{6,}$/.test(initialName.trim());
    setForm({ full_name: looksLikePhone ? '' : initialName, phone: looksLikePhone ? initialName.trim() : '', email: '', designation: '' });
    setErrors({});
    setExistingId(null);
  }, [open, initialName]);

  const duplicate = form.phone && last10(form.phone).length === 10
    ? knownContacts.find((c) => last10(c.phone || '') === last10(form.phone))
    : undefined;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    const next: Record<string, string> = {};
    if (!form.full_name.trim()) next.full_name = 'Enter the contact person’s name.';
    const p = phoneProblem(form.phone);
    if (p) next.phone = p;
    if (form.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) next.email = 'Enter a valid email.';
    setErrors(next);
    if (Object.keys(next).length || duplicate) return;
    setSaving(true);
    try {
      const created = await api.post<QuickContact>('/sales/crm/contacts/', {
        full_name: form.full_name.trim(),
        phone: form.phone.trim(),
        whatsapp: form.phone.trim(),
        email: form.email.trim(),
        designation: form.designation.trim(),
        company: company ? Number(company) : null,
        company_name_text: company ? '' : companyName.trim(),
        company_type: companyType,
        is_primary: true,
      });
      showSuccess(`${created.full_name} added${asOther ? ' to other contacts' : ' and selected as the primary contact'}.`);
      onCreated(created);
    } catch (err) {
      const phoneMsg = fieldError(err, 'phone');
      const idRaw = err instanceof ApiError && err.data && typeof err.data === 'object'
        ? (err.data as Record<string, unknown>).existing_contact_id : undefined;
      const id = Array.isArray(idRaw) ? Number(idRaw[0]) : idRaw != null ? Number(idRaw) : null;
      setExistingId(id && !Number.isNaN(id) ? id : null);
      setErrors({
        phone: phoneMsg,
        full_name: fieldError(err, 'full_name'),
        email: fieldError(err, 'email'),
        form: phoneMsg ? '' : err instanceof Error ? err.message : 'Could not save the contact.',
      });
    } finally {
      setSaving(false);
    }
  }

  const useId = duplicate?.id ?? existingId;

  return (
    <Modal open={open} onClose={() => !saving && onClose()} title="Add New Contact">
      <form onSubmit={submit} style={{ display: 'grid', gap: 14 }}>
        <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
          {company || companyName.trim()
            ? <>Saved under <strong>{companyName || 'the selected company'}</strong> and added as this lead’s {asOther ? 'other' : 'primary'} contact.</>
            : 'No company chosen yet; the contact is saved on its own and can be linked later.'}
        </p>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="quick-contact-name">Contact person *</label>
            <input id="quick-contact-name" className="input" autoFocus value={form.full_name} aria-invalid={Boolean(errors.full_name)}
              onChange={(e) => { setForm({ ...form, full_name: e.target.value }); setErrors({ ...errors, full_name: '' }); }}
              placeholder="e.g. Rakesh Patil" />
            {errors.full_name && <div className="field-error">{errors.full_name}</div>}
          </div>
          <div className="field">
            <label htmlFor="quick-contact-phone">Mobile number *</label>
            <input id="quick-contact-phone" className="input num" inputMode="tel" autoComplete="tel" value={form.phone}
              aria-invalid={Boolean(errors.phone || duplicate)}
              onChange={(e) => { setForm({ ...form, phone: e.target.value }); setErrors({ ...errors, phone: '' }); setExistingId(null); }}
              placeholder="+91 98765 43210" />
            {duplicate ? (
              <div className="field-error">Already saved for {duplicate.full_name}.</div>
            ) : errors.phone ? <div className="field-error">{errors.phone}</div> : null}
            {useId && (
              <button type="button" className="link-btn quick-use-existing" onClick={() => onUseExisting(useId)}>
                Use the existing contact instead
              </button>
            )}
          </div>
          <div className="field">
            <label htmlFor="quick-contact-email">Email</label>
            <input id="quick-contact-email" className="input" type="email" value={form.email} aria-invalid={Boolean(errors.email)}
              onChange={(e) => { setForm({ ...form, email: e.target.value }); setErrors({ ...errors, email: '' }); }}
              placeholder="name@company.com" />
            {errors.email && <div className="field-error">{errors.email}</div>}
          </div>
          <div className="field">
            <label htmlFor="quick-contact-role">Designation</label>
            <input id="quick-contact-role" className="input" value={form.designation}
              onChange={(e) => setForm({ ...form, designation: e.target.value })} placeholder="e.g. Purchase Manager" />
          </div>
        </div>
        {errors.form && <div className="field-error">{errors.form}</div>}
        <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={saving || Boolean(duplicate)}>{saving ? 'Saving…' : 'Add & select'}</button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- Add New Project

interface CompanyOption { id: number; name: string; company_type: CompanyType; city?: string; code?: string }

export function QuickProjectModal({ open, initialTitle, ownerId, onClose, onCreated }: {
  open: boolean;
  initialTitle: string;
  ownerId: number | undefined;
  onClose: () => void;
  onCreated: (project: QuickProject) => void;
}) {
  const { showSuccess } = useToast();
  const [companies, setCompanies] = useState<CompanyOption[]>([]);
  const [form, setForm] = useState({ customer: '', title: '', committed_delivery_date: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const search = useCallback(async (q: string) => {
    try {
      const rows = await api.get<CompanyOption[]>(`/masters/customers/lookup/?limit=50${q ? `&q=${encodeURIComponent(q)}` : ''}`);
      setCompanies((prev) => {
        const byId = new Map(prev.map((c) => [c.id, c]));
        rows.forEach((c) => byId.set(c.id, c));
        return Array.from(byId.values());
      });
    } catch {
      // keep what is loaded
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setForm({ customer: '', title: initialTitle, committed_delivery_date: '' });
    setErrors({});
    search('');
  }, [open, initialTitle, search]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    const next: Record<string, string> = {};
    if (!form.customer) next.customer = 'Choose the customer.';
    if (form.title.trim().length < 3) next.title = 'Give the project a short name.';
    setErrors(next);
    if (Object.keys(next).length) return;
    setSaving(true);
    try {
      const created = await api.post<QuickProject>('/projects/list/', {
        customer: Number(form.customer),
        title: form.title.trim(),
        owner: ownerId,
        committed_delivery_date: form.committed_delivery_date || null,
      });
      showSuccess(`Project ${created.project_code} created and selected.`);
      onCreated(created);
    } catch (err) {
      setErrors({
        customer: fieldError(err, 'customer'),
        title: fieldError(err, 'title'),
        committed_delivery_date: fieldError(err, 'committed_delivery_date'),
        form: err instanceof Error ? err.message : 'Could not create the project.',
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} onClose={() => !saving && onClose()} title="Add New Project">
      <form onSubmit={submit} style={{ display: 'grid', gap: 14 }}>
        <div className="form-grid">
          <div className="field">
            <label>Customer *</label>
            <SelectDropdown
              value={form.customer}
              onChange={(v) => { setForm({ ...form, customer: v }); setErrors({ ...errors, customer: '' }); }}
              options={companies.map((c) => ({ value: String(c.id), label: c.name, badge: c.company_type, subtext: [c.code, c.city].filter(Boolean).join(' · ') || undefined }))}
              placeholder="Choose the customer"
              searchable
              onSearch={search}
              ariaLabel="Project customer"
            />
            {errors.customer && <div className="field-error">{errors.customer}</div>}
          </div>
          <div className="field">
            <label htmlFor="quick-project-title">Project name *</label>
            <input id="quick-project-title" className="input" autoFocus value={form.title} aria-invalid={Boolean(errors.title)}
              onChange={(e) => { setForm({ ...form, title: e.target.value }); setErrors({ ...errors, title: '' }); }}
              placeholder="e.g. 40 platform trolleys for Chakan plant" />
            {errors.title && <div className="field-error">{errors.title}</div>}
          </div>
          <div className="field">
            <label>Committed delivery date</label>
            <CustomDatePicker ariaLabel="Committed delivery date" value={form.committed_delivery_date}
              onChange={(v) => setForm({ ...form, committed_delivery_date: v })} />
            {errors.committed_delivery_date && <div className="field-error">{errors.committed_delivery_date}</div>}
          </div>
        </div>
        <p className="muted" style={{ margin: 0, fontSize: 12 }}>You'll be the project owner. Production details can be added later.</p>
        {errors.form && !errors.customer && !errors.title && <div className="field-error">{errors.form}</div>}
        <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Creating…' : 'Create & select'}</button>
        </div>
      </form>
    </Modal>
  );
}
