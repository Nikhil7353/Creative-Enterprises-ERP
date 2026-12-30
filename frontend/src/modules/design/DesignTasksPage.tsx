import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, Check, CheckSquare, Edit2, Kanban, List, ListChecks, MessageSquare, Plus, RotateCcw, Send, Trash2, X } from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { isOwner } from '../../config/rbac';
import { AdminHead, CustomDatePicker, DetailDrawer, EmptyState, ErrorBanner, LoadingState, Modal, Panel, ProgressMeter, SegTabs, SelectDropdown, ViewToggle } from '../../components/ui';
import { OwnerInitials, useNarrowScreen } from '../sales/leadUi';
import { dateTime, errorText, shortDate } from './shared';
import type { JobRow } from './types';

type Status = 'To Do' | 'In Progress' | 'In Review' | 'Done';
type Priority = 'Low' | 'Medium' | 'High' | 'Critical';
interface Step { id: string; text: string; done: boolean }
export interface DesignTask {
  id: number; task_key: string; title: string; description: string; task_type: string; status: Status; priority: Priority;
  due_date: string | null; days_left: number | null; job: number | null; job_code: string; job_title: string; customer_name: string;
  assignee: number | null; assignee_name: string; created_by: number | null; created_by_name: string; checklist: Step[]; completed_at: string | null;
  comments: Array<{ id: number; author_name: string; body: string; created_at: string }>; created_at: string;
}
interface TasksResponse { tasks: DesignTask[]; team: Array<{ id: number; name: string }> }

const STATUSES: Status[] = ['To Do', 'In Progress', 'In Review', 'Done'];
const HINT: Record<Status, string> = { 'To Do': 'Ready to start', 'In Progress': 'Being worked on', 'In Review': 'Waiting for a check', Done: 'Finished' };
const TYPES = ['Drawing', 'BOM', 'Site Measurement', 'Sample', 'Other'];
const PRIORITIES: Priority[] = ['Low', 'Medium', 'High', 'Critical'];
const slug = (s: Status) => s.toLowerCase().replace(/ /g, '-');
const late = (t: DesignTask) => (t.days_left ?? 0) < 0;
const byDue = (a: DesignTask, b: DesignTask) => Number(a.status === 'Done') - Number(b.status === 'Done') || (a.due_date || '9999').localeCompare(b.due_date || '9999') || a.id - b.id;

function Due({ t }: { t: DesignTask }) {
  if (t.status === 'Done') return <span className="task-due tone-done">Done{t.completed_at ? ` ${shortDate(t.completed_at)}` : ''}</span>;
  if (!t.due_date || t.days_left === null) return null;
  const d = t.days_left;
  const [tone, text] = d < 0 ? ['over', `${-d} day${d === -1 ? '' : 's'} late`] : d === 0 ? ['today', 'Due today'] : ['later', d === 1 ? 'Due tomorrow' : `Due ${shortDate(t.due_date)}`];
  return <span className={`task-due tone-${tone}`}>{text}</span>;
}
const Prio = ({ p }: { p: Priority }) => <span className={`task-priority task-priority-${p.toLowerCase()}`}>{p}</span>;

