import React, { useEffect, useState } from 'react';
import { AlertTriangle, CalendarCheck, CalendarClock, Clock, Plus } from 'lucide-react';
import { SalesActionIcon } from '../../components/ui/SalesActionIcon';
import { FollowupLeadDetails } from './FollowupLeadDetails';
import { api } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import {
  ActivityTimeline,
  CustomDatePicker,
  CustomTimePicker,
  DataTable,
  DetailDrawer,
  ErrorBanner,
  FilterBar,
  Modal,
  PageHeader,
  SelectDropdown,
  StatCard,
  StatusBadge,
  TabPills,
  TimingBadge,
} from '../../components/ui';
import type { AuditLogItem, CompanyItem, FollowUpItem, LeadItem, SalesContactItem } from '../../types/erp';

const FOLLOWUP_TYPES: Array<FollowUpItem['followup_type']> = [
  'Call',
  'WhatsApp',
  'Email',
  'Site Visit',
  'Demo / Meeting',
  'Quotation Followup',
];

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

  return (
    <section>
      <h3>Activity log</h3>
      {error ? <ErrorBanner message={error} onRetry={() => setAttempt((n) => n + 1)} />
        : logs === null ? <p role="status">Loading activity…</p>
        : <ActivityTimeline logs={logs} emptyDescription="No activity has been recorded for this followup." />}
    </section>
  );
}

