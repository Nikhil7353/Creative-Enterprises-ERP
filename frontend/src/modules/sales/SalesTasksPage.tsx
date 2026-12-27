import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bookmark,
  Check,
  CheckSquare,
  ChevronRight,
  Edit2,
  Eye,
  FileText,
  Kanban,
  List,
  MapPin,
  Megaphone,
  MessageSquare,
  MoreVertical,
  PhoneCall,
  Plus,
  RotateCcw,
  Send,
  X,
} from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  CustomDatePicker,
  DetailDrawer,
  EmptyState,
  ErrorBanner,
  FilterBar,
  LoadingState,
  Modal,
  PageHeader,
  ProgressMeter,
  SelectDropdown,
  TabPills,
  ViewToggle,
} from '../../components/ui';
import type {
  CompanyItem,
  LeadItem,
  SalesTaskItem,
  TaskChecklistItem,
  TaskPriority,
  TaskStatus,
  TaskType,
  UserSummary,
} from '../../types/erp';
import { formatDate, localToday, OwnerInitials, useNarrowScreen } from './leadUi';

const TASK_STATUSES: TaskStatus[] = ['Backlog', 'To Do', 'In Progress', 'In Review', 'Done'];
const TASK_TYPES: TaskType[] = ['Task', 'Campaign', 'Proposal', 'Site Visit', 'Client Issue', 'Follow-up'];
const TASK_PRIORITIES: TaskPriority[] = ['Low', 'Medium', 'High', 'Critical'];
const STATUS_HINT: Record<TaskStatus, string> = {
  Backlog: 'Not planned yet',
  'To Do': 'Ready to start',
  'In Progress': 'Being worked on',
  'In Review': 'Waiting for a check',
  Done: 'Finished',
};

function statusSlug(status: TaskStatus) {
  return status.toLowerCase().replace(/[^a-z]+/g, '-');
}

function IssueTypeIcon({ type, size = 14 }: { type: TaskType; size?: number }) {
  switch (type) {
    case 'Campaign':
      return <Megaphone size={size} color="#7c3aed" aria-hidden="true" />;
    case 'Proposal':
      return <FileText size={size} color="#1d4ed8" aria-hidden="true" />;
    case 'Site Visit':
      return <MapPin size={size} color="#0f766e" aria-hidden="true" />;
    case 'Client Issue':
      return <AlertCircle size={size} color="#b91c1c" aria-hidden="true" />;
    case 'Follow-up':
      return <PhoneCall size={size} color="#c2410c" aria-hidden="true" />;
    default:
      return <Bookmark size={size} color="#1d4ed8" aria-hidden="true" />;
  }
}

function PriorityPill({ priority }: { priority: TaskPriority }) {
  return <span className={`task-priority task-priority-${priority.toLowerCase()}`}>{priority}</span>;
}

/** YYYY-MM-DD plus n calendar days. */
function addDays(iso: string, n: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + n)).toISOString().slice(0, 10);
}

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function labelList(labels: string) {
  return (labels || '').split(',').map((s) => s.trim()).filter(Boolean);
}

function FieldError({ message }: { message?: string }) {
  return message ? <span className="field-error" role="alert">{message}</span> : null;
}

const isOverdue = (t: SalesTaskItem) => t.status !== 'Done' && t.timing_state === 'Overdue';

/** Short due text for cards and rows. */
function dueInfo(t: SalesTaskItem): { text: string; tone: 'over' | 'today' | 'later' | 'done' | 'none' } {
  if (t.status === 'Done') {
    return { text: t.completed_at ? `Done ${formatDate(t.completed_at.slice(0, 10))}` : 'Done', tone: 'done' };
  }
  if (!t.due_date) return { text: 'No due date', tone: 'none' };
  const d = t.delta_days;
  if (isOverdue(t) || (d !== null && d < 0)) {
    return { text: d !== null && d < 0 ? `${plural(-d, 'day')} late` : 'Overdue', tone: 'over' };
  }
  if (d === 0) return { text: 'Due today', tone: 'today' };
  if (d === 1) return { text: 'Due tomorrow', tone: 'later' };
  return { text: `Due ${formatDate(t.due_date)}`, tone: 'later' };
}

const emptyTaskForm = {
  title: '',
  description: '',
  task_type: 'Task' as TaskType,
  status: 'To Do' as TaskStatus,
  priority: 'Medium' as TaskPriority,
  labels: '',
  story_points: '2',
  due_date: '',
  lead: '',
  company: '',
  assignee: '',
};

type MenuKey = 'open' | 'edit' | `move:${TaskStatus}`;