export function DesignTasksPage() {
  const { user } = useAuth();
  const { showSuccess, showError } = useToast();
  const [params, setParams] = useSearchParams();
  const narrow = useNarrowScreen(720);
  const owner = isOwner(user);
  const [data, setData] = useState<TasksResponse | null>(null);
  const [error, setError] = useState('');
  const [view, setView] = useState<'BOARD' | 'LIST'>('BOARD');
  const [show, setShow] = useState<'all' | 'mine' | 'late'>('all');
  const [q, setQ] = useState('');
  const [person, setPerson] = useState('ALL');
  const [dragged, setDragged] = useState<DesignTask | null>(null);
  const [over, setOver] = useState<Status | null>(null);
  const [form, setForm] = useState<{ task: DesignTask | null; status?: Status } | null>(null);

  const load = useCallback(() => {
    setError('');
    api.get<TasksResponse>('/design/tasks/').then(setData).catch((err) => setError(errorText(err, 'Could not load the tasks.')));
  }, []);
  useEffect(() => {
    load();
    window.addEventListener('ce-erp-refresh', load);
    return () => window.removeEventListener('ce-erp-refresh', load);
  }, [load]);

  const tasks = data?.tasks || [];
  const openId = Number(params.get('task')) || null;
  const selected = tasks.find((t) => t.id === openId) || null;
  const open = (id: number | null) => setParams(id ? { task: String(id) } : {}, { replace: true });
  const put = (t: DesignTask) => setData((d) => d && { ...d, tasks: d.tasks.map((x) => (x.id === t.id ? t : x)) });

  useEffect(() => {
    if (data && openId && !data.tasks.some((t) => t.id === openId)) {
      showError('That task is not in your list.');
      open(null);
    }
  }, [data, openId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function change(t: DesignTask, body: Record<string, unknown>, done = '') {
    if (body.status) put({ ...t, status: body.status as Status });
    try {
      put(await api.patch<DesignTask>(`/design/tasks/${t.id}/`, body));
      if (done) showSuccess(done);
      return true;
    } catch (err) {
      showError(errorText(err, 'Could not save.'));
      load();
      return false;
    }
  }
  const move = (t: DesignTask, status: Status) => t.status !== status && change(t, { status }, status === 'Done' ? `${t.task_key} marked done.` : `${t.task_key} moved to ${status}.`);

  async function remove(t: DesignTask) {
    if (!window.confirm(`Delete ${t.task_key} “${t.title}”? Its steps and comments are removed too.`)) return;
    try {
      await api.delete(`/design/tasks/${t.id}/`);
      showSuccess(`${t.task_key} deleted.`);
      open(null);
      load();
    } catch (err) {
      showError(errorText(err, 'Could not delete this task.'));
    }
  }

  const text = q.trim().toLowerCase();
  const rows = tasks.filter((t) =>
    (show !== 'mine' || t.assignee === user?.id) && (show !== 'late' || late(t)) && (person === 'ALL' || String(t.assignee ?? '') === person)
    && (!text || `${t.task_key} ${t.title} ${t.description} ${t.task_type} ${t.job_code} ${t.job_title} ${t.customer_name} ${t.assignee_name}`.toLowerCase().includes(text)),
  ).sort(byDue);
  const openTasks = tasks.filter((t) => t.status !== 'Done').length;
  const lateTasks = tasks.filter(late).length;

  const card = (t: DesignTask, drag: boolean) => {
    const done = t.checklist.filter((s) => s.done).length;
    return (
      <div
        key={t.id} className={`kanban-card task-card${late(t) ? ' is-overdue' : ''}${t.status === 'Done' ? ' is-done' : ''}`} role="button" tabIndex={0} draggable={drag}
        onDragStart={() => setDragged(t)} onDragEnd={() => { setDragged(null); setOver(null); }} onClick={() => open(t.id)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(t.id); } }}
      >
        <div className="task-card-top"><span className="task-key">{t.task_key} · {t.task_type}</span><Prio p={t.priority} /></div>
        <div className="task-card-title">{t.title}</div>
        {t.job && <div className="task-link-line">{t.job_code} · {t.customer_name || t.job_title}</div>}
        <div className="task-card-foot">
          <Due t={t} />
          {t.checklist.length > 0 && <span className={`task-meta${done === t.checklist.length ? ' is-complete' : ''}`} title="Steps done"><CheckSquare size={12} aria-hidden="true" /> {done}/{t.checklist.length}</span>}
          {t.comments.length > 0 && <span className="task-meta" title="Comments"><MessageSquare size={12} aria-hidden="true" /> {t.comments.length}</span>}
          <span className="task-assignee" title={t.assignee_name || 'Nobody yet'}>{t.assignee_name ? <OwnerInitials name={t.assignee_name} /> : <span className="task-unassigned">?</span>}</span>
        </div>
      </div>
    );
  };

  return (
    <div className="ad-page">
      <AdminHead
        title="Design tasks" subtitle={data ? `${openTasks} open${lateTasks ? ` · ${lateTasks} late` : ''}` : 'Work to do in the Design department'}
        actions={<button type="button" className="btn btn-primary" onClick={() => setForm({ task: null })}><Plus size={15} /> New task</button>}
      />
      <div className="ad-toolbar">
        <SegTabs label="Show" value={show} onChange={setShow} tabs={[{ key: 'all', label: 'All tasks', count: tasks.length }, ...(owner ? [] : [{ key: 'mine' as const, label: 'Mine', count: tasks.filter((t) => t.assignee === user?.id).length }]), { key: 'late', label: 'Late', count: lateTasks, tone: 'late' }]} />
        <div className="ad-toolbar-right">
          {owner && (data?.team.length || 0) > 1 && <SelectDropdown value={person} onChange={setPerson} defaultValue="ALL" ariaLabel="Assigned to" options={[{ value: 'ALL', label: 'Everyone' }, ...data!.team.map((u) => ({ value: String(u.id), label: u.name })), { value: '', label: 'Nobody yet' }]} />}
          <label className="ad-search"><input type="search" name="design-task-filter" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Task, job, customer…" aria-label="Search tasks" /></label>
          {!narrow && <ViewToggle value={view} onChange={setView} options={[{ value: 'BOARD', label: 'Board', icon: <Kanban size={14} /> }, { value: 'LIST', label: 'List', icon: <List size={14} /> }]} />}
        </div>
      </div>
      {error && <ErrorBanner message={error} onRetry={load} />}
      {!data ? !error && <LoadingState label="Loading tasks…" /> : tasks.length === 0 ? (
        <EmptyState title="No tasks yet" description="Add small jobs here: a site measurement, a drawing to correct, a sample to check." action={<button type="button" className="btn btn-primary" onClick={() => setForm({ task: null })}><Plus size={15} /> New task</button>} />
      ) : view === 'BOARD' && !narrow ? (
        <div className="kanban-grid task-board">
          {STATUSES.map((st) => {
            const col = rows.filter((t) => t.status === st);
            return (
              <div
                key={st} className={`kanban-col task-col status-${slug(st)}${over === st ? ' is-drop-target' : ''}`} onDragOver={(e) => { e.preventDefault(); if (over !== st) setOver(st); }}
                onDragLeave={() => setOver(null)} onDrop={(e) => { e.preventDefault(); setOver(null); if (dragged) move(dragged, st); }}
              >
                <div className="kanban-col-header task-col-header">
                  <div className="task-col-id"><span className="task-col-name">{st}</span><span className="task-col-count">{col.length}</span></div>
                  <button type="button" className="lead-col-fold" onClick={() => setForm({ task: null, status: st })} aria-label={`New task in ${st}`}><Plus size={14} /></button>
                </div>
                <div className="kanban-col-body">{col.length ? col.map((t) => card(t, true)) : <div className="lead-col-empty">{HINT[st]}<br /><span className="task-col-drop">Drag a card here</span></div>}</div>
              </div>
            );
          })}
        </div>
      ) : rows.length === 0 ? <EmptyState title="No task found" description="Try another tab or search." /> : narrow ? <div className="task-mobile-list">{rows.map((t) => card(t, false))}</div> : (
        <Panel title="Tasks" count={rows.length} flush><TaskLines tasks={rows} /></Panel>
      )}

      <DetailDrawer
        open={Boolean(selected)} onClose={() => open(null)} title={selected?.title || ''} badge={selected ? <Prio p={selected.priority} /> : null}
        subtitle={selected ? [selected.task_key, selected.task_type, selected.created_by_name && `From ${selected.created_by_name}`].filter(Boolean).join(' · ') : ''}
        footer={selected && (
          <div className="lead-drawer-footer">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setForm({ task: selected })}><Edit2 size={14} /> Edit</button>
            {(owner || selected.created_by === user?.id) && <button type="button" className="btn btn-secondary btn-sm" onClick={() => remove(selected)}><Trash2 size={14} /> Delete</button>}
            <button type="button" className="btn btn-primary btn-sm lead-drawer-primary" onClick={() => move(selected, selected.status === 'Done' ? 'To Do' : selected.status === 'To Do' ? 'In Progress' : 'Done')}>
              {selected.status === 'Done' ? <><RotateCcw size={14} /> Open again</> : selected.status === 'To Do' ? <><ArrowRight size={14} /> Start work</> : <><Check size={14} /> Mark done</>}
            </button>
          </div>
        )}
      >
        {selected && <TaskDetails key={selected.id} t={selected} onMove={(s) => move(selected, s)} onSteps={(checklist) => change(selected, { checklist })} onSaved={put} />}
      </DetailDrawer>
      {form && data && <TaskForm task={form.task} status={form.status} team={data.team} owner={owner} onClose={() => setForm(null)} onDone={() => { setForm(null); load(); }} />}
    </div>
  );
}