export function SalesFollowupsPage() {
  const { showSuccess, showError } = useToast();
  const [followups, setFollowups] = useState<FollowUpItem[]>([]);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [drawerTab, setDrawerTab] = useState('lead');
  const [expandedId, setExpandedId] = useState<number | null>(null);
  function openDrawer(item: FollowUpItem) {
    setDetailId(item.id);
    setExpandedId(item.id);
    setDrawerTab(item.lead !== null && leadsById.has(item.lead) ? 'lead' : 'followups');
  }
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

  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({
    lead: '',
    company: '',
    contact: '',
    followup_type: 'Call' as FollowUpItem['followup_type'],
    subject: '',
    due_date: new Date().toISOString().slice(0, 10),
    due_time: '11:00',
  });
  const [saving, setSaving] = useState(false);
  function openNewFollowup(item?: FollowUpItem) {
    const lead = item?.lead == null ? undefined : leadsById.get(item.lead);
    setForm({
      lead: String(item?.lead ?? ''), contact: String(item?.contact ?? lead?.contact ?? ''),
      company: String(item?.company ?? lead?.company ?? ''), followup_type: 'Call', subject: '',
      due_date: effectiveToday || new Date().toISOString().slice(0, 10), due_time: '11:00',
    });
    setCreateOpen(true);
  }

  const [completeTarget, setCompleteTarget] = useState<FollowUpItem | null>(null);
  const [outcomeText, setOutcomeText] = useState('');

  const [reschedTarget, setReschedTarget] = useState<FollowUpItem | null>(null);
  const [reschedDate, setReschedDate] = useState('');
  const [reschedTime, setReschedTime] = useState('11:00');
  const [reschedReason, setReschedReason] = useState('');
  const [menu, setMenu] = useState<{ item: FollowUpItem; triggerId: string; top: number; left: number } | null>(null);
  const [actionDialog, setActionDialog] = useState<{ kind: 'Edit' | 'Add remark' | 'Delete'; item: FollowUpItem } | null>(null);
  const [actionText, setActionText] = useState('');
  const [editType, setEditType] = useState<FollowUpItem['followup_type']>('Call');

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Element && event.target.closest('[data-followup-actions]'))) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        document.getElementById(menu.triggerId)?.focus();
        close();
      }
    };
    const scroll = (event: Event) => {
      if (!(event.target instanceof Element && event.target.closest('[data-followup-actions]'))) close();
    };
    document.querySelector<HTMLButtonElement>('[data-followup-menu] button:not(:disabled)')?.focus();
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', scroll, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', scroll, true);
    };
  }, [menu]);

  function openAction(kind: 'Edit' | 'Add remark' | 'Delete', item: FollowUpItem) {
    setActionDialog({ kind, item });
    setActionText(kind === 'Edit' ? item.subject : '');
    setEditType(item.followup_type);
  }

  async function saveAction(event: React.FormEvent) {
    event.preventDefault();
    if (!actionDialog || saving) return;
    const { kind, item } = actionDialog;
    const path = `/sales/crm/followups/${item.id}/`;
    setSaving(true);
    try {
      if (kind === 'Delete') {
        await api.delete(path);
        showSuccess('Followup deleted.');
      } else if (kind === 'Edit') {
        await api.patch(path, { subject: actionText.trim(), followup_type: editType });
        showSuccess('Followup updated.');
      } else {
        await api.post(path + 'remark/', { remark: actionText.trim() });
        showSuccess('Remark added to the activity log.');
      }
      setActionDialog(null);
      if (kind !== 'Add remark') await loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to save this change.');
    } finally {
      setSaving(false);
    }
  }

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

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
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
      showSuccess('Follow-up scheduled.');
      setCreateOpen(false);
      setForm({ ...form, subject: '' });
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
    setSaving(true);
    try {
      await api.post(`/sales/crm/followups/${completeTarget.id}/complete/`, {
        outcome: outcomeText.trim(),
      });
      showSuccess('Follow-up marked completed and logged.');
      setCompleteTarget(null);
      setOutcomeText('');
      await loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to complete follow-up.');
    } finally {
      setSaving(false);
    }
  }

  async function handleReschedule(e: React.FormEvent) {
    e.preventDefault();
    if (!reschedTarget) return;
    setSaving(true);
    try {
      await api.post(`/sales/crm/followups/${reschedTarget.id}/reschedule/`, {
        due_date: reschedDate,
        due_time: reschedTime,
        reason: reschedReason.trim(),
      });
      showSuccess(`Follow-up rescheduled to ${reschedDate}.`);
      setReschedTarget(null);
      setReschedReason('');
      await loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to reschedule follow-up.');
    } finally {
      setSaving(false);
    }
  }

  const isPending = (f: FollowUpItem) => f.status === 'Pending' || f.status === 'Rescheduled';
  const leadsById = new Map(leads.map((lead) => [lead.id, lead]));
  const pipelineNames = [...new Set(leads.map((lead) => lead.pipeline).filter(Boolean))].sort();
  const assignees = new Map<number, string>();
  for (const item of followups) {
    if (item.assigned_to !== null) assignees.set(item.assigned_to, item.assigned_to_name);
  }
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
      const hay = [f.subject, f.lead_title, f.lead_code, f.company_name, f.contact_name,
        f.followup_type, linkedLead?.stage, linkedPipeline, f.assigned_to_name].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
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
  const pendingCount = pending.length;
  const overdueCount = queues.OVERDUE.length;
  const todayCount = queues.TODAY.length;
  const completedCount = queues.COMPLETED.length;
  const contactsById = new Map(contacts.map((item) => [item.id, item]));
  const companiesById = new Map(companies.map((item) => [item.id, item]));
  function getRecipient(f: FollowUpItem) {
    const lead = f.lead == null ? undefined : leadsById.get(f.lead);
    const contactId = f.contact ?? lead?.contact;
    const companyId = f.company ?? lead?.company;
    const contact = contactId == null ? undefined : contactsById.get(contactId);
    const company = !contact && !f.contact_name && companyId != null ? companiesById.get(companyId) : undefined;
    const email = contact?.email || (!contact && !f.contact && lead?.contact_email) || company?.email || '';
    return { contact, company, email };
  }

  const active = menu?.item;
  const detail = followups.find((item) => item.id === detailId);
  const drawerLead = detail?.lead == null ? undefined : leadsById.get(detail.lead);
  const relatedFollowups = drawerLead ? followups.filter((f) => f.lead === drawerLead.id) : detail ? [detail] : [];
  const products = drawerLead?.product_lines?.length ? drawerLead.product_lines : drawerLead?.product ? [{
    id: drawerLead.product, product_name: drawerLead.product_name, product_code: drawerLead.product_code, quantity: drawerLead.quantity,
  }] : [];
  function actionTrigger(f: FollowUpItem, inDrawer = false) {
    return (
      <button type="button" className="btn btn-secondary btn-sm" data-followup-actions
        id={`${inDrawer ? 'drawer' : 'table'}-actions-${f.id}`} aria-label={`Actions for ${f.subject}`}
        aria-expanded={active?.id === f.id}
        onClick={(event) => {
          event.stopPropagation();
          const rect = event.currentTarget.getBoundingClientRect();
          setMenu(active?.id === f.id ? null : {
            item: f, triggerId: event.currentTarget.id, top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 360)),
            left: Math.max(8, Math.min(rect.right - 210, window.innerWidth - 218)),
          });
        }}>
        <SalesActionIcon action="more" />
      </button>
    );
  }
  function channelLinks(item: FollowUpItem) {
    const { contact, company, email } = getRecipient(item);
    const phone = (contact?.phone || item.contact_phone || company?.phone || '').replace(/[^\d+]/g, '');
    const whatsapp = (contact?.whatsapp || phone).replace(/\D/g, '');
    const country = contact?.country || company?.country;
    const number = whatsapp.length === 10 && country?.toLowerCase() === 'india' ? '91' + whatsapp : whatsapp;
    return {
      Call: /\d/.test(phone) ? `tel:${phone}` : undefined,
      Email: email ? `mailto:${email}` : undefined,
      WhatsApp: number ? `https://wa.me/${number}` : undefined,
    };
  }
  const menuLinks = active && channelLinks(active);

  function renderType(item: FollowUpItem) {
    const type = item.followup_type;
    if (type !== 'Call' && type !== 'Email' && type !== 'WhatsApp') {
      return <span className="badge badge-blue">{type}</span>;
    }
    const href = channelLinks(item)[type];
    if (!href) {
      const reason = type === 'Email' ? 'No email address available' : 'No phone number available';
      return <span className="badge badge-slate" role="link" aria-disabled="true" aria-label={`${type}: ${reason}`}
        title={reason} onClick={(event) => event.stopPropagation()}>{type}</span>;
    }
    return <a className="badge badge-blue" href={href} target={type === 'WhatsApp' ? '_blank' : undefined}
      rel={type === 'WhatsApp' ? 'noreferrer' : undefined} onClick={(event) => event.stopPropagation()}>
      <SalesActionIcon action={type === 'WhatsApp' ? 'whatsapp' : type === 'Call' ? 'call' : 'email'} />{type}
    </a>;
  }

  return (
    <div>
      <PageHeader
        title="Followups Schedule"
        actions={
          <button type="button" className="btn btn-primary" onClick={() => openNewFollowup()}>
            <Plus size={16} />
            <span>Schedule Followup</span>
          </button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={loadData} />}

      <div className="kpi-grid">
        <StatCard
          label="Pending Queue"
          value={pendingCount}
          sub="Open calls, visits & demos"
          icon={CalendarClock}
          tone="blue"
          onClick={() => setViewTab('PENDING')}
        />
        <StatCard
          label="Overdue Followups"
          value={overdueCount}
          sub={overdueCount > 0 ? 'Requires immediate action' : 'Zero overdue'}
          icon={AlertTriangle}
          alert={overdueCount > 0}
          tone="orange"
          onClick={() => setViewTab('OVERDUE')}
        />
        <StatCard
          label="Due Today"
          value={todayCount}
          sub="Scheduled for today"
          icon={Clock}
          tone="orange"
          onClick={() => setViewTab('TODAY')}
        />
        <StatCard
          label="Completed"
          value={completedCount}
          sub="Logged with outcomes"
          icon={CalendarCheck}
          tone="green"
          onClick={() => setViewTab('COMPLETED')}
        />
      </div>

      <TabPills
        ariaLabel="Followup Queue Filter"
        active={viewTab}
        onChange={setViewTab}
        items={[
          { key: 'PENDING', label: 'Pending', count: pendingCount },
          { key: 'OVERDUE', label: 'Overdue', count: overdueCount },
          { key: 'TODAY', label: 'Due Today', count: todayCount },
          { key: 'COMPLETED', label: 'Completed', count: completedCount },
          { key: 'ALL', label: 'All', count: matching.length },
        ]}
      />

      <FilterBar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search subject, lead, company, contact..."
        filters={
          <>
          <SelectDropdown
            ariaLabel="Date range"
            value={period}
            defaultValue="All Time"
            searchable={false}
            onChange={setPeriod}
            options={['Today', 'Yesterday', 'This Week', 'Last Week', 'This Month', 'Last Month', 'All Time', 'Custom']
              .map((label) => ({ label, value: label }))}
          />
          {period === 'Custom' && (
            <>
              <label className="row-actions">
                From
                <CustomDatePicker
                  compact
                  ariaLabel="Custom period start"
                  value={customStart}
                  max={customEnd || undefined}
                  onChange={setCustomStart}
                />
              </label>
              <label className="row-actions">
                To
                <CustomDatePicker
                  compact
                  ariaLabel="Custom period end"
                  value={customEnd}
                  min={customStart || undefined}
                  onChange={setCustomEnd}
                />
              </label>
              {customStart && customEnd && customStart > customEnd && (
                <span role="alert">Choose an end date on or after the start date.</span>
              )}
            </>
          )}
          <SelectDropdown
            ariaLabel="Assigned To"
            value={assignee}
            onChange={setAssignee}
            options={[
              { value: '', label: 'Assigned To' },
              { value: 'null', label: 'Unassigned' },
              ...[...assignees].sort((a, b) => a[1].localeCompare(b[1])).map(([id, label]) => ({ value: String(id), label })),
            ]}
          />
          <SelectDropdown
            ariaLabel="Pipeline"
            value={pipeline}
            onChange={setPipeline}
            options={[
              { value: '', label: 'Pipeline' },
              { value: 'none', label: 'No Pipeline' },
              ...pipelineNames.map((name) => ({ value: 'name:' + name, label: name })),
            ]}
          />
          <label className="row-actions">
            Due Date
            <CustomDatePicker compact ariaLabel="Filter by due date" value={dueDate} onChange={setDueDate} />
          </label>
          <SelectDropdown
            ariaLabel="Followup type"
            icon={CalendarClock}
            value={typeFilter}
            defaultValue="ALL"
            minWidth={180}
            onChange={setTypeFilter}
            options={[
              { value: 'ALL', label: 'All Types' },
              ...FOLLOWUP_TYPES.map((t) => ({ value: t, label: t })),
            ]}
          />
          </>
        }
        rightSlot={<span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>{filtered.length} items</span>}
      />

      <DataTable<FollowUpItem>
        rows={filtered}
        rowKey={(f) => f.id}
        onRowClick={(f) => openDrawer(f)}
        loading={loading}
        loadingLabel="Loading follow-ups..."
        rowClassName={(f) => (isPending(f) && f.timing_state === 'Overdue' ? 'row-exception' : '')}
        emptyTitle="No follow-ups in this view"
        emptyDescription="Schedule a call, site visit, or quotation check-in to stay on top of your pipeline."
        emptyAction={
          <button type="button" className="btn btn-primary" onClick={() => openNewFollowup()}>
            <CalendarClock size={15} />
            <span>Schedule Followup</span>
          </button>
        }
        columns={[
          {
            key: 'contact',
            header: 'Contact',
            render: (f) => {
              const { email } = getRecipient(f);
              return (
                <div>
                  <div>{f.contact_name || '-'}</div>
                  {f.contact_phone && <div style={{ fontSize: 12, color: '#475569' }}>{f.contact_phone}</div>}
                  {email && <a className="contact-channel-link" style={{ fontSize: 12 }} href={`mailto:${email}`}
                    onClick={(event) => event.stopPropagation()}>{email}</a>}
                </div>
              );
            },
          },
          {
            key: 'subject',
            header: 'Subject',
            render: (f) => (
              <button type="button" className="followup-subject" aria-haspopup="dialog"
                onClick={(event) => { event.stopPropagation(); openDrawer(f); }}>
                {f.subject}
              </button>
            ),
          },
          {
            key: 'lead',
            header: 'Lead Title',
            render: (f) => (
              <div>
                <div>{f.lead_title || '—'}</div>
                <small className="muted">{[f.lead_code, f.company_name].filter(Boolean).join(' · ')}</small>
              </div>
            ),
          },
          {
            key: 'stage',
            header: 'Stage',
            render: (f) => {
              const lead = f.lead === null ? undefined : leadsById.get(f.lead);
              return lead ? (
                <div>
                  <StatusBadge status={lead.stage} />
                  <div className="muted">{lead.pipeline}</div>
                </div>
              ) : '—';
            },
          },
          {
            key: 'due',
            header: 'Due Date',
            render: (f) => (
              <div>
                <div className="num">{f.due_date} {f.due_time}</div>
                {isPending(f)
                  ? <TimingBadge timingState={f.timing_state} deltaDays={f.delta_days} />
                  : <StatusBadge status={f.status} />}
              </div>
            ),
          },
          {
            key: 'assignee',
            header: 'Assigned To',
            render: (f) => f.assigned_to_name || 'Unassigned',
          },
          {
            key: 'type',
            header: 'Type',
            render: renderType,
          },
          {
            key: 'actions',
            header: 'Actions',
            render: (f) => actionTrigger(f),
          },
        ]}
      />

      {detail && !createOpen && !actionDialog && !completeTarget && !reschedTarget && (
        <DetailDrawer open onClose={() => { if (!menu) setDetailId(null); }} title={drawerLead?.title || detail.subject}
          subtitle={drawerLead?.lead_code || detail.followup_type}>
          <TabPills ariaLabel="Followup drawer sections" active={drawerTab} onChange={setDrawerTab}
            items={[
              ...(drawerLead ? [{ key: 'lead', label: 'Lead Details' }] : []),
              { key: 'followups', label: 'Follow-ups', count: relatedFollowups.length },
              ...(drawerLead ? [{ key: 'products', label: 'Products', count: products.length }] : []),
            ]} />
          {drawerTab === 'lead' && drawerLead && (
            <FollowupLeadDetails key={drawerLead.id} lead={drawerLead}
              contact={drawerLead.contact === null ? undefined : contactsById.get(drawerLead.contact)}
              onUpdate={(updated) => setLeads((current) => current.map((lead) => lead.id === updated.id ? updated : lead))} />
          )}
          {drawerTab === 'products' && (
            products.length ? <ul>{products.map((product) => (
              <li key={product.id}>{product.product_name} · {product.product_code} · Qty {product.quantity}</li>
            ))}</ul> : <p className="muted">No products linked to this lead.</p>
          )}
          {drawerTab === 'followups' && <>
            <button className="btn btn-primary btn-sm" onClick={() => openNewFollowup(detail)}>
              <Plus size={15} />New follow-up
            </button>
            {relatedFollowups.map((item) => {
              const itemEmail = getRecipient(item).email;
              return (
                <section className="card" key={item.id} style={{ marginTop: 12, padding: 12 }}>
                  <div className="row-actions" style={{ justifyContent: 'space-between' }}>
                    <button className="followup-subject" aria-expanded={expandedId === item.id}
                      onClick={() => setExpandedId(expandedId === item.id ? null : item.id)}>{item.subject}</button>
                    {actionTrigger(item, true)}
                  </div>
                  <p>{item.due_date} {item.due_time} · {item.followup_type} · {item.timing_state || item.status}</p>
                  {expandedId === item.id && <>
                    <dl className="followup-detail-fields">
                      <dt>Due date</dt><dd>{item.due_date} {item.due_time}</dd>
                      <dt>Assigned to</dt><dd>{item.assigned_to_name || 'Unassigned'}</dd>
                      <dt>Lead</dt><dd>{[item.lead_code, item.lead_title].filter(Boolean).join(' · ') || '—'}</dd>
                      <dt>Company</dt><dd>{item.company_name || '—'}</dd>
                      <dt>Contact</dt><dd>{item.contact_name || '—'}</dd>
                      {item.contact_phone && <><dt>Phone</dt><dd><a href={`tel:${item.contact_phone}`}>{item.contact_phone}</a></dd></>}
                      {itemEmail && <><dt>Email</dt><dd><a href={`mailto:${itemEmail}`}>{itemEmail}</a></dd></>}
                      <dt>Outcome</dt><dd>{item.outcome || 'No outcome recorded'}</dd>
                    </dl>
                    <FollowupActivity key={item.id} id={item.id} />
                  </>}
                </section>
              );
            })}
          </>}
        </DetailDrawer>
      )}

      {menu && active && (
        <div className="contact-action-menu" data-followup-actions data-followup-menu
          role="group" aria-label={`Actions for ${active.subject}`}
          style={{ top: menu.top, left: menu.left, maxHeight: 'min(352px, calc(100vh - 16px))' }}
          onClick={() => setMenu(null)}
          onBlur={(event) => {
            if (event.relatedTarget && event.relatedTarget.id !== menu.triggerId &&
              !event.currentTarget.contains(event.relatedTarget)) setMenu(null);
          }}>
          <button type="button" className="contact-action-item" disabled={!isPending(active)} onClick={() => {
            setReschedTarget(active);
            setReschedDate(active.due_date);
            setReschedTime(active.due_time || '11:00');
            setReschedReason('');
          }}><SalesActionIcon action="reschedule" />Reschedule</button>
          <button type="button" className="contact-action-item" disabled={!isPending(active)} onClick={() => {
            setCompleteTarget(active);
            setOutcomeText('');
          }}><SalesActionIcon action="complete" />Complete</button>
          <button type="button" className="contact-action-item" onClick={() => openAction('Add remark', active)}>
            <SalesActionIcon action="remark" />Add remark
          </button>
          {[
            { label: 'Email', icon: <SalesActionIcon action="email" />, href: menuLinks?.Email },
            { label: 'WhatsApp', icon: <SalesActionIcon action="whatsapp" />, href: menuLinks?.WhatsApp },
            { label: 'Call', icon: <SalesActionIcon action="call" />, href: menuLinks?.Call },
          ].map(({ label, icon, href }) => href ? (
            <a key={label} className="contact-action-item" href={href}
              target={label === 'WhatsApp' ? '_blank' : undefined} rel="noreferrer">{icon}{label}</a>
          ) : (
            <button key={label} type="button" className="contact-action-item" disabled title="Contact details unavailable">{icon}{label}</button>
          ))}
          <button type="button" className="contact-action-item" onClick={() => openAction('Edit', active)}>
            <SalesActionIcon action="edit" />Edit
          </button>
          <button type="button" className="contact-action-item contact-action-item-danger" onClick={() => openAction('Delete', active)}>
            <SalesActionIcon action="delete" />Delete
          </button>
        </div>
      )}

      <Modal open={Boolean(actionDialog)} onClose={() => { if (!saving) setActionDialog(null); }}
        title={actionDialog?.kind === 'Add remark' ? 'Add remark' : `${actionDialog?.kind || ''} followup`}>
        {actionDialog && (
          <form onSubmit={saveAction} style={{ display: 'grid', gap: 14 }}>
            {actionDialog.kind === 'Delete' ? (
              <p>Delete the followup “{actionDialog.item.subject}”?</p>
            ) : (
              <>
                {actionDialog.kind === 'Edit' ? (
                  <label className="field">Followup type
                    <select className="select" value={editType} onChange={(e) => setEditType(e.target.value as FollowUpItem['followup_type'])}>
                      {FOLLOWUP_TYPES.map((type) => <option key={type}>{type}</option>)}
                    </select>
                  </label>
                ) : <strong>{actionDialog.item.subject}</strong>}
                <label className="field">{actionDialog.kind === 'Edit' ? 'Subject' : 'Remark'}
                  <textarea className="textarea" required value={actionText} maxLength={actionDialog.kind === 'Edit' ? 200 : undefined}
                    onChange={(e) => setActionText(e.target.value)} />
                </label>
              </>
            )}
            <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => setActionDialog(null)}>Cancel</button>
              <button type="submit" className={actionDialog.kind === 'Delete' ? 'btn btn-danger' : 'btn btn-primary'}
                disabled={saving || (actionDialog.kind !== 'Delete' && !actionText.trim())}>
                {actionDialog.kind === 'Delete' ? 'Delete' : 'Save'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Schedule New Followup">
        <form onSubmit={handleCreate} style={{ display: 'grid', gap: 14 }}>
          <div className="form-grid">
            <div className="field">
              <label>Followup Type *</label>
              <select
                className="select"
                value={form.followup_type}
                onChange={(e) => setForm({ ...form, followup_type: e.target.value as FollowUpItem['followup_type'] })}
              >
                {FOLLOWUP_TYPES.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Lead (Optional)</label>
              <select
                className="select"
                value={form.lead}
                onChange={(e) => {
                  const ld = leads.find((x) => String(x.id) === e.target.value);
                  setForm({
                    ...form,
                    lead: e.target.value,
                    company: ld?.company ? String(ld.company) : form.company,
                    contact: ld?.contact ? String(ld.contact) : form.contact,
                  });
                }}
              >
                <option value="">-- General / No Lead --</option>
                {leads.map((l) => (
                  <option key={l.id} value={l.id}>{l.lead_code} — {l.title}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Company (Optional)</label>
              <select className="select" value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })}>
                <option value="">-- Select Company --</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Contact (Optional)</label>
              <select className="select" value={form.contact} onChange={(e) => setForm({ ...form, contact: e.target.value })}>
                <option value="">-- Select Contact --</option>
                {contacts.map((c) => (
                  <option key={c.id} value={c.id}>{c.full_name} ({c.phone})</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Due Date *</label>
              <CustomDatePicker
                ariaLabel="Followup due date"
                value={form.due_date}
                onChange={(val) => setForm({ ...form, due_date: val })}
              />
            </div>
            <div className="field">
              <label>Time</label>
              <CustomTimePicker ariaLabel="Follow-up time" value={form.due_time} onChange={(val) => setForm({ ...form, due_time: val })} />
            </div>
          </div>

          <div className="field">
            <label>Subject / Action Item *</label>
            <input
              className="input"
              required
              placeholder="e.g. Confirm powder-coating shade & dispatch schedule"
              value={form.subject}
              onChange={(e) => setForm({ ...form, subject: e.target.value })}
            />
          </div>

          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setCreateOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving...' : 'Schedule'}</button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(completeTarget)} onClose={() => setCompleteTarget(null)} title={`Complete Followup: ${completeTarget?.followup_type || ''}`}>
        <form onSubmit={handleComplete} style={{ display: 'grid', gap: 14 }}>
          <div style={{ fontSize: 13, color: '#334155', fontWeight: 600 }}>{completeTarget?.subject}</div>
          <div className="field">
            <label>Outcome / Discussion Summary *</label>
            <textarea
              className="textarea"
              required
              placeholder="What happened on the call / visit? Next step agreed..."
              value={outcomeText}
              onChange={(e) => setOutcomeText(e.target.value)}
            />
          </div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setCompleteTarget(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Completing...' : 'Mark Completed'}</button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(reschedTarget)} onClose={() => setReschedTarget(null)} title="Reschedule Followup">
        <form onSubmit={handleReschedule} style={{ display: 'grid', gap: 14 }}>
          <div className="form-grid">
            <div className="field">
              <label>New Date *</label>
              <CustomDatePicker ariaLabel="New schedule date" value={reschedDate} onChange={setReschedDate} />
            </div>
            <div className="field">
              <label>New Time</label>
              <CustomTimePicker ariaLabel="New follow-up time" value={reschedTime} onChange={setReschedTime} />
            </div>
          </div>
          <div className="field">
            <label>Reason for Reschedule</label>
            <input className="input" placeholder="Client requested next week..." value={reschedReason} onChange={(e) => setReschedReason(e.target.value)} />
          </div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setReschedTarget(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Updating...' : 'Save New Schedule'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
