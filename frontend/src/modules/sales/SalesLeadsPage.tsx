import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlarmClock,
  CalendarClock,
  Copy,
  Edit2,
  Factory,
  FileText,
  Kanban,
  List,
  Mail,
  Megaphone,
  MessageSquare,
  MoreVertical,
  PhoneCall,
  PlugZap,
  Plus,
  Tag,
  Target,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../../api/client';
import { callByText, shortDateTime } from './indiamart';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  DataTable,
  CustomDatePicker,
  CustomTimePicker,
  DetailDrawer,
  ErrorBanner,
  ActivityTimeline,
  FilterBar,
  LoadingState,
  Modal,
  PageHeader,
  SelectDropdown,
  StatusBadge,
  TabPills,
  ViewToggle,
  formatINR,
  formatQty,
} from '../../components/ui';
import type {
  AuditLogItem,
  CompanyItem,
  CompanyType,
  FollowUpItem,
  LeadItem,
  LeadStage,
  ProductItem,
  SalesContactItem,
  UnitItem,
  UserSummary,
} from '../../types/erp';

interface LeadQuotationProject {
  id: number;
  project_code: string;
  customer: number;
  customer_name: string;
  title: string;
}

const STAGES: LeadStage[] = ['New', 'Contacted', 'Qualified', 'Proposal Sent', 'Negotiation', 'Won', 'Lost'];
/** Source line under a lead; IndiaMART leads not yet called show their call-by time. */
function LeadSourceLine({ ld }: { ld: LeadItem }) {
  const im = ld.indiamart;
  if (!im || im.contacted) return <div className="lead-source">Source: {ld.source}</div>;
  const due = callByText(im.due_at);
  return (
    <div className="lead-source">
      <span className="im-source-chip">IndiaMART</span>
      <span className={`im-callby ${due.late ? 'late' : ''}`}>
        {due.late ? <AlarmClock size={11} aria-hidden="true" /> : <PhoneCall size={11} aria-hidden="true" />} {due.text}
      </span>
    </div>
  );
}

function IndiaMartEnquiryPanel({ lead, saving, onCalled }: { lead: LeadItem; saving: boolean; onCalled: () => void }) {
  const im = lead.indiamart!;
  const waiting = !im.contacted && lead.stage === 'New';
  const due = callByText(im.due_at);
  const phone = (lead.contact_phone || '').replace(/[^\d+]/g, '');
  return (
    <section className={`im-lead-panel ${waiting && due.late ? 'late' : ''}`}>
      <div className="im-lead-head">
        <span className="im-source-chip">IndiaMART</span>
        <span className="im-lead-when">
          Received {shortDateTime(im.received_at)}
          {im.enquiry_count > 1 ? ` · ${im.enquiry_count} enquiries from this buyer` : ''}
        </span>
        {waiting && <span className={`im-callby ${due.late ? 'late' : ''}`}>{due.text}</span>}
      </div>
      {im.product_name && <div className="im-lead-product">{im.product_name}</div>}
      {im.message && <p className="im-lead-message">“{im.message}”</p>}
      {(im.sender_city || im.sender_state) && (
        <div className="im-lead-where">{[im.sender_city, im.sender_state].filter(Boolean).join(', ')}</div>
      )}
      {waiting && (
        <div className="im-lead-actions">
          {phone && (
            <a className="btn btn-secondary btn-sm" href={`tel:${phone}`}>
              <PhoneCall size={13} /> Call {lead.contact_phone}
            </a>
          )}
          <button type="button" className="btn btn-primary btn-sm" onClick={onCalled} disabled={saving}>
            {saving ? 'Saving…' : 'Mark as called'}
          </button>
        </div>
      )}
    </section>
  );
}

const SOURCES = ['Cold Call', 'Website', 'IndiaMART', 'Referral', 'Trade Show', 'Walk-in', 'Repeat Client'];
const PIPELINES = ['Online Leads'];
const PRIORITIES: Array<LeadItem['priority']> = ['Low', 'Medium', 'High', 'Urgent'];

const emptyForm = {
  title: '',
  pipeline: '',
  company: '',
  company_name: '',
  company_type: '' as CompanyType,
  contact: '',
  contact_name: '',
  contact_phone: '',
  contact_email: '',
  additional_contacts: [] as string[],
  product_lines: [{ product: '', quantity: '1' }],
  estimated_value_inr: '',
  source: '',
  stage: '' as LeadStage,
  priority: '' as LeadItem['priority'],
  next_followup_date: '',
  expected_close_date: '',
  assigned_to: '',
  notes: '',
  tags: '',
};

function parseLeadTags(value: string) {
  const tags = new Map<string, string>();
  value.split(/[,\n]/).forEach((rawTag) => {
    const tag = rawTag.trim();
    if (tag) tags.set(tag.toLocaleLowerCase(), tag);
  });
  return [...tags.values()];
}

function WhatsAppIcon() {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24">
      <path
        fill="#25D366"
        d="M12 2.5a9.3 9.3 0 0 0-7.98 14.08L3 21l4.58-1.02A9.3 9.3 0 1 0 12 2.5Z"
      />
      <path
        fill="#fff"
        d="M8.18 7.08c-.25 0-.52.02-.76.2-.32.24-.94.91-.94 2.2 0 1.3.96 2.55 1.1 2.73.14.18 1.87 3 4.63 4.08 2.27.9 2.75.72 3.24.67.49-.05 1.58-.65 1.8-1.27.23-.63.23-1.17.16-1.28-.06-.12-.24-.19-.5-.32l-1.72-.85c-.23-.12-.4-.17-.57.1-.17.25-.65.82-.8.99-.14.17-.3.19-.53.07a6.95 6.95 0 0 1-2.05-1.27 7.7 7.7 0 0 1-1.42-1.76c-.15-.25-.02-.38.1-.5.11-.1.25-.29.37-.43.13-.15.17-.25.25-.42.08-.17.04-.32-.02-.45l-.77-1.86c-.2-.49-.4-.6-.7-.63-.13-.01-.28-.02-.42-.02Z"
      />
    </svg>
  );
}

function whatsappLink(phone: string) {
  const digits = phone.replace(/\D/g, '');
  return digits ? `https://wa.me/${digits}` : null;
}