function TaskDetails({ t, onMove, onSteps, onSaved }: { t: DesignTask; onMove: (s: Status) => void; onSteps: (steps: Step[]) => Promise<boolean>; onSaved: (t: DesignTask) => void }) {
  const { showError } = useToast();
  const [step, setStep] = useState('');
  const [comment, setComment] = useState('');
  const [posting, setPosting] = useState(false);
  const done = t.checklist.filter((s) => s.done).length;

  async function post(e: React.FormEvent) {
    e.preventDefault();
    setPosting(true);
    try {
      onSaved(await api.post<DesignTask>(`/design/tasks/${t.id}/comments/`, { body: comment.trim() }));
      setComment('');
    } catch (err) {
      showError(errorText(err, 'Could not post the comment.'));
    } finally {
      setPosting(false);
    }
  }

  return (
    <>
      <div className="task-steps dz-task-steps" role="group" aria-label="Task status">
        {STATUSES.map((s) => <button key={s} type="button" className={`task-step status-${slug(s)}`} aria-pressed={t.status === s} onClick={() => onMove(s)}>{s}</button>)}
      </div>
      <div className={`lead-next-step${late(t) ? ' is-overdue' : ''}`}>
        <div className="lead-next-step-what">{t.due_date ? <>{shortDate(t.due_date)} <Due t={t} /></> : t.status === 'Done' ? <Due t={t} /> : 'No due date'}</div>
        <div className="lead-next-step-sub">{t.assignee_name ? `Given to ${t.assignee_name}` : 'Not given to anyone yet'}</div>
      </div>
      {t.job && (
        <Link to={`/design/jobs/${t.job}`} className="dz-lead-job dz-task-job"><span><strong>{t.job_title}</strong><span className="muted"><span className="num">{t.job_code}</span> · {t.customer_name}</span></span><ArrowRight size={16} aria-hidden="true" /></Link>
      )}
      {t.description && <div className="lead-notes-card"><div className="lead-section-label">Details</div><p className="dz-task-text">{t.description}</p></div>}
      <div className="lead-notes-card">
        <div className="lead-section-label">Steps{t.checklist.length ? ` (${done} of ${t.checklist.length} done)` : ''}</div>
        {t.checklist.length > 0 && (
          <>
            <div style={{ margin: '8px 0' }}><ProgressMeter value={done} max={t.checklist.length} color="#15803d" height={6} /></div>
            <div className="task-checklist">
              {t.checklist.map((s) => (
                <div key={s.id} className={`task-check-row${s.done ? ' is-done' : ''}`}>
                  <label><input type="checkbox" checked={s.done} onChange={() => onSteps(t.checklist.map((x) => (x.id === s.id ? { ...x, done: !x.done } : x)))} /><span>{s.text}</span></label>
                  <button type="button" className="task-check-remove" aria-label={`Remove step: ${s.text}`} onClick={() => onSteps(t.checklist.filter((x) => x.id !== s.id))}><X size={13} /></button>
                </div>
              ))}
            </div>
          </>
        )}
        <form className="task-inline-form" onSubmit={async (e) => { e.preventDefault(); if (await onSteps([...t.checklist, { id: `s${Date.now()}`, text: step.trim(), done: false }])) setStep(''); }}>
          <input className="input" value={step} maxLength={200} onChange={(e) => setStep(e.target.value)} aria-label="New step" placeholder={t.checklist.length ? 'Add another step…' : 'Break it into steps, e.g. “Measure the doorway”'} />
          <button type="submit" className="btn btn-secondary btn-sm" disabled={!step.trim()}>Add</button>
        </form>
      </div>
      <div className="lead-notes-card">
        <div className="lead-section-label">Comments ({t.comments.length})</div>
        <div className="task-comments">
          {t.comments.map((c) => <div key={c.id} className="task-comment"><div className="task-comment-head"><strong>{c.author_name || 'User'}</strong><span>{dateTime(c.created_at)}</span></div><div className="task-comment-body">{c.body}</div></div>)}
        </div>
        <form className="task-inline-form" onSubmit={post}>
          <input className="input" value={comment} maxLength={2000} onChange={(e) => setComment(e.target.value)} aria-label="New comment" placeholder="Write a comment or update…" />
          <button type="submit" className="btn btn-primary btn-sm" disabled={posting || !comment.trim()}><Send size={13} /> {posting ? 'Posting…' : 'Post'}</button>
        </form>
      </div>
    </>
  );
}

