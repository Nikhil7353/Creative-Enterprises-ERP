import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlarmClock,
  CalendarClock,
  ChevronRight,
  Edit2,
  Factory,
  FileText,
  Kanban,
  List,
  Mail,
  Megaphone,
  MessageSquare,
  MoreVertical,
  Copy,
  PhoneCall,
  PlugZap,
  Plus,
  Target,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import { api } from '../../api/client';
import { callByText, shortDateTime } from './indiamart';
import { QuickContactModal, QuickSourceModal, useLeadSources } from './QuickAddDialogs';
import { CompanyMatches, LeadOverlapNotice, useCompanyCheck, useLeadOverlap, type CompanyMatch } from './DuplicateCheck';
import { PaymentReceiptDialog } from './PaymentReceiptDialog';
import { WorkProgressCard, WorkProgressLine } from './WorkProgress';
import { LeadDocumentPicker, LeadDocuments } from './LeadDocuments';
import { LeadDesignCard } from '../design/pages';
import { LeadTimeline } from './LeadTimeline';
import { CallAttempts, CallRuleNote } from './CallRule';
import { DEAL_STAGES, DealCardLine, DealSummaryCard, DealTermsFields, DeliveryLine, dealPayload, dealProblems, dealServerErrors, initialDeal, type DealState } from './DealTerms';
import {
  FollowupChip,
  OwnerInitials,
  PhoneLink,
  PriorityTag,
  STAGE_TONE,
  WhatsAppGlyph,
  formatDate,
  formatDateTime,
  isFollowupOverdue,
  isOpenLead,
  leadMenuItems,
  localToday,
  telHref,
  useCanDial,
  useCopyPhone,
  useNarrowScreen,
  whatsappHref,
  type LeadMenuAction,
} from './leadUi';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  DataTable,
  CustomDatePicker,
  CustomTimePicker,
  DetailDrawer,
  ErrorBanner,
  FilterBar,
  LoadingState,
  Modal,
  PageHeader,
  SelectDropdown,
  TabPills,
  ViewToggle,
  formatINR,
  formatINRShort,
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
  UserSummary,
} from '../../types/erp';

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

const PIPELINES = ['Online Leads'];
const PRIORITIES: Array<LeadItem['priority']> = ['Low', 'Medium', 'High', 'Urgent'];

/** One product row. `price` is for this lead only; the catalogue keeps its own. */
const blankLine = () => ({ product: '', quantity: '1', price: '', custom_name: '', custom: false });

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
  product_lines: [blankLine()],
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

const LOST_REASONS = ['Price', 'Competitor', 'Delivery time', 'No response', 'Requirement cancelled'];
const FOLLOWUP_TYPES = ['Call', 'WhatsApp', 'Email', 'Site Visit', 'Demo / Meeting', 'Quotation Followup'] as const;
type FollowupType = (typeof FOLLOWUP_TYPES)[number];
const CLOSED_STAGES: LeadStage[] = ['Won', 'Lost'];
type LeadForm = typeof emptyForm;

/** "7899.00" → "7899", "99.50" → "99.5", nothing or zero → "". For editable boxes. */
const plain = (value: string | number | null | undefined) => (Number(value) > 0 ? String(Math.round(Number(value) * 100) / 100) : '');
/** "107500.00" → "1,07,500": no decimals unless there are paise. */
const formatPrice = (value: string | number | null | undefined) => Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
/** Quantities are whole numbers; an older lead saved as 1.002 opens as 1. */
const wholeQty = (value: string | null | undefined) => String(Math.max(1, Math.round(Number(value) || 1)));

/** Required lead fields, with the message shown under each one when it is left empty. */
function leadFormProblems(form: LeadForm): Record<string, string> {
  const problems: Record<string, string> = {};
  if (!form.title.trim()) problems.title = 'Enter what the customer needs.';
  if (!form.company_type) problems.company_type = 'Choose Industrial or Domestic.';
  if (!form.contact && !form.additional_contacts.length && !form.contact_name.trim()) {
    problems.contact_name = 'Pick a contact or type a name.';
  }
  if (!form.source) problems.source = 'Choose where this lead came from.';
  if (!form.stage) problems.stage = 'Choose a stage.';
  if (!form.priority) problems.priority = 'Choose a priority.';
  if (!form.assigned_to) problems.assigned_to = 'Choose who owns this lead.';
  if (!form.pipeline) problems.pipeline = 'Choose a pipeline.';
  if (form.product_lines.some((line) => (line.custom ? line.custom_name.trim() : line.product) && !(Number(line.quantity) >= 1))) {
    problems.product_lines = 'Enter a quantity of 1 or more for each product.';
  }
  return problems;
}

function FieldError({ message }: { message?: string }) {
  return message ? <span className="field-error" role="alert">{message}</span> : null;
}

