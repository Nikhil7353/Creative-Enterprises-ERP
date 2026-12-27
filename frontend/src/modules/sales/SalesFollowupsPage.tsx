import React, { useEffect, useState } from 'react';
import {
  CalendarClock,
  CalendarPlus,
  Check,
  ChevronRight,
  Copy,
  Edit2,
  FileText,
  Mail,
  MapPin,
  MessageSquare,
  MoreVertical,
  PhoneCall,
  Plus,
  Trash2,
  Users,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { FollowupLeadDetails } from './FollowupLeadDetails';
import { api } from '../../api/client';
import { CallRuleNote, SuggestLostDialog, type SuggestLost } from './CallRule';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import {
  ActivityTimeline,
  CustomDatePicker,
  CustomTimePicker,
  DetailDrawer,
  EmptyState,
  ErrorBanner,
  FilterBar,
  LoadingState,
  Modal,
  PageHeader,
  SelectDropdown,
  StatusBadge,
  TabPills,
} from '../../components/ui';
import type { AuditLogItem, CompanyItem, FollowUpItem, LeadItem, SalesContactItem } from '../../types/erp';
import { formatDate, formatDateTime, localToday, PhoneLink, useCanDial, useCopyPhone, WhatsAppGlyph } from './leadUi';

type FollowupType = FollowUpItem['followup_type'];

const FOLLOWUP_TYPES: FollowupType[] = [
  'Call',
  'WhatsApp',
  'Email',
  'Site Visit',
  'Demo / Meeting',
  'Quotation Followup',
];

const TYPE_LABEL: Record<FollowupType, string> = {
  Call: 'Call',
  WhatsApp: 'WhatsApp',
  Email: 'Email',
  'Site Visit': 'Site visit',
  'Demo / Meeting': 'Demo / meeting',
  'Quotation Followup': 'Quotation follow-up',
};

function TypeIcon({ type, size = 15 }: { type: FollowupType; size?: number }) {
  switch (type) {
    case 'Call': return <PhoneCall size={size} aria-hidden="true" />;
    case 'WhatsApp': return <WhatsAppGlyph size={size + 1} />;
    case 'Email': return <Mail size={size} aria-hidden="true" />;
    case 'Site Visit': return <MapPin size={size} aria-hidden="true" />;
    case 'Demo / Meeting': return <Users size={size} aria-hidden="true" />;
    default: return <FileText size={size} aria-hidden="true" />;
  }
}

function typeSlug(type: FollowupType) {
  return type.toLowerCase().replace(/[^a-z]+/g, '-');
}

function presetDateRange(period: string, today: string): [string, string] {
  if (!today) return ['', ''];
  const date = new Date(today);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  const monday = day - (date.getUTCDay() + 6) % 7;
  const isoDate = (m: number, d: number) => new Date(Date.UTC(year, m, d)).toISOString().slice(0, 10);
  switch (period) {
    case 'Today': return [today, today];
    case 'Yesterday': return [isoDate(month, day - 1), isoDate(month, day - 1)];
    case 'This Week': return [isoDate(month, monday), isoDate(month, monday + 6)];
    case 'Last Week': return [isoDate(month, monday - 7), isoDate(month, monday - 1)];
    case 'This Month': return [isoDate(month, 1), isoDate(month + 1, 0)];
    case 'Last Month': return [isoDate(month - 1, 1), isoDate(month, 0)];
    default: return ['', ''];
  }
}

/** YYYY-MM-DD plus n days (calendar days, no time-zone drift). */
function addDays(iso: string, n: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + n)).toISOString().slice(0, 10);
}

function dayDiff(date: string, today: string): number | null {
  const a = /^(\d{4})-(\d{2})-(\d{2})/.exec(date || '');
  const b = /^(\d{4})-(\d{2})-(\d{2})/.exec(today || '');
  if (!a || !b) return null;
  const ms = Date.UTC(Number(a[1]), Number(a[2]) - 1, Number(a[3])) - Date.UTC(Number(b[1]), Number(b[2]) - 1, Number(b[3]));
  return Math.round(ms / 86_400_000);
}

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function FieldError({ message }: { message?: string }) {
  return message ? <span className="field-error" role="alert">{message}</span> : null;
}

const isPending = (f: FollowUpItem) => f.status === 'Pending' || f.status === 'Rescheduled';

type GroupKey = 'overdue' | 'today' | 'tomorrow' | 'week' | 'later' | 'done' | 'cancelled';
const GROUP_ORDER: GroupKey[] = ['overdue', 'today', 'tomorrow', 'week', 'later', 'done', 'cancelled'];
const GROUP_LABEL: Record<GroupKey, string> = {
  overdue: 'Overdue',
  today: 'Today',
  tomorrow: 'Tomorrow',
  week: 'This week',
  later: 'Later',
  done: 'Completed',
  cancelled: 'Cancelled',
};

function FollowupActivity({ id }: { id: number }) {
  const [logs, setLogs] = useState<AuditLogItem[] | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setError('');
    api.get<AuditLogItem[]>(`/sales/crm/followups/${id}/activity/`)
      .then((entries) => { if (active) setLogs(entries); })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load activity.');
      });
    return () => { active = false; };
  }, [id, attempt]);

  if (error) return <ErrorBanner message={error} onRetry={() => setAttempt((n) => n + 1)} />;
  if (logs === null) return <p className="lead-empty" role="status">Loading history…</p>;
  return <ActivityTimeline logs={logs} emptyDescription="Nothing has been recorded for this follow-up yet." />;
}

type MenuKey = 'done' | 'reschedule' | 'next' | 'call' | 'whatsapp' | 'email' | 'remark' | 'edit' | 'delete';
interface MenuItem {
  key: MenuKey;
  label: string;
  icon: React.ReactNode;
  href?: string | null;
  external?: boolean;
  hint?: string;
  danger?: boolean;
  groupStart?: boolean;
}