function TaskForm({ task, status, job, team, owner, onClose, onDone }: {
  task: DesignTask | null; status?: Status; job?: number; team: TasksResponse['team']; owner: boolean; onClose: () => void; onDone: () => void;
}) {
  const { showSuccess, showError } = useToast();
  const [jobs, setJobs] = useState<JobRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [f, setF] = useState({
    title: task?.title || '', description: task?.description || '', task_type: task?.task_type || 'Drawing', priority: task?.priority || ('Medium' as Priority), status: task?.status || status || ('To Do' as Status),
    due_date: task?.due_date || '', job: String(task?.job || job || ''), assignee: String(task ? task.assignee || '' : team.length === 1 ? team[0].id : ''),
  });
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  useEffect(() => { api.get<JobRow[]>('/design/jobs/').then(setJobs).catch(() => undefined); }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!f.title.trim()) return setError('Write what needs to be done.');
    const { assignee, ...rest } = f;
    const body: Record<string, unknown> = { ...rest, title: f.title.trim(), due_date: f.due_date || null, job: Number(f.job) || null };
    if (owner) body.assignee = Number(assignee) || null;
    setSaving(true);
    try {
      const saved = task ? await api.patch<DesignTask>(`/design/tasks/${task.id}/`, body) : await api.post<DesignTask>('/design/tasks/', body);
      showSuccess(task ? `${saved.task_key} saved.` : `${saved.task_key} added${owner && saved.assignee_name ? ` for ${saved.assignee_name}` : ''}.`);
      onDone();
    } catch (err) {
      showError(errorText(err, 'Could not save this task.'));
      setSaving(false);
    }
  }
  const pick = (label: string, key: 'task_type' | 'priority' | 'status', options: string[]) => (
    <div className="field"><label>{label}</label><SelectDropdown value={f[key]} onChange={(v) => set({ [key]: v })} ariaLabel={label} highlightWhenSet={false} searchable={false} options={options.map((v) => ({ value: v, label: v }))} /></div>
  );

  return (
    <Modal open onClose={() => !saving && onClose()} title={task ? `Edit ${task.task_key}` : 'New design task'}>
      <form onSubmit={save} className="dz-form">
        <div className="field">
          <label htmlFor="t-title">What needs to be done? *</label>
          <input id="t-title" className="input" autoFocus maxLength={220} value={f.title} aria-invalid={Boolean(error)} placeholder="e.g. Measure the store room at Bhosari" onChange={(e) => { set({ title: e.target.value }); setError(''); }} />
          {error && <div className="field-error" role="alert">{error}</div>}
        </div>
        <div className="dz-form-grid">
          {owner && <div className="field"><label>Give to</label><SelectDropdown value={f.assignee} onChange={(v) => set({ assignee: v })} ariaLabel="Give to" highlightWhenSet={false} options={[{ value: '', label: 'Nobody yet' }, ...team.map((u) => ({ value: String(u.id), label: u.name })), ...(task?.assignee && !team.some((u) => u.id === task.assignee) ? [{ value: String(task.assignee), label: task.assignee_name }] : [])]} /></div>}
          <div className="field"><label>Due date</label><CustomDatePicker value={f.due_date} onChange={(v) => set({ due_date: v })} ariaLabel="Due date" /></div>
          {pick('Type', 'task_type', TYPES)}
          {pick('Priority', 'priority', PRIORITIES)}
          {pick('Status', 'status', STATUSES)}
        </div>
        <div className="field">
          <label>Design job</label>
          <SelectDropdown value={f.job} onChange={(v) => set({ job: v })} ariaLabel="Design job" searchable highlightWhenSet={false} options={[{ value: '', label: 'Not for a job' }, ...jobs.map((j) => ({ value: String(j.id), label: `${j.job_code} · ${j.title}`, subtext: j.customer_name }))]} />
        </div>
        <div className="field">
          <label htmlFor="t-desc">Details</label>
          <textarea id="t-desc" className="textarea" rows={3} maxLength={4000} value={f.description} onChange={(e) => set({ description: e.target.value })} />
        </div>
        <div className="dz-form-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : task ? 'Save task' : 'Add task'}</button>
        </div>
      </form>
    </Modal>
  );
}