export function SalesLeadsPage() {
  const { user } = useAuth();
  const { showSuccess, showError } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const [leads, setLeads] = useState<LeadItem[]>([]);
  const [companies, setCompanies] = useState<CompanyItem[]>([]);
  const [contacts, setContacts] = useState<SalesContactItem[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const isOwner = Boolean(user?.roles.includes('Owner'));
  const isNarrow = useNarrowScreen();
  const canDial = useCanDial(); // phone/tablet: tel: links; computer: copy the number instead
  const copyPhone = useCopyPhone();
  const [viewMode, setViewMode] = useState<'BOARD' | 'TABLE'>('BOARD');
  const [stageFilter, setStageFilter] = useState<string>('ALL');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [sourceFilter, setSourceFilter] = useState<string>('ALL');
  const [ownerFilter, setOwnerFilter] = useState<string>('ALL');
  const [quickFilter, setQuickFilter] = useState<'ALL' | 'OVERDUE' | 'HOT'>('ALL');
  const [openClosedColumns, setOpenClosedColumns] = useState<LeadStage[]>([]);
  const [search, setSearch] = useState('');
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  const [selectedLead, setSelectedLead] = useState<LeadItem | null>(null);
  const [drawerFollowups, setDrawerFollowups] = useState<FollowUpItem[]>([]);
  const [drawerActivity, setDrawerActivity] = useState<AuditLogItem[]>([]);
  const [drawerDataLoading, setDrawerDataLoading] = useState(false);
  const [drawerDataError, setDrawerDataError] = useState('');
  const [drawerReloadKey, setDrawerReloadKey] = useState(0);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingLead, setEditingLead] = useState<LeadItem | null>(null);
  const [form, setForm] = useState({ ...emptyForm });
  const [documentFiles, setDocumentFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);

  const { sources: SOURCES, add: addSource } = useLeadSources();
  const [quickSource, setQuickSource] = useState<string | null>(null);
  const [quickContact, setQuickContact] = useState<string | null>(null);
  const [receiptLead, setReceiptLead] = useState<LeadItem | null>(null);
  const [quickContactIsOther, setQuickContactIsOther] = useState(false); // opened from "Other contacts"
  const [newCompanyModalOpen, setNewCompanyModalOpen] = useState(false);
  const [savingCompany, setSavingCompany] = useState(false);
  const [companySearchLoading, setCompanySearchLoading] = useState(false);
  const [newCompanyForm, setNewCompanyForm] = useState({
    name: '',
    company_type: 'Industrial' as CompanyType,
    city: 'Pune',
    phone: '',
    email: '',
  });

  const companyCheck = useCompanyCheck(newCompanyForm, newCompanyModalOpen);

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
      pickCompany(created, String(created.id));
      setNewCompanyModalOpen(false);
      setNewCompanyForm({ name: '', company_type: 'Industrial', city: 'Pune', phone: '', email: '' });
      showSuccess(`${created.name} added as ${created.code} and selected.`);
    } catch (err) {
      if (!companyCheck.take(err)) showError(err instanceof Error ? err.message : 'Unable to create company.');
    } finally {
      setSavingCompany(false);
    }
  }

  const [stageModalLead, setStageModalLead] = useState<LeadItem | null>(null);
  const [stageNext, setStageNext] = useState<LeadStage>('Contacted');
  const [stageNote, setStageNote] = useState('');
  const [lostReason, setLostReason] = useState('');
  const [stageDeal, setStageDeal] = useState<DealState | null>(null);
  const [stageDealErrors, setStageDealErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    setStageDeal(stageModalLead ? initialDeal(stageModalLead) : null);
    setStageDealErrors({});
  }, [stageModalLead]);

  const [followupLead, setFollowupLead] = useState<LeadItem | null>(null);
  const [fuSubject, setFuSubject] = useState('');
  const [fuType, setFuType] = useState<FollowupType>('Call');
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
    const width = 232;
    const height = 480;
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

  // /sales/leads?stage=Won (from the dashboard cards) opens the table on that stage.
  useEffect(() => {
    const stage = searchParams.get('stage');
    if (!stage) return;
    if ((STAGES as string[]).includes(stage)) {
      setViewMode('TABLE');
      setStageFilter(stage);
    }
    const next = new URLSearchParams(searchParams);
    next.delete('stage');
    setSearchParams(next, { replace: true });
  }, [searchParams]);

  // /sales/leads?new=1 opens the New Lead form; &product=<id> (from the Products page)
  // puts that product on the first line, so it waits for the products to load.
  useEffect(() => {
    if (searchParams.get('new') !== '1') return;
    const productId = searchParams.get('product');
    if (productId && loading) return;
    const product = productId ? products.find((item) => String(item.id) === productId) : undefined;
    openCreate(product);
    const next = new URLSearchParams(searchParams);
    next.delete('new');
    next.delete('product');
    setSearchParams(next, { replace: true });
  }, [searchParams, loading]);

  function openCreate(product?: ProductItem) {
    setEditingLead(null);
    setCloneSource(null);
    setDocumentFiles([]);
    setFormErrors({});
    const canOwn = user && (user.roles.includes('Owner') || user.roles.includes('Sales'));
    setForm({
      ...emptyForm,
      // With a single pipeline there is nothing to choose, so it is set for the user.
      pipeline: PIPELINES.length === 1 ? PIPELINES[0] : '',
      stage: 'New',
      priority: 'Medium',
      assigned_to: canOwn ? String(user!.id) : '',
      ...(product ? {
        title: `${product.name} enquiry`,
        product_lines: [{ ...blankLine(), product: String(product.id), price: plain(product.base_selling_price_inr) }],
        estimated_value_inr: plain(product.base_selling_price_inr),
      } : {}),
    });
    setModalOpen(true);
  }

  /** Change form fields and clear the red error under each one that was changed. */
  function updateForm(patch: Partial<LeadForm>) {
    setForm((current) => ({ ...current, ...patch }));
    setFormErrors((current) => {
      const keys = Object.keys(patch).filter((key) => key in current);
      if (!keys.length) return current;
      const next = { ...current };
      keys.forEach((key) => delete next[key]);
      return next;
    });
  }

  function openFollowup(lead: LeadItem) {
    setFollowupLead(lead);
    setFuSubject(`Follow up: ${lead.title}`);
    setFuDate(lead.next_followup_date && lead.next_followup_date >= localToday() ? lead.next_followup_date : localToday());
  }

  function openStage(lead: LeadItem) {
    setStageModalLead(lead);
    setStageNext(lead.stage);
    setLostReason('');
  }

  function runMenuAction(action: LeadMenuAction, lead: LeadItem) {
    setActionMenu(null);
    switch (action) {
      case 'stage': openStage(lead); break;
      case 'followup': openFollowup(lead); break;
      case 'quotation': void openCreateQuotation(lead); break;
      case 'receipt': setReceiptLead(lead); break;
      case 'note': setNoteLead(lead); setNoteText(''); break;
      case 'tags': setTagLead(lead); setTagText((lead.tags || []).join(', ')); break;
      case 'edit': openEdit(lead); break;
      case 'clone': openClone(lead); break;
      case 'delete': setDeleteLead(lead); break;
      case 'call': if (lead.contact_phone) void copyPhone(lead.contact_phone); break; // only a button on a computer
      default: break; // WhatsApp, email, and Call on a phone are plain links
    }
  }

  function toggleClosedColumn(stage: LeadStage) {
    setOpenClosedColumns((current) => (
      current.includes(stage) ? current.filter((s) => s !== stage) : [...current, stage]
    ));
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
        ? ld.product_lines.map((line) => ({
            product: line.product ? String(line.product) : '',
            quantity: wholeQty(line.quantity),
            price: line.unit_price_inr != null ? String(Number(line.unit_price_inr)) : plain(cataloguePrice(line.product)),
            custom_name: line.product ? '' : line.custom_name || '',
            custom: !line.product && Boolean(line.custom_name),
          }))
        : ld.product
          ? [{ ...blankLine(), product: String(ld.product), quantity: wholeQty(ld.quantity), price: plain(cataloguePrice(ld.product)) }]
          : [blankLine()],
      estimated_value_inr: plain(ld.estimated_value_inr),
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
    setDocumentFiles([]);
    setFormErrors({});
    setForm(formFromLead(ld));
    setModalOpen(true);
  }

  function openClone(ld: LeadItem) {
    setActionMenu(null);
    setEditingLead(null);
    setCloneSource(ld);
    setDocumentFiles([]);
    setFormErrors({});
    setForm({
      ...formFromLead(ld),
      stage: 'New',
      next_followup_date: '',
      expected_close_date: '',
    });
    setModalOpen(true);
  }

  /** Who to talk to at a company: its saved contact, else the company's own details, else the person on its latest lead. */
  function contactFor(company: CompanyItem) {
    const theirs = contacts.filter((c) => c.company === company.id);
    const saved = theirs.find((c) => c.is_primary) || theirs[0];
    if (saved) return { contact: String(saved.id), contact_name: saved.full_name, contact_phone: saved.phone, contact_email: saved.email };
    if (company.contact_person || company.phone) {
      return { contact: '', contact_name: company.contact_person || '', contact_phone: company.phone || '', contact_email: company.email || '' };
    }
    const last = leads
      .filter((l) => l.company === company.id && (l.contact_name || l.contact_phone))
      .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    return { contact: '', contact_name: last?.contact_name || '', contact_phone: last?.contact_phone || '', contact_email: last?.contact_email || '' };
  }

  function addOtherContact(id: string) {
    setForm((prev) => (prev.contact === id || prev.additional_contacts.includes(id) ? prev : { ...prev, additional_contacts: [...prev.additional_contacts, id] }));
  }

  function pickCompany(company: CompanyItem | undefined, value: string) {
    setForm((prev) => {
      // A name typed before any company was picked is the salesperson's own; anything else belonged to the old company.
      const typed = !prev.company && !prev.contact && Boolean(prev.contact_name.trim() || prev.contact_phone.trim());
      const nobody = { contact: '', contact_name: '', contact_phone: '', contact_email: '' };
      return {
        ...prev,
        company: value,
        company_name: company ? company.name : prev.company_name,
        company_type: company ? company.company_type : prev.company_type,
        additional_contacts: [],
        ...(typed ? {} : company ? contactFor(company) : nobody),
      };
    });
    setFormErrors(({ contact_name: _name, company_type: _type, ...rest }) => rest);
  }

  function cataloguePrice(productId: number | string | null) {
    return products.find((item) => String(item.id) === String(productId))?.base_selling_price_inr;
  }

  const overlap = useLeadOverlap({
    company: form.company, company_name: form.company ? '' : form.company_name, contact_phone: form.contact_phone,
    company_type: form.company_type, assigned_to: form.assigned_to,
  }, modalOpen && !editingLead);

  /** Use a company the duplicate check found, instead of typing it again. */
  function chooseMatch(match: CompanyMatch) {
    setCompanies((prev) => (prev.some((c) => c.id === match.id) ? prev : [match as unknown as CompanyItem, ...prev]));
    pickCompany(match as unknown as CompanyItem, String(match.id));
  }

  function updateProductLines(productLines: typeof form.product_lines) {
    const estimatedValue = productLines.reduce((total, line) => total + Number(line.price || (line.custom ? 0 : cataloguePrice(line.product)) || 0) * Number(line.quantity || 0), 0);
    setForm((current) => ({
      ...current,
      product_lines: productLines,
      estimated_value_inr: estimatedValue > 0 ? plain(estimatedValue) : current.estimated_value_inr,
    }));
  }

  async function handleSaveLead(e: React.FormEvent) {
    e.preventDefault();
    const problems = leadFormProblems(form);
    setFormErrors(problems);
    if (Object.keys(problems).length) {
      const count = Object.keys(problems).length;
      showError(`${count} required field${count === 1 ? ' is' : 's are'} missing. They are marked in red.`);
      return;
    }
    if (overlap.blocked) {
      showError('Someone may already be working with this customer. See the note under Customer.');
      document.querySelector('.lead-form .dup-box')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    setSaving(true);
    try {
      const productLines = form.product_lines
        .filter((line) => (line.custom ? line.custom_name.trim() : line.product) && Number(line.quantity) > 0)
        .map((line) => ({
          product: line.custom ? null : Number(line.product),
          custom_name: line.custom ? line.custom_name.trim() : '',
          quantity: String(Number(line.quantity)),
          unit_price_inr: line.price === '' ? null : Number(line.price).toFixed(2),
        }));
      const firstProductLine = productLines.find((line) => line.product !== null);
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
        confirm_duplicate: overlap.confirmed,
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
      if (documentFiles.length) {
        const multipart = new FormData();
        Object.entries(payload).forEach(([key, value]) => {
          multipart.append(
            key,
            value === null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value),
          );
        });
        documentFiles.forEach((file) => multipart.append('documents', file));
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
      overlap.take(err); // shows who it is, under Customer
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
    const withDeal = DEAL_STAGES.includes(stageNext) && stageDeal;
    const withReceived = stageNext === 'Won';
    if (withDeal && stageDeal) {
      const problems = dealProblems(stageDeal, stageModalLead, withReceived);
      setStageDealErrors(problems);
      if (Object.keys(problems).length) return;
    }
    setSaving(true);
    try {
      await api.post(`/sales/crm/leads/${stageModalLead.id}/change_stage/`, {
        stage: stageNext,
        lost_reason: lostReason.trim(),
        notes: stageNote.trim(),
        ...(withDeal && stageDeal ? { deal: dealPayload(stageDeal, withReceived, stageNext === 'Won') } : {}),
      });
      showSuccess(`${stageModalLead.lead_code} moved to ${stageNext}.`);
      setStageModalLead(null);
      setStageNote('');
      setLostReason('');
      await loadAll();
      setDrawerReloadKey((key) => key + 1);
    } catch (err) {
      const mapped = dealServerErrors(err);
      if (Object.keys(mapped).length) setStageDealErrors(mapped);
      else showError(err instanceof Error ? err.message : 'Unable to change lead stage.');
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

  function openCreateQuotation(lead: LeadItem) {
    // One quotation form for the whole app: the Quotations page, with this lead filled in.
    setActionMenu(null);
    navigate(`/sales/quotations?new=1&lead=${lead.id}`);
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

  const searchDigits = search.replace(/\D/g, '');
  const matchesFilters = (ld: LeadItem, skipQuick = false) => {
    if (typeFilter !== 'ALL' && ld.company_type !== typeFilter) return false;
    if (sourceFilter !== 'ALL' && ld.source !== sourceFilter) return false;
    if (ownerFilter !== 'ALL' && String(ld.assigned_to ?? '') !== ownerFilter) return false;
    if (!skipQuick && quickFilter === 'OVERDUE' && !isFollowupOverdue(ld)) return false;
    if (!skipQuick && quickFilter === 'HOT' && !(isOpenLead(ld) && (ld.priority === 'High' || ld.priority === 'Urgent'))) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      const lineProductNames = ld.product_lines?.map((line) => line.product_name).join(' ') || '';
      const additionalContactNames = ld.additional_contact_names?.join(' ') || '';
      const hay = `${ld.lead_code} ${ld.title} ${ld.company_display_name} ${ld.contact_display_name} ${additionalContactNames} ${ld.product_name} ${lineProductNames} ${(ld.tags || []).join(' ')}`.toLowerCase();
      // Phone numbers are matched on digits alone, so "98220 41567" finds "+91-9822041567".
      const phoneHit = searchDigits.length >= 3 && (ld.contact_phone || '').replace(/\D/g, '').includes(searchDigits);
      if (!hay.includes(q) && !phoneHit) return false;
    }
    return true;
  };
  const filtered = leads.filter((ld) => {
    if (viewMode === 'TABLE' && stageFilter !== 'ALL' && ld.stage !== stageFilter) return false;
    return matchesFilters(ld);
  });
  const baseForQuick = leads.filter((ld) => matchesFilters(ld, true));
  const overdueCount = baseForQuick.filter(isFollowupOverdue).length;
  const hotCount = baseForQuick.filter((ld) => isOpenLead(ld) && (ld.priority === 'High' || ld.priority === 'Urgent')).length;
  const openLeads = filtered.filter(isOpenLead);
  const openValue = openLeads.reduce((sum, ld) => sum + Number(ld.value_inr || 0), 0);

  const filteredContacts = form.company
    ? contacts.filter((c) => String(c.company || '') === form.company)
    : contacts;
  const assignableUsers = users.filter((u) => u.roles.includes('Owner') || u.roles.includes('Sales'));
  const nextDrawerFollowup = drawerFollowups
    .filter((followup) => followup.status === 'Pending' || followup.status === 'Rescheduled')
    .sort((a, b) => `${a.due_date} ${a.due_time}`.localeCompare(`${b.due_date} ${b.due_time}`))[0];
  const ownerOptions = users.filter((u) => u.roles.includes('Owner') || u.roles.includes('Sales'));

  const renderMenuTrigger = (ld: LeadItem, className = 'lead-action-trigger') => (
    <button
      type="button"
      className={className}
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
  );

  /** Computer only: the contact's number with a copy mark, e.g. "07353287875 ⧉". */
  const renderPhoneLine = (ld: LeadItem) => (
    !canDial && telHref(ld.contact_phone) ? (
      <div className="lead-card-phone" onClick={(e) => e.stopPropagation()}>
        <PhoneLink phone={ld.contact_phone} />
      </div>
    ) : null
  );

  const renderCallButton = (ld: LeadItem) => {
    const href = telHref(ld.contact_phone);
    // On a computer the number itself is shown (renderPhoneLine) and copies on click; the call button is phone-only.
    if (!href || !canDial) return null;
    return (
      <a
        className="lead-call-btn"
        href={href}
        title={`Call ${ld.contact_phone}`}
        aria-label={`Call ${ld.contact_display_name || ld.contact_phone}`}
        onClick={(e) => e.stopPropagation()}
      >
        <PhoneCall size={13} />
      </a>
    );
  };

  return (
    <div>
      <PageHeader
        title="Leads"
        meta={
          !loading && (
            <span className="lead-summary">
              <strong>{openLeads.length} open</strong>
              {' · '}{formatINRShort(openValue)} in pipeline
              {overdueCount > 0 && (
                <>
                  {' · '}
                  <button type="button" className="lead-summary-overdue" onClick={() => setQuickFilter('OVERDUE')}>
                    {overdueCount} follow-up{overdueCount === 1 ? '' : 's'} overdue
                  </button>
                </>
              )}
            </span>
          )
        }
        actions={
          <button type="button" className="btn btn-primary" onClick={() => openCreate()}>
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

      <FilterBar
        tabs={viewMode === 'TABLE' ? (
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
        ) : undefined}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search name, company, phone, product..."
        activeFilters={[typeFilter !== 'ALL', sourceFilter !== 'ALL', ownerFilter !== 'ALL', quickFilter !== 'ALL'].filter(Boolean).length}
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
            {isOwner && (
              <SelectDropdown
                ariaLabel="Filter by owner"
                icon={UserRound}
                value={ownerFilter}
                defaultValue="ALL"
                minWidth={150}
                onChange={setOwnerFilter}
                options={[
                  { value: 'ALL', label: 'All Owners' },
                  ...ownerOptions.map((u) => ({ value: String(u.id), label: u.full_name })),
                ]}
              />
            )}
            <div className="lead-quick-filters" role="group" aria-label="Quick filters">
              <button
                type="button"
                className={`lead-quick-chip lead-quick-overdue${quickFilter === 'OVERDUE' ? ' active' : ''}`}
                aria-pressed={quickFilter === 'OVERDUE'}
                onClick={() => setQuickFilter((q) => (q === 'OVERDUE' ? 'ALL' : 'OVERDUE'))}
              >
                Overdue · {overdueCount}
              </button>
              <button
                type="button"
                className={`lead-quick-chip lead-quick-hot${quickFilter === 'HOT' ? ' active' : ''}`}
                aria-pressed={quickFilter === 'HOT'}
                onClick={() => setQuickFilter((q) => (q === 'HOT' ? 'ALL' : 'HOT'))}
              >
                High &amp; Urgent · {hotCount}
              </button>
            </div>
          </>
        }
        rightSlot={
          <>
            <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>
              {filtered.length} leads · {formatINRShort(filtered.reduce((a, b) => a + Number(b.value_inr || 0), 0))}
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
        <div className="kanban-grid lead-board">
          {STAGES.map((stage) => {
            const colLeads = filtered.filter((l) => l.stage === stage);
            const colTotal = colLeads.reduce((acc, r) => acc + Number(r.value_inr || 0), 0);
            const tone = STAGE_TONE[stage];
            // Won and Lost are results, not work: they fold into slim columns until opened.
            if (CLOSED_STAGES.includes(stage) && !openClosedColumns.includes(stage)) {
              return (
                <button
                  key={stage}
                  type="button"
                  className={`lead-col-folded stage-${tone}`}
                  onClick={() => toggleClosedColumn(stage)}
                  aria-label={`Show ${stage} leads (${colLeads.length})`}
                >
                  <span className="lead-col-folded-name">{stage}</span>
                  <span className="lead-col-folded-count num">{colLeads.length}</span>
                  <span className="lead-col-folded-total num">{formatINRShort(colTotal)}</span>
                  <span className="lead-col-folded-open">Open <ChevronRight size={12} aria-hidden="true" /></span>
                </button>
              );
            }
            return (
              <div key={stage} className={`kanban-col lead-col stage-${tone}`}>
                <div className="kanban-col-header lead-col-header">
                  <span className="lead-col-name">
                    {stage} <span className="lead-col-count">{colLeads.length}</span>
                  </span>
                  <span className="lead-col-total num">{formatINRShort(colTotal)}</span>
                  {CLOSED_STAGES.includes(stage) && (
                    <button type="button" className="lead-col-fold" onClick={() => toggleClosedColumn(stage)} aria-label={`Fold ${stage} column`}>
                      <X size={13} />
                    </button>
                  )}
                </div>

                <div className="kanban-col-body">
                  {colLeads.length === 0 ? (
                    <div className="lead-col-empty">No leads</div>
                  ) : (
                    colLeads.map((ld) => (
                      <div
                        key={ld.id}
                        className="kanban-card lead-card"
                        role="button"
                        tabIndex={0}
                        onClick={() => setSelectedLead(ld)}
                        onKeyDown={(e) => {
                          if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                            e.preventDefault();
                            setSelectedLead(ld);
                          }
                        }}
                      >
                        <div className="lead-card-top">
                          <PriorityTag priority={ld.priority} />
                          <span className="lead-card-menu-wrap" onClick={(e) => e.stopPropagation()}>{renderMenuTrigger(ld, 'lead-card-menu')}</span>
                        </div>
                        <div className="lead-card-title">{ld.title}</div>
                        <div className="lead-card-company">{ld.company_display_name || 'Prospect'}</div>
                        <div className="lead-card-meta">
                          {[ld.contact_display_name, ld.company_type, ld.source].filter(Boolean).join(' · ')}
                        </div>
                        {renderPhoneLine(ld)}
                        <div className="lead-card-code">{ld.lead_code}</div>
                        {ld.indiamart && !ld.indiamart.contacted && ld.stage === 'New' && <LeadSourceLine ld={ld} />}
                        <DealCardLine lead={ld} />
                        <WorkProgressLine lead={ld} />
                        <DeliveryLine lead={ld} />
                        {isOpenLead(ld) && (
                          <div className="lead-card-next">
                            Next <FollowupChip date={ld.next_followup_date} />
                          </div>
                        )}
                        <div className="lead-card-foot">
                          <strong className="num" title={formatINR(ld.value_inr)}>{formatINRShort(ld.value_inr)}</strong>
                          {isOwner && <OwnerInitials name={ld.assigned_to_name} />}
                          {renderCallButton(ld)}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : isNarrow ? (
        <div className="lead-mobile-list">
          {filtered.length === 0 ? (
            <div className="lead-col-empty">No leads match your filter.</div>
          ) : (
            filtered.map((ld) => (
              <div
                key={ld.id}
                className="lead-mobile-card"
                role="button"
                tabIndex={0}
                onClick={() => setSelectedLead(ld)}
                onKeyDown={(e) => {
                  if (e.target === e.currentTarget && e.key === 'Enter') setSelectedLead(ld);
                }}
              >
                <div className="lead-mobile-head">
                  <span className="lead-card-title">{ld.title}</span>
                  <strong className="num">{formatINR(ld.value_inr)}</strong>
                </div>
                <div className="lead-card-meta">
                  {[ld.company_display_name || 'Prospect', ld.contact_display_name].filter(Boolean).join(' · ')}
                </div>
                {renderPhoneLine(ld)}
                <WorkProgressLine lead={ld} />
                <DeliveryLine lead={ld} />
                <div className="lead-mobile-foot">
                  <span className={`lead-stage-chip stage-${STAGE_TONE[ld.stage]}`}>
                    <PriorityTag priority={ld.priority} compact /> {ld.stage}
                  </span>
                  {isOpenLead(ld) && <FollowupChip date={ld.next_followup_date} />}
                  <span className="lead-mobile-actions" onClick={(e) => e.stopPropagation()}>
                    {renderCallButton(ld)}
                    {renderMenuTrigger(ld, 'lead-card-menu')}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="lead-table">
          <DataTable<LeadItem>
            rows={filtered}
            rowKey={(ld) => ld.id}
            pagination={{
              pageSize: 25,
              pageSizeOptions: [25, 50, 100],
              itemLabel: 'leads',
              resetKey: `${stageFilter}|${typeFilter}|${sourceFilter}|${ownerFilter}|${quickFilter}|${search.trim()}`,
            }}
            onRowClick={(ld) => setSelectedLead(ld)}
            emptyTitle="No leads match your filter"
            emptyDescription="Create a new lead or adjust your filters."
            emptyAction={
              <button type="button" className="btn btn-primary" onClick={() => openCreate()}>
                <Plus size={15} />
                <span>New Lead</span>
              </button>
            }
            columns={[
              {
                key: 'lead',
                header: 'Lead',
                width: isOwner ? '22%' : '24%',
                render: (ld) => (
                  <div className="lead-identification">
                    <div className="lead-title" title={ld.title}>{ld.title}</div>
                    <div className="lead-code num">
                      {ld.lead_code}
                      {!(ld.indiamart && !ld.indiamart.contacted) && ` · ${ld.source}`}
                    </div>
                    {ld.indiamart && !ld.indiamart.contacted && <LeadSourceLine ld={ld} />}
                  </div>
                ),
              },
              {
                key: 'company',
                header: 'Company',
                width: '15%',
                render: (ld) => (
                  <div>
                    {ld.company_display_name ? (
                      <div className="lead-company-name" title={ld.company_display_name}>{ld.company_display_name}</div>
                    ) : (
                      <div className="lead-empty">No company</div>
                    )}
                    {ld.company_type && <div className="lead-contact-meta">{ld.company_type}</div>}
                  </div>
                ),
              },
              {
                key: 'contact',
                header: 'Contact',
                width: '14%',
                render: (ld) =>
                  ld.contact_display_name ? (
                    <div>
                      <div className="lead-contact-name" title={ld.contact_display_name}>{ld.contact_display_name}</div>
                      <PhoneLink phone={ld.contact_phone} />
                    </div>
                  ) : (
                    <div className="lead-empty">No contact</div>
                  ),
              },
              {
                key: 'product',
                header: 'Products',
                width: '14%',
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
                      <div className="lead-product-name">
                        {first.product_name || 'Unnamed product'}
                        {!first.product && first.product_name && <span className="lead-custom-tag">Custom</span>}
                      </div>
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
                header: 'Value',
                align: 'right' as const,
                width: 112,
                render: (ld) => <span className="lead-estimated-value num">{formatINR(ld.value_inr)}</span>,
              },
              {
                key: 'stage',
                header: 'Stage',
                width: 164,
                render: (ld) => (
                  <>
                    <span className={`lead-stage-chip stage-${STAGE_TONE[ld.stage]}`}>
                      <PriorityTag priority={ld.priority} compact /> {ld.stage}
                    </span>
                    <WorkProgressLine lead={ld} />
                    <DeliveryLine lead={ld} />
                  </>
                ),
              },
              {
                key: 'followup',
                header: 'Next follow-up',
                width: 118,
                render: (ld) => (isOpenLead(ld) ? <FollowupChip date={ld.next_followup_date} /> : <span className="lead-empty">Closed</span>),
              },
              ...(isOwner
                ? [{
                    key: 'owner',
                    header: 'Owner',
                    width: 64,
                    render: (ld: LeadItem) => <OwnerInitials name={ld.assigned_to_name} />,
                  }]
                : []),
              {
                key: 'actions',
                header: '',
                width: 52,
                render: (ld) => (
                  <div className="lead-row-actions" onClick={(e) => e.stopPropagation()}>
                    {renderMenuTrigger(ld)}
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
          {leadMenuItems(actionMenu.lead, canDial).map((item) => {
            const className = `lead-action-item${item.danger ? ' lead-action-item-danger' : ''}${item.groupStart ? ' lead-action-group-start' : ''}`;
            const content = (
              <>
                {item.icon}
                <span className="lead-action-label">{item.label}</span>
                {item.disabledHint && <span className="lead-action-hint">{item.disabledHint}</span>}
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
                onClick={() => runMenuAction(item.key, actionMenu.lead)}
              >
                {content}
              </button>
            );
          })}
        </div>
      )}

      {/* Lead 360 Slide-over Drawer */}
      <DetailDrawer
        open={Boolean(selectedLead)}
        onClose={() => setSelectedLead(null)}
        title={selectedLead ? selectedLead.title : ''}
        subtitle={selectedLead ? [selectedLead.lead_code, selectedLead.company_display_name || 'Prospect', selectedLead.source].join(' · ') : ''}
        badge={
          selectedLead ? (
            <>
              <span className={`lead-stage-chip stage-${STAGE_TONE[selectedLead.stage]}`}>{selectedLead.stage}</span>
              <PriorityTag priority={selectedLead.priority} />
            </>
          ) : null
        }
        footer={
          selectedLead ? (
            <div className="lead-drawer-footer">
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => openFollowup(selectedLead)}>
                <CalendarClock size={14} />
                <span>Follow-up</span>
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setNoteLead(selectedLead); setNoteText(''); }}>
                <MessageSquare size={14} />
                <span>Add note</span>
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void openCreateQuotation(selectedLead)}>
                <FileText size={14} />
                <span>Quotation</span>
              </button>
              <button type="button" className="btn btn-primary btn-sm lead-drawer-primary" onClick={() => openStage(selectedLead)}>
                <Target size={14} />
                <span>Change stage</span>
              </button>
              {renderMenuTrigger(selectedLead, 'btn btn-secondary btn-sm lead-drawer-more')}
            </div>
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

            {selectedLead.stage === 'Won' && <LeadDesignCard leadId={selectedLead.id} />}

            <div className="lead-contact-actions">
              {telHref(selectedLead.contact_phone) && !canDial ? (
                <button
                  type="button"
                  className="lead-contact-btn lead-contact-call"
                  title={`Copy ${selectedLead.contact_phone}`}
                  onClick={() => void copyPhone(selectedLead.contact_phone)}
                >
                  <Copy size={15} /> Copy number
                </button>
              ) : telHref(selectedLead.contact_phone) ? (
                <a className="lead-contact-btn lead-contact-call" href={telHref(selectedLead.contact_phone)!}>
                  <PhoneCall size={15} /> Call
                </a>
              ) : (
                <span className="lead-contact-btn is-disabled" title="No phone number on this lead">
                  <PhoneCall size={15} /> No phone
                </span>
              )}
              {whatsappHref(selectedLead.contact_phone) ? (
                <a className="lead-contact-btn lead-contact-wa" href={whatsappHref(selectedLead.contact_phone)!} target="_blank" rel="noopener noreferrer">
                  <WhatsAppGlyph size={15} /> WhatsApp
                </a>
              ) : (
                <span className="lead-contact-btn is-disabled" title="No phone number on this lead">
                  <WhatsAppGlyph size={15} /> WhatsApp
                </span>
              )}
              {selectedLead.contact_email ? (
                <a className="lead-contact-btn" href={`mailto:${selectedLead.contact_email}`}>
                  <Mail size={15} /> Email
                </a>
              ) : (
                <span className="lead-contact-btn is-disabled" title="No email on this lead">
                  <Mail size={15} /> No email
                </span>
              )}
            </div>

            {selectedLead.indiamart && (
              <IndiaMartEnquiryPanel
                lead={selectedLead}
                saving={saving}
                onCalled={() => markCalled(selectedLead)}
              />
            )}

            {isOpenLead(selectedLead) && (() => {
              const overdue = isFollowupOverdue(selectedLead);
              return (
                <div className={`lead-next-step${overdue ? ' is-overdue' : ''}`}>
                  <div className="lead-next-step-head">
                    <span className="lead-section-label">
                      Next step
                      {selectedLead.pending_followups_count > 0 && ` · ${selectedLead.pending_followups_count} open`}
                    </span>
                    <FollowupChip date={nextDrawerFollowup?.due_date || selectedLead.next_followup_date} />
                  </div>
                  {drawerDataLoading ? (
                    <div className="muted">Loading follow-up details...</div>
                  ) : nextDrawerFollowup ? (
                    <>
                      <div className="lead-next-step-what">
                        {nextDrawerFollowup.followup_type} · {formatDateTime(nextDrawerFollowup.due_date, nextDrawerFollowup.due_time)}
                      </div>
                      <div className="lead-next-step-sub">{nextDrawerFollowup.subject}</div>
                      <div className="lead-next-step-sub muted">Assigned to {nextDrawerFollowup.assigned_to_name || 'Unassigned'}</div>
                    </>
                  ) : (
                    <div className="lead-next-step-sub">
                      {selectedLead.next_followup_date
                        ? `Follow-up date on the lead: ${formatDate(selectedLead.next_followup_date)}. No follow-up details recorded.`
                        : 'No follow-up scheduled.'}{' '}
                      <button type="button" className="lead-link-btn" onClick={() => openFollowup(selectedLead)}>Schedule one</button>
                    </div>
                  )}
                  {selectedLead.call_attempts && (
                    <div className="lead-next-step-calls">
                      <CallAttempts count={selectedLead.call_attempts.count} limit={selectedLead.call_attempts.limit} />
                      <CallRuleNote compact />
                    </div>
                  )}
                </div>
              );
            })()}

            <div className="lead-value-card">
              <div>
                <div className="lead-section-label">Estimated value</div>
                <div className="lead-value-amount num">{formatINR(selectedLead.value_inr)}</div>
                <div className="muted" style={{ fontSize: 12 }}>
                  {selectedLead.product_lines?.length > 1
                    ? `${selectedLead.product_lines.length} product lines`
                    : selectedLead.product_lines?.length === 1
                      ? `${formatQty(selectedLead.product_lines[0].quantity)} × ${selectedLead.product_lines[0].product_name}`
                      : selectedLead.product
                        ? `${formatQty(selectedLead.quantity)} × ${selectedLead.product_name}`
                        : 'Custom / general enquiry'}
                </div>
              </div>
              <div className="lead-value-dates">
                <div className="lead-section-label">{selectedLead.actual_close_date ? 'Closed' : 'Expected close'}</div>
                <div className="lead-value-date">
                  {formatDate(selectedLead.actual_close_date || selectedLead.expected_close_date) || 'Not set'}
                </div>
              </div>
            </div>

            <WorkProgressCard lead={selectedLead} onUpdated={() => { void loadAll(); setDrawerReloadKey((key) => key + 1); }} />

            <DealSummaryCard lead={selectedLead} onUpdated={() => { loadAll(); setDrawerReloadKey((key) => key + 1); }} />

            <div className="lead-details-card">
              {([
                ['Company', selectedLead.company_display_name],
                ['Segment', selectedLead.company_type],
                ['Contact', selectedLead.contact_display_name],
                ['Phone', selectedLead.contact_phone ? <PhoneLink key="p" phone={selectedLead.contact_phone} /> : ''],
                ['Email', selectedLead.contact_email],
                ['Other contacts', selectedLead.additional_contact_names?.join(', ')],
                ['Owner', selectedLead.assigned_to_name],
                ['Pipeline', selectedLead.pipeline || 'Online Leads'],
                ['Tags', selectedLead.tags?.length ? selectedLead.tags.join(', ') : ''],
              ] as Array<[string, React.ReactNode]>)
                .filter(([, value]) => Boolean(value))
                .map(([label, value]) => (
                  <div key={label} className="lead-detail">
                    <div className="lead-detail-label">{label}</div>
                    <div className="lead-detail-value">{value}</div>
                  </div>
                ))}
              <div className="lead-detail lead-detail-wide">
                <div className="lead-detail-label">Products</div>
                <div className="lead-detail-value">
                  {selectedLead.product_lines?.length
                    ? selectedLead.product_lines.map((line) => (line.product
                      ? `${line.product_code} ${line.product_name} × ${formatQty(line.quantity)}`
                      : `${line.product_name} (custom) × ${formatQty(line.quantity)}`) + (line.unit_price_inr ? ` at ₹${formatPrice(line.unit_price_inr)}` : '')).join(', ')
                    : selectedLead.product_code
                      ? `${selectedLead.product_code} — ${selectedLead.product_name} × ${formatQty(selectedLead.quantity)}`
                      : 'Custom / General'}
                </div>
              </div>
            </div>

            <div className="lead-notes-card">
              <div className="lead-section-label">Requirement &amp; notes</div>
              <div className="lead-notes-text">{selectedLead.notes || 'No notes recorded yet.'}</div>
              {selectedLead.lost_reason && (
                <div className="lead-lost-reason">Lost reason: {selectedLead.lost_reason}</div>
              )}
            </div>

            <div className="lead-notes-card">
              <div className="lead-section-label">Documents{selectedLead.documents.length > 0 ? ` (${selectedLead.documents.length})` : ''}</div>
              <LeadDocuments lead={selectedLead} canAdd onChanged={async () => { await loadAll(); setDrawerReloadKey((key) => key + 1); }} />
            </div>

            <div className="lead-notes-card">
              <div className="lead-section-label" style={{ marginBottom: 8 }}>Timeline</div>
              <LeadTimeline key={selectedLead.id} logs={drawerActivity} loading={drawerDataLoading} />
            </div>
          </>
        )}
      </DetailDrawer>

      {/* Create / Edit Lead Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingLead ? `Edit ${editingLead.lead_code}` : cloneSource ? `Clone Lead: ${cloneSource.lead_code}` : 'New lead'}
      >
        <form onSubmit={handleSaveLead} noValidate className="lead-form">
          {/* 1 · Customer */}
          <section className="lead-form-section">
            <h3 className="lead-form-heading"><span>1</span> Customer</h3>
            <div className="form-grid">
              <div className="field">
                <label>Company <span className="field-optional">(pick, or leave empty for a new prospect)</span></label>
                <SelectDropdown
                  searchable
                  onSearch={handleCompanySearch}
                  searchLoading={companySearchLoading}
                  value={form.company}
                  onChange={(value) => {
                    pickCompany(companies.find((c) => String(c.id) === value), value);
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
                  placeholder="-- New / unlisted prospect --"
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

              {!form.company && (
                <div className="field">
                  <label htmlFor="lead-company-name">Prospect name</label>
                  <input
                    id="lead-company-name"
                    className="input"
                    placeholder="Company or domestic client name"
                    value={form.company_name}
                    onChange={(e) => updateForm({ company_name: e.target.value })}
                  />
                </div>
              )}

              <div className={`field${formErrors.company_type ? ' has-error' : ''}`}>
                <label>Segment *{form.company && <span className="field-optional"> (from company)</span>}</label>
                <SelectDropdown value={form.company_type} onChange={(value) => updateForm({ company_type: value as CompanyType })}
                  options={[{ value: 'Industrial', label: 'Industrial', badge: 'B2B' }, { value: 'Domestic', label: 'Domestic', badge: 'Retail' }]}
                  disabled={Boolean(form.company)} ariaLabel="Company segment" />
                <FieldError message={formErrors.company_type} />
              </div>

              <div className="field">
                <label>Primary contact</label>
                <SelectDropdown value={form.contact} onChange={(value) => {
                    const ct = contacts.find((x) => String(x.id) === value);
                    updateForm({
                      contact: value,
                      contact_name: ct ? ct.full_name : form.contact_name,
                      contact_phone: ct ? ct.phone : form.contact_phone,
                      contact_email: ct ? ct.email : form.contact_email,
                      additional_contacts: form.additional_contacts.filter((id) => id !== value),
                    });
                  }} placeholder="-- Type the contact below --" options={filteredContacts.map((ct) => ({ value: String(ct.id), label: ct.full_name, subtext: ct.phone }))} searchable ariaLabel="Primary contact"
                  footerAction={{ label: 'Add New Contact', onClick: (searchText) => { setQuickContactIsOther(false); setQuickContact(searchText || ''); } }} />
                {form.contact && (
                  <small className="lead-contact-hint">{form.contact_phone ? <>Phone: <strong className="num">{form.contact_phone}</strong></> : 'No phone number saved for this contact'}</small>
                )}
              </div>

              <div className="field">
                <label>Other contacts</label>
                {form.additional_contacts.length > 0 && (
                  <div className="lead-chip-list">
                    {form.additional_contacts.map((id) => {
                      const ct = contacts.find((x) => String(x.id) === id);
                      return (
                        <span key={id} className="lead-chip">
                          {ct ? ct.full_name : `Contact #${id}`}
                          <button
                            type="button"
                            aria-label={`Remove ${ct ? ct.full_name : 'contact'}`}
                            onClick={() => updateForm({ additional_contacts: form.additional_contacts.filter((x) => x !== id) })}
                          >
                            <X size={12} />
                          </button>
                        </span>
                      );
                    })}
                  </div>
                )}
                <SelectDropdown
                  value=""
                  onChange={(value) => {
                    if (value && !form.additional_contacts.includes(value)) {
                      updateForm({ additional_contacts: [...form.additional_contacts, value] });
                    }
                  }}
                  placeholder="+ Add another contact"
                  highlightWhenSet={false}
                  options={filteredContacts
                    .filter((ct) => String(ct.id) !== form.contact && !form.additional_contacts.includes(String(ct.id)))
                    .map((ct) => ({ value: String(ct.id), label: ct.full_name, subtext: ct.phone }))}
                  searchable
                  ariaLabel="Add another contact"
                  footerAction={{ label: 'Add New Contact', onClick: (searchText) => { setQuickContactIsOther(true); setQuickContact(searchText || ''); } }}
                />
              </div>

              {!form.contact && (
                <>
                  <div className={`field${formErrors.contact_name ? ' has-error' : ''}`}>
                    <label htmlFor="lead-contact-name">Contact person{!form.additional_contacts.length ? ' *' : ''}</label>
                    <input
                      id="lead-contact-name"
                      className="input"
                      value={form.contact_name}
                      onChange={(e) => updateForm({ contact_name: e.target.value })}
                    />
                    <FieldError message={formErrors.contact_name} />
                  </div>
                  <div className="field">
                    <label htmlFor="lead-contact-phone">Contact phone</label>
                    <input
                      id="lead-contact-phone"
                      className="input"
                      inputMode="tel"
                      value={form.contact_phone}
                      onChange={(e) => updateForm({ contact_phone: e.target.value })}
                    />
                  </div>
                </>
              )}
            </div>
            {!editingLead && <LeadOverlapNotice check={overlap} onUse={chooseMatch} />}
          </section>

          {/* 2 · Requirement */}
          <section className="lead-form-section">
            <h3 className="lead-form-heading"><span>2</span> Requirement</h3>
            <div className={`field${formErrors.title ? ' has-error' : ''}`}>
              <label htmlFor="lead-title">Title / requirement *</label>
              <input
                id="lead-title"
                className="input"
                placeholder="e.g. 25 Wire-Mesh Trolleys for Chakan Hub"
                value={form.title}
                onChange={(e) => updateForm({ title: e.target.value })}
              />
              <FieldError message={formErrors.title} />
            </div>

            <div className="field">
              <label>Products</label>
              <div style={{ display: 'grid', gap: 8 }}>
                {form.product_lines.map((line, index) => {
                  const setLine = (patch: Partial<typeof line>) => updateProductLines(form.product_lines.map((item, lineIndex) => (
                    lineIndex === index ? { ...item, ...patch } : item
                  )));
                  const listPrice = line.custom ? '' : plain(cataloguePrice(line.product));
                  const ownPrice = listPrice !== '' && line.price !== '' && Number(line.price) !== Number(listPrice);
                  return (
                    <div key={`product-line-${index}`} className="lead-product-editor">
                      <div className="lead-line-field">
                      <span aria-hidden="true">Product</span>
                      {line.custom ? (
                        <div className="lead-custom-item">
                          <input
                            className="input"
                            aria-label={`Custom item ${index + 1}`}
                            placeholder="Describe the item, e.g. SS 304 tray trolley, 6 trays, 1200 × 600"
                            maxLength={200}
                            value={line.custom_name}
                            onChange={(e) => setLine({ custom_name: e.target.value })}
                          />
                          <span className="lead-custom-tag">Custom item</span>
                          <button type="button" className="lead-link-btn" onClick={() => setLine({ custom: false, custom_name: '', price: '' })}>
                            Pick from catalogue
                          </button>
                        </div>
                      ) : (
                        <SelectDropdown value={line.product} placeholder="Select a product…"
                          ariaLabel={`Product ${index + 1}`} options={products.filter((p) => p.is_active || String(p.id) === line.product).map((p) => ({ value: String(p.id), label: `${p.code} — ${p.name} (₹${formatPrice(p.base_selling_price_inr)})` }))}
                          onChange={(value) => setLine({ product: value, price: plain(cataloguePrice(value)) })} searchable
                          footerAction={{
                            label: 'Not in the list? Add as custom item',
                            onClick: (searchText) => setLine({ custom: true, product: '', price: '', custom_name: searchText || '' }),
                          }} />
                      )}
                      </div>
                      <div className="lead-line-field">
                        <span aria-hidden="true">Qty</span>
                        <input
                          className="input num"
                          inputMode="numeric"
                          maxLength={7}
                          aria-label={`Quantity for product ${index + 1}`}
                          value={line.quantity}
                          onChange={(e) => setLine({ quantity: e.target.value.replace(/\D/g, '') })}
                        />
                      </div>
                      <div className="lead-line-field">
                        <span aria-hidden="true">Price each (₹)</span>
                        <input
                          className={`input num${ownPrice ? ' lead-own-price' : ''}`}
                          inputMode="decimal"
                          maxLength={13}
                          placeholder={line.custom ? 'Optional' : listPrice || '0'}
                          aria-label={`Price each for product ${index + 1}, for this lead only`}
                          value={line.price}
                          onChange={(e) => { const price = e.target.value.replace(/,/g, ''); if (/^\d*\.?\d{0,2}$/.test(price)) setLine({ price }); }}
                        />
                      </div>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm lead-line-remove"
                        aria-label={`Remove product ${index + 1}`}
                        onClick={() => updateProductLines(form.product_lines.filter((_, lineIndex) => lineIndex !== index))}
                      >
                        <Trash2 size={14} />
                      </button>
                      {ownPrice && (
                        <p className="lead-line-note">
                          Price for this lead only. Catalogue price stays ₹{formatPrice(listPrice)}.
                          <button type="button" className="lead-link-btn" onClick={() => setLine({ price: listPrice })}>Use catalogue price</button>
                        </p>
                      )}
                    </div>
                  );
                })}
                <FieldError message={formErrors.product_lines} />
                <div className="lead-product-add">
                  <button
                    type="button"
                    className="lead-link-btn"
                    onClick={() => updateProductLines([...form.product_lines, blankLine()])}
                  >
                    <Plus size={14} /> Add product
                  </button>
                  <button
                    type="button"
                    className="lead-link-btn"
                    onClick={() => updateProductLines([...form.product_lines, { ...blankLine(), custom: true }])}
                  >
                    <Plus size={14} /> Add custom item
                  </button>
                </div>
              </div>
            </div>

            <div className="field lead-value-field">
              <label htmlFor="lead-value">Estimated value (₹) <span className="field-optional">· calculated from the products, you can change it</span></label>
              <input
                id="lead-value"
                inputMode="decimal"
                className="input"
                value={form.estimated_value_inr}
                onChange={(e) => { const value = e.target.value.replace(/,/g, ''); if (/^\d*\.?\d{0,2}$/.test(value)) updateForm({ estimated_value_inr: value }); }}
              />
            </div>

            <div className="field">
              <label htmlFor="lead-notes">Notes / requirement details</label>
              <textarea id="lead-notes" className="textarea" value={form.notes} onChange={(e) => updateForm({ notes: e.target.value })} />
            </div>

            <div className="field">
              <label htmlFor="lead-document">Documents <span className="field-optional">(optional)</span></label>
              {editingLead && <LeadDocuments lead={leads.find((ld) => ld.id === editingLead.id) || editingLead} onChanged={loadAll} />}
              <LeadDocumentPicker files={documentFiles} onChange={setDocumentFiles} />
            </div>
          </section>

          {/* 3 · Pipeline */}
          <section className="lead-form-section">
            <h3 className="lead-form-heading"><span>3</span> Pipeline</h3>
            <div className="form-grid lead-form-grid-3">
              <div className={`field${formErrors.source ? ' has-error' : ''}`}>
                <label>Source *</label>
                <SelectDropdown value={form.source} onChange={(value) => updateForm({ source: value })}
                  options={SOURCES.map((s) => ({ value: s, label: s }))} searchable ariaLabel="Marketing / Lead Source"
                  footerAction={{ label: 'Add New Source', onClick: (searchText) => setQuickSource(searchText || '') }} />
                <FieldError message={formErrors.source} />
              </div>
              <div className={`field${formErrors.stage ? ' has-error' : ''}`}>
                <label>Stage *</label>
                <SelectDropdown value={form.stage} onChange={(value) => updateForm({ stage: value as LeadStage })}
                  options={STAGES.map((s) => ({ value: s, label: s }))} ariaLabel="Stage" />
                <FieldError message={formErrors.stage} />
              </div>
              <div className={`field${formErrors.priority ? ' has-error' : ''}`}>
                <label>Priority *</label>
                <SelectDropdown value={form.priority} onChange={(value) => updateForm({ priority: value as LeadItem['priority'] })}
                  options={PRIORITIES.map((p) => ({ value: p, label: p }))} ariaLabel="Priority" />
                <FieldError message={formErrors.priority} />
              </div>
              <div className={`field${formErrors.assigned_to ? ' has-error' : ''}`}>
                <label>Owner *</label>
                <SelectDropdown value={form.assigned_to} onChange={(value) => updateForm({ assigned_to: value })}
                  placeholder="Select sales owner"
                  options={assignableUsers.map((u) => ({ value: String(u.id), label: u.id === user?.id ? `${u.full_name} (you)` : u.full_name, subtext: u.primary_role }))}
                  ariaLabel="Assigned to" />
                <FieldError message={formErrors.assigned_to} />
              </div>
              <div className="field">
                <label>Next follow-up</label>
                <CustomDatePicker ariaLabel="Next follow-up date" value={form.next_followup_date}
                  onChange={(value) => updateForm({ next_followup_date: value })} />
              </div>
              <div className="field">
                <label>Expected close</label>
                <CustomDatePicker ariaLabel="Expected close date" value={form.expected_close_date}
                  onChange={(value) => updateForm({ expected_close_date: value })} />
              </div>
              {(PIPELINES.length > 1 || formErrors.pipeline) && (
                <div className={`field${formErrors.pipeline ? ' has-error' : ''}`}>
                  <label>Pipeline *</label>
                  <SelectDropdown value={form.pipeline} onChange={(value) => updateForm({ pipeline: value })}
                    options={PIPELINES.map((pipeline) => ({ value: pipeline, label: pipeline }))} ariaLabel="Pipeline" />
                  <FieldError message={formErrors.pipeline} />
                </div>
              )}
            </div>
            <div className="field">
              <label htmlFor="lead-tags">Tags <span className="field-optional">(separate with commas)</span></label>
              <input
                id="lead-tags"
                className="input"
                placeholder="Priority, Trade Show, Follow-up"
                value={form.tags}
                onChange={(e) => updateForm({ tags: e.target.value })}
              />
            </div>
            {PIPELINES.length === 1 && (
              <p className="lead-form-note">Pipeline: {form.pipeline || PIPELINES[0]}, set automatically while it is the only one.</p>
            )}
          </section>

          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving...' : editingLead ? 'Save changes' : cloneSource ? 'Create cloned lead' : 'Create lead'}
            </button>
          </div>
        </form>
      </Modal>

      <QuickSourceModal
        open={quickSource !== null}
        initialName={quickSource || ''}
        onClose={() => setQuickSource(null)}
        onCreated={(name) => {
          addSource(name);
          setForm((prev) => ({ ...prev, source: name }));
          setQuickSource(null);
        }}
      />

      <QuickContactModal
        open={quickContact !== null}
        initialName={quickContact || ''}
        asOther={quickContactIsOther}
        company={form.company}
        companyName={form.company_name}
        companyType={form.company_type}
        knownContacts={contacts}
        onClose={() => setQuickContact(null)}
        onCreated={(ct) => {
          setContacts((prev) => [ct as unknown as SalesContactItem, ...prev]);
          if (quickContactIsOther) addOtherContact(String(ct.id));
          else setForm((prev) => ({
            ...prev,
            contact: String(ct.id),
            contact_name: ct.full_name,
            contact_phone: ct.phone,
            contact_email: ct.email || prev.contact_email,
          }));
          setQuickContact(null);
        }}
        onUseExisting={(id) => {
          const ct = contacts.find((c) => c.id === id);
          if (ct && quickContactIsOther) addOtherContact(String(ct.id));
          else if (ct) {
            setForm((prev) => ({
              ...prev,
              company: prev.company || (ct.company ? String(ct.company) : ''),
              contact: String(ct.id),
              contact_name: ct.full_name,
              contact_phone: ct.phone,
              contact_email: ct.email || prev.contact_email,
            }));
          }
          setQuickContact(null);
        }}
      />

      {receiptLead && (
        <PaymentReceiptDialog onClose={() => setReceiptLead(null)}
          target={{ lead: receiptLead.id, leadCode: receiptLead.lead_code, customer: receiptLead.company, customerName: receiptLead.company_display_name || '' }} />
      )}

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

          <CompanyMatches check={companyCheck} onUse={(match) => { chooseMatch(match); setNewCompanyModalOpen(false); }} />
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

      {/* Stage Transition Modal */}
      <Modal
        open={Boolean(stageModalLead)}
        onClose={() => setStageModalLead(null)}
        title={`Change stage: ${stageModalLead?.lead_code || ''}`}
      >
        <form onSubmit={handleStageSubmit} style={{ display: 'grid', gap: 14 }}>
          <div className="field">
            <label id="stage-steps-label">Move to *</label>
            <div className="lead-stage-steps" role="radiogroup" aria-labelledby="stage-steps-label">
              {STAGES.map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={stageNext === s}
                  className={`lead-stage-step stage-${STAGE_TONE[s]}${stageNext === s ? ' selected' : ''}`}
                  onClick={() => setStageNext(s)}
                >
                  {s}
                  {stageModalLead?.stage === s && <span className="lead-stage-step-now">now</span>}
                </button>
              ))}
            </div>
          </div>

          {DEAL_STAGES.includes(stageNext) && stageDeal && stageModalLead && (
            <DealTermsFields lead={stageModalLead} value={stageDeal}
              onChange={(next) => { setStageDeal(next); if (Object.keys(stageDealErrors).length) setStageDealErrors(dealProblems(next, stageModalLead, stageNext === 'Won')); }}
              errors={stageDealErrors} withReceived={stageNext === 'Won'} won={stageNext === 'Won'} />
          )}

          {stageNext === 'Lost' && (
            <div className="field">
              <label htmlFor="lead-lost-reason">Lost reason *</label>
              <div className="lead-chip-list" role="group" aria-label="Common reasons">
                {LOST_REASONS.map((reason) => (
                  <button
                    key={reason}
                    type="button"
                    className={`lead-quick-chip${lostReason === reason ? ' active' : ''}`}
                    aria-pressed={lostReason === reason}
                    onClick={() => setLostReason(reason)}
                  >
                    {reason}
                  </button>
                ))}
              </div>
              <input
                id="lead-lost-reason"
                className="input"
                required
                placeholder="Pick one above or type the reason"
                value={lostReason}
                onChange={(e) => setLostReason(e.target.value)}
              />
            </div>
          )}

          <div className="field">
            <label>Note <span className="field-optional">(optional)</span></label>
            <textarea
              className="textarea"
              placeholder="What happened? This is added to the lead's timeline."
              value={stageNote}
              onChange={(e) => setStageNote(e.target.value)}
            />
          </div>

          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setStageModalLead(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Updating...' : 'Change stage'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Quick Schedule Followup Modal */}
      <Modal
        open={Boolean(followupLead)}
        onClose={() => setFollowupLead(null)}
        title={`Schedule follow-up: ${followupLead?.lead_code || ''}`}
      >
        <form onSubmit={handleScheduleFollowup} style={{ display: 'grid', gap: 14 }}>
          <div className="form-grid">
            <div className="field">
              <label>Follow-up type</label>
              <SelectDropdown
                value={fuType}
                onChange={(value) => setFuType(value as FollowupType)}
                options={FOLLOWUP_TYPES.map((t) => ({ value: t, label: t }))}
                ariaLabel="Follow-up type"
                highlightWhenSet={false}
              />
            </div>
            {fuType === 'Call' && <CallRuleNote />}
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
              {saving ? 'Scheduling...' : 'Schedule follow-up'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(noteLead)}
        onClose={() => setNoteLead(null)}
        title={`Add note${noteLead ? `: ${noteLead.lead_code}` : ''}`}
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
        title={`Edit tags${tagLead ? `: ${tagLead.lead_code}` : ''}`}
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