export function SalesLeadsPage() {
  const { user } = useAuth();
  const { showSuccess, showError } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [leads, setLeads] = useState<LeadItem[]>([]);
  const [companies, setCompanies] = useState<CompanyItem[]>([]);
  const [contacts, setContacts] = useState<SalesContactItem[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [viewMode, setViewMode] = useState<'BOARD' | 'TABLE'>('BOARD');
  const [stageFilter, setStageFilter] = useState<string>('ALL');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [sourceFilter, setSourceFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');

  const [selectedLead, setSelectedLead] = useState<LeadItem | null>(null);
  const [drawerFollowups, setDrawerFollowups] = useState<FollowUpItem[]>([]);
  const [drawerActivity, setDrawerActivity] = useState<AuditLogItem[]>([]);
  const [drawerDataLoading, setDrawerDataLoading] = useState(false);
  const [drawerDataError, setDrawerDataError] = useState('');
  const [drawerReloadKey, setDrawerReloadKey] = useState(0);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingLead, setEditingLead] = useState<LeadItem | null>(null);
  const [form, setForm] = useState({ ...emptyForm });
  const [documentFile, setDocumentFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);

  const [newCompanyModalOpen, setNewCompanyModalOpen] = useState(false);
  const [savingCompany, setSavingCompany] = useState(false);
  const [companySearchLoading, setCompanySearchLoading] = useState(false);
  const [newCompanyForm, setNewCompanyForm] = useState({
    name: '',
    code: '',
    company_type: 'Industrial' as CompanyType,
    city: 'Pune',
    phone: '',
    email: '',
  });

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
        company_name: created.name,
        company_type: created.company_type,
        contact: '',
        additional_contacts: [],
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

  const [stageModalLead, setStageModalLead] = useState<LeadItem | null>(null);
  const [stageNext, setStageNext] = useState<LeadStage>('Contacted');
  const [stageNote, setStageNote] = useState('');
  const [lostReason, setLostReason] = useState('');

  const [followupLead, setFollowupLead] = useState<LeadItem | null>(null);
  const [fuSubject, setFuSubject] = useState('');
  const [fuType, setFuType] = useState<'Call' | 'Email' | 'WhatsApp' | 'Site Visit' | 'Demo / Meeting' | 'Quotation Followup'>('Call');
  const [fuDate, setFuDate] = useState('');
  const [fuTime, setFuTime] = useState('11:00');
  const [actionMenu, setActionMenu] = useState<{
    lead: LeadItem;
    top: number;
    left: number;
  } | null>(null);
  const [noteLead, setNoteLead] = useState<LeadItem | null>(null);
  const [noteText, setNoteText] = useState('');
  const [noteSaving, setNoteSaving] = useState(false);
  const [tagLead, setTagLead] = useState<LeadItem | null>(null);
  const [tagText, setTagText] = useState('');
  const [tagSaving, setTagSaving] = useState(false);
  const [deleteLead, setDeleteLead] = useState<LeadItem | null>(null);
  const [deleteSaving, setDeleteSaving] = useState(false);
  const [cloneSource, setCloneSource] = useState<LeadItem | null>(null);
  const [quotationLead, setQuotationLead] = useState<LeadItem | null>(null);
  const [quotationProjects, setQuotationProjects] = useState<LeadQuotationProject[]>([]);
  const [quotationUnits, setQuotationUnits] = useState<UnitItem[]>([]);
  const [quotationLoading, setQuotationLoading] = useState(false);
  const [quotationError, setQuotationError] = useState('');
  const [quotationSaving, setQuotationSaving] = useState(false);
  const [quotationForm, setQuotationForm] = useState({
    project: '',
    title: '',
    product: '',
    quantity: '1',
    unit: '',
    selling_price_inr: '',
    promised_delivery_date: '',
    notes: '',
  });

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
      // keep existing loaded options on transient lookup error
    } finally {
      setCompanySearchLoading(false);
    }
  }, []);

  const loadAll = async () => {
    setLoading(true);
    setError('');
    try {
      const [lds, comps, cts, prods, usrs] = await Promise.all([
        api.get<LeadItem[]>('/sales/crm/leads/'),
        api.get<CompanyItem[]>('/masters/customers/lookup/?limit=50'),
        api.get<SalesContactItem[]>('/sales/crm/contacts/'),
        api.get<ProductItem[]>('/masters/products/'),
        api.get<UserSummary[]>('/users/'),
      ]);
      setLeads(lds);
      setCompanies(comps);
      setContacts(cts);
      setProducts(prods);
      setUsers(usrs);
      if (selectedLead) {
        const refreshed = lds.find((x) => x.id === selectedLead.id);
        setSelectedLead(refreshed || null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load leads.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  useEffect(() => {
    if (!actionMenu) return undefined;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('[data-lead-action-surface]')) return;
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

  useEffect(() => {
    const leadId = selectedLead?.id;
    if (!leadId) {
      setDrawerFollowups([]);
      setDrawerActivity([]);
      setDrawerDataLoading(false);
      setDrawerDataError('');
      return;
    }

    let active = true;
    setDrawerFollowups([]);
    setDrawerActivity([]);
    setDrawerDataLoading(true);
    setDrawerDataError('');
    Promise.all([
      api.get<FollowUpItem[]>(`/sales/crm/followups/?lead=${leadId}`),
      api.get<AuditLogItem[]>(`/sales/crm/leads/${leadId}/activity/`),
    ])
      .then(([followups, activity]) => {
        if (!active) return;
        setDrawerFollowups(followups);
        setDrawerActivity(activity);
      })
      .catch((err) => {
        if (active) {
          setDrawerDataError(err instanceof Error ? err.message : 'Unable to load lead activity.');
        }
      })
      .finally(() => {
        if (active) setDrawerDataLoading(false);
      });

    return () => {
      active = false;
    };
  }, [selectedLead?.id, drawerReloadKey]);

  function toggleLeadActionMenu(event: React.MouseEvent<HTMLButtonElement>, lead: LeadItem) {
    event.stopPropagation();
    if (actionMenu?.lead.id === lead.id) {
      setActionMenu(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const width = 204;
    const height = 420;
    setActionMenu({
      lead,
      top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - height - 8)),
      left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
    });
  }

  // Opened from a notification: /sales/leads?lead=<id> shows that lead.
  useEffect(() => {
    const id = searchParams.get('lead');
    if (!id || loading) return;
    const match = leads.find((ld) => String(ld.id) === id);
    if (match) setSelectedLead(match);
    else showError('That lead is not in your list. It may have been reassigned.');
    const next = new URLSearchParams(searchParams);
    next.delete('lead');
    setSearchParams(next, { replace: true });
  }, [searchParams, leads, loading]);

  useEffect(() => {
    if (searchParams.get('new') === '1') {
      openCreate();
      const next = new URLSearchParams(searchParams);
      next.delete('new');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams]);

  function openCreate() {
    setEditingLead(null);
    setCloneSource(null);
    setDocumentFile(null);
    setForm({ ...emptyForm });
    setModalOpen(true);
  }

  function formFromLead(ld: LeadItem) {
    return {
      title: ld.title,
      pipeline: ld.pipeline || 'Online Leads',
      company: ld.company ? String(ld.company) : '',
      company_name: ld.company_name || ld.company_display_name || '',
      company_type: ld.company_type,
      contact: ld.contact ? String(ld.contact) : '',
      contact_name: ld.contact_name || ld.contact_display_name || '',
      contact_phone: ld.contact_phone || '',
      contact_email: ld.contact_email || '',
      additional_contacts: (ld.additional_contacts || []).map(String),
      product_lines: ld.product_lines?.length
        ? ld.product_lines.map((line) => ({ product: line.product ? String(line.product) : '', quantity: line.quantity || '1' }))
        : ld.product
          ? [{ product: String(ld.product), quantity: ld.quantity || '1' }]
          : [{ product: '', quantity: '1' }],
      estimated_value_inr: ld.estimated_value_inr || '',
      source: ld.source,
      stage: ld.stage,
      priority: ld.priority,
      next_followup_date: ld.next_followup_date || '',
      expected_close_date: ld.expected_close_date || '',
      assigned_to: ld.assigned_to ? String(ld.assigned_to) : user ? String(user.id) : '',
      notes: ld.notes || '',
      tags: (ld.tags || []).join(', '),
    };
  }

  function openEdit(ld: LeadItem) {
    setEditingLead(ld);
    setCloneSource(null);
    setDocumentFile(null);
    setForm(formFromLead(ld));
    setModalOpen(true);
  }

  function openClone(ld: LeadItem) {
    setActionMenu(null);
    setEditingLead(null);
    setCloneSource(ld);
    setDocumentFile(null);
    setForm({
      ...formFromLead(ld),
      stage: 'New',
      next_followup_date: '',
      expected_close_date: '',
    });
    setModalOpen(true);
  }

  function updateProductLines(productLines: typeof form.product_lines) {
    const estimatedValue = productLines.reduce((total, line) => {
      const product = products.find((item) => String(item.id) === line.product);
      return total + (product ? Number(product.base_selling_price_inr) * Number(line.quantity || 0) : 0);
    }, 0);
    setForm((current) => ({
      ...current,
      product_lines: productLines,
      estimated_value_inr: estimatedValue > 0 ? estimatedValue.toFixed(2) : current.estimated_value_inr,
    }));
  }

  async function handleSaveLead(e: React.FormEvent) {
    e.preventDefault();
    if (!form.pipeline || !form.assigned_to || !form.company_type || !form.source || !form.stage || !form.priority) {
      showError('Please select all required lead fields before saving.');
      return;
    }
    setSaving(true);
    try {
      const productLines = form.product_lines
        .filter((line) => line.product && Number(line.quantity) > 0)
        .map((line) => ({
          product: Number(line.product),
          quantity: Number(line.quantity).toFixed(3),
        }));
      const firstProductLine = productLines[0];
      const payload = {
        title: form.title.trim(),
        pipeline: form.pipeline,
        company: form.company ? Number(form.company) : null,
        company_name: form.company_name.trim(),
        company_type: form.company_type,
        contact: form.contact ? Number(form.contact) : null,
        contact_name: form.contact_name.trim(),
        contact_phone: form.contact_phone.trim(),
        contact_email: form.contact_email.trim(),
        additional_contacts: form.additional_contacts.map(Number),
        product_lines: productLines,
        product: firstProductLine?.product ?? null,
        quantity: firstProductLine?.quantity ?? '1.000',
        estimated_value_inr: form.estimated_value_inr ? Number(form.estimated_value_inr).toFixed(2) : '0.00',
        source: form.source,
        stage: form.stage,
        priority: form.priority,
        next_followup_date: form.next_followup_date || null,
        expected_close_date: form.expected_close_date || null,
        assigned_to: form.assigned_to ? Number(form.assigned_to) : null,
        notes: form.notes.trim(),
        tags: parseLeadTags(form.tags),
      };
      let requestBody: FormData | typeof payload = payload;
      if (documentFile) {
        const multipart = new FormData();
        Object.entries(payload).forEach(([key, value]) => {
          multipart.append(
            key,
            value === null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value),
          );
        });
        multipart.append('document', documentFile);
        requestBody = multipart;
      }
      if (editingLead) {
        await api.patch(`/sales/crm/leads/${editingLead.id}/`, requestBody);
        showSuccess(`Lead ${editingLead.lead_code} updated.`);
      } else {
        const created = await api.post<LeadItem>('/sales/crm/leads/', requestBody);
        showSuccess(
          cloneSource
            ? `Lead ${created.lead_code} cloned from ${cloneSource.lead_code}.`
            : `Lead ${created.lead_code} created.`,
        );
      }
      setModalOpen(false);
      setCloneSource(null);
      await loadAll();
      setDrawerReloadKey((key) => key + 1);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to save lead.');
    } finally {
      setSaving(false);
    }
  }

  async function markCalled(lead: LeadItem) {
    setSaving(true);
    try {
      await api.post(`/sales/crm/leads/${lead.id}/change_stage/`, {
        stage: 'Contacted',
        notes: 'Called the IndiaMART buyer.',
      });
      showSuccess(`${lead.lead_code} marked as called and moved to Contacted.`);
      await loadAll();
      setDrawerReloadKey((key) => key + 1);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to update the lead.');
    } finally {
      setSaving(false);
    }
  }

  async function handleStageSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!stageModalLead) return;
    setSaving(true);
    try {
      await api.post(`/sales/crm/leads/${stageModalLead.id}/change_stage/`, {
        stage: stageNext,
        lost_reason: lostReason.trim(),
        notes: stageNote.trim(),
      });
      showSuccess(`${stageModalLead.lead_code} moved to ${stageNext}.`);
      setStageModalLead(null);
      setStageNote('');
      setLostReason('');
      await loadAll();
      setDrawerReloadKey((key) => key + 1);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to change lead stage.');
    } finally {
      setSaving(false);
    }
  }

  async function handleScheduleFollowup(e: React.FormEvent) {
    e.preventDefault();
    if (!followupLead) return;
    setSaving(true);
    try {
      await api.post('/sales/crm/followups/', {
        lead: followupLead.id,
        company: followupLead.company,
        contact: followupLead.contact,
        followup_type: fuType,
        subject: fuSubject.trim(),
        due_date: fuDate,
        due_time: fuTime,
      });
      showSuccess(`Follow-up scheduled for ${followupLead.lead_code}.`);
      setFollowupLead(null);
      setFuSubject('');
      await loadAll();
      setDrawerReloadKey((key) => key + 1);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to schedule follow-up.');
    } finally {
      setSaving(false);
    }
  }

  async function openCreateQuotation(lead: LeadItem) {
    setActionMenu(null);
    setQuotationLead(lead);
    setQuotationProjects([]);
    setQuotationUnits([]);
    setQuotationLoading(true);
    setQuotationError('');
    try {
      const [projects, units] = await Promise.all([
        api.get<LeadQuotationProject[]>('/projects/list/'),
        api.get<UnitItem[]>('/masters/units/'),
      ]);
      const matchingProjects = lead.company
        ? projects.filter((project) => project.customer === lead.company)
        : projects;
      const firstProductLine = lead.product_lines?.find((line) => line.product) || null;
      const productId = lead.product || firstProductLine?.product || null;
      const product = products.find((item) => item.id === productId);
      const quantity = firstProductLine?.quantity || lead.quantity || '1';
      const defaultPrice = lead.product_lines?.length === 1 && Number(lead.estimated_value_inr) > 0
        ? lead.estimated_value_inr
        : product
          ? (Number(product.base_selling_price_inr) * Number(quantity)).toFixed(2)
          : '';

      setQuotationProjects(projects);
      setQuotationUnits(units);
      setQuotationForm({
        project: matchingProjects[0] ? String(matchingProjects[0].id) : '',
        title: lead.title,
        product: productId ? String(productId) : '',
        quantity,
        unit: product ? String(product.unit) : units[0] ? String(units[0].id) : '',
        selling_price_inr: defaultPrice,
        promised_delivery_date: '',
        notes: `Created from lead ${lead.lead_code}.`,
      });
    } catch (err) {
      setQuotationError(err instanceof Error ? err.message : 'Unable to load project and unit options.');
    } finally {
      setQuotationLoading(false);
    }
  }

  async function handleCreateQuotation(e: React.FormEvent) {
    e.preventDefault();
    if (!quotationLead) return;
    const allowedProjects = quotationLead.company
      ? quotationProjects.filter((project) => project.customer === quotationLead.company)
      : quotationProjects;
    const project = allowedProjects.find((item) => String(item.id) === quotationForm.project);
    if (!project) {
      setQuotationError('Select an existing project for this lead before creating the quotation.');
      return;
    }
    setQuotationSaving(true);
    setQuotationError('');
    try {
      const quotation = await api.post<{ quote_number: string }>('/sales/quotations/', {
        lead: quotationLead.id,
        project: project.id,
        customer: project.customer,
        product: quotationForm.product ? Number(quotationForm.product) : null,
        title: quotationForm.title.trim(),
        quantity: Number(quotationForm.quantity).toFixed(3),
        unit: Number(quotationForm.unit),
        selling_price_inr: Number(quotationForm.selling_price_inr).toFixed(2),
        promised_delivery_date: quotationForm.promised_delivery_date || null,
        notes: quotationForm.notes.trim(),
      });
      showSuccess(`Quotation ${quotation.quote_number} created.`);
      setQuotationLead(null);
    } catch (err) {
      setQuotationError(err instanceof Error ? err.message : 'Unable to create quotation.');
    } finally {
      setQuotationSaving(false);
    }
  }

  async function handleAddLeadNote(e: React.FormEvent) {
    e.preventDefault();
    if (!noteLead) return;
    setNoteSaving(true);
    try {
      await api.post(`/sales/crm/leads/${noteLead.id}/add_note/`, { note: noteText.trim() });
      showSuccess(`Note added to ${noteLead.lead_code}.`);
      setNoteLead(null);
      setNoteText('');
      await loadAll();
      if (selectedLead?.id === noteLead.id) setDrawerReloadKey((key) => key + 1);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to add lead note.');
    } finally {
      setNoteSaving(false);
    }
  }

  async function handleSaveLeadTags(e: React.FormEvent) {
    e.preventDefault();
    if (!tagLead) return;
    setTagSaving(true);
    try {
      await api.patch(`/sales/crm/leads/${tagLead.id}/`, { tags: parseLeadTags(tagText) });
      showSuccess(`Tags updated for ${tagLead.lead_code}.`);
      setTagLead(null);
      await loadAll();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to update lead tags.');
    } finally {
      setTagSaving(false);
    }
  }

  async function handleDeleteLead() {
    if (!deleteLead) return;
    setDeleteSaving(true);
    try {
      await api.delete(`/sales/crm/leads/${deleteLead.id}/`);
      showSuccess(`Lead ${deleteLead.lead_code} deleted.`);
      if (selectedLead?.id === deleteLead.id) setSelectedLead(null);
      setDeleteLead(null);
      await loadAll();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to delete lead.');
    } finally {
      setDeleteSaving(false);
    }
  }

  const indiamartWaiting = leads
    .filter((ld) => ld.indiamart && !ld.indiamart.contacted && ld.stage === 'New')
    .sort((a, b) => a.indiamart!.due_at.localeCompare(b.indiamart!.due_at));
  const indiamartLate = indiamartWaiting.filter((ld) => callByText(ld.indiamart!.due_at).late).length;

  const filtered = leads.filter((ld) => {

    if (viewMode === 'TABLE' && stageFilter !== 'ALL' && ld.stage !== stageFilter) return false;
    if (typeFilter !== 'ALL' && ld.company_type !== typeFilter) return false;
    if (sourceFilter !== 'ALL' && ld.source !== sourceFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      const lineProductNames = ld.product_lines?.map((line) => line.product_name).join(' ') || '';
      const additionalContactNames = ld.additional_contact_names?.join(' ') || '';
      const hay = `${ld.lead_code} ${ld.title} ${ld.company_display_name} ${ld.contact_display_name} ${additionalContactNames} ${ld.product_name} ${lineProductNames} ${(ld.tags || []).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const filteredContacts = form.company
    ? contacts.filter((c) => String(c.company || '') === form.company)
    : contacts;
  const assignableUsers = users.filter((u) => u.roles.includes('Owner') || u.roles.includes('Sales'));
  const nextDrawerFollowup = drawerFollowups
    .filter((followup) => followup.status === 'Pending' || followup.status === 'Rescheduled')
    .sort((a, b) => `${a.due_date} ${a.due_time}`.localeCompare(`${b.due_date} ${b.due_time}`))[0];
  const quotationProjectsForLead = quotationLead?.company
    ? quotationProjects.filter((project) => project.customer === quotationLead.company)
    : quotationProjects;
  const selectedQuotationProject = quotationProjectsForLead.find(
    (project) => String(project.id) === quotationForm.project,
  );
  const actionLead = actionMenu?.lead;
  const actionWhatsappHref = actionLead ? whatsappLink(actionLead.contact_phone) : null;
  const actionEmailHref = actionLead?.contact_email ? `mailto:${actionLead.contact_email}` : null;

  return (
    <div>
      <PageHeader
        title="Leads & Campaign Pipeline"
        actions={
          <button type="button" className="btn btn-primary" onClick={openCreate}>
            <Plus size={16} />
            <span>New Lead</span>
          </button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={loadAll} />}

      {indiamartWaiting.length > 0 && (
        <div className={`im-banner ${indiamartLate ? 'late' : ''}`} role="status">
          <PlugZap size={16} aria-hidden="true" />
          <div className="im-banner-text">
            <strong>
              {indiamartWaiting.length} IndiaMART lead{indiamartWaiting.length === 1 ? '' : 's'} waiting for your call
            </strong>
            <span>
              {indiamartLate
                ? `${indiamartLate} past the call-by time. The Owner has been alerted.`
                : `Next: ${callByText(indiamartWaiting[0].indiamart!.due_at).text.replace('Call by', 'call by')}.`}
            </span>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              setViewMode('TABLE');
              setSourceFilter('IndiaMART');
              setStageFilter('New');
            }}
          >
            Show them
          </button>
        </div>
      )}

      {viewMode === 'TABLE' && (
        <TabPills
          ariaLabel="Lead Stages"
          active={stageFilter}
          onChange={setStageFilter}
          items={[
            { key: 'ALL', label: 'All Leads', count: leads.length },
            ...STAGES.map((st) => ({
              key: st,
              label: st,
              count: leads.filter((l) => l.stage === st).length,
            })),
          ]}
        />
      )}

      <FilterBar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search lead code, title, company, product..."
        filters={
          <>
            <SelectDropdown
              ariaLabel="Filter by segment"
              icon={Factory}
              value={typeFilter}
              defaultValue="ALL"
              minWidth={155}
              onChange={setTypeFilter}
              options={[
                { value: 'ALL', label: 'All Segments' },
                { value: 'Industrial', label: 'Industrial', badge: 'B2B' },
                { value: 'Domestic', label: 'Domestic', badge: 'Retail' },
              ]}
            />
            <SelectDropdown
              ariaLabel="Filter by source"
              icon={Megaphone}
              value={sourceFilter}
              defaultValue="ALL"
              minWidth={160}
              onChange={setSourceFilter}
              options={[
                { value: 'ALL', label: 'All Sources' },
                ...SOURCES.map((s) => ({ value: s, label: s })),
              ]}
            />
          </>
        }
        rightSlot={
          <>
            <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>
              {filtered.length} leads · {formatINR(filtered.reduce((a, b) => a + Number(b.estimated_value_inr || 0), 0))}
            </span>
            <ViewToggle
              value={viewMode}
              onChange={setViewMode}
              options={[
                { value: 'BOARD', label: 'Board', icon: <Kanban size={14} /> },
                { value: 'TABLE', label: 'Table', icon: <List size={14} /> },
              ]}
            />
          </>
        }
      />

      {loading ? (
        <LoadingState label="Loading leads pipeline..." />
      ) : viewMode === 'BOARD' ? (
        <div className="kanban-grid">
          {STAGES.map((stage) => {
            const colLeads = filtered.filter((l) => l.stage === stage);
            const colTotal = colLeads.reduce((acc, r) => acc + Number(r.estimated_value_inr || 0), 0);
            return (
              <div key={stage} className="kanban-col">
                <div className="kanban-col-header">
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13, color: '#0f172a' }}>
                      {stage} <span className="muted">({colLeads.length})</span>
                    </div>
                    <div className="num" style={{ fontSize: 11, color: '#475569', fontWeight: 600 }}>
                      {formatINR(colTotal)}
                    </div>
                  </div>
                  <StatusBadge status={stage} />
                </div>

                <div className="kanban-col-body">
                  {colLeads.length === 0 ? (
                    <div style={{ padding: 16, textAlign: 'center', fontSize: 12, color: '#94a3b8' }}>
                      No leads in {stage}
                    </div>
                  ) : (
                    colLeads.map((ld) => (
                      <div key={ld.id} className="kanban-card" onClick={() => setSelectedLead(ld)}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                          <span style={{ fontSize: 11, fontWeight: 700, color: '#1d4ed8' }}>{ld.lead_code}</span>
                          <StatusBadge status={ld.priority} />
                        </div>
                        <div style={{ fontWeight: 600, fontSize: 13, color: '#0f172a', marginTop: 4 }}>{ld.title}</div>
                        <div style={{ fontSize: 12, color: '#475569', marginTop: 4 }}>
                          {ld.company_display_name || 'Prospect'}
                        </div>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                          <StatusBadge status={ld.company_type} />
                          <span className="badge badge-slate">{ld.source}</span>
                        </div>
                        {ld.indiamart && !ld.indiamart.contacted && ld.stage === 'New' && (
                          <div style={{ marginTop: 6 }}>
                            <LeadSourceLine ld={ld} />
                          </div>
                        )}
                        <div
                          style={{
                            marginTop: 8,
                            paddingTop: 8,
                            borderTop: '1px solid #f1f5f9',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            fontSize: 12,
                          }}
                        >
                          <strong className="num">{formatINR(ld.estimated_value_inr)}</strong>
                          <span className="muted" style={{ fontSize: 11 }}>
                            {ld.next_followup_date || 'No followup'}
                          </span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="lead-table">
          <DataTable<LeadItem>
            rows={filtered}
            rowKey={(ld) => ld.id}
            pagination={{
              pageSize: 10,
              itemLabel: 'leads',
              resetKey: `${stageFilter}|${typeFilter}|${sourceFilter}|${search.trim()}`,
            }}
            onRowClick={(ld) => setSelectedLead(ld)}
            emptyTitle="No leads match your filter"
            emptyDescription="Create a new lead or adjust your filters."
            emptyAction={
              <button type="button" className="btn btn-primary" onClick={openCreate}>
                <Plus size={15} />
                <span>New Lead</span>
              </button>
            }
            columns={[
              {
                key: 'lead',
                header: 'Lead',
                width: '30%',
                render: (ld) => (
                  <div className="lead-identification">
                    <div className="lead-code num">{ld.lead_code}</div>
                    <div className="lead-title" title={ld.title}>{ld.title}</div>
                    <LeadSourceLine ld={ld} />
                  </div>
                ),
              },
              {
                key: 'company',
                header: 'Company & Segment',
                width: '19%',
                render: (ld) => (
                  <div>
                    {ld.company_display_name ? (
                      <div className="lead-company-name" title={ld.company_display_name}>{ld.company_display_name}</div>
                    ) : (
                      <div className="lead-empty">No company</div>
                    )}
                    {ld.company_type && (
                      <div className="lead-company-segment">
                        <span className={`lead-segment lead-segment-${ld.company_type.toLowerCase()}`}>{ld.company_type}</span>
                      </div>
                    )}
                  </div>
                ),
              },
              {
                key: 'contact',
                header: 'Contact',
                width: '15%',
                render: (ld) =>
                  ld.contact_display_name ? (
                    <div>
                      <div className="lead-contact-name" title={ld.contact_display_name}>{ld.contact_display_name}</div>
                      {ld.contact_phone && <div className="lead-contact-meta num">{ld.contact_phone}</div>}
                    </div>
                  ) : (
                    <div className="lead-empty">No contact</div>
                  ),
              },
              {
                key: 'product',
                header: 'Product & Qty',
                width: '18%',
                render: (ld) => {
                  const lines = ld.product_lines?.length
                    ? ld.product_lines
                    : ld.product
                      ? [{ product: ld.product, product_name: ld.product_name, quantity: ld.quantity }]
                      : [];
                  if (!lines.length) return <div className="lead-empty">No product</div>;
                  const [first, ...rest] = lines;
                  const allNames = lines.map((line) => `${line.product_name} × ${formatQty(line.quantity)}`).join('\n');
                  return (
                    <div className="lead-product-lines" title={allNames}>
                      <div className="lead-product-name">{first.product_name || 'Unnamed product'}</div>
                      <div className="lead-product-quantity num">
                        Qty {formatQty(first.quantity)}
                        {rest.length > 0 && <span className="lead-product-more"> · +{rest.length} more</span>}
                      </div>
                    </div>
                  );
                },
              },
              {
                key: 'value',
                header: 'Est. Value',
                align: 'right',
                width: 120,
                render: (ld) => <span className="lead-estimated-value num">{formatINR(ld.estimated_value_inr)}</span>,
              },
              {
                key: 'stage',
                header: 'Stage & Priority',
                width: 150,
                render: (ld) => (
                  <div className="lead-stage-priority">
                    <span className="lead-stage"><StatusBadge status={ld.stage} /></span>
                    <span className={`lead-priority-pill lead-priority-${(ld.priority || 'Medium').toLowerCase()}`}>
                      <span className="lead-priority-dot" aria-hidden="true" />
                      {ld.priority}
                    </span>
                  </div>
                ),
              },
              {
                key: 'actions',
                header: '',
                width: 56,
                render: (ld) => (
                  <div className="lead-row-actions" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className="lead-action-trigger"
                      title="Lead actions"
                      aria-label={`Actions for ${ld.lead_code}`}
                      aria-haspopup="menu"
                      aria-expanded={actionMenu?.lead.id === ld.id}
                      aria-controls={actionMenu?.lead.id === ld.id ? `lead-actions-${ld.id}` : undefined}
                      data-lead-action-surface
                      onClick={(event) => toggleLeadActionMenu(event, ld)}
                    >
                      <MoreVertical size={16} />
                    </button>
                  </div>
                ),
              },
            ]}
          />
        </div>
      )}

      {actionMenu && (
        <div
          id={`lead-actions-${actionMenu.lead.id}`}
          className="lead-action-menu"
          role="menu"
          aria-label={`Actions for ${actionMenu.lead.lead_code}`}
          data-lead-action-surface
          style={{ top: actionMenu.top, left: actionMenu.left }}
        >
          <button
            type="button"
            className="lead-action-item"
            role="menuitem"
            onClick={() => {
              const lead = actionMenu.lead;
              setActionMenu(null);
              openEdit(lead);
            }}
          >
            <span>Edit Lead</span>
            <Edit2 size={16} />
          </button>
          <button
            type="button"
            className="lead-action-item"
            role="menuitem"
            onClick={() => {
              const lead = actionMenu.lead;
              setActionMenu(null);
              setStageModalLead(lead);
              setStageNext(lead.stage);
            }}
          >
            <span>Move To</span>
            <Target size={16} />
          </button>
          <button
            type="button"
            className="lead-action-item"
            role="menuitem"
            onClick={() => void openCreateQuotation(actionMenu.lead)}
          >
            <span>Create Quotation</span>
            <FileText size={16} />
          </button>
          <button
            type="button"
            className="lead-action-item"
            role="menuitem"
            onClick={() => {
              const lead = actionMenu.lead;
              setActionMenu(null);
              setFollowupLead(lead);
              setFuSubject(`Follow up: ${lead.title}`);
              setFuDate(lead.next_followup_date || new Date().toISOString().slice(0, 10));
            }}
          >
            <span>Add Follow-up</span>
            <CalendarClock size={16} />
          </button>
          <a
            className="lead-action-item"
            role="menuitem"
            href={actionWhatsappHref || undefined}
            target="_blank"
            rel="noopener noreferrer"
            aria-disabled={!actionWhatsappHref}
            onClick={(event) => {
              if (!actionWhatsappHref) {
                event.preventDefault();
                return;
              }
              setActionMenu(null);
            }}
          >
            <span>Send Whatsapp</span>
            <WhatsAppIcon />
          </a>
          <a
            className="lead-action-item"
            role="menuitem"
            href={actionEmailHref || undefined}
            aria-disabled={!actionEmailHref}
            onClick={(event) => {
              if (!actionEmailHref) {
                event.preventDefault();
                return;
              }
              setActionMenu(null);
            }}
          >
            <span>Send Email</span>
            <Mail size={16} />
          </a>
          <button
            type="button"
            className="lead-action-item"
            role="menuitem"
            onClick={() => {
              const lead = actionMenu.lead;
              setActionMenu(null);
              setNoteLead(lead);
              setNoteText('');
            }}
          >
            <span>Add Notes</span>
            <MessageSquare size={16} />
          </button>
          <button
            type="button"
            className="lead-action-item"
            role="menuitem"
            onClick={() => {
              const lead = actionMenu.lead;
              setActionMenu(null);
              setTagLead(lead);
              setTagText((lead.tags || []).join(', '));
            }}
          >
            <span>Add Tags</span>
            <Tag size={16} />
          </button>
          <button
            type="button"
            className="lead-action-item"
            role="menuitem"
            onClick={() => openClone(actionMenu.lead)}
          >
            <span>Clone Lead</span>
            <Copy size={16} />
          </button>
          <button
            type="button"
            className="lead-action-item lead-action-item-danger"
            role="menuitem"
            onClick={() => {
              setDeleteLead(actionMenu.lead);
              setActionMenu(null);
            }}
          >
            <span>Delete</span>
            <Trash2 size={16} />
          </button>
        </div>
      )}

      {/* Lead 360 Slide-over Drawer */}
      <DetailDrawer
        open={Boolean(selectedLead)}
        onClose={() => setSelectedLead(null)}
        title={selectedLead ? `${selectedLead.lead_code} — ${selectedLead.title}` : ''}
        subtitle={selectedLead ? `${selectedLead.company_display_name || 'Prospect'} · Source: ${selectedLead.source}` : ''}
        badge={
          selectedLead ? (
            <>
              <StatusBadge status={selectedLead.stage} />
              <StatusBadge status={selectedLead.priority} />
            </>
          ) : null
        }
        footer={
          selectedLead ? (
            <>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => openEdit(selectedLead)}>
                <Edit2 size={14} />
                <span>Edit Lead</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setFollowupLead(selectedLead);
                  setFuSubject(`Follow up: ${selectedLead.title}`);
                  setFuDate(selectedLead.next_followup_date || new Date().toISOString().slice(0, 10));
                }}
              >
                <CalendarClock size={14} />
                <span>Schedule Followup</span>
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  setStageModalLead(selectedLead);
                  setStageNext(selectedLead.stage);
                }}
              >
                <Target size={14} />
                <span>Change Stage</span>
              </button>
            </>
          ) : null
        }
      >
        {selectedLead && (
          <>
            {drawerDataError && (
              <ErrorBanner
                message={drawerDataError}
                onRetry={() => setDrawerReloadKey((key) => key + 1)}
              />
            )}
            {selectedLead.indiamart && (
              <IndiaMartEnquiryPanel
                lead={selectedLead}
                saving={saving}
                onCalled={() => markCalled(selectedLead)}
              />
            )}
            <div className="form-grid">
              <div className="card" style={{ padding: 12 }}>
                <div className="muted" style={{ fontSize: 11, fontWeight: 600 }}>ESTIMATED VALUE</div>
                <div className="num" style={{ fontSize: 18, fontWeight: 700, marginTop: 4 }}>
                  {formatINR(selectedLead.estimated_value_inr)}
                </div>
                <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                  {selectedLead.product_lines?.length > 1
                    ? `${selectedLead.product_lines.length} product lines`
                    : selectedLead.product_lines?.length === 1
                      ? `Qty: ${formatQty(selectedLead.product_lines[0].quantity)}`
                      : selectedLead.product
                        ? `Qty: ${formatQty(selectedLead.quantity)}`
                        : 'No product quantity'}
                </div>
              </div>

              <div className="card" style={{ padding: 12 }}>
                <div className="muted" style={{ fontSize: 11, fontWeight: 600 }}>SEGMENT &amp; FOLLOWUP</div>
                <div style={{ marginTop: 5 }}>
                  <StatusBadge status={selectedLead.company_type} />
                </div>
                <div style={{ fontSize: 12, color: '#475569', marginTop: 8 }}>
                  <div className="muted" style={{ fontSize: 10, fontWeight: 650, marginBottom: 3 }}>
                    NEXT FOLLOW-UP · {selectedLead.pending_followups_count} OPEN
                  </div>
                  {drawerDataLoading ? (
                    <span>Loading follow-up details...</span>
                  ) : nextDrawerFollowup ? (
                    <>
                      <div>
                        <strong>{nextDrawerFollowup.followup_type}</strong>
                        {' · '}
                        {nextDrawerFollowup.due_date}
                        {nextDrawerFollowup.due_time ? ` · ${nextDrawerFollowup.due_time}` : ''}
                      </div>
                      <div style={{ marginTop: 2 }}>{nextDrawerFollowup.subject}</div>
                      <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
                        Assigned to {nextDrawerFollowup.assigned_to_name || 'Unassigned'}
                      </div>
                    </>
                  ) : (
                    <div>
                      {selectedLead.next_followup_date
                        ? `Date on lead: ${selectedLead.next_followup_date} · No follow-up details recorded`
                        : 'Not scheduled'}
                    </div>
                  )}
                </div>
                <div style={{ fontSize: 12, color: '#475569', marginTop: 4 }}>
                  Expected close: <strong>{selectedLead.expected_close_date || 'Not set'}</strong>
                </div>
                {selectedLead.actual_close_date && (
                  <div style={{ fontSize: 12, color: '#475569', marginTop: 4 }}>
                    Actual close: <strong>{selectedLead.actual_close_date}</strong>
                  </div>
                )}
              </div>
            </div>

            <div className="card" style={{ padding: 14 }}>
              <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>Client &amp; Product Details</div>
              <div style={{ display: 'grid', gap: 6, fontSize: 13 }}>
                <div><span className="muted">Company:</span> <strong>{selectedLead.company_display_name || '-'}</strong></div>
                <div><span className="muted">Contact:</span> <strong>{selectedLead.contact_display_name || '-'}</strong></div>
                <div><span className="muted">Additional Contacts:</span> {selectedLead.additional_contact_names?.join(', ') || '-'}</div>
                <div><span className="muted">Phone:</span> {selectedLead.contact_phone || '-'}</div>
                <div><span className="muted">Email:</span> {selectedLead.contact_email || '-'}</div>
                <div><span className="muted">Assigned To:</span> {selectedLead.assigned_to_name || '-'}</div>
                <div><span className="muted">Pipeline:</span> {selectedLead.pipeline || 'Online Leads'}</div>
                <div><span className="muted">Tags:</span> {selectedLead.tags?.length ? selectedLead.tags.join(', ') : '-'}</div>
                <div><span className="muted">Products:</span> {
                  selectedLead.product_lines?.length
                    ? selectedLead.product_lines.map((line) => `${line.product_code} ${line.product_name} × ${formatQty(line.quantity)}`).join(', ')
                    : selectedLead.product_code
                      ? `${selectedLead.product_code} — ${selectedLead.product_name} × ${formatQty(selectedLead.quantity)}`
                      : 'Custom / General'
                }</div>
              </div>
            </div>

            <div className="card" style={{ padding: 14 }}>
              <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6 }}>Notes &amp; Requirement Summary</div>
              <div style={{ fontSize: 13, color: '#334155', whiteSpace: 'pre-wrap' }}>
                {selectedLead.notes || 'No notes recorded yet.'}
              </div>
              {selectedLead.document && (
                <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid #e2e8f0', fontSize: 12 }}>
                  <div className="muted" style={{ marginBottom: 4 }}>Supporting document</div>
                  <a
                    href={selectedLead.document}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: '#1d4ed8', textDecoration: 'underline', textUnderlineOffset: 3 }}
                  >
                    {selectedLead.document.split('/').pop() || 'Open attached document'}
                  </a>
                </div>
              )}
              {selectedLead.lost_reason && (
                <div style={{ marginTop: 8, padding: 8, borderRadius: 6, backgroundColor: '#fef2f2', color: '#b91c1c', fontSize: 12 }}>
                  Lost Reason: {selectedLead.lost_reason}
                </div>
              )}
            </div>
            <div className="card" style={{ padding: 14 }}>
              <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 10 }}>Recent Activity</div>
              {drawerDataLoading ? (
                <div className="muted" style={{ fontSize: 12 }}>Loading activity...</div>
              ) : (
                <ActivityTimeline
                  logs={drawerActivity.slice(0, 8)}
                  emptyTitle="No activity yet"
                  emptyDescription="Lead updates and follow-up outcomes will appear here."
                />
              )}
            </div>
          </>
        )}
      </DetailDrawer>

      {/* Create / Edit Lead Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingLead ? `Edit ${editingLead.lead_code}` : cloneSource ? `Clone Lead: ${cloneSource.lead_code}` : 'Create New Lead'}
      >
        <form onSubmit={handleSaveLead} style={{ display: 'grid', gap: 14 }}>
          <div className="field">
            <label>Lead Title / Requirement *</label>
            <input
              className="input"
              required
              placeholder="e.g. 25 Wire-Mesh Trolleys for Chakan Hub"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
            />
          </div>

          <div className="form-grid">
            <div className="field">
              <label>Pipeline *</label>
              <SelectDropdown value={form.pipeline} onChange={(value) => setForm({ ...form, pipeline: value })}
                options={PIPELINES.map((pipeline) => ({ value: pipeline, label: pipeline }))} ariaLabel="Pipeline" />
            </div>

            <div className="field">
              <label>Assigned To *</label>
              <SelectDropdown value={form.assigned_to} onChange={(value) => setForm({ ...form, assigned_to: value })}
                placeholder="Select sales owner" options={assignableUsers.map((u) => ({ value: String(u.id), label: `${u.full_name} (${u.primary_role})` }))} ariaLabel="Assigned to" />
            </div>

            <div className="field">
              <label>Existing Company (Optional)</label>
              <SelectDropdown
                searchable
                onSearch={handleCompanySearch}
                searchLoading={companySearchLoading}
                value={form.company}
                onChange={(value) => {
                  const comp = companies.find((c) => String(c.id) === value);
                  setForm({
                    ...form,
                    company: value,
                    company_name: comp ? comp.name : form.company_name,
                    company_type: comp ? comp.company_type : form.company_type,
                    contact: '',
                    additional_contacts: [],
                  });
                }}
                options={[
                  ...(form.company && !companies.some((c) => String(c.id) === form.company)
                    ? [{ value: form.company, label: form.company_name || `Company #${form.company}`, badge: form.company_type }]
                    : []),
                  ...companies.map((c) => ({
                    value: String(c.id),
                    label: c.name,
                    badge: c.company_type,
                    subtext: [c.code, c.city].filter(Boolean).join(' · ') || undefined,
                  })),
                ]}
                placeholder="-- New / Unlisted Prospect --"
                ariaLabel="Existing company"
                footerAction={{
                  label: 'Add New Company',
                  onClick: (searchText) => {
                    setNewCompanyForm((prev) => ({
                      ...prev,
                      name: searchText || (!form.company ? form.company_name : ''),
                      company_type: form.company_type || 'Industrial',
                    }));
                    setNewCompanyModalOpen(true);
                  },
                }}
              />
            </div>

            <div className="field">
              <label>Company / Prospect Name</label>
              <input
                className="input"
                placeholder="Company or domestic client name"
                value={form.company_name}
                onChange={(e) => setForm({ ...form, company_name: e.target.value })}
              />
            </div>

            <div className="field">
              <label>Company Segment *</label>
              <SelectDropdown value={form.company_type} onChange={(value) => setForm({ ...form, company_type: value as CompanyType })}
                options={[{ value: 'Industrial', label: 'Industrial', badge: 'B2B' }, { value: 'Domestic', label: 'Domestic', badge: 'Retail' }]}
                disabled={Boolean(form.company)} ariaLabel="Company segment" />
            </div>

            <div className="field">
              <label>Primary Contact</label>
              <SelectDropdown value={form.contact} onChange={(value) => {
                  const ct = contacts.find((x) => String(x.id) === value);
                  setForm({
                    ...form,
                    contact: value,
                    contact_name: ct ? ct.full_name : form.contact_name,
                    contact_phone: ct ? ct.phone : form.contact_phone,
                    contact_email: ct ? ct.email : form.contact_email,
                  });
                }} placeholder="-- Enter Contact Manually --" options={filteredContacts.map((ct) => ({ value: String(ct.id), label: `${ct.full_name} (${ct.phone})` }))} searchable ariaLabel="Primary contact" />
            </div>

            <div className="field">
              <label>Additional Contacts</label>
              <select
                className="select"
                multiple
                size={3}
                value={form.additional_contacts}
                onChange={(e) => setForm({
                  ...form,
                  additional_contacts: Array.from(e.target.selectedOptions, (option) => option.value),
                })}
              >
                {filteredContacts
                  .filter((ct) => String(ct.id) !== form.contact)
                  .map((ct) => (
                    <option key={ct.id} value={ct.id}>{ct.full_name} ({ct.phone})</option>
                  ))}
              </select>
              <span className="muted" style={{ fontSize: 11 }}>Hold Ctrl to select more than one contact.</span>
            </div>

            <div className="field">
              <label>Contact Person{!form.contact && !form.additional_contacts.length ? ' *' : ''}</label>
              <input
                className="input"
                required={!form.contact && !form.additional_contacts.length}
                value={form.contact_name}
                onChange={(e) => setForm({ ...form, contact_name: e.target.value })}
              />
            </div>

            <div className="field">
              <label>Contact Phone</label>
              <input className="input" value={form.contact_phone} onChange={(e) => setForm({ ...form, contact_phone: e.target.value })} />
            </div>

            <div className="field">
              <label>Estimated Value (INR)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                className="input"
                value={form.estimated_value_inr}
                onChange={(e) => setForm({ ...form, estimated_value_inr: e.target.value })}
              />
            </div>

            <div className="field">
              <label>Expected Close Date</label>
              <CustomDatePicker ariaLabel="Expected close date" value={form.expected_close_date}
                onChange={(value) => setForm({ ...form, expected_close_date: value })} />
            </div>

            <div className="field">
              <label>Marketing / Lead Source *</label>
              <SelectDropdown value={form.source} onChange={(value) => setForm({ ...form, source: value })}
                options={SOURCES.map((s) => ({ value: s, label: s }))} ariaLabel="Marketing / Lead Source" />
            </div>

            <div className="field">
              <label>Stage *</label>
              <SelectDropdown value={form.stage} onChange={(value) => setForm({ ...form, stage: value as LeadStage })}
                options={STAGES.map((s) => ({ value: s, label: s }))} ariaLabel="Stage" />
            </div>

            <div className="field">
              <label>Priority</label>
              <SelectDropdown value={form.priority} onChange={(value) => setForm({ ...form, priority: value as LeadItem['priority'] })}
                options={PRIORITIES.map((p) => ({ value: p, label: p }))} ariaLabel="Priority" />
            </div>

            <div className="field">
              <label>Next Follow-up Date</label>
              <CustomDatePicker ariaLabel="Next follow-up date" value={form.next_followup_date}
                onChange={(value) => setForm({ ...form, next_followup_date: value })} />
            </div>
          </div>

          <div className="field">
            <label>Product Details</label>
            <div style={{ display: 'grid', gap: 8 }}>
              {form.product_lines.map((line, index) => (
                <div key={`product-line-${index}`} className="lead-product-editor">
                  <SelectDropdown value={line.product} placeholder="-- Custom / General Enquiry --"
                    ariaLabel={`Product ${index + 1}`} options={products.map((p) => ({ value: String(p.id), label: `${p.code} — ${p.name} (${formatINR(p.base_selling_price_inr)})` }))}
                    onChange={(value) => updateProductLines(form.product_lines.map((item, lineIndex) => (
                      lineIndex === index ? { ...item, product: value } : item
                    )))} searchable />
                  <input
                    type="number"
                    step="0.001"
                    min="0.001"
                    className="input"
                    aria-label={`Quantity for product ${index + 1}`}
                    value={line.quantity}
                    onChange={(e) => updateProductLines(form.product_lines.map((item, lineIndex) => (
                      lineIndex === index ? { ...item, quantity: e.target.value } : item
                    )))}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    aria-label={`Remove product ${index + 1}`}
                    onClick={() => updateProductLines(form.product_lines.filter((_, lineIndex) => lineIndex !== index))}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
              <div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => updateProductLines([...form.product_lines, { product: '', quantity: '1' }])}
                >
                  <Plus size={14} />
                  <span>Add Product</span>
                </button>
              </div>
            </div>
          </div>

          <div className="field">
            <label>Notes / Requirement Details</label>
            <textarea className="textarea" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>

          <div className="field">
            <label>Tags (comma-separated)</label>
            <input
              className="input"
              placeholder="Priority, Trade Show, Follow-up"
              value={form.tags}
              onChange={(e) => setForm({ ...form, tags: e.target.value })}
            />
          </div>

          <div className="field">
            <label htmlFor="lead-document">Supporting Document (Optional)</label>
            <input
              id="lead-document"
              type="file"
              accept=".pdf,.doc,.docx,.xls,.xlsx,.txt,.png,.jpg,.jpeg"
              style={{ display: 'none' }}
              onChange={(e) => setDocumentFile(e.target.files?.[0] || null)}
            />
            <label
              htmlFor="lead-document"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const dropped = e.dataTransfer.files?.[0];
                if (dropped) setDocumentFile(dropped);
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '10px 12px',
                borderRadius: 10,
                border: documentFile
                  ? '1px solid rgba(59, 130, 246, 0.55)'
                  : '1.5px dashed rgba(148, 163, 184, 0.7)',
                background: documentFile
                  ? 'rgba(239, 246, 255, 0.72)'
                  : 'rgba(248, 250, 252, 0.78)',
                backdropFilter: 'blur(8px)',
                cursor: 'pointer',
                transition: 'border-color 0.15s ease, background-color 0.15s ease',
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                <span
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 9,
                    background: documentFile
                      ? 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)'
                      : 'rgba(219, 234, 254, 0.85)',
                    color: documentFile ? '#ffffff' : '#1d4ed8',
                    border: '1px solid rgba(147, 197, 253, 0.7)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  {documentFile ? <FileText size={16} /> : <Upload size={16} />}
                </span>
                <span style={{ minWidth: 0 }}>
                  <span
                    style={{
                      display: 'block',
                      fontSize: 13,
                      fontWeight: 600,
                      color: '#0f172a',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {documentFile ? documentFile.name : 'Click or drop file to attach document'}
                  </span>
                  <span style={{ display: 'block', fontSize: 11, color: '#64748b', marginTop: 1 }}>
                    {documentFile
                      ? `${documentFile.size >= 1024 * 1024 ? `${(documentFile.size / (1024 * 1024)).toFixed(2)} MB` : `${Math.max(1, Math.round(documentFile.size / 1024))} KB`} · Ready to upload`
                      : 'PDF, Word, Excel, text, or image files up to 10 MB'}
                  </span>
                </span>
              </span>

              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                <span className="btn btn-secondary btn-sm" style={{ minHeight: 28, padding: '3px 10px', pointerEvents: 'none' }}>
                  {documentFile ? 'Change' : 'Browse'}
                </span>
                {documentFile && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    style={{ minHeight: 28, width: 28, padding: 0 }}
                    title="Remove file"
                    aria-label="Remove attached file"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setDocumentFile(null);
                      const inputEl = document.getElementById('lead-document') as HTMLInputElement | null;
                      if (inputEl) inputEl.value = '';
                    }}
                  >
                    <X size={14} />
                  </button>
                )}
              </span>
            </label>
            {!documentFile && editingLead?.document && (
              <a
                href={editingLead.document}
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: '#1d4ed8', fontSize: 12, textDecoration: 'underline', textUnderlineOffset: 3 }}
              >
                Current: {editingLead.document.split('/').pop() || 'Open attached document'}
              </a>
            )}
          </div>

          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving...' : editingLead ? 'Save Changes' : cloneSource ? 'Create Cloned Lead' : 'Create Lead'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Quick Add New Company Modal */}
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

      {/* Stage Transition Modal */}
      <Modal
        open={Boolean(stageModalLead)}
        onClose={() => setStageModalLead(null)}
        title={`Update Stage: ${stageModalLead?.lead_code || ''}`}
      >
        <form onSubmit={handleStageSubmit} style={{ display: 'grid', gap: 14 }}>
          <div className="field">
            <label>New Pipeline Stage *</label>
            <select className="select" value={stageNext} onChange={(e) => setStageNext(e.target.value as LeadStage)}>
              {STAGES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>

          {stageNext === 'Lost' && (
            <div className="field">
              <label>Lost Reason *</label>
              <input
                className="input"
                required
                placeholder="Price, competitor, delivery timeline..."
                value={lostReason}
                onChange={(e) => setLostReason(e.target.value)}
              />
            </div>
          )}

          <div className="field">
            <label>Stage Update Note</label>
            <textarea
              className="textarea"
              placeholder="Optional summary to append & log..."
              value={stageNote}
              onChange={(e) => setStageNote(e.target.value)}
            />
          </div>

          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setStageModalLead(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Updating...' : 'Update Stage'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Quick Schedule Followup Modal */}
      <Modal
        open={Boolean(followupLead)}
        onClose={() => setFollowupLead(null)}
        title={`Schedule Followup: ${followupLead?.lead_code || ''}`}
      >
        <form onSubmit={handleScheduleFollowup} style={{ display: 'grid', gap: 14 }}>
          <div className="form-grid">
            <div className="field">
              <label>Followup Type</label>
              <select className="select" value={fuType} onChange={(e) => setFuType(e.target.value as typeof fuType)}>
                <option value="Call">Call</option>
                <option value="WhatsApp">WhatsApp</option>
                <option value="Email">Email</option>
                <option value="Site Visit">Site Visit</option>
                <option value="Demo / Meeting">Demo / Meeting</option>
                <option value="Quotation Followup">Quotation Followup</option>
              </select>
            </div>
            <div className="field">
              <label>Due Date *</label>
              <CustomDatePicker ariaLabel="Followup due date" value={fuDate} onChange={setFuDate} />
            </div>
            <div className="field">
              <label>Time</label>
              <CustomTimePicker ariaLabel="Follow-up time" value={fuTime} onChange={setFuTime} />
            </div>
          </div>

          <div className="field">
            <label>Subject / Action *</label>
            <input className="input" required value={fuSubject} onChange={(e) => setFuSubject(e.target.value)} />
          </div>

          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setFollowupLead(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Scheduling...' : 'Schedule Followup'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(noteLead)}
        onClose={() => setNoteLead(null)}
        title={`Add Notes${noteLead ? `: ${noteLead.lead_code}` : ''}`}
      >
        <form onSubmit={handleAddLeadNote} style={{ display: 'grid', gap: 14 }}>
          <div className="field">
            <label htmlFor="lead-action-note">Note *</label>
            <textarea
              id="lead-action-note"
              className="textarea"
              rows={5}
              required
              value={noteText}
              onChange={(event) => setNoteText(event.target.value)}
              placeholder="Record the latest customer update..."
            />
          </div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setNoteLead(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={noteSaving}>
              {noteSaving ? 'Saving...' : 'Add Note'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(tagLead)}
        onClose={() => setTagLead(null)}
        title={`Add Tags${tagLead ? `: ${tagLead.lead_code}` : ''}`}
      >
        <form onSubmit={handleSaveLeadTags} style={{ display: 'grid', gap: 14 }}>
          <div className="field">
            <label htmlFor="lead-action-tags">Tags</label>
            <input
              id="lead-action-tags"
              className="input"
              value={tagText}
              onChange={(event) => setTagText(event.target.value)}
              placeholder="Priority, Trade Show, Follow-up"
            />
            <span className="muted" style={{ fontSize: 11 }}>Separate tags with commas. Clear the field to remove all tags.</span>
          </div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setTagLead(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={tagSaving}>
              {tagSaving ? 'Saving...' : 'Save Tags'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(quotationLead)}
        onClose={() => setQuotationLead(null)}
        title={`Create Quotation${quotationLead ? `: ${quotationLead.lead_code}` : ''}`}
      >
        {quotationLoading ? (
          <LoadingState label="Loading projects and units..." />
        ) : (
          <>
            {quotationError && (
              <ErrorBanner
                message={quotationError}
                onRetry={() => {
                  if (quotationLead) void openCreateQuotation(quotationLead);
                }}
              />
            )}
            <form onSubmit={handleCreateQuotation} style={{ display: 'grid', gap: 14 }}>
              <div className="field">
                <label htmlFor="lead-quote-project">Existing Project *</label>
                <select
                  id="lead-quote-project"
                  className="select"
                  required
                  value={quotationForm.project}
                  disabled={!quotationProjectsForLead.length}
                  onChange={(event) => setQuotationForm({ ...quotationForm, project: event.target.value })}
                >
                  <option value="">Select a project</option>
                  {quotationProjectsForLead.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.project_code} — {project.title}
                    </option>
                  ))}
                </select>
                <span className="muted" style={{ fontSize: 11 }}>
                  {quotationProjectsForLead.length
                    ? 'The quotation will use this project’s customer.'
                    : quotationLead?.company
                      ? 'No existing project is linked to this lead’s company.'
                      : 'Create a project before creating a quotation.'}
                </span>
              </div>
              <div className="field">
                <label>Customer</label>
                <input className="input" readOnly value={selectedQuotationProject?.customer_name || ''} placeholder="Choose a project first" />
              </div>
              <div className="field">
                <label htmlFor="lead-quote-title">Quotation Title *</label>
                <input
                  id="lead-quote-title"
                  className="input"
                  required
                  maxLength={200}
                  value={quotationForm.title}
                  onChange={(event) => setQuotationForm({ ...quotationForm, title: event.target.value })}
                />
              </div>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="lead-quote-product">Product</label>
                  <select
                    id="lead-quote-product"
                    className="select"
                    value={quotationForm.product}
                    onChange={(event) => {
                      const productId = event.target.value;
                      const product = products.find((item) => String(item.id) === productId);
                      setQuotationForm({
                        ...quotationForm,
                        product: productId,
                        unit: product ? String(product.unit) : quotationForm.unit,
                      });
                    }}
                  >
                    <option value="">Custom / General</option>
                    {products.map((product) => (
                      <option key={product.id} value={product.id}>{product.code} — {product.name}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="lead-quote-quantity">Quantity *</label>
                  <input
                    id="lead-quote-quantity"
                    className="input"
                    type="number"
                    min="0.001"
                    step="0.001"
                    required
                    value={quotationForm.quantity}
                    onChange={(event) => setQuotationForm({ ...quotationForm, quantity: event.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor="lead-quote-unit">Unit *</label>
                  <select
                    id="lead-quote-unit"
                    className="select"
                    required
                    value={quotationForm.unit}
                    disabled={Boolean(quotationForm.product)}
                    onChange={(event) => setQuotationForm({ ...quotationForm, unit: event.target.value })}
                  >
                    <option value="">Select a unit</option>
                    {quotationUnits.map((unit) => (
                      <option key={unit.id} value={unit.id}>{unit.code} — {unit.name}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="lead-quote-price">Selling Price (INR) *</label>
                  <input
                    id="lead-quote-price"
                    className="input"
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                    value={quotationForm.selling_price_inr}
                    onChange={(event) => setQuotationForm({ ...quotationForm, selling_price_inr: event.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor="lead-quote-delivery">Promised Delivery Date</label>
                  <CustomDatePicker
                    ariaLabel="Promised Delivery Date"
                    value={quotationForm.promised_delivery_date}
                    onChange={(val) => setQuotationForm({ ...quotationForm, promised_delivery_date: val })}
                  />
                </div>
              </div>
              {quotationLead?.product_lines && quotationLead.product_lines.length > 1 && (
                <span className="muted" style={{ fontSize: 11 }}>
                  This quotation supports one product. Select the item to quote; other lead products remain unchanged.
                </span>
              )}
              <div className="field">
                <label htmlFor="lead-quote-notes">Notes</label>
                <textarea
                  id="lead-quote-notes"
                  className="textarea"
                  rows={3}
                  value={quotationForm.notes}
                  onChange={(event) => setQuotationForm({ ...quotationForm, notes: event.target.value })}
                />
              </div>
              <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setQuotationLead(null)}>Cancel</button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={quotationSaving || !quotationProjectsForLead.length || !quotationUnits.length}
                >
                  {quotationSaving ? 'Creating...' : 'Create Draft Quotation'}
                </button>
              </div>
            </form>
          </>
        )}
      </Modal>

      <Modal
        open={Boolean(deleteLead)}
        onClose={() => setDeleteLead(null)}
        title={`Delete Lead${deleteLead ? `: ${deleteLead.lead_code}` : ''}`}
      >
        <div style={{ display: 'grid', gap: 16 }}>
          <p style={{ margin: 0, fontSize: 13, color: '#475569' }}>
            Delete this lead? Its follow-up history will be retained without the lead link. This action cannot be undone.
          </p>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setDeleteLead(null)}>Cancel</button>
            <button type="button" className="btn btn-danger" disabled={deleteSaving} onClick={handleDeleteLead}>
              {deleteSaving ? 'Deleting...' : 'Delete Lead'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