export function SalesTasksPage() {
  const { user } = useAuth();
  const { showSuccess, showError } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const isNarrow = useNarrowScreen(720);
  const isOwner = Boolean(user?.roles.includes('Owner'));
  const today = localToday();

  const [tasks, setTasks] = useState<SalesTaskItem[]>([]);
  const [leads, setLeads] = useState<LeadItem[]>([]);
  const [companies, setCompanies] = useState<CompanyItem[]>([]);
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [viewMode, setViewMode] = useState<'BOARD' | 'LIST'>('BOARD');
  const [scopeTab, setScopeTab] = useState<'ALL' | 'MINE'>('ALL');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [priorityFilter, setPriorityFilter] = useState<string>('ALL');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [search, setSearch] = useState('');

  const [draggedTaskId, setDraggedTaskId] = useState<number | null>(null);
  const [dragOverCol, setDragOverCol] = useState<TaskStatus | null>(null);

  const [selectedTask, setSelectedTask] = useState<SalesTaskItem | null>(null);
  const [newSubtaskText, setNewSubtaskText] = useState('');
  const [newCommentText, setNewCommentText] = useState('');
  const [postingComment, setPostingComment] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<SalesTaskItem | null>(null);
  const [form, setForm] = useState({ ...emptyTaskForm });
  const [titleError, setTitleError] = useState('');
  const [saving, setSaving] = useState(false);

  const [menu, setMenu] = useState<{ task: SalesTaskItem; top: number; left: number } | null>(null);

  const showBoard = viewMode === 'BOARD' && !isNarrow;

  useEffect(() => {
    if (!menu) return undefined;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('[data-task-action-surface]')) return;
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
      const [tsks, lds, comps, usrs] = await Promise.all([
        api.get<SalesTaskItem[]>('/sales/crm/tasks/'),
        api.get<LeadItem[]>('/sales/crm/leads/'),
        api.get<CompanyItem[]>('/masters/customers/'),
        api.get<UserSummary[]>('/users/'),
      ]);
      setTasks(tsks);
      setLeads(lds);
      setCompanies(comps);
      setUsers(usrs);
      if (selectedTask) {
        setSelectedTask(tsks.find((t) => t.id === selectedTask.id) || null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load tasks.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  // "My tasks" in the profile menu links here with ?mine=1.
  useEffect(() => {
    if (searchParams.get('mine') !== '1') return;
    setScopeTab('MINE');
    const next = new URLSearchParams(searchParams);
    next.delete('mine');
    setSearchParams(next, { replace: true });
  }, [searchParams]);

  // Opened from a link such as the Activity page: ?task=<id> opens that task.
  useEffect(() => {
    const id = searchParams.get('task');
    if (!id || loading) return;
    const match = tasks.find((item) => String(item.id) === id);
    if (match) setSelectedTask(match);
    else showError('That task is not in your list.');
    const next = new URLSearchParams(searchParams);
    next.delete('task');
    setSearchParams(next, { replace: true });
  }, [searchParams, loading]);

  function openCreate(defaultStatus: TaskStatus = 'To Do') {
    setMenu(null);
    setEditingTask(null);
    setForm({
      ...emptyTaskForm,
      status: defaultStatus,
      assignee: user ? String(user.id) : '',
    });
    setTitleError('');
    setModalOpen(true);
  }

  function openEdit(t: SalesTaskItem) {
    setMenu(null);
    setEditingTask(t);
    setForm({
      title: t.title,
      description: t.description || '',
      task_type: t.task_type,
      status: t.status,
      priority: t.priority,
      labels: t.labels || '',
      story_points: String(t.story_points || 2),
      due_date: t.due_date || '',
      lead: t.lead ? String(t.lead) : '',
      company: t.company ? String(t.company) : '',
      assignee: t.assignee ? String(t.assignee) : '',
    });
    setTitleError('');
    setModalOpen(true);
  }

  async function handleSaveTask(e: React.FormEvent) {
    e.preventDefault();
    if (!form.title.trim()) {
      setTitleError('Write what needs to be done, e.g. "Send revised price to Sahyadri".');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        title: form.title.trim(),
        description: form.description.trim(),
        task_type: form.task_type,
        status: form.status,
        priority: form.priority,
        labels: form.labels.trim(),
        story_points: Number(form.story_points || 2),
        due_date: form.due_date || null,
        lead: form.lead ? Number(form.lead) : null,
        company: form.company ? Number(form.company) : null,
        assignee: form.assignee ? Number(form.assignee) : null,
      };
      if (editingTask) {
        const updated = await api.patch<SalesTaskItem>(`/sales/crm/tasks/${editingTask.id}/`, payload);
        showSuccess(`${updated.task_key} updated.`);
        setSelectedTask(updated);
      } else {
        const created = await api.post<SalesTaskItem>('/sales/crm/tasks/', payload);
        const who = created.assignee && created.assignee !== user?.id ? ` and given to ${created.assignee_name}` : '';
        showSuccess(`Task ${created.task_key} created${who}.`);
      }
      setModalOpen(false);
      await loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to save task.');
    } finally {
      setSaving(false);
    }
  }

  async function handleMoveStatus(taskId: number, targetStatus: TaskStatus) {
    setMenu(null);
    const existing = tasks.find((t) => t.id === taskId);
    if (!existing || existing.status === targetStatus) return;

    // Move the card straight away; the server answer replaces it.
    setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, status: targetStatus } : t)));
    if (selectedTask?.id === taskId) {
      setSelectedTask({ ...selectedTask, status: targetStatus });
    }
    try {
      const updated = await api.post<SalesTaskItem>(`/sales/crm/tasks/${taskId}/move_status/`, {
        status: targetStatus,
      });
      setTasks((prev) => prev.map((t) => (t.id === taskId ? updated : t)));
      if (selectedTask?.id === taskId) setSelectedTask(updated);
      showSuccess(targetStatus === 'Done' ? `${updated.task_key} marked done.` : `${updated.task_key} moved to ${targetStatus}.`);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to move task.');
      await loadData();
    }
  }

  async function saveChecklist(task: SalesTaskItem, nextList: TaskChecklistItem[], failMessage: string) {
    try {
      const updated = await api.post<SalesTaskItem>(`/sales/crm/tasks/${task.id}/update_checklist/`, {
        checklist: nextList,
      });
      setTasks((prev) => prev.map((t) => (t.id === task.id ? updated : t)));
      setSelectedTask(updated);
      return true;
    } catch (err) {
      showError(err instanceof Error ? err.message : failMessage);
      return false;
    }
  }

  async function handleToggleChecklistItem(task: SalesTaskItem, itemId: string) {
    const nextList = (task.checklist || []).map((it) => (it.id === itemId ? { ...it, done: !it.done } : it));
    await saveChecklist(task, nextList, 'Unable to update the checklist.');
  }

  async function handleRemoveChecklistItem(task: SalesTaskItem, itemId: string) {
    const nextList = (task.checklist || []).filter((it) => it.id !== itemId);
    await saveChecklist(task, nextList, 'Unable to remove the step.');
  }

  async function handleAddSubtask(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedTask || !newSubtaskText.trim()) return;
    const nextList: TaskChecklistItem[] = [
      ...(selectedTask.checklist || []),
      { id: `sub-${Date.now()}`, text: newSubtaskText.trim(), done: false },
    ];
    if (await saveChecklist(selectedTask, nextList, 'Unable to add the step.')) setNewSubtaskText('');
  }

  async function handleAddComment(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedTask || !newCommentText.trim()) return;
    setPostingComment(true);
    try {
      const updated = await api.post<SalesTaskItem>(`/sales/crm/tasks/${selectedTask.id}/add_comment/`, {
        body: newCommentText.trim(),
      });
      setTasks((prev) => prev.map((t) => (t.id === selectedTask.id ? updated : t)));
      setSelectedTask(updated);
      setNewCommentText('');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to post comment.');
    } finally {
      setPostingComment(false);
    }
  }

  /* ---------- filtering ---------- */

  const filtered = tasks.filter((t) => {
    if (scopeTab === 'MINE' && user && t.assignee !== user.id) return false;
    if (typeFilter !== 'ALL' && t.task_type !== typeFilter) return false;
    if (priorityFilter !== 'ALL' && t.priority !== priorityFilter) return false;
    if (overdueOnly && !isOverdue(t)) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const hay = `${t.task_key} ${t.title} ${t.labels} ${t.company_name} ${t.lead_code} ${t.lead_title} ${t.assignee_name} ${t.description}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const openCount = tasks.filter((t) => t.status !== 'Done').length;
  const inProgressCount = tasks.filter((t) => t.status === 'In Progress').length;
  const overdueCount = tasks.filter(isOverdue).length;
  const assigneeIds = new Set(tasks.map((t) => t.assignee).filter((id) => id !== null));
  const showAssignee = isOwner || assigneeIds.size > 1 || tasks.some((t) => t.assignee !== user?.id);

  // List order: overdue first, then by due date (no date last), finished at the bottom.
  const listRows = [...filtered].sort((a, b) => {
    const ad = a.status === 'Done' ? 1 : 0;
    const bd = b.status === 'Done' ? 1 : 0;
    if (ad !== bd) return ad - bd;
    return (a.due_date || '9999').localeCompare(b.due_date || '9999');
  });

  /* ---------- ⋮ menu ---------- */

  function toggleMenu(event: React.MouseEvent<HTMLButtonElement>, task: SalesTaskItem) {
    event.stopPropagation();
    if (menu?.task.id === task.id) {
      setMenu(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const width = 232;
    const height = 330;
    setMenu({
      task,
      top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - height - 8)),
      left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
    });
  }

  function runMenuAction(key: MenuKey, task: SalesTaskItem) {
    setMenu(null);
    if (key === 'open') setSelectedTask(task);
    else if (key === 'edit') openEdit(task);
    else void handleMoveStatus(task.id, key.slice(5) as TaskStatus);
  }

  function renderMenuTrigger(task: SalesTaskItem, className = 'lead-card-menu') {
    return (
      <button
        type="button"
        className={className}
        aria-label={`More actions for ${task.task_key}`}
        aria-haspopup="menu"
        aria-expanded={menu?.task.id === task.id}
        data-task-action-surface
        draggable={false}
        onClick={(event) => toggleMenu(event, task)}
      >
        <MoreVertical size={16} />
      </button>
    );
  }

  /* ---------- pieces ---------- */

  function nextStep(t: SalesTaskItem): { label: string; status: TaskStatus; icon: React.ReactNode } {
    if (t.status === 'Done') return { label: 'Reopen', status: 'To Do', icon: <RotateCcw size={14} /> };
    if (t.status === 'Backlog' || t.status === 'To Do') return { label: 'Start work', status: 'In Progress', icon: <ArrowRight size={14} /> };
    return { label: 'Mark done', status: 'Done', icon: <Check size={14} /> };
  }

  function renderDue(t: SalesTaskItem) {
    const due = dueInfo(t);
    if (due.tone === 'none') return null;
    return <span className={`task-due tone-${due.tone}`}>{due.text}</span>;
  }

  function renderLink(t: SalesTaskItem) {
    const parts = [t.lead_code, t.company_name || t.lead_title].filter(Boolean);
    return parts.length ? <div className="task-link-line">{parts.join(' · ')}</div> : null;
  }

  function renderCard(t: SalesTaskItem, draggableCard: boolean) {
    const checks = t.checklist || [];
    const doneChecks = checks.filter((c) => c.done).length;
    const labels = labelList(t.labels);
    return (
      <div
        key={t.id}
        className={`kanban-card task-card${isOverdue(t) ? ' is-overdue' : ''}${t.status === 'Done' ? ' is-done' : ''}`}
        draggable={draggableCard}
        role="button"
        tabIndex={0}
        onDragStart={() => setDraggedTaskId(t.id)}
        onDragEnd={() => {
          setDraggedTaskId(null);
          setDragOverCol(null);
        }}
        onClick={() => setSelectedTask(t)}
        onKeyDown={(e) => {
          if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            setSelectedTask(t);
          }
        }}
      >
        <div className="task-card-top">
          <span className="task-key" title={t.task_type}>
            <IssueTypeIcon type={t.task_type} />
            <span>{t.task_key}</span>
          </span>
          <PriorityPill priority={t.priority} />
          {renderMenuTrigger(t)}
        </div>
        <div className="task-card-title">{t.title}</div>
        {renderLink(t)}
        {labels.length > 0 && (
          <div className="task-labels">
            {labels.slice(0, 2).map((lb) => <span key={lb} className="task-label">{lb}</span>)}
            {labels.length > 2 && <span className="task-label task-label-more">+{labels.length - 2}</span>}
          </div>
        )}
        <div className="task-card-foot">
          {renderDue(t)}
          {checks.length > 0 && (
            <span className={`task-meta${doneChecks === checks.length ? ' is-complete' : ''}`} title="Checklist steps done">
              <CheckSquare size={12} aria-hidden="true" /> {doneChecks}/{checks.length}
            </span>
          )}
          {t.comments.length > 0 && (
            <span className="task-meta" title="Comments">
              <MessageSquare size={12} aria-hidden="true" /> {t.comments.length}
            </span>
          )}
          {showAssignee && (
            <span className="task-assignee" title={t.assignee_name ? `Assigned to ${t.assignee_name}` : 'Unassigned'}>
              {t.assignee_name ? <OwnerInitials name={t.assignee_name} /> : <span className="task-unassigned">?</span>}
            </span>
          )}
        </div>
      </div>
    );
  }

  /* ---------- form options ---------- */

  const assigneeOptions = [
    { value: '', label: 'Nobody yet' },
    // Only the Owner can give work to someone else; the person already on the task stays visible.
    ...users.filter((u) => isOwner || u.id === user?.id || String(u.id) === form.assignee).map((u) => ({ value: String(u.id), label: u.id === user?.id ? `${u.full_name} (me)` : u.full_name, badge: u.primary_role })),
  ];
  const leadOptions = [
    { value: '', label: 'No lead' },
    ...leads.map((l) => ({ value: String(l.id), label: `${l.lead_code} · ${l.title}`, subtext: [l.company_display_name, l.stage].filter(Boolean).join(' · ') })),
  ];
  const companyOptions = [
    { value: '', label: 'No company' },
    ...companies.map((c) => ({ value: String(c.id), label: c.name, badge: c.company_type })),
  ];
  const moreDetailsUsed = Boolean(form.labels.trim()) || form.story_points !== '2' || form.status !== 'To Do';

  const sel = selectedTask;
  const selChecks = sel?.checklist || [];
  const selDone = selChecks.filter((c) => c.done).length;
  const selDue = sel ? dueInfo(sel) : null;
  const selNext = sel ? nextStep(sel) : null;

  return (
    <div>
      <PageHeader
        title="Tasks"
        meta={
          !loading && (
            <span className="lead-summary">
              <strong>{openCount} open</strong>
              {' · '}{inProgressCount} in progress
              {overdueCount > 0 && (
                <>
                  {' · '}
                  <button type="button" className="lead-summary-overdue" aria-pressed={overdueOnly} onClick={() => setOverdueOnly((v) => !v)}>
                    {overdueCount} overdue
                  </button>
                </>
              )}
            </span>
          )
        }
        actions={
          <button type="button" className="btn btn-primary" onClick={() => openCreate('To Do')}>
            <Plus size={16} />
            <span>New task</span>
          </button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={loadData} />}

      <FilterBar
        tabs={(
          <TabPills
            ariaLabel="Whose tasks"
            active={scopeTab}
            onChange={setScopeTab}
            items={[
              { key: 'ALL', label: 'All tasks', count: tasks.length },
              { key: 'MINE', label: 'Assigned to me', count: user ? tasks.filter((t) => t.assignee === user.id).length : 0 },
            ]}
          />
        )}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search task, TSK number, label, lead, company…"
        activeFilters={[typeFilter !== 'ALL', priorityFilter !== 'ALL', overdueOnly].filter(Boolean).length}
        filters={
          <>
            <SelectDropdown
              ariaLabel="Task type"
              icon={Bookmark}
              value={typeFilter}
              defaultValue="ALL"
              searchable={false}
              minWidth={150}
              onChange={setTypeFilter}
              options={[
                { value: 'ALL', label: 'All types' },
                ...TASK_TYPES.map((tp) => ({ value: tp, label: tp })),
              ]}
            />
            <SelectDropdown
              ariaLabel="Priority"
              icon={AlertCircle}
              value={priorityFilter}
              defaultValue="ALL"
              searchable={false}
              minWidth={155}
              onChange={setPriorityFilter}
              options={[
                { value: 'ALL', label: 'All priorities' },
                ...TASK_PRIORITIES.map((pr) => ({ value: pr, label: pr })),
              ]}
            />
            {overdueOnly && (
              <button type="button" className="lead-quick-chip lead-quick-overdue active" onClick={() => setOverdueOnly(false)}>
                Overdue only <X size={12} aria-hidden="true" />
              </button>
            )}
          </>
        }
        rightSlot={
          <>
            <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>{plural(filtered.length, 'task')}</span>
            {!isNarrow && (
              <ViewToggle
                value={viewMode}
                onChange={setViewMode}
                options={[
                  { value: 'BOARD', label: 'Board', icon: <Kanban size={14} /> },
                  { value: 'LIST', label: 'List', icon: <List size={14} /> },
                ]}
              />
            )}
          </>
        }
      />

      {loading ? (
        <LoadingState label="Loading tasks…" />
      ) : showBoard ? (
        <div className="kanban-grid task-board">
          {TASK_STATUSES.map((colStatus) => {
            const colTasks = filtered.filter((t) => t.status === colStatus);
            const isOver = dragOverCol === colStatus;
            return (
              <div
                key={colStatus}
                className={`kanban-col task-col status-${statusSlug(colStatus)}${isOver ? ' is-drop-target' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (dragOverCol !== colStatus) setDragOverCol(colStatus);
                }}
                onDragLeave={() => setDragOverCol(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverCol(null);
                  if (draggedTaskId !== null) {
                    handleMoveStatus(draggedTaskId, colStatus);
                    setDraggedTaskId(null);
                  }
                }}
              >
                <div className="kanban-col-header task-col-header">
                  <div className="task-col-id">
                    <span className="task-col-name">{colStatus}</span>
                    <span className="task-col-count">{colTasks.length}</span>
                  </div>
                  <button
                    type="button"
                    className="lead-col-fold"
                    onClick={() => openCreate(colStatus)}
                    aria-label={`New task in ${colStatus}`}
                    title={`New task in ${colStatus}`}
                  >
                    <Plus size={14} />
                  </button>
                </div>

                <div className="kanban-col-body">
                  {colTasks.length === 0 ? (
                    <div className="lead-col-empty">
                      {STATUS_HINT[colStatus]}
                      <br />
                      <span className="task-col-drop">Drag a card here</span>
                    </div>
                  ) : (
                    colTasks.map((t) => renderCard(t, true))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          title={tasks.length ? 'No tasks match these filters' : 'No tasks yet'}
          description={tasks.length ? 'Try another tab, or clear the search and filters.' : 'Create a task for a quote to prepare, a visit to plan or anything else to get done.'}
          action={
            <button type="button" className="btn btn-primary" onClick={() => openCreate('To Do')}>
              <Plus size={15} />
              <span>New task</span>
            </button>
          }
        />
      ) : isNarrow ? (
        <div className="task-mobile-list">{listRows.map((t) => renderCard(t, false))}</div>
      ) : (
        <div className={`card task-list${showAssignee ? ' has-owner' : ''}`}>
          <div className="task-row task-head" aria-hidden="true">
            <span>Task</span>
            <span>Status</span>
            <span>Priority</span>
            <span>Due</span>
            {showAssignee && <span>Assigned to</span>}
            <span />
          </div>
          {listRows.map((t) => {
            const checks = t.checklist || [];
            const due = dueInfo(t);
            return (
              <div
                key={t.id}
                className={`task-row${isOverdue(t) ? ' is-overdue' : ''}${t.status === 'Done' ? ' is-done' : ''}`}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedTask(t)}
                onKeyDown={(e) => {
                  if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    setSelectedTask(t);
                  }
                }}
              >
                <div className="task-row-main">
                  <span className="task-key"><IssueTypeIcon type={t.task_type} /><span>{t.task_key}</span></span>
                  <div className="task-card-title">{t.title}</div>
                  <div className="task-link-line">
                    {[t.lead_code, t.company_name || t.lead_title, checks.length ? `${checks.filter((c) => c.done).length}/${checks.length} steps` : '', t.comments.length ? plural(t.comments.length, 'comment') : '']
                      .filter(Boolean).join(' · ')}
                  </div>
                </div>
                <span><span className={`task-status status-${statusSlug(t.status)}`}>{t.status}</span></span>
                <span><PriorityPill priority={t.priority} /></span>
                <span className="task-row-due">
                  {t.due_date && t.status !== 'Done' && <span className="task-row-date">{formatDate(t.due_date)}</span>}
                  {due.tone === 'none' && <span className="lead-empty">No date</span>}
                  {(due.tone === 'over' || due.tone === 'today' || due.tone === 'done' || t.delta_days === 1) && (
                    <span className={`task-due tone-${due.tone}`}>{due.text}</span>
                  )}
                </span>
                {showAssignee && <span className="task-row-owner">{t.assignee_name || 'Unassigned'}</span>}
                <span className="task-row-actions" onClick={(e) => e.stopPropagation()}>{renderMenuTrigger(t)}</span>
              </div>
            );
          })}
        </div>
      )}

      <DetailDrawer
        open={Boolean(sel)}
        onClose={() => { if (!menu) setSelectedTask(null); }}
        title={sel?.title || ''}
        subtitle={sel ? [sel.task_key, sel.task_type, sel.reporter_name && `Created by ${sel.reporter_name}`].filter(Boolean).join(' · ') : ''}
        badge={sel ? <PriorityPill priority={sel.priority} /> : null}
        footer={
          sel && selNext ? (
            <div className="lead-drawer-footer">
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => openEdit(sel)}>
                <Edit2 size={14} />
                <span>Edit task</span>
              </button>
              <button type="button" className="btn btn-primary btn-sm lead-drawer-primary" onClick={() => handleMoveStatus(sel.id, selNext.status)}>
                {selNext.icon}
                <span>{selNext.label}</span>
              </button>
              {renderMenuTrigger(sel, 'btn btn-secondary btn-sm lead-drawer-more')}
            </div>
          ) : null
        }
      >
        {sel && selDue && (
          <>
            <div className="task-steps" role="group" aria-label="Task status">
              {TASK_STATUSES.map((st) => (
                <button
                  key={st}
                  type="button"
                  className={`task-step status-${statusSlug(st)}`}
                  aria-pressed={sel.status === st}
                  title={STATUS_HINT[st]}
                  onClick={() => handleMoveStatus(sel.id, st)}
                >
                  {st}
                </button>
              ))}
            </div>

            <div className={`lead-next-step${selDue.tone === 'over' ? ' is-overdue' : ''}`}>
              <div className="lead-next-step-head">
                <span className="lead-section-label">
                  {selDue.tone === 'over' ? `Overdue · ${selDue.text}` : sel.status === 'Done' ? 'Finished' : 'Due'}
                </span>
              </div>
              <div className="lead-next-step-what">
                {sel.status === 'Done'
                  ? (sel.completed_at ? formatDate(sel.completed_at.slice(0, 10)) : 'Done')
                  : sel.due_date ? formatDate(sel.due_date) : 'No due date'}
              </div>
              <div className="lead-next-step-sub">
                {sel.assignee_name ? `Assigned to ${sel.assignee_name}${sel.assignee === user?.id ? ' (me)' : ''}` : 'Not assigned to anyone yet'}
              </div>
            </div>

            <div className="lead-details-card">
              {([
                ['Company', sel.company_name],
                ['Effort', sel.story_points ? plural(sel.story_points, 'point') : ''],
              ] as Array<[string, string]>).filter(([, v]) => v).map(([label, value]) => (
                <div key={label}>
                  <div className="lead-detail-label">{label}</div>
                  <div className="lead-detail-value">{value}</div>
                </div>
              ))}
              {sel.lead && (
                <div className="lead-detail-wide">
                  <div className="lead-detail-label">Lead</div>
                  <button type="button" className="lead-link-btn task-lead-link" onClick={() => navigate(`/sales/leads?lead=${sel.lead}`)}>
                    {[sel.lead_code, sel.lead_title].filter(Boolean).join(' · ')} <ChevronRight size={13} aria-hidden="true" />
                  </button>
                </div>
              )}
              {labelList(sel.labels).length > 0 && (
                <div className="lead-detail-wide">
                  <div className="lead-detail-label">Labels</div>
                  <div className="task-labels">
                    {labelList(sel.labels).map((lb) => <span key={lb} className="task-label">{lb}</span>)}
                  </div>
                </div>
              )}
            </div>

            <div className="lead-notes-card">
              <div className="fu-section-head">
                <span className="lead-section-label">Description</span>
                {!sel.description && (
                  <button type="button" className="lead-link-btn" onClick={() => openEdit(sel)}>
                    <Plus size={13} /> Add
                  </button>
                )}
              </div>
              {sel.description
                ? <div className="lead-notes-text">{sel.description}</div>
                : <div className="lead-empty" style={{ marginTop: 4 }}>No description.</div>}
            </div>

            <div className="lead-notes-card">
              <div className="fu-section-head">
                <span className="lead-section-label">Checklist {selChecks.length > 0 && `(${selDone}/${selChecks.length})`}</span>
              </div>
              {selChecks.length > 0 && (
                <div style={{ margin: '8px 0' }}>
                  <ProgressMeter value={selDone} max={Math.max(1, selChecks.length)} color="#15803d" height={6} />
                </div>
              )}
              {selChecks.length > 0 && (
                <div className="task-checklist">
                  {selChecks.map((it) => (
                    <div key={it.id} className={`task-check-row${it.done ? ' is-done' : ''}`}>
                      <label>
                        <input type="checkbox" checked={it.done} onChange={() => handleToggleChecklistItem(sel, it.id)} />
                        <span>{it.text}</span>
                      </label>
                      <button type="button" className="task-check-remove" aria-label={`Remove step: ${it.text}`} title="Remove this step"
                        onClick={() => handleRemoveChecklistItem(sel, it.id)}>
                        <X size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <form onSubmit={handleAddSubtask} className="task-inline-form">
                <input
                  className="input"
                  placeholder={selChecks.length ? 'Add another step…' : 'Break it into steps, e.g. "Get drawing approved"'}
                  value={newSubtaskText}
                  onChange={(e) => setNewSubtaskText(e.target.value)}
                />
                <button type="submit" className="btn btn-secondary btn-sm" disabled={!newSubtaskText.trim()}>Add</button>
              </form>
            </div>

            <div className="lead-notes-card">
              <div className="lead-section-label">Comments ({sel.comments.length})</div>
              {sel.comments.length > 0 && (
                <div className="task-comments">
                  {sel.comments.map((cm) => (
                    <div key={cm.id} className="task-comment">
                      <div className="task-comment-head">
                        <strong>{cm.author_name || 'User'}</strong>
                        <span>{new Date(cm.created_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span>
                      </div>
                      <div className="task-comment-body">{cm.body}</div>
                    </div>
                  ))}
                </div>
              )}
              <form onSubmit={handleAddComment} className="task-inline-form">
                <input
                  className="input"
                  placeholder={sel.comments.length ? 'Reply…' : 'Write a comment or update…'}
                  value={newCommentText}
                  onChange={(e) => setNewCommentText(e.target.value)}
                />
                <button type="submit" className="btn btn-primary btn-sm" disabled={postingComment || !newCommentText.trim()}>
                  <Send size={13} />
                  <span>{postingComment ? 'Posting…' : 'Post'}</span>
                </button>
              </form>
            </div>
          </>
        )}
      </DetailDrawer>

      {menu && (
        <div
          className="lead-action-menu"
          role="menu"
          aria-label={`Actions for ${menu.task.task_key}`}
          data-task-action-surface
          style={{ top: menu.top, left: menu.left }}
        >
          {selectedTask?.id !== menu.task.id && (
            <button type="button" className="lead-action-item" role="menuitem" onClick={() => runMenuAction('open', menu.task)}>
              <Eye size={15} /><span className="lead-action-label">Open</span>
            </button>
          )}
          <button type="button" className="lead-action-item" role="menuitem" onClick={() => runMenuAction('edit', menu.task)}>
            <Edit2 size={15} /><span className="lead-action-label">Edit task</span>
          </button>
          {TASK_STATUSES.filter((st) => st !== menu.task.status).map((st, i) => (
            <button
              key={st}
              type="button"
              className={`lead-action-item${i === 0 ? ' lead-action-group-start' : ''}`}
              role="menuitem"
              onClick={() => runMenuAction(`move:${st}`, menu.task)}
            >
              {st === 'Done' ? <Check size={15} /> : <ArrowRight size={15} />}
              <span className="lead-action-label">{st === 'Done' ? 'Mark done' : `Move to ${st}`}</span>
            </button>
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => { if (!saving) setModalOpen(false); }}
        title={editingTask ? `Edit ${editingTask.task_key}` : 'New task'}
      >
        <form onSubmit={handleSaveTask} noValidate className="lead-form">
          <section className="lead-form-section">
            <h3 className="lead-form-heading"><span>1</span> What needs to be done</h3>
            <div className="field">
              <label htmlFor="task-title">Task *</label>
              <input
                id="task-title"
                className="input"
                maxLength={200}
                placeholder="e.g. Prepare bulk quote for Sahyadri 40 trolleys"
                value={form.title}
                aria-invalid={Boolean(titleError)}
                onChange={(e) => { setForm({ ...form, title: e.target.value }); if (titleError) setTitleError(''); }}
              />
              <FieldError message={titleError} />
            </div>
            <div className="form-grid">
              <div className="field">
                <label>Type</label>
                <SelectDropdown value={form.task_type} onChange={(value) => setForm({ ...form, task_type: value as TaskType })}
                  options={TASK_TYPES.map((tp) => ({ value: tp, label: tp }))} ariaLabel="Task type" searchable={false} highlightWhenSet={false} />
              </div>
              <div className="field">
                <label>Priority</label>
                <SelectDropdown value={form.priority} onChange={(value) => setForm({ ...form, priority: value as TaskPriority })}
                  options={TASK_PRIORITIES.map((pr) => ({ value: pr, label: pr }))} ariaLabel="Priority" searchable={false} highlightWhenSet={false} />
              </div>
            </div>
            <div className="field">
              <label>Details</label>
              <textarea className="textarea" placeholder="Anything the person doing it should know" value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </div>
          </section>

          <section className="lead-form-section">
            <h3 className="lead-form-heading"><span>2</span> Who and by when</h3>
            <div className="form-grid">
              <div className="field">
                <label>Assigned to</label>
                <SelectDropdown value={form.assignee} onChange={(value) => setForm({ ...form, assignee: value })}
                  options={assigneeOptions} searchable highlightWhenSet={false} ariaLabel="Assigned to" />
              </div>
              <div className="field">
                <label>Due date</label>
                <CustomDatePicker ariaLabel="Task due date" value={form.due_date} onChange={(val) => setForm({ ...form, due_date: val })} />
                <div className="fu-date-chips" role="group" aria-label="Quick due dates">
                  {([['Today', today], ['Tomorrow', addDays(today, 1)], ['In 3 days', addDays(today, 3)], ['Next week', addDays(today, 7)]] as Array<[string, string]>).map(([label, date]) => (
                    <button key={label} type="button" className="fu-date-chip" aria-pressed={form.due_date === date} onClick={() => setForm({ ...form, due_date: date })}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          <section className="lead-form-section">
            <h3 className="lead-form-heading"><span>3</span> Linked to</h3>
            <div className="form-grid">
              <div className="field">
                <label>Lead</label>
                <SelectDropdown value={form.lead} searchable highlightWhenSet={false} ariaLabel="Linked lead" placeholder="Search a lead…"
                  options={leadOptions}
                  onChange={(value) => {
                    const ld = leads.find((x) => String(x.id) === value);
                    setForm({ ...form, lead: value, company: ld?.company ? String(ld.company) : form.company });
                  }}
                />
              </div>
              <div className="field">
                <label>Company</label>
                <SelectDropdown value={form.company} onChange={(value) => setForm({ ...form, company: value })}
                  placeholder="Search a company…" options={companyOptions} searchable highlightWhenSet={false} ariaLabel="Linked company" />
              </div>
            </div>
          </section>

          <details className="contact-more" open={moreDetailsUsed || undefined}>
            <summary>More details (status, labels, effort)</summary>
            <div className="form-grid" style={{ marginTop: 12 }}>
              <div className="field">
                <label>Status</label>
                <SelectDropdown value={form.status} onChange={(value) => setForm({ ...form, status: value as TaskStatus })}
                  options={TASK_STATUSES.map((st) => ({ value: st, label: st, subtext: STATUS_HINT[st] }))} ariaLabel="Status" searchable={false} highlightWhenSet={false} />
              </div>
              <div className="field">
                <label>Effort (points)</label>
                <SelectDropdown value={form.story_points} onChange={(value) => setForm({ ...form, story_points: value })}
                  options={[1, 2, 3, 5, 8, 13].map((points) => ({ value: String(points), label: plural(points, 'point') }))} ariaLabel="Effort points" searchable={false} highlightWhenSet={false} />
              </div>
            </div>
            <div className="field" style={{ marginTop: 12 }}>
              <label>Labels</label>
              <input
                className="input"
                placeholder="Separate with commas, e.g. Industrial, Urgent-Quote"
                value={form.labels}
                onChange={(e) => setForm({ ...form, labels: e.target.value })}
              />
            </div>
          </details>

          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => setModalOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : editingTask ? 'Save task' : 'Create task'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