const TaskLines = ({ tasks }: { tasks: DesignTask[] }) => (
  <ul className="ad-list">
    {tasks.map((t) => (
      <li key={t.id}>
        <Link className="ad-row dz-row" to={`/design/tasks?task=${t.id}`}>
          <span className="ad-row-main">
            <span className="ad-row-title">{t.title}</span>
            <span className="ad-row-sub"><span className="num">{t.task_key}</span> · {[t.task_type, t.job_code, t.assignee_name || 'Nobody yet'].filter(Boolean).join(' · ')}</span>
          </span>
          <span className="ad-row-end"><span className={`task-status status-${slug(t.status)}`}>{t.status}</span><Due t={t} /></span>
        </Link>
      </li>
    ))}
  </ul>
);

/** Open tasks: all of them on the dashboard, or one job's tasks on its page. */
export function DesignTasksPanel({ job }: { job?: number }) {
  const { user } = useAuth();
  const [data, setData] = useState<TasksResponse | null>(null);
  const [adding, setAdding] = useState(false);
  const load = useCallback(() => { api.get<TasksResponse>(`/design/tasks/${job ? `?job=${job}` : ''}`).then(setData).catch(() => setData(null)); }, [job]);
  useEffect(load, [load]);
  if (!data) return null;
  const rows = data.tasks.filter((t) => job || t.status !== 'Done').sort(byDue);
  return (
    <Panel
      title="Tasks" icon={ListChecks} count={rows.filter((t) => t.status !== 'Done').length} flush link={job ? undefined : { to: '/design/tasks', label: 'All tasks' }}
      action={job ? <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAdding(true)}><Plus size={13} /> Add</button> : undefined}
    >
      {rows.length ? <TaskLines tasks={rows.slice(0, job ? 50 : 5)} /> : <p className="ad-empty">{job ? 'No tasks for this job.' : 'No open tasks.'}</p>}
      {adding && <TaskForm task={null} job={job} team={data.team} owner={isOwner(user)} onClose={() => setAdding(false)} onDone={() => { setAdding(false); load(); }} />}
    </Panel>
  );
}
