import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  CheckSquare,
  Edit2,
  FileText,
  Kanban,
  List,
  MapPin,
  Megaphone,
  MessageSquare,
  PhoneCall,
  Plus,
  Send,
} from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  CustomDatePicker,
  DataTable,
  DetailDrawer,
  EntityAvatar,
  ErrorBanner,
  FilterBar,
  LoadingState,
  Modal,
  PageHeader,
  ProgressMeter,
  SelectDropdown,
  StatCard,
  StatusBadge,
  TabPills,
  TimingBadge,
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

const TASK_STATUSES: TaskStatus[] = ['Backlog', 'To Do', 'In Progress', 'In Review', 'Done'];
const TASK_TYPES: TaskType[] = ['Task', 'Campaign', 'Proposal', 'Site Visit', 'Client Issue', 'Follow-up'];
const TASK_PRIORITIES: TaskPriority[] = ['Low', 'Medium', 'High', 'Critical'];

function IssueTypeIcon({ type }: { type: TaskType }) {
  switch (type) {
    case 'Campaign':
      return <Megaphone size={14} color="#7c3aed" />;
    case 'Proposal':
      return <FileText size={14} color="#1d4ed8" />;
    case 'Site Visit':
      return <MapPin size={14} color="#0f766e" />;
    case 'Client Issue':
      return <AlertCircle size={14} color="#b91c1c" />;
    case 'Follow-up':
      return <PhoneCall size={14} color="#c2410c" />;
    default:
      return <Bookmark size={14} color="#1d4ed8" />;
  }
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

export function SalesTasksPage() {
  const { user } = useAuth();
  const { showSuccess, showError } = useToast();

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
  const [saving, setSaving] = useState(false);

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
      setError(err instanceof Error ? err.message : 'Failed to load tasks board.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  function openCreate(defaultStatus: TaskStatus = 'To Do') {
    setEditingTask(null);
    setForm({
      ...emptyTaskForm,
      status: defaultStatus,
      assignee: user ? String(user.id) : '',
    });
    setModalOpen(true);
  }

  function openEdit(t: SalesTaskItem) {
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
    setModalOpen(true);
  }

  async function handleSaveTask(e: React.FormEvent) {
    e.preventDefault();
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
        showSuccess(`Task ${created.task_key} created.`);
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
    const existing = tasks.find((t) => t.id === taskId);
    if (!existing || existing.status === targetStatus) return;

    // Optimistic update for snappy Jira drag-and-drop feel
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
      showSuccess(`${updated.task_key} moved to ${targetStatus}.`);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to move task.');
      await loadData();
    }
  }

  async function handleToggleChecklistItem(task: SalesTaskItem, itemId: string) {
    const nextList: TaskChecklistItem[] = (task.checklist || []).map((it) =>
      it.id === itemId ? { ...it, done: !it.done } : it
    );
    try {
      const updated = await api.post<SalesTaskItem>(`/sales/crm/tasks/${task.id}/update_checklist/`, {
        checklist: nextList,
      });
      setTasks((prev) => prev.map((t) => (t.id === task.id ? updated : t)));
      setSelectedTask(updated);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to update subtask.');
    }
  }

  async function handleAddSubtask(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedTask || !newSubtaskText.trim()) return;
    const nextList: TaskChecklistItem[] = [
      ...(selectedTask.checklist || []),
      { id: `sub-${Date.now()}`, text: newSubtaskText.trim(), done: false },
    ];
    try {
      const updated = await api.post<SalesTaskItem>(`/sales/crm/tasks/${selectedTask.id}/update_checklist/`, {
        checklist: nextList,
      });
      setTasks((prev) => prev.map((t) => (t.id === selectedTask.id ? updated : t)));
      setSelectedTask(updated);
      setNewSubtaskText('');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to add subtask.');
    }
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

  const filtered = tasks.filter((t) => {

    if (scopeTab === 'MINE' && user && t.assignee !== user.id) return false;
    if (typeFilter !== 'ALL' && t.task_type !== typeFilter) return false;
    if (priorityFilter !== 'ALL' && t.priority !== priorityFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      const hay = `${t.task_key} ${t.title} ${t.labels} ${t.company_name} ${t.lead_code} ${t.assignee_name}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const openCount = tasks.filter((t) => t.status !== 'Done').length;
  const inProgressCount = tasks.filter((t) => t.status === 'In Progress').length;
  const overdueCount = tasks.filter((t) => t.status !== 'Done' && t.timing_state === 'Overdue').length;
  const doneCount = tasks.filter((t) => t.status === 'Done').length;

  return (
    <div>
      <PageHeader
        title="Tasks Board (Sprint & Issue Tracker)"
        actions={
          <button type="button" className="btn btn-primary" onClick={() => openCreate('To Do')}>
            <Plus size={16} />
            <span>Create Task</span>
          </button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={loadData} />}

      <div className="kpi-grid">
        <StatCard label="Open Tasks" value={openCount} sub={`${tasks.length} total issues`} icon={Kanban} tone="blue" />
        <StatCard label="In Progress" value={inProgressCount} sub="Active work right now" icon={CheckSquare} tone="orange" />
        <StatCard
          label="Overdue Tasks"
          value={overdueCount}
          sub={overdueCount > 0 ? 'Past target due date' : 'All on schedule'}
          icon={AlertCircle}
          alert={overdueCount > 0}
          tone="red"
        />
        <StatCard label="Completed (Done)" value={doneCount} sub="Finished sprint items" icon={Bookmark} tone="green" />
      </div>

      <TabPills
        ariaLabel="Task Ownership"
        active={scopeTab}
        onChange={setScopeTab}
        items={[
          { key: 'ALL', label: 'All Board Tasks', count: tasks.length },
          {
            key: 'MINE',
            label: 'Assigned to Me',
            count: user ? tasks.filter((t) => t.assignee === user.id).length : 0,
          },
        ]}
      />

      <FilterBar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search TSK key, title, label, company..."
        filters={
          <>
            <SelectDropdown
              ariaLabel="Issue type"
              icon={Bookmark}
              value={typeFilter}
              defaultValue="ALL"
              minWidth={150}
              onChange={setTypeFilter}
              options={[
                { value: 'ALL', label: 'All Types' },
                ...TASK_TYPES.map((tp) => ({ value: tp, label: tp })),
              ]}
            />
            <SelectDropdown
              ariaLabel="Priority"
              icon={AlertCircle}
              value={priorityFilter}
              defaultValue="ALL"
              minWidth={155}
              onChange={setPriorityFilter}
              options={[
                { value: 'ALL', label: 'All Priorities' },
                ...TASK_PRIORITIES.map((pr) => ({ value: pr, label: pr })),
              ]}
            />
          </>
        }
        rightSlot={
          <>
            <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>{filtered.length} tasks</span>
            <ViewToggle
              value={viewMode}
              onChange={setViewMode}
              options={[
                { value: 'BOARD', label: 'Board', icon: <Kanban size={14} /> },
                { value: 'LIST', label: 'List', icon: <List size={14} /> },
              ]}
            />
          </>
        }
      />

      {loading ? (
        <LoadingState label="Loading Jira tasks board..." />
      ) : viewMode === 'BOARD' ? (
        <div className="kanban-grid">
          {TASK_STATUSES.map((colStatus) => {
            const colTasks = filtered.filter((t) => t.status === colStatus);
            const totalPts = colTasks.reduce((acc, r) => acc + (r.story_points || 0), 0);
            const isOver = dragOverCol === colStatus;
            return (
              <div
                key={colStatus}
                className="kanban-col"
                style={{
                  borderColor: isOver ? '#1d4ed8' : undefined,
                  backgroundColor: isOver ? '#eff6ff' : undefined,
                }}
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
                <div className="kanban-col-header">
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13, color: '#0f172a' }}>
                      {colStatus} <span className="muted">({colTasks.length})</span>
                    </div>
                    <div style={{ fontSize: 11, color: '#64748b' }}>{totalPts} pts</div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => openCreate(colStatus)}
                    title={`Add task in ${colStatus}`}
                  >
                    <Plus size={13} />
                  </button>
                </div>

                <div className="kanban-col-body">
                  {colTasks.length === 0 ? (
                    <div style={{ padding: 20, textAlign: 'center', fontSize: 12, color: '#94a3b8' }}>
                      Drop tasks here
                    </div>
                  ) : (
                    colTasks.map((t) => {
                      const checks = t.checklist || [];
                      const doneChecks = checks.filter((c) => c.done).length;
                      const labelList = (t.labels || '')
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean);

                      return (
                        <div
                          key={t.id}
                          className="kanban-card"
                          draggable
                          onDragStart={() => setDraggedTaskId(t.id)}
                          onDragEnd={() => {
                            setDraggedTaskId(null);
                            setDragOverCol(null);
                          }}
                          onClick={() => setSelectedTask(t)}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, fontWeight: 700, color: '#475569' }}>
                              <IssueTypeIcon type={t.task_type} />
                              <span>{t.task_key}</span>
                            </span>
                            <StatusBadge status={t.priority} />
                          </div>

                          <div style={{ fontWeight: 600, fontSize: 13, color: '#0f172a', marginTop: 6, lineHeight: 1.35 }}>
                            {t.title}
                          </div>

                          {labelList.length > 0 && (
                            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 7 }}>
                              {labelList.slice(0, 3).map((lb) => (
                                <span key={lb} className="badge badge-slate" style={{ fontSize: 10 }}>
                                  {lb}
                                </span>
                              ))}
                            </div>
                          )}

                          {(t.company_name || t.lead_code) && (
                            <div style={{ fontSize: 11, color: '#475569', marginTop: 6 }}>
                              {t.lead_code ? `${t.lead_code}` : ''}
                              {t.lead_code && t.company_name ? ' · ' : ''}
                              {t.company_name}
                            </div>
                          )}

                          <div
                            style={{
                              marginTop: 10,
                              paddingTop: 8,
                              borderTop: '1px solid #f1f5f9',
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              gap: 6,
                              fontSize: 11,
                            }}
                          >
                            <div className="row-actions" style={{ gap: 6 }}>
                              {checks.length > 0 && (
                                <span className="muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                                  <CheckSquare size={12} /> {doneChecks}/{checks.length}
                                </span>
                              )}
                              {t.comments.length > 0 && (
                                <span className="muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                                  <MessageSquare size={12} /> {t.comments.length}
                                </span>
                              )}
                              <span
                                style={{
                                  padding: '1px 6px',
                                  borderRadius: 999,
                                  backgroundColor: '#f1f5f9',
                                  fontWeight: 700,
                                  color: '#334155',
                                }}
                              >
                                {t.story_points}p
                              </span>
                            </div>

                            <div className="row-actions" style={{ gap: 6 }}>
                              {t.due_date && (
                                <span
                                  style={{
                                    color: t.status !== 'Done' && t.timing_state === 'Overdue' ? '#b91c1c' : '#64748b',
                                    fontWeight: 600,
                                  }}
                                >
                                  {t.due_date}
                                </span>
                              )}
                              {t.assignee_name && <EntityAvatar name={t.assignee_name} />}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <DataTable<SalesTaskItem>
          rows={filtered}
          rowKey={(t) => t.id}
          onRowClick={(t) => setSelectedTask(t)}
          emptyTitle="No tasks found"
          emptyDescription="Create a Sales & Marketing task or adjust your filters."
          emptyAction={
            <button type="button" className="btn btn-primary" onClick={() => openCreate('To Do')}>
              <Plus size={15} />
              <span>Create Task</span>
            </button>
          }
          columns={[
            {
              key: 'key',
              header: 'Key',
              render: (t) => (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
                  <IssueTypeIcon type={t.task_type} />
                  <span>{t.task_key}</span>
                </span>
              ),
            },
            {
              key: 'title',
              header: 'Summary',
              render: (t) => (
                <div>
                  <div style={{ fontWeight: 600 }}>{t.title}</div>
                  {t.company_name && <div style={{ fontSize: 11, color: '#64748b' }}>{t.company_name}</div>}
                </div>
              ),
            },
            { key: 'status', header: 'Status', render: (t) => <StatusBadge status={t.status} /> },
            { key: 'priority', header: 'Priority', render: (t) => <StatusBadge status={t.priority} /> },
            {
              key: 'due',
              header: 'Due Date',
              render: (t) =>
                t.due_date ? (
                  <TimingBadge timingState={t.timing_state} deltaDays={t.delta_days} />
                ) : (
                  <span className="muted">-</span>
                ),
            },
            {
              key: 'assignee',
              header: 'Assignee',
              render: (t) => (t.assignee_name ? <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}><EntityAvatar name={t.assignee_name} /><span>{t.assignee_name}</span></div> : '-'),
            },
            { key: 'pts', header: 'Pts', align: 'right', render: (t) => <span className="num">{t.story_points}</span> },
          ]}
        />
      )}

      {/* Jira Issue Detail Drawer */}
      <DetailDrawer
        open={Boolean(selectedTask)}
        onClose={() => setSelectedTask(null)}
        title={selectedTask ? `${selectedTask.task_key} — ${selectedTask.title}` : ''}
        subtitle={
          selectedTask
            ? `${selectedTask.task_type} · Reporter: ${selectedTask.reporter_name || 'System'}`
            : ''
        }
        badge={
          selectedTask ? (
            <>
              <StatusBadge status={selectedTask.status} />
              <StatusBadge status={selectedTask.priority} />
            </>
          ) : null
        }
        footer={
          selectedTask ? (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => openEdit(selectedTask)}>
              <Edit2 size={14} />
              <span>Edit Issue</span>
            </button>
          ) : null
        }
      >
        {selectedTask && (
          <>
            {/* Status Switcher */}
            <div className="card" style={{ padding: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: '#334155' }}>Workflow Status</span>
              <SelectDropdown
                ariaLabel="Workflow Status"
                value={selectedTask.status}
                highlightWhenSet={false}
                minWidth={185}
                onChange={(val) => handleMoveStatus(selectedTask.id, val as TaskStatus)}
                options={TASK_STATUSES.map((st) => ({ value: st, label: st }))}
              />
            </div>

            {/* Metadata */}
            <div className="card" style={{ padding: 14, display: 'grid', gap: 8, fontSize: 13 }}>
              <div><span className="muted">Assignee:</span> <strong>{selectedTask.assignee_name || 'Unassigned'}</strong></div>
              <div><span className="muted">Story Points:</span> <strong>{selectedTask.story_points}</strong></div>
              <div><span className="muted">Due Date:</span> <strong>{selectedTask.due_date || 'Not set'}</strong></div>
              <div><span className="muted">Linked Company:</span> {selectedTask.company_name || '-'}</div>
              <div><span className="muted">Linked Lead:</span> {selectedTask.lead_code ? `${selectedTask.lead_code} — ${selectedTask.lead_title}` : '-'}</div>
              {selectedTask.labels && (
                <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
                  <span className="muted">Labels:</span>
                  {selectedTask.labels.split(',').map((l) => l.trim()).filter(Boolean).map((lb) => (
                    <span key={lb} className="badge badge-slate">{lb}</span>
                  ))}
                </div>
              )}
            </div>

            {/* Description */}
            <div className="card" style={{ padding: 14 }}>
              <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6 }}>Description</div>
              <div style={{ fontSize: 13, color: '#334155', whiteSpace: 'pre-wrap' }}>
                {selectedTask.description || 'No description provided.'}
              </div>
            </div>

            {/* Subtasks / Checklist */}
            <div className="card" style={{ padding: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <span style={{ fontWeight: 700, fontSize: 13 }}>
                  Subtasks ({(selectedTask.checklist || []).filter((c) => c.done).length}/{(selectedTask.checklist || []).length})
                </span>
              </div>
              {(selectedTask.checklist || []).length > 0 && (
                <div style={{ marginBottom: 10 }}>
                  <ProgressMeter
                    value={(selectedTask.checklist || []).filter((c) => c.done).length}
                    max={Math.max(1, (selectedTask.checklist || []).length)}
                    color="#15803d"
                    height={6}
                  />
                </div>
              )}
              <div style={{ display: 'grid', gap: 6, marginBottom: 10 }}>
                {(selectedTask.checklist || []).map((it) => (
                  <label
                    key={it.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontSize: 13,
                      cursor: 'pointer',
                      textDecoration: it.done ? 'line-through' : 'none',
                      color: it.done ? '#64748b' : '#0f172a',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={it.done}
                      onChange={() => handleToggleChecklistItem(selectedTask, it.id)}
                    />
                    <span>{it.text}</span>
                  </label>
                ))}
              </div>
              <form onSubmit={handleAddSubtask} style={{ display: 'flex', gap: 6 }}>
                <input
                  className="input"
                  placeholder="Add a subtask..."
                  value={newSubtaskText}
                  onChange={(e) => setNewSubtaskText(e.target.value)}
                />
                <button type="submit" className="btn btn-secondary btn-sm">Add</button>
              </form>
            </div>

            {/* Comments */}
            <div className="card" style={{ padding: 14 }}>
              <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 10 }}>
                Comments ({selectedTask.comments.length})
              </div>
              <div style={{ display: 'grid', gap: 10, marginBottom: 12 }}>
                {selectedTask.comments.length === 0 ? (
                  <div className="muted" style={{ fontSize: 12 }}>No comments yet.</div>
                ) : (
                  selectedTask.comments.map((cm) => (
                    <div key={cm.id} style={{ padding: 10, borderRadius: 6, backgroundColor: '#f8fafc', border: '1px solid #e2e8f0' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#64748b', marginBottom: 4 }}>
                        <strong style={{ color: '#0f172a' }}>{cm.author_name || 'User'}</strong>
                        <span>{new Date(cm.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</span>
                      </div>
                      <div style={{ fontSize: 13, color: '#1e293b', whiteSpace: 'pre-wrap' }}>{cm.body}</div>
                    </div>
                  ))
                )}
              </div>
              <form onSubmit={handleAddComment} style={{ display: 'flex', gap: 6 }}>
                <input
                  className="input"
                  placeholder="Write a comment..."
                  value={newCommentText}
                  onChange={(e) => setNewCommentText(e.target.value)}
                />
                <button type="submit" className="btn btn-primary btn-sm" disabled={postingComment}>
                  <Send size={13} />
                  <span>Post</span>
                </button>
              </form>
            </div>
          </>
        )}
      </DetailDrawer>

      {/* Create / Edit Task Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingTask ? `Edit ${editingTask.task_key}` : 'Create Jira Task'}
      >
        <form onSubmit={handleSaveTask} style={{ display: 'grid', gap: 14 }}>
          <div className="field">
            <label>Task Summary / Title *</label>
            <input
              className="input"
              required
              placeholder="e.g. Prepare bulk quote for Sahyadri 40 trolleys"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
            />
          </div>

          <div className="form-grid">
            <div className="field">
              <label>Issue Type</label>
              <SelectDropdown value={form.task_type} onChange={(value) => setForm({ ...form, task_type: value as TaskType })}
                options={TASK_TYPES.map((tp) => ({ value: tp, label: tp }))} ariaLabel="Issue type" />
            </div>
            <div className="field">
              <label>Status</label>
              <SelectDropdown value={form.status} onChange={(value) => setForm({ ...form, status: value as TaskStatus })}
                options={TASK_STATUSES.map((st) => ({ value: st, label: st }))} ariaLabel="Status" />
            </div>
            <div className="field">
              <label>Priority</label>
              <SelectDropdown value={form.priority} onChange={(value) => setForm({ ...form, priority: value as TaskPriority })}
                options={TASK_PRIORITIES.map((pr) => ({ value: pr, label: pr }))} ariaLabel="Priority" />
            </div>
            <div className="field">
              <label>Story Points</label>
              <SelectDropdown value={form.story_points} onChange={(value) => setForm({ ...form, story_points: value })}
                options={[1, 2, 3, 5, 8, 13].map((points) => ({ value: String(points), label: `${points} pts` }))} ariaLabel="Story points" />
            </div>
            <div className="field">
              <label>Assignee</label>
              <SelectDropdown value={form.assignee} onChange={(value) => setForm({ ...form, assignee: value })}
                placeholder="-- Unassigned --" options={users.map((u) => ({ value: String(u.id), label: u.full_name, badge: u.primary_role }))}
                searchable ariaLabel="Assignee" />
            </div>
            <div className="field">
              <label>Due Date</label>
              <CustomDatePicker
                ariaLabel="Task due date"
                value={form.due_date}
                onChange={(val) => setForm({ ...form, due_date: val })}
              />
            </div>
            <div className="field">
              <label>Linked Lead (Optional)</label>
              <SelectDropdown value={form.lead} placeholder="-- None --" searchable ariaLabel="Linked lead"
                options={leads.map((l) => ({ value: String(l.id), label: `${l.lead_code} — ${l.title}` }))}
                onChange={(value) => {
                  const ld = leads.find((x) => String(x.id) === value);
                  setForm({
                    ...form,
                    lead: value,
                    company: ld?.company ? String(ld.company) : form.company,
                  });
                }}
              />
            </div>
            <div className="field">
              <label>Linked Company (Optional)</label>
              <SelectDropdown value={form.company} onChange={(value) => setForm({ ...form, company: value })}
                placeholder="-- None --" options={companies.map((c) => ({ value: String(c.id), label: c.name, badge: c.company_type }))}
                searchable ariaLabel="Linked company" />
            </div>
          </div>

          <div className="field">
            <label>Labels (comma-separated)</label>
            <input
              className="input"
              placeholder="Industrial, Marketing, Urgent-Quote"
              value={form.labels}
              onChange={(e) => setForm({ ...form, labels: e.target.value })}
            />
          </div>

          <div className="field">
            <label>Description</label>
            <textarea className="textarea" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </div>

          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving...' : editingTask ? 'Save Task' : 'Create Task'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