export function SalesFollowupsPage() {
  const { showSuccess, showError } = useToast();
  const { user } = useAuth();
  const navigate = useNavigate();
  const canDial = useCanDial();
  const copyPhone = useCopyPhone();
  const isOwner = Boolean(user?.roles.includes('Owner'));

  const [followups, setFollowups] = useState<FollowUpItem[]>([]);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [leads, setLeads] = useState<LeadItem[]>([]);
  const [companies, setCompanies] = useState<CompanyItem[]>([]);
  const [contacts, setContacts] = useState<SalesContactItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [viewTab, setViewTab] = useState<'PENDING' | 'OVERDUE' | 'TODAY' | 'COMPLETED' | 'ALL'>('PENDING');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [period, setPeriod] = useState('All Time');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [assignee, setAssignee] = useState('');
  const [pipeline, setPipeline] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [effectiveToday, setEffectiveToday] = useState('');
  const today = effectiveToday || localToday();

  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({
    lead: '',
    company: '',
    contact: '',
    followup_type: 'Call' as FollowupType,
    subject: '',
    due_date: localToday(),
    due_time: '11:00',
  });
  const [formErrors, setFormErrors] = useState<{ subject?: string; due_date?: string }>({});
  const [saving, setSaving] = useState(false);

  const [completeTarget, setCompleteTarget] = useState<FollowUpItem | null>(null);
  const [suggestLost, setSuggestLost] = useState<SuggestLost | null>(null);
  const [outcomeText, setOutcomeText] = useState('');
  const [outcomeError, setOutcomeError] = useState('');
  const [scheduleNext, setScheduleNext] = useState(false);

  const [reschedTarget, setReschedTarget] = useState<FollowUpItem | null>(null);
  const [reschedDate, setReschedDate] = useState('');
  const [reschedTime, setReschedTime] = useState('11:00');
  const [reschedReason, setReschedReason] = useState('');

  const [menu, setMenu] = useState<{ item: FollowUpItem; top: number; left: number } | null>(null);
  const [actionDialog, setActionDialog] = useState<{ kind: 'Edit' | 'Add remark' | 'Delete'; item: FollowUpItem } | null>(null);
  const [actionText, setActionText] = useState('');
  const [editType, setEditType] = useState<FollowupType>('Call');

  useEffect(() => {
    if (!menu) return undefined;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('[data-fu-action-surface]')) return;
      setMenu(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenu(null);
    };
    const closeOnViewportChange = () => setMenu(null);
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
  }, [menu]);

  const loadData = async () => {
    setLoading(true);
    setError('');
    try {
      const [fus, lds, comps, cts, config] = await Promise.all([
        api.get<FollowUpItem[]>('/sales/crm/followups/'),
        api.get<LeadItem[]>('/sales/crm/leads/'),
        api.get<CompanyItem[]>('/masters/customers/'),
        api.get<SalesContactItem[]>('/sales/crm/contacts/'),
        api.get<{ effective_today: string }>('/demo-config/'),
      ]);
      setFollowups(fus);
      setLeads(lds);
      setCompanies(comps);
      setContacts(cts);
      setEffectiveToday(config.effective_today);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load follow-ups.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const leadsById = new Map(leads.map((lead) => [lead.id, lead]));
  const contactsById = new Map(contacts.map((item) => [item.id, item]));
  const companiesById = new Map(companies.map((item) => [item.id, item]));

  /* ---------- opening dialogs ---------- */

  function openNewFollowup(item?: FollowUpItem, options: { type?: FollowupType; date?: string } = {}) {
    setMenu(null);
    const lead = item?.lead == null ? undefined : leadsById.get(item.lead);
    setForm({
      lead: String(item?.lead ?? ''),
      contact: String(item?.contact ?? lead?.contact ?? ''),
      company: String(item?.company ?? lead?.company ?? ''),
      followup_type: options.type || 'Call',
      subject: '',
      due_date: options.date || today,
      due_time: '11:00',
    });
    setFormErrors({});
    setCreateOpen(true);
  }

  function openComplete(item: FollowUpItem) {
    setMenu(null);
    setCompleteTarget(item);
    setOutcomeText('');
    setOutcomeError('');
    setScheduleNext(false);
  }

  function openReschedule(item: FollowUpItem) {
    setMenu(null);
    setReschedTarget(item);
    setReschedDate(item.due_date);
    setReschedTime(item.due_time || '11:00');
    setReschedReason('');
  }

  function openAction(kind: 'Edit' | 'Add remark' | 'Delete', item: FollowUpItem) {
    setMenu(null);
    setActionDialog({ kind, item });
    setActionText(kind === 'Edit' ? item.subject : '');
    setEditType(item.followup_type);
  }

  /* ---------- saving ---------- */

  async function saveAction(event: React.FormEvent) {
    event.preventDefault();
    if (!actionDialog || saving) return;
    const { kind, item } = actionDialog;
    const path = `/sales/crm/followups/${item.id}/`;
    setSaving(true);
    try {
      if (kind === 'Delete') {
        await api.delete(path);
        showSuccess('Follow-up deleted.');
        if (detailId === item.id) setDetailId(null);
      } else if (kind === 'Edit') {
        await api.patch(path, { subject: actionText.trim(), followup_type: editType });
        showSuccess('Follow-up updated.');
      } else {
        await api.post(path + 'remark/', { remark: actionText.trim() });
        showSuccess('Remark added to the history.');
      }
      setActionDialog(null);
      if (kind !== 'Add remark') await loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to save this change.');
    } finally {
      setSaving(false);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const problems: typeof formErrors = {};
    if (!form.subject.trim()) problems.subject = 'Write what needs to be done, e.g. "Confirm delivery date".';
    if (!form.due_date) problems.due_date = 'Pick a date.';
    setFormErrors(problems);
    if (Object.keys(problems).length) return;
    setSaving(true);
    try {
      await api.post('/sales/crm/followups/', {
        lead: form.lead ? Number(form.lead) : null,
        company: form.company ? Number(form.company) : null,
        contact: form.contact ? Number(form.contact) : null,
        followup_type: form.followup_type,
        subject: form.subject.trim(),
        due_date: form.due_date,
        due_time: form.due_time,
      });
      showSuccess(`Follow-up scheduled for ${formatDateTime(form.due_date, form.due_time)}.`);
      setCreateOpen(false);
      await loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to schedule follow-up.');
    } finally {
      setSaving(false);
    }
  }

  async function handleComplete(e: React.FormEvent) {
    e.preventDefault();
    if (!completeTarget) return;
    if (!outcomeText.trim()) {
      setOutcomeError('Write what happened, e.g. "Client wants a revised price by Friday".');
      return;
    }
    const target = completeTarget;
    const wantsNext = scheduleNext;
    setSaving(true);
    try {
      const res = await api.post<{ suggest_lost?: SuggestLost | null }>(`/sales/crm/followups/${target.id}/complete/`, {
        outcome: outcomeText.trim(),
      });
      showSuccess('Follow-up marked done.');
      setCompleteTarget(null);
      setOutcomeText('');
      await loadData();
      if (res.suggest_lost) setSuggestLost(res.suggest_lost);
      else if (wantsNext) openNewFollowup(target, { type: target.followup_type, date: addDays(today, 3) });
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to complete follow-up.');
    } finally {
      setSaving(false);
    }
  }

  async function handleReschedule(e: React.FormEvent) {
    e.preventDefault();
    if (!reschedTarget || !reschedDate) return;
    setSaving(true);
    try {
      await api.post(`/sales/crm/followups/${reschedTarget.id}/reschedule/`, {
        due_date: reschedDate,
        due_time: reschedTime,
        reason: reschedReason.trim(),
      });
      showSuccess(`Moved to ${formatDateTime(reschedDate, reschedTime)}.`);
      setReschedTarget(null);
      setReschedReason('');
      await loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to reschedule follow-up.');
    } finally {
      setSaving(false);
    }
  }

  /* ---------- filtering ---------- */

  const pipelineNames = [...new Set(leads.map((lead) => lead.pipeline).filter(Boolean))].sort();
  const assignees = new Map<number, string>();
  for (const item of followups) {
    if (item.assigned_to !== null) assignees.set(item.assigned_to, item.assigned_to_name);
  }
  const showAssignee = isOwner || assignees.size > 1;
  const [rangeStart, rangeEnd] = period === 'Custom'
    ? [customStart, customEnd]
    : presetDateRange(period, effectiveToday);

  const matching = followups.filter((f) => {
    if (dueDate && f.due_date !== dueDate) return false;
    if (rangeStart && f.due_date < rangeStart) return false;
    if (rangeEnd && f.due_date > rangeEnd) return false;
    if (assignee && String(f.assigned_to) !== assignee) return false;
    const linkedLead = f.lead === null ? undefined : leadsById.get(f.lead);
    const linkedPipeline = linkedLead?.pipeline || '';
    if (pipeline && (pipeline === 'none' ? linkedPipeline !== '' : pipeline !== 'name:' + linkedPipeline)) return false;
    if (typeFilter !== 'ALL' && f.followup_type !== typeFilter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const digits = q.replace(/\D/g, '');
      const hay = [f.subject, f.lead_title, f.lead_code, f.company_name, f.contact_name,
        f.followup_type, linkedLead?.stage, linkedPipeline, f.assigned_to_name, f.outcome].join(' ').toLowerCase();
      const phoneHit = digits.length >= 3 && (f.contact_phone || '').replace(/\D/g, '').includes(digits);
      if (!hay.includes(q) && !phoneHit) return false;
    }
    return true;
  });

  const pending = matching.filter(isPending);
  const queues = {
    ALL: matching,
    PENDING: pending,
    OVERDUE: pending.filter((f) => f.timing_state === 'Overdue'),
    TODAY: pending.filter((f) => f.timing_state === 'Due Today'),
    COMPLETED: matching.filter((f) => f.status === 'Completed'),
  };
  const filtered = queues[viewTab];

  // Header counts ignore the filters: they are the salesperson's whole to-do list.
  const allPending = followups.filter(isPending);
  const totalOverdue = allPending.filter((f) => f.timing_state === 'Overdue').length;
  const totalToday = allPending.filter((f) => f.timing_state === 'Due Today').length;

  function groupOf(f: FollowUpItem): GroupKey {
    if (!isPending(f)) return f.status === 'Completed' ? 'done' : 'cancelled';
    if (f.timing_state === 'Overdue') return 'overdue';
    if (f.timing_state === 'Due Today') return 'today';
    const diff = dayDiff(f.due_date, today);
    if (diff === null) return 'later';
    if (diff < 0) return 'overdue';
    if (diff === 0) return 'today';
    if (diff === 1) return 'tomorrow';
    if (diff <= 6) return 'week';
    return 'later';
  }
  const byDue = (a: FollowUpItem, b: FollowUpItem) =>
    `${a.due_date} ${a.due_time || ''}`.localeCompare(`${b.due_date} ${b.due_time || ''}`);
  const byDoneDesc = (a: FollowUpItem, b: FollowUpItem) =>
    (b.completed_at || b.updated_at || '').localeCompare(a.completed_at || a.updated_at || '');
  const groups = GROUP_ORDER.map((key) => {
    const rows = filtered.filter((f) => groupOf(f) === key);
    rows.sort(key === 'done' || key === 'cancelled' ? byDoneDesc : byDue);
    return { key, rows };
  }).filter((g) => g.rows.length);

  /* ---------- contact channels ---------- */

  function getRecipient(f: FollowUpItem) {
    const lead = f.lead == null ? undefined : leadsById.get(f.lead);
    const contactId = f.contact ?? lead?.contact;
    const companyId = f.company ?? lead?.company;
    const contact = contactId == null ? undefined : contactsById.get(contactId);
    const company = !contact && !f.contact_name && companyId != null ? companiesById.get(companyId) : undefined;
    const email = contact?.email || (!contact && !f.contact && lead?.contact_email) || company?.email || '';
    return { contact, company, email };
  }

  function channels(item: FollowUpItem) {
    const { contact, company, email } = getRecipient(item);
    const phone = contact?.phone || item.contact_phone || company?.phone || '';
    const dialDigits = phone.replace(/[^\d+]/g, '');
    const whatsapp = (contact?.whatsapp || phone).replace(/\D/g, '');
    const country = contact?.country || company?.country;
    const waNumber = whatsapp.length === 10 && (!country || country.toLowerCase() === 'india') ? '91' + whatsapp : whatsapp;
    return {
      phone: /\d/.test(dialDigits) ? phone : '',
      tel: /\d/.test(dialDigits) ? `tel:${dialDigits}` : null,
      whatsapp: waNumber ? `https://wa.me/${waNumber}` : null,
      email,
      mailto: email ? `mailto:${email}` : null,
    };
  }

  /* ---------- ⋮ menu ---------- */

  function menuItems(f: FollowUpItem): MenuItem[] {
    const ch = channels(f);
    const items: MenuItem[] = isPending(f)
      ? [
        { key: 'done', label: 'Mark done', icon: <Check size={15} /> },
        { key: 'reschedule', label: 'Reschedule', icon: <CalendarClock size={15} /> },
      ]
      : [{ key: 'next', label: 'Schedule next follow-up', icon: <CalendarPlus size={15} /> }];
    if (canDial) items.push({ key: 'call', label: 'Call', icon: <PhoneCall size={15} />, href: ch.tel, hint: ch.tel ? undefined : 'No phone', groupStart: true });
    else if (ch.phone) items.push({ key: 'call', label: 'Copy number', icon: <Copy size={15} />, hint: ch.phone, groupStart: true });
    else items.push({ key: 'call', label: 'Copy number', icon: <Copy size={15} />, href: null, hint: 'No phone', groupStart: true });
    items.push(
      { key: 'whatsapp', label: 'WhatsApp', icon: <WhatsAppGlyph size={15} />, href: ch.whatsapp, external: true, hint: ch.whatsapp ? undefined : 'No number' },
      { key: 'email', label: 'Email', icon: <Mail size={15} />, href: ch.mailto, hint: ch.mailto ? undefined : 'No email' },
      { key: 'remark', label: 'Add remark', icon: <MessageSquare size={15} />, groupStart: true },
      { key: 'edit', label: 'Edit', icon: <Edit2 size={15} /> },
      { key: 'delete', label: 'Delete', icon: <Trash2 size={15} />, danger: true, groupStart: true },
    );
    return items;
  }

  function runMenuAction(key: MenuKey, f: FollowUpItem) {
    setMenu(null);
    if (key === 'done') openComplete(f);
    else if (key === 'reschedule') openReschedule(f);
    else if (key === 'next') openNewFollowup(f, { type: f.followup_type, date: addDays(today, 3) });
    else if (key === 'call') { const p = channels(f).phone; if (p) void copyPhone(p); }
    else if (key === 'remark') openAction('Add remark', f);
    else if (key === 'edit') openAction('Edit', f);
    else if (key === 'delete') openAction('Delete', f);
  }

  function toggleMenu(event: React.MouseEvent<HTMLButtonElement>, f: FollowUpItem) {
    event.stopPropagation();
    if (menu?.item.id === f.id) {
      setMenu(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const width = 232;
    const height = 360;
    setMenu({
      item: f,
      top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - height - 8)),
      left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
    });
  }

  function renderMenuTrigger(f: FollowUpItem, className = 'lead-card-menu') {
    return (
      <button
        type="button"
        className={className}
        aria-label={`More actions for ${f.subject}`}
        aria-haspopup="menu"
        aria-expanded={menu?.item.id === f.id}
        data-fu-action-surface
        onClick={(event) => toggleMenu(event, f)}
      >
        <MoreVertical size={16} />
      </button>
    );
  }

  /* ---------- pieces ---------- */

  function whenInfo(f: FollowUpItem): { text: string; tone: 'over' | 'today' | 'later' | 'done' | 'muted' } {
    if (f.status === 'Completed') {
      return { text: f.completed_at ? `Done ${formatDate(f.completed_at.slice(0, 10))}` : 'Done', tone: 'done' };
    }
    if (f.status === 'Cancelled') return { text: 'Cancelled', tone: 'muted' };
    const diff = dayDiff(f.due_date, today);
    if (f.timing_state === 'Overdue' || (diff !== null && diff < 0)) {
      const late = diff !== null && diff < 0 ? -diff : 0;
      return { text: late ? `${plural(late, 'day')} late` : 'Overdue', tone: 'over' };
    }
    if (diff === 0) return { text: 'Today', tone: 'today' };
    if (diff === 1) return { text: 'Tomorrow', tone: 'later' };
    return { text: diff === null ? '' : `In ${diff} days`, tone: 'later' };
  }

  function contextLine(f: FollowUpItem) {
    return [TYPE_LABEL[f.followup_type], f.lead_code, f.lead_title, f.company_name].filter(Boolean).join(' · ');
  }

  function openDrawer(f: FollowUpItem) {
    setMenu(null);
    setDetailId(f.id);
  }

  function renderRow(f: FollowUpItem) {
    const lead = f.lead === null ? undefined : leadsById.get(f.lead);
    const when = whenInfo(f);
    const open = isPending(f);
    const ch = channels(f);
    return (
      <div
        key={f.id}
        className={`fu-row${when.tone === 'over' ? ' is-overdue' : ''}${open ? '' : ' is-closed'}`}
        role="button"
        tabIndex={0}
        onClick={() => openDrawer(f)}
        onKeyDown={(e) => {
          if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            openDrawer(f);
          }
        }}
      >
        <span className={`fu-type fu-type-${typeSlug(f.followup_type)}`} title={TYPE_LABEL[f.followup_type]}>
          <TypeIcon type={f.followup_type} />
        </span>
        <div className="fu-main">
          <div className="fu-subject">{f.subject}</div>
          <div className="fu-context">{contextLine(f)}</div>
          {!open && f.outcome && <div className="fu-outcome">{f.outcome}</div>}
        </div>
        <div className="fu-contact">
          <div className="fu-contact-name">{f.contact_name || <span className="lead-empty">No contact</span>}</div>
          {ch.phone && <span onClick={(e) => e.stopPropagation()}><PhoneLink phone={ch.phone} /></span>}
        </div>
        <div className="fu-when">
          <div className="fu-when-date">{formatDateTime(f.due_date, f.due_time)}</div>
          {when.text && <div className={`fu-when-tag tone-${when.tone}`}>{when.text}</div>}
        </div>
        <div className="fu-stage">{lead ? <StatusBadge status={lead.stage} /> : <span className="lead-empty">No lead</span>}</div>
        {showAssignee && <div className="fu-owner">{f.assigned_to_name || 'Unassigned'}</div>}
        <div className="fu-actions" onClick={(e) => e.stopPropagation()}>
          {open && (
            <button type="button" className="btn btn-secondary btn-sm fu-done-btn" onClick={() => openComplete(f)} title="Mark this follow-up done">
              <Check size={14} /> <span>Done</span>
            </button>
          )}
          {renderMenuTrigger(f)}
        </div>
      </div>
    );
  }

  function dateChips(value: string, onPick: (date: string) => void) {
    const picks: Array<[string, string]> = [
      ['Today', today],
      ['Tomorrow', addDays(today, 1)],
      ['In 3 days', addDays(today, 3)],
      ['Next week', addDays(today, 7)],
    ];
    return (
      <div className="fu-date-chips" role="group" aria-label="Quick dates">
        {picks.map(([label, date]) => (
          <button key={label} type="button" className="fu-date-chip" aria-pressed={value === date} onClick={() => onPick(date)}>
            {label}
          </button>
        ))}
      </div>
    );
  }

  /* ---------- drawer data ---------- */

  const detail = followups.find((item) => item.id === detailId);
  const drawerLead = detail?.lead == null ? undefined : leadsById.get(detail.lead);
  const otherFollowups = detail && drawerLead
    ? followups.filter((f) => f.lead === drawerLead.id && f.id !== detail.id).sort((a, b) => {
      const ao = isPending(a) ? 0 : 1;
      const bo = isPending(b) ? 0 : 1;
      return ao - bo || (ao === 0 ? byDue(a, b) : byDoneDesc(a, b));
    })
    : [];
  const detailWhen = detail ? whenInfo(detail) : null;
  const detailChannels = detail ? channels(detail) : null;

  /* ---------- schedule form options ---------- */

  const leadOptions = [
    { value: '', label: 'No lead (general follow-up)' },
    ...leads.map((l) => ({
      value: String(l.id),
      label: `${l.lead_code} · ${l.title}`,
      subtext: [l.company_display_name, l.stage].filter(Boolean).join(' · '),
    })),
  ];
  const companyOptions = [
    { value: '', label: 'No company' },
    ...companies.map((c) => ({ value: String(c.id), label: c.name, subtext: [c.company_type, c.city].filter(Boolean).join(' · ') })),
  ];
  const contactChoices = contacts.filter((c) => !form.company || c.company === Number(form.company) || String(c.id) === form.contact);
  const contactOptions = [
    { value: '', label: 'No contact' },
    ...contactChoices.map((c) => ({ value: String(c.id), label: c.full_name, subtext: [c.phone, c.company_name].filter(Boolean).join(' · ') })),
  ];

  return (
    <div>
      <PageHeader
        title="Follow-ups"
        meta={
          !loading && (
            <span className="lead-summary">
              <strong>{allPending.length} open</strong>
              {totalOverdue > 0 && (
                <>
                  {' · '}
                  <button type="button" className="lead-summary-overdue" onClick={() => setViewTab('OVERDUE')}>
                    {totalOverdue} overdue
                  </button>
                </>
              )}
              {' · '}{totalToday} due today
            </span>
          )
        }
        actions={
          <button type="button" className="btn btn-primary" onClick={() => openNewFollowup()}>
            <Plus size={16} />
            <span>Schedule follow-up</span>
          </button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={loadData} />}

      <FilterBar
        tabs={(
          <TabPills
            ariaLabel="Follow-up queue"
            active={viewTab}
            onChange={setViewTab}
            items={[
              { key: 'PENDING', label: 'Pending', count: pending.length },
              { key: 'OVERDUE', label: 'Overdue', count: queues.OVERDUE.length },
              { key: 'TODAY', label: 'Due today', count: queues.TODAY.length },
              { key: 'COMPLETED', label: 'Completed', count: queues.COMPLETED.length },
              { key: 'ALL', label: 'All', count: matching.length },
            ]}
          />
        )}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search subject, lead, company, contact, phone…"
        activeFilters={[period !== 'All Time', dueDate, typeFilter !== 'ALL', pipeline, assignee].filter(Boolean).length}
        filters={
          <>
            <SelectDropdown
              ariaLabel="Date range"
              value={period}
              defaultValue="All Time"
              searchable={false}
              onChange={(v) => { setPeriod(v); if (v !== 'All Time') setDueDate(''); }}
              options={['Today', 'Yesterday', 'This Week', 'Last Week', 'This Month', 'Last Month', 'All Time', 'Custom']
                .map((label) => ({ label: label === 'Custom' ? 'Pick dates…' : label, value: label }))}
            />
            {period === 'Custom' && (
              <>
                <label className="row-actions fu-range">
                  From
                  <CustomDatePicker compact ariaLabel="Custom period start" value={customStart} max={customEnd || undefined} onChange={setCustomStart} />
                </label>
                <label className="row-actions fu-range">
                  To
                  <CustomDatePicker compact ariaLabel="Custom period end" value={customEnd} min={customStart || undefined} onChange={setCustomEnd} />
                </label>
                {customStart && customEnd && customStart > customEnd && (
                  <span role="alert" className="field-error">Choose an end date on or after the start date.</span>
                )}
              </>
            )}
            {period !== 'Custom' && (
              <div className="fu-day-filter" title="Show follow-ups due on one day">
                <CustomDatePicker
                  compact
                  ariaLabel="Due on this date"
                  placeholder="Due on a day…"
                  value={dueDate}
                  onChange={(d) => { setDueDate(d); if (d) setPeriod('All Time'); }}
                />
              </div>
            )}
            <SelectDropdown
              ariaLabel="Follow-up type"
              icon={CalendarClock}
              value={typeFilter}
              defaultValue="ALL"
              searchable={false}
              onChange={setTypeFilter}
              options={[
                { value: 'ALL', label: 'All types' },
                ...FOLLOWUP_TYPES.map((t) => ({ value: t, label: TYPE_LABEL[t] })),
              ]}
            />
            <SelectDropdown
              ariaLabel="Pipeline"
              value={pipeline}
              onChange={setPipeline}
              options={[
                { value: '', label: 'All pipelines' },
                { value: 'none', label: 'No pipeline' },
                ...pipelineNames.map((name) => ({ value: 'name:' + name, label: name })),
              ]}
            />
            {showAssignee && (
              <SelectDropdown
                ariaLabel="Assigned to"
                value={assignee}
                onChange={setAssignee}
                options={[
                  { value: '', label: 'Everyone' },
                  { value: 'null', label: 'Unassigned' },
                  ...[...assignees].sort((a, b) => a[1].localeCompare(b[1])).map(([id, label]) => ({ value: String(id), label })),
                ]}
              />
            )}
          </>
        }
        rightSlot={<span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>{plural(filtered.length, 'follow-up')}</span>}
      />

      {loading ? (
        <LoadingState label="Loading follow-ups…" />
      ) : filtered.length === 0 ? (
        <EmptyState
          title={viewTab === 'OVERDUE' ? 'Nothing overdue' : viewTab === 'TODAY' ? 'Nothing due today' : 'No follow-ups in this view'}
          description={followups.length
            ? 'Try another tab, or clear the search and filters.'
            : 'Schedule a call, site visit or quotation check-in to stay on top of your leads.'}
          action={
            <button type="button" className="btn btn-primary" onClick={() => openNewFollowup()}>
              <CalendarClock size={15} />
              <span>Schedule follow-up</span>
            </button>
          }
        />
      ) : (
        <div className={`card fu-list${showAssignee ? ' has-owner' : ''}`}>
          <div className="fu-row fu-head" aria-hidden="true">
            <span />
            <span>Follow-up</span>
            <span>Contact</span>
            <span>When</span>
            <span>Stage</span>
            {showAssignee && <span>Assigned to</span>}
            <span />
          </div>
          {groups.map((g) => (
            <section key={g.key} className="fu-group" aria-label={GROUP_LABEL[g.key]}>
              <h3 className={`fu-group-head is-${g.key}`}>
                {GROUP_LABEL[g.key]} <span>{g.rows.length}</span>
              </h3>
              {g.rows.map(renderRow)}
            </section>
          ))}
        </div>
      )}

      {detail && detailWhen && detailChannels && !createOpen && !actionDialog && !completeTarget && !reschedTarget && (
        <DetailDrawer
          open
          onClose={() => { if (!menu) setDetailId(null); }}
          title={detail.subject}
          subtitle={[TYPE_LABEL[detail.followup_type], detail.lead_code, detail.company_name].filter(Boolean).join(' · ')}
          badge={detail.status === 'Completed' || detail.status === 'Cancelled' ? <StatusBadge status={detail.status} /> : null}
          footer={
            <div className="lead-drawer-footer">
              {isPending(detail) ? (
                <>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => openReschedule(detail)}>
                    <CalendarClock size={14} />
                    <span>Reschedule</span>
                  </button>
                  <button type="button" className="btn btn-primary btn-sm lead-drawer-primary" onClick={() => openComplete(detail)}>
                    <Check size={14} />
                    <span>Mark done</span>
                  </button>
                </>
              ) : (
                <button type="button" className="btn btn-primary btn-sm lead-drawer-primary"
                  onClick={() => openNewFollowup(detail, { type: detail.followup_type, date: addDays(today, 3) })}>
                  <CalendarPlus size={14} />
                  <span>Schedule next</span>
                </button>
              )}
              {renderMenuTrigger(detail, 'btn btn-secondary btn-sm lead-drawer-more')}
            </div>
          }
        >
          <div className={`lead-next-step${detailWhen.tone === 'over' ? ' is-overdue' : ''}`}>
            <div className="lead-next-step-head">
              <span className="lead-section-label">
                {detailWhen.tone === 'over' ? `Overdue · ${detailWhen.text}` : detail.status === 'Completed' ? 'Done' : detail.status === 'Cancelled' ? 'Cancelled' : 'Due'}
              </span>
              <span className={`fu-type fu-type-${typeSlug(detail.followup_type)} fu-type-inline`}>
                <TypeIcon type={detail.followup_type} size={13} /> {TYPE_LABEL[detail.followup_type]}
              </span>
            </div>
            <div className="lead-next-step-what">{formatDateTime(detail.due_date, detail.due_time)}</div>
            <div className="lead-next-step-sub">
              {[detail.contact_name && `With ${detail.contact_name}`, showAssignee && `Assigned to ${detail.assigned_to_name || 'nobody'}`].filter(Boolean).join(' · ')
                || (detail.status === 'Rescheduled' ? 'Rescheduled' : '')}
            </div>
            {detail.outcome && (
              <div className="fu-detail-outcome">
                <div className="lead-section-label">Outcome</div>
                <div>{detail.outcome}</div>
              </div>
            )}
          </div>

          <div className="lead-contact-actions">
            {detailChannels.phone && !canDial ? (
              <button type="button" className="lead-contact-btn lead-contact-call" title={`Copy ${detailChannels.phone}`} onClick={() => void copyPhone(detailChannels.phone)}>
                <Copy size={15} /> Copy number
              </button>
            ) : detailChannels.tel ? (
              <a className="lead-contact-btn lead-contact-call" href={detailChannels.tel}>
                <PhoneCall size={15} /> Call
              </a>
            ) : (
              <span className="lead-contact-btn is-disabled"><PhoneCall size={15} /> No phone</span>
            )}
            {detailChannels.whatsapp ? (
              <a className="lead-contact-btn lead-contact-wa" href={detailChannels.whatsapp} target="_blank" rel="noopener noreferrer">
                <WhatsAppGlyph size={15} /> WhatsApp
              </a>
            ) : (
              <span className="lead-contact-btn is-disabled"><WhatsAppGlyph size={15} /> No WhatsApp</span>
            )}
            {detailChannels.mailto ? (
              <a className="lead-contact-btn" href={detailChannels.mailto}>
                <Mail size={15} /> Email
              </a>
            ) : (
              <span className="lead-contact-btn is-disabled"><Mail size={15} /> No email</span>
            )}
          </div>

          {drawerLead ? (
            <FollowupLeadDetails
              key={drawerLead.id}
              lead={drawerLead}
              contact={drawerLead.contact === null ? undefined : contactsById.get(drawerLead.contact)}
              showOwner={showAssignee}
              onOpenLead={() => navigate(`/sales/leads?lead=${drawerLead.id}`)}
              onUpdate={(updated) => setLeads((current) => current.map((lead) => lead.id === updated.id ? updated : lead))}
            />
          ) : (
            <div className="lead-details-card">
              {([
                ['Company', detail.company_name],
                ['Contact', detail.contact_name],
                ['Phone', detailChannels.phone],
                ['Email', detailChannels.email],
              ] as Array<[string, string]>).filter(([, v]) => v).map(([label, value]) => (
                <div key={label}>
                  <div className="lead-detail-label">{label}</div>
                  <div className="lead-detail-value">{value}</div>
                </div>
              ))}
              <div className="lead-detail-wide lead-empty">Not linked to a lead.</div>
            </div>
          )}

          {drawerLead && (
            <div className="lead-notes-card">
              <div className="fu-section-head">
                <span className="lead-section-label">Other follow-ups for this lead ({otherFollowups.length})</span>
                <button type="button" className="lead-link-btn" onClick={() => openNewFollowup(detail)}>
                  <Plus size={13} /> New
                </button>
              </div>
              {otherFollowups.length === 0 ? (
                <div className="lead-empty" style={{ marginTop: 6 }}>No other follow-ups.</div>
              ) : (
                <div className="contact-lead-list">
                  {otherFollowups.map((f) => {
                    const w = whenInfo(f);
                    return (
                      <button key={f.id} type="button" className="contact-lead-row" onClick={() => setDetailId(f.id)}>
                        <span className={`fu-type fu-type-${typeSlug(f.followup_type)} fu-type-sm`}><TypeIcon type={f.followup_type} size={12} /></span>
                        <span className="contact-lead-main">
                          <span className="contact-lead-title">{f.subject}</span>
                          <span className="contact-lead-code">{formatDateTime(f.due_date, f.due_time)}</span>
                        </span>
                        <span className={`fu-when-tag tone-${w.tone}`}>{w.text}</span>
                        <ChevronRight size={14} className="contact-lead-chevron" aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="lead-notes-card">
            <div className="lead-section-label" style={{ marginBottom: 8 }}>History of this follow-up</div>
            <FollowupActivity key={detail.id} id={detail.id} />
          </div>
        </DetailDrawer>
      )}

      {menu && (
        <div
          className="lead-action-menu"
          role="menu"
          aria-label={`Actions for ${menu.item.subject}`}
          data-fu-action-surface
          style={{ top: menu.top, left: menu.left }}
        >
          {menuItems(menu.item).map((item) => {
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
                    setMenu(null);
                  }}
                >
                  {content}
                </a>
              );
            }
            return (
              <button key={item.key} type="button" className={className} role="menuitem" onClick={() => runMenuAction(item.key, menu.item)}>
                {content}
              </button>
            );
          })}
        </div>
      )}

      <Modal
        open={Boolean(actionDialog)}
        onClose={() => { if (!saving) setActionDialog(null); }}
        title={actionDialog?.kind === 'Add remark' ? 'Add remark' : actionDialog?.kind === 'Delete' ? 'Delete follow-up' : 'Edit follow-up'}
      >
        {actionDialog && (
          <form onSubmit={saveAction} style={{ display: 'grid', gap: 14 }}>
            {actionDialog.kind === 'Delete' ? (
              <p style={{ margin: 0 }}>
                Delete the follow-up <strong>“{actionDialog.item.subject}”</strong>? Its history is deleted too. This cannot be undone.
              </p>
            ) : (
              <>
                {actionDialog.kind === 'Edit' ? (
                  <div className="field">
                    <label>Type</label>
                    <SelectDropdown
                      ariaLabel="Follow-up type"
                      value={editType}
                      searchable={false}
                      highlightWhenSet={false}
                      onChange={(v) => setEditType(v as FollowupType)}
                      options={FOLLOWUP_TYPES.map((t) => ({ value: t, label: TYPE_LABEL[t] }))}
                    />
                  </div>
                ) : (
                  <div className="fu-dialog-subject">{actionDialog.item.subject}</div>
                )}
                <div className="field">
                  <label>{actionDialog.kind === 'Edit' ? 'What needs to be done' : 'Remark'}</label>
                  {actionDialog.kind === 'Edit' ? (
                    <input className="input" required maxLength={200} value={actionText} onChange={(e) => setActionText(e.target.value)} />
                  ) : (
                    <textarea className="textarea" required value={actionText} placeholder="e.g. Called twice, no answer. Will try after lunch."
                      onChange={(e) => setActionText(e.target.value)} />
                  )}
                </div>
              </>
            )}
            <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => setActionDialog(null)}>Cancel</button>
              <button type="submit" className={actionDialog.kind === 'Delete' ? 'btn btn-danger' : 'btn btn-primary'}
                disabled={saving || (actionDialog.kind !== 'Delete' && !actionText.trim())}>
                {saving ? 'Saving…' : actionDialog.kind === 'Delete' ? 'Delete' : 'Save'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={createOpen} onClose={() => { if (!saving) setCreateOpen(false); }} title="Schedule follow-up">
        <form onSubmit={handleCreate} noValidate style={{ display: 'grid', gap: 14 }}>
          <div className="field">
            <label htmlFor="fu-subject">What needs to be done *</label>
            <input
              id="fu-subject"
              className="input"
              maxLength={200}
              placeholder="e.g. Confirm powder-coating shade & dispatch schedule"
              value={form.subject}
              aria-invalid={Boolean(formErrors.subject)}
              onChange={(e) => { setForm({ ...form, subject: e.target.value }); if (formErrors.subject) setFormErrors({ ...formErrors, subject: undefined }); }}
            />
            <FieldError message={formErrors.subject} />
          </div>

          <div className="form-grid">
            <div className="field">
              <label>Type *</label>
              <SelectDropdown
                ariaLabel="Follow-up type"
                value={form.followup_type}
                searchable={false}
                highlightWhenSet={false}
                onChange={(v) => setForm({ ...form, followup_type: v as FollowupType })}
                options={FOLLOWUP_TYPES.map((t) => ({ value: t, label: TYPE_LABEL[t] }))}
              />
            </div>
            <div className="field">
              <label>Lead</label>
              <SelectDropdown
                ariaLabel="Lead"
                value={form.lead}
                searchable
                highlightWhenSet={false}
                placeholder="Search a lead…"
                onChange={(v) => {
                  const ld = leads.find((x) => String(x.id) === v);
                  setForm({
                    ...form,
                    lead: v,
                    company: ld?.company ? String(ld.company) : form.company,
                    contact: ld?.contact ? String(ld.contact) : form.contact,
                  });
                }}
                options={leadOptions}
              />
            </div>
          </div>
          {form.followup_type === 'Call' && form.lead && <CallRuleNote />}

          <div className="form-grid">
            <div className="field">
              <label>Company</label>
              <SelectDropdown
                ariaLabel="Company"
                value={form.company}
                searchable
                highlightWhenSet={false}
                placeholder="Search a company…"
                onChange={(v) => {
                  const keepContact = !v || !form.contact || contactsById.get(Number(form.contact))?.company === Number(v);
                  setForm({ ...form, company: v, contact: keepContact ? form.contact : '' });
                }}
                options={companyOptions}
              />
            </div>
            <div className="field">
              <label>Contact person</label>
              <SelectDropdown
                ariaLabel="Contact person"
                value={form.contact}
                searchable
                highlightWhenSet={false}
                placeholder={form.company ? 'People at this company…' : 'Search a contact…'}
                onChange={(v) => setForm({ ...form, contact: v })}
                options={contactOptions}
              />
            </div>
          </div>

          <div className="form-grid">
            <div className="field">
              <label>Date *</label>
              <CustomDatePicker
                ariaLabel="Follow-up date"
                value={form.due_date}
                onChange={(val) => { setForm({ ...form, due_date: val }); if (formErrors.due_date) setFormErrors({ ...formErrors, due_date: undefined }); }}
              />
              {dateChips(form.due_date, (d) => { setForm({ ...form, due_date: d }); setFormErrors({ ...formErrors, due_date: undefined }); })}
              <FieldError message={formErrors.due_date} />
            </div>
            <div className="field">
              <label>Time</label>
              <CustomTimePicker ariaLabel="Follow-up time" value={form.due_time} onChange={(val) => setForm({ ...form, due_time: val })} />
            </div>
          </div>

          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => setCreateOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Schedule'}</button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(completeTarget)} onClose={() => { if (!saving) setCompleteTarget(null); }} title="Mark follow-up done">
        {completeTarget && (
          <form onSubmit={handleComplete} noValidate style={{ display: 'grid', gap: 14 }}>
            <div className="fu-dialog-subject">
              <span className={`fu-type fu-type-${typeSlug(completeTarget.followup_type)} fu-type-sm`}><TypeIcon type={completeTarget.followup_type} size={12} /></span>
              <span>
                {completeTarget.subject}
                <small>{[completeTarget.contact_name, completeTarget.company_name].filter(Boolean).join(' · ')}</small>
              </span>
            </div>
            {completeTarget.followup_type === 'Call' && completeTarget.lead && <CallRuleNote compact />}
            <div className="field">
              <label htmlFor="fu-outcome">What happened? *</label>
              <textarea
                id="fu-outcome"
                className="textarea"
                placeholder="What was discussed on the call / visit? Next step agreed…"
                value={outcomeText}
                aria-invalid={Boolean(outcomeError)}
                onChange={(e) => { setOutcomeText(e.target.value); if (outcomeError) setOutcomeError(''); }}
              />
              <FieldError message={outcomeError} />
            </div>
            <label className="contact-check">
              <input type="checkbox" checked={scheduleNext} onChange={(e) => setScheduleNext(e.target.checked)} />
              <span>Schedule the next follow-up{completeTarget.lead_code ? ` for ${completeTarget.lead_code}` : ''}</span>
            </label>
            <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => setCompleteTarget(null)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={saving}>
                <Check size={14} /> {saving ? 'Saving…' : scheduleNext ? 'Done, schedule next' : 'Mark done'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={Boolean(reschedTarget)} onClose={() => { if (!saving) setReschedTarget(null); }} title="Reschedule follow-up">
        {reschedTarget && (
          <form onSubmit={handleReschedule} style={{ display: 'grid', gap: 14 }}>
            <div className="fu-dialog-subject">
              <span className={`fu-type fu-type-${typeSlug(reschedTarget.followup_type)} fu-type-sm`}><TypeIcon type={reschedTarget.followup_type} size={12} /></span>
              <span>
                {reschedTarget.subject}
                <small>Now: {formatDateTime(reschedTarget.due_date, reschedTarget.due_time)}</small>
              </span>
            </div>
            <div className="form-grid">
              <div className="field">
                <label>New date *</label>
                <CustomDatePicker ariaLabel="New follow-up date" value={reschedDate} onChange={setReschedDate} />
                {dateChips(reschedDate, setReschedDate)}
              </div>
              <div className="field">
                <label>New time</label>
                <CustomTimePicker ariaLabel="New follow-up time" value={reschedTime} onChange={setReschedTime} />
              </div>
            </div>
            <div className="field">
              <label>Reason</label>
              <input className="input" placeholder="e.g. Client asked to call next week" value={reschedReason} onChange={(e) => setReschedReason(e.target.value)} />
            </div>
            <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => setReschedTarget(null)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={saving || !reschedDate}>{saving ? 'Saving…' : 'Save new date'}</button>
            </div>
          </form>
        )}
      </Modal>

      <SuggestLostDialog suggestion={suggestLost} onClose={() => setSuggestLost(null)}
        onDone={() => { setSuggestLost(null); loadData(); }} />
    </div>
  );
}
