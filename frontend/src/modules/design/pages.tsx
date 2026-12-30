import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CheckCircle2, ClipboardList, Clock, Layers, Pencil, Plus, Search, Undo2, Users } from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { isOwner, isSalesUser } from '../../config/rbac';
import { AdminHead, DataTable, EmptyState, ErrorBanner, LoadingState, MetricStrip, Modal, Panel, SegTabs, formatINR } from '../../components/ui';
import { BomPill } from './BomEditor';
import { DecisionDialog, customerAnswer, ownerDecision, type Decision } from './dialogs';
import { DesignTasksPanel } from './DesignTasksPage';
import { MaterialDialog } from './MaterialDialog';
import { DueText, FileList, JOB_STATUS, JobPill, Pill, REVISION_STATUS, errorText, qty, shortDate, waitingText } from './shared';
import type { BomRow, CustomerWaiting, DesignFile, JobRow, JobStatus, Material, MaterialsResponse, OwnerWaiting, RevisionStatus } from './types';

/** Load once, and again after any approval or refresh. */
function useLoad<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    setError('');
    api.get<T>(path).then(setData).catch((err) => setError(errorText(err, 'Could not load this page.')));
  }, [path]);
  useEffect(() => {
    load();
    const events = ['ce-erp-approvals-changed', 'ce-erp-refresh'];
    events.forEach((e) => window.addEventListener(e, load));
    return () => events.forEach((e) => window.removeEventListener(e, load));
  }, [load]);
  return { data, error, load, setData };
}

const SearchBox = ({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) => (
  <label className="ad-search">
    <Search size={14} aria-hidden="true" />
    <input type="search" name="design-filter" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
  </label>
);

const matches = (q: string, ...values: Array<string | null | undefined>) => !q.trim() || values.some((v) => (v || '').toLowerCase().includes(q.trim().toLowerCase()));

// ---------------------------------------------------------------- dashboard

interface Dashboard {
  counts: { new: number; in_progress: number; waiting: number; late: number; on_hold: number; ready_this_month: number; active: number; no_due_date: number };
  stages: Array<{ status: JobStatus; count: number }>;
  to_do: JobRow[];
  to_do_total: number;
  waiting: JobRow[];
  designers: number;
}

const NEXT_STEP: Partial<Record<JobStatus, string>> = {
  New: 'Start the drawing', 'In Progress': 'Finish and send the drawing', 'Changes Needed': 'Make the changes', 'Make BOM': 'Finish the BOM',
  'Drawing With Owner': 'Owner to check the drawing', 'Drawing With Customer': 'Customer to answer', 'BOM With Owner': 'Owner to check the BOM',
};

const JobLine = ({ job }: { job: JobRow }) => (
  <li>
    <Link className="ad-row dz-row" to={`/design/jobs/${job.id}${job.status === 'Make BOM' || job.status === 'BOM With Owner' ? '?tab=bom' : ''}`}>
      <span className="ad-row-main">
        <span className="ad-row-title">{job.title}</span>
        <span className="ad-row-sub"><span className="num">{job.job_code}</span> · {job.customer_name || 'No customer'} · {NEXT_STEP[job.status]}</span>
      </span>
      <span className="ad-row-end"><JobPill job={job} /><small><DueText job={job} /></small></span>
    </Link>
  </li>
);

export function DesignDashboardPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { data, error, load } = useLoad<Dashboard>('/design/dashboard/');
  const owner = isOwner(user);
  const c = data?.counts;
  const most = Math.max(1, ...(data?.stages.map((s) => s.count) || []));

  return (
    <div className="ad-page">
      <AdminHead title={owner ? 'Design dashboard' : `Hello, ${user?.first_name || user?.username}`} subtitle={c ? `${c.active} design job${c.active === 1 ? '' : 's'} open · ${c.ready_this_month} finished this month` : 'Drawings and BOMs for won orders'} />
      {error && <ErrorBanner message={error} onRetry={load} />}
      {!data && !error && <LoadingState label="Loading…" />}
      {data && c && (
        <>
          {data.designers === 0 && <p className="dz-note late"><Users size={14} /> Nobody has the Design role yet.{owner && <> Add the designer in <Link to="/admin/users">Users &amp; Roles</Link>.</>}</p>}
          <MetricStrip
            label="Design jobs"
            items={[
              { label: 'New', value: c.new, sub: 'Not started', onClick: () => navigate('/design/jobs?show=new') },
              { label: 'In progress', value: c.in_progress, sub: 'Drawing, changes or BOM', onClick: () => navigate('/design/jobs?show=progress') },
              { label: 'Waiting for approval', value: c.waiting, sub: 'With Owner or customer', tone: c.waiting ? 'warn' : 'good', onClick: () => navigate('/design/approvals') },
              { label: 'Late', value: c.late, sub: c.late ? 'Past the needed-by date' : c.no_due_date ? `${c.no_due_date} without a date` : 'Nothing late', tone: c.late ? 'bad' : 'good', onClick: () => navigate('/design/jobs?show=late') },
            ]}
          />
          <div className="ad-cols">
            <div className="ad-page">
              <Panel title={owner ? 'With the designer' : 'Your work now'} icon={ClipboardList} count={data.to_do_total} link={{ to: '/design/jobs', label: 'All jobs' }} flush>
                {data.to_do.length ? <ul className="ad-list">{data.to_do.map((j) => <JobLine key={j.id} job={j} />)}</ul> : <p className="ad-empty"><CheckCircle2 size={16} /> Nothing to do. A new job appears when Sales wins an order.</p>}
              </Panel>
              <DesignTasksPanel />
            </div>
            <div className="ad-page">
              <Panel title="Waiting for others" icon={Clock} flush>
                {data.waiting.length ? <ul className="ad-list">{data.waiting.map((j) => <JobLine key={j.id} job={j} />)}</ul> : <p className="ad-empty"><CheckCircle2 size={16} /> Nothing is waiting.</p>}
              </Panel>
              <Panel title="Where the jobs are">
                <ul className="dz-bars">
                  {data.stages.map((s) => (
                    <li key={s.status}><span>{JOB_STATUS[s.status].label}</span><span className="dz-bar"><span style={{ width: `${(s.count / most) * 100}%` }} /></span><strong className="num">{s.count}</strong></li>
                  ))}
                </ul>
                {c.on_hold > 0 && <p className="muted">{c.on_hold} on hold</p>}
              </Panel>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- jobs

type Show = 'open' | 'new' | 'progress' | 'waiting' | 'late' | 'done';
const IN: Record<Show, (j: JobRow) => boolean> = {
  open: (j) => !['Ready', 'Not Needed'].includes(j.status),
  new: (j) => j.status === 'New' && !j.on_hold,
  progress: (j) => ['In Progress', 'Changes Needed', 'Make BOM'].includes(j.status) && !j.on_hold,
  waiting: (j) => ['Drawing With Owner', 'Drawing With Customer', 'BOM With Owner'].includes(j.status) && !j.on_hold,
  late: (j) => (j.days_left ?? 0) < 0 && !j.on_hold,
  done: (j) => ['Ready', 'Not Needed'].includes(j.status),
};
const SHOW_LABEL: Record<Show, string> = { open: 'All open', new: 'New', progress: 'In progress', waiting: 'Waiting', late: 'Late', done: 'Finished' };

export function DesignJobsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { data, error, load } = useLoad<JobRow[]>('/design/jobs/');
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const show = (params.get('show') as Show) in IN ? (params.get('show') as Show) : 'open';
  const rows = useMemo(() => (data || []).filter((j) => IN[show](j) && matches(q, j.job_code, j.title, j.customer_name, j.designer_name, j.salesperson, j.lead_code, j.order_number)), [data, show, q]);
  const canAdd = isOwner(user) || isSalesUser(user);

  return (
    <div className="ad-page">
      <AdminHead title="Design jobs" subtitle="One job for each product on a won order" actions={canAdd && <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}><Plus size={15} /> Add from a won lead</button>} />
      <div className="ad-toolbar">
        <SegTabs<Show> label="Show" value={show} onChange={(v) => setParams(v === 'open' ? {} : { show: v }, { replace: true })} tabs={(Object.keys(IN) as Show[]).map((k) => ({ key: k, label: SHOW_LABEL[k], count: data?.filter(IN[k]).length, tone: k === 'late' ? 'late' : '' }))} />
        <div className="ad-toolbar-right"><SearchBox value={q} onChange={setQ} placeholder="Job, product, customer…" /></div>
      </div>
      {error && <ErrorBanner message={error} onRetry={load} />}
      {(data || !error) && (
        <DataTable<JobRow>
          rows={rows} loading={!data} rowKey={(j) => j.id} onRowClick={(j) => navigate(`/design/jobs/${j.id}`)}
          pagination={{ pageSize: 10, itemLabel: 'jobs', resetKey: `${show}|${q}` }}
          emptyTitle={data?.length ? 'No jobs here' : 'No design jobs yet'}
          emptyDescription={data?.length ? 'Try another tab or search.' : 'A job is created by itself when Sales marks a lead as Won.'}
          columns={[
            { key: 'job', header: 'Job', width: '30%', render: (j) => <div><Link to={`/design/jobs/${j.id}`} className="dz-job-link" onClick={(e) => e.stopPropagation()}>{j.title}</Link><div className="muted"><span className="num">{j.job_code}</span> · {j.customer_name || 'No customer'}</div></div> },
            { key: 'qty', header: 'Qty', align: 'right', render: (j) => <span className="num">{qty(j.quantity)}</span> },
            { key: 'status', header: 'Status', render: (j) => <><JobPill job={j} />{j.priority !== 'Normal' && <div className="dz-prio">{j.priority}</div>}</> },
            { key: 'rev', header: 'Drawing', render: (j) => j.revision || <span className="muted">None</span> },
            { key: 'due', header: 'Needed by', render: (j) => <DueText job={j} /> },
            { key: 'who', header: 'Designer', render: (j) => <div>{j.designer_name || <span className="muted">Not assigned</span>}<div className="muted">Sales: {j.salesperson || '—'}</div></div> },
          ]}
        />
      )}
      {adding && <WonLeadsDialog onClose={() => setAdding(false)} onDone={(id) => navigate(`/design/jobs/${id}`)} />}
    </div>
  );
}

function WonLeadsDialog({ onClose, onDone }: { onClose: () => void; onDone: (jobId: number) => void }) {
  const { showSuccess, showError } = useToast();
  const [leads, setLeads] = useState<Array<{ id: number; lead_code: string; title: string; customer_name: string }> | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.get<NonNullable<typeof leads>>('/design/won-leads/').then(setLeads).catch((err) => setError(errorText(err, 'Could not load the leads.'))); }, []);

  async function add(id: number) {
    setBusy(true);
    try {
      const jobs = await api.post<JobRow[]>('/design/won-leads/', { lead: id });
      showSuccess(jobs.length > 1 ? `${jobs.length} design jobs created.` : 'Design job created.');
      onDone(jobs[0].id);
    } catch (err) {
      showError(errorText(err, 'Could not create the job.'));
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title="Won leads without a design job">
      {error ? <ErrorBanner message={error} /> : !leads ? <LoadingState label="Loading…" /> : leads.length === 0 ? (
        <EmptyState title="Every won lead already has its design job" description="New ones are added by themselves when a lead is marked Won." />
      ) : (
        <ul className="dz-pick-list">
          {leads.map((l) => <li key={l.id}><button type="button" disabled={busy} onClick={() => add(l.id)}><strong>{l.title}</strong><span><span className="num">{l.lead_code}</span> · {l.customer_name || 'No company'}</span></button></li>)}
        </ul>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------- drawings

interface DrawingRow {
  job: number; job_code: string; title: string; customer_name: string; designer_name: string;
  revisions: Array<{ id: number; label: string; status: RevisionStatus; created_at: string; files: DesignFile[] }>;
}

export function DesignDrawingsPage() {
  const { data, error, load } = useLoad<DrawingRow[]>('/design/drawings/');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [limit, setLimit] = useState(20);
  const rows = (data || []).filter((r) => matches(q, r.job_code, r.title, r.customer_name, ...r.revisions.flatMap((x) => x.files.map((f) => f.name))));

  return (
    <div className="ad-page">
      <AdminHead title="Drawings" subtitle="The newest version of every drawing. Old versions are kept." />
      <div className="ad-toolbar"><div className="ad-toolbar-right"><SearchBox value={q} onChange={(v) => { setQ(v); setLimit(20); }} placeholder="Product, customer or file name…" /></div></div>
      {error && <ErrorBanner message={error} onRetry={load} />}
      {!data && !error && <LoadingState label="Loading drawings…" />}
      {data && !rows.length && <EmptyState title={data.length ? 'No drawing found' : 'No drawings yet'} description={data.length ? 'Try another search.' : 'Drawings appear here when the designer uploads them to a job.'} />}
      <div className="dz-cards">
        {rows.slice(0, limit).map((r) => {
          const [now, ...old] = r.revisions;
          return (
            <article key={r.job} className="card dz-drawing">
              <div className="dz-rev-head"><strong>{now.label}</strong> <Pill tone={REVISION_STATUS[now.status].tone}>{REVISION_STATUS[now.status].label}</Pill><span className="muted">{shortDate(now.created_at)}</span></div>
              <Link to={`/design/jobs/${r.job}`} className="dz-job-link">{r.title}</Link>
              <div className="muted"><span className="num">{r.job_code}</span> · {r.customer_name}</div>
              <FileList files={now.files} />
              {old.length > 0 && (
                <>
                  <button type="button" className="link-btn" aria-expanded={open === r.job} onClick={() => setOpen(open === r.job ? null : r.job)}>{open === r.job ? 'Hide old versions' : `${old.length} old version${old.length === 1 ? '' : 's'}`}</button>
                  {open === r.job && old.map((x) => <div key={x.id} className="dz-old"><span>{x.label} · {REVISION_STATUS[x.status].label} · {shortDate(x.created_at)}</span><FileList files={x.files} /></div>)}
                </>
              )}
            </article>
          );
        })}
      </div>
      {rows.length > limit && <button type="button" className="btn btn-secondary dz-more" onClick={() => setLimit(limit + 20)}>Show more ({rows.length - limit})</button>}
    </div>
  );
}

// ---------------------------------------------------------------- approvals

/** Drawings and BOMs waiting for the Owner. Also shown on the Admin Approvals page. */
export function OwnerWaitingList({ rows, canDecide, onDecide }: { rows: OwnerWaiting[]; canDecide: boolean; onDecide: (d: Decision) => void }) {
  return (
    <ul className="ad-list">
      {rows.map((r) => {
        const ref = r.kind === 'drawing' ? `${r.job_code} ${r.reference}` : r.reference;
        const link = `/design/jobs/${r.job_id}${r.kind === 'bom' ? '?tab=bom' : ''}`;
        return (
          <li key={`${r.kind}-${r.id}`} className="dz-wait">
            <div className="ad-row-main">
              <div className="dz-wait-top"><Pill tone={r.kind === 'drawing' ? 'blue' : 'slate'}>{r.kind === 'drawing' ? 'Drawing' : 'BOM'}</Pill> <span className="num">{ref}</span> <span className={`ad-tag ${r.waiting_hours >= 24 ? 'late' : 'warn'}`}>{waitingText(r.waiting_hours)}</span></div>
              <Link to={link} className="dz-job-link">{r.title}</Link>
              <div className="ad-row-sub">{r.customer_name} · from {r.requested_by || 'Design'}</div>
            </div>
            <div className="dz-actions">
              <Link to={link} className="btn btn-secondary btn-sm">Open {r.kind === 'drawing' ? 'drawing' : 'BOM'}</Link>
              {canDecide && (
                <>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => onDecide(ownerDecision(r.kind, r.id, ref, false))}><Undo2 size={14} /> Send back</button>
                  <button type="button" className="btn btn-success btn-sm" onClick={() => onDecide(ownerDecision(r.kind, r.id, ref, true))}><CheckCircle2 size={14} /> Approve</button>
                </>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function DesignApprovalsPage() {
  const { user } = useAuth();
  const { data, error, load } = useLoad<{ owner: OwnerWaiting[]; customer: CustomerWaiting[] }>('/design/approvals/');
  const [decision, setDecision] = useState<Decision | null>(null);
  const owner = isOwner(user);
  const records = owner || isSalesUser(user);

  return (
    <div className="ad-page">
      <AdminHead title="Design approvals" subtitle="The Owner checks first, then the customer" />
      {error && <ErrorBanner message={error} onRetry={load} />}
      {!data && !error && <LoadingState label="Loading…" />}
      {data && (
        <>
          <Panel title={owner ? 'Waiting for you' : 'Waiting for the Owner'} count={data.owner.length} flush>
            {data.owner.length ? <OwnerWaitingList rows={data.owner} canDecide={owner} onDecide={setDecision} /> : <p className="ad-empty"><CheckCircle2 size={16} /> Nothing is waiting for {owner ? 'you' : 'the Owner'}.</p>}
          </Panel>
          <Panel title="Waiting for the customer" count={data.customer.length} flush>
            {data.customer.length ? (
              <ul className="ad-list">
                {data.customer.map((r) => (
                  <li key={r.id} className="dz-wait">
                    <div className="ad-row-main">
                      <div className="dz-wait-top"><span className="num">{r.job_code} {r.reference}</span> <span className={`ad-tag ${r.waiting_hours >= 72 ? 'late' : 'warn'}`}>{waitingText(r.waiting_hours)}</span></div>
                      <Link to={`/design/jobs/${r.job_id}`} className="dz-job-link">{r.title}</Link>
                      <div className="ad-row-sub">{r.customer_name} · {r.salesperson || 'Sales'} to follow up</div>
                    </div>
                    <div className="dz-actions">
                      <Link to={`/design/jobs/${r.job_id}`} className="btn btn-secondary btn-sm">Open drawing</Link>
                      {records && (
                        <>
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDecision(customerAnswer({ id: r.id, label: r.reference }, r.job_code, false))}><Undo2 size={14} /> Wants changes</button>
                          <button type="button" className="btn btn-success btn-sm" onClick={() => setDecision(customerAnswer({ id: r.id, label: r.reference }, r.job_code, true))}><CheckCircle2 size={14} /> Customer approved</button>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            ) : <p className="ad-empty"><CheckCircle2 size={16} /> No drawing is with a customer.</p>}
          </Panel>
        </>
      )}
      {decision && <DecisionDialog decision={decision} onClose={() => setDecision(null)} onDone={() => { setDecision(null); load(); }} />}
    </div>
  );
}

// ---------------------------------------------------------------- BOM & materials

export function DesignBomPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'materials' ? 'materials' : 'boms';
  const boms = useLoad<BomRow[]>('/design/boms/');
  const mats = useLoad<MaterialsResponse>('/design/materials/');
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<Material | 'new' | null>(null);
  const owner = isOwner(user);
  const bomRows = (boms.data || []).filter((b) => matches(q, b.bom_code, b.title, b.customer_name));
  const matRows = (mats.data?.materials || []).filter((m) => matches(q, m.code, m.name, m.form_label, m.grade));
  const noPrice = owner ? (mats.data?.materials || []).filter((m) => m.is_active && !Number(m.standard_cost_inr)).length : 0;
  const error = tab === 'boms' ? boms.error : mats.error;

  return (
    <div className="ad-page">
      <AdminHead
        title="BOM & Materials" subtitle="Material lists for each job, and the pipes, sheets and parts they use"
        actions={tab === 'materials' && mats.data && <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}><Plus size={15} /> New material</button>}
      />
      <div className="ad-toolbar">
        <SegTabs label="BOM and materials" value={tab} onChange={(t) => { setQ(''); setParams(t === 'materials' ? { tab: t } : {}, { replace: true }); }} tabs={[{ key: 'boms', label: 'BOMs', count: boms.data?.length }, { key: 'materials', label: 'Materials', count: mats.data?.materials.length }]} />
        <div className="ad-toolbar-right"><SearchBox value={q} onChange={setQ} placeholder={tab === 'boms' ? 'Job, product, customer…' : 'Material name or code…'} /></div>
      </div>
      {error && <ErrorBanner message={error} onRetry={tab === 'boms' ? boms.load : mats.load} />}
      {tab === 'materials' && noPrice > 0 && <p className="dz-note">{noPrice} material{noPrice === 1 ? ' has' : 's have'} no price yet, so BOM costs are not complete.</p>}
      {tab === 'boms' ? (
        (boms.data || !boms.error) && (
          <DataTable<BomRow>
            rows={bomRows} loading={!boms.data} rowKey={(b) => b.id} onRowClick={(b) => navigate(`/design/jobs/${b.job}?tab=bom`)} pagination={{ pageSize: 10, itemLabel: 'BOMs', resetKey: q }}
            emptyTitle={boms.data?.length ? 'No BOM found' : 'No BOMs yet'} emptyDescription={boms.data?.length ? 'Try another search.' : 'Open a design job and start its BOM.'}
            columns={[
              { key: 'bom', header: 'BOM', width: '34%', render: (b) => <div><Link to={`/design/jobs/${b.job}?tab=bom`} className="dz-job-link" onClick={(e) => e.stopPropagation()}>{b.title}</Link><div className="muted"><span className="num">{b.bom_code} v{b.version}</span> · {b.customer_name}</div></div> },
              { key: 'status', header: 'Status', render: (b) => <BomPill status={b.status} /> },
              { key: 'lines', header: 'Materials', align: 'right', render: (b) => <span className="num">{b.lines}</span> },
              { key: 'qty', header: 'Order qty', align: 'right', render: (b) => <span className="num">{qty(b.quantity)}</span> },
              { key: 'date', header: 'Made', render: (b) => shortDate(b.created_at) },
            ]}
          />
        )
      ) : (
        (mats.data || !mats.error) && (
          <DataTable<Material>
            rows={matRows} loading={!mats.data} rowKey={(m) => m.id} onRowClick={setEditing} pagination={{ pageSize: 10, itemLabel: 'materials', resetKey: q }}
            emptyTitle={mats.data?.materials.length ? 'No material found' : 'No materials yet'} emptyDescription={mats.data?.materials.length ? 'Try another search.' : 'Add the pipes, sheets, wheels and powder you buy.'}
            emptyAction={mats.data && !mats.data.materials.length ? <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}><Plus size={15} /> New material</button> : undefined}
            columns={[
              { key: 'name', header: 'Material', width: '32%', render: (m) => <div><strong>{m.name}</strong><div className="muted"><span className="num">{m.code}</span> · {m.form_label}</div></div> },
              { key: 'weight', header: 'Weight', align: 'right', render: (m) => m.unit_weight ? <span className="num">{qty(m.unit_weight, 3)} kg/{m.form === 'sheet' || m.form === 'mesh' ? 'm²' : 'm'}</span> : '—' },
              { key: 'full', header: 'Bought as', render: (m) => m.stock_length_mm ? (m.stock_width_mm ? `${qty(m.stock_length_mm)} × ${qty(m.stock_width_mm)} mm` : `${qty(m.stock_length_mm / 1000)} m`) : '—' },
              { key: 'waste', header: 'Wastage', align: 'right', render: (m) => <span className="num">{qty(m.wastage_percent)}%</span> },
              { key: 'stock', header: 'Free stock', align: 'right', render: (m) => <span className="num">{qty(m.free_stock || 0)} {m.unit_code}</span> },
              ...(owner ? [{ key: 'price', header: 'Price', align: 'right' as const, render: (m: Material) => Number(m.standard_cost_inr) ? <span className="num">{formatINR(m.standard_cost_inr)}/{m.unit_code}</span> : <span className="ad-tag warn">Set price</span> }] : []),
              { key: 'edit', header: '', align: 'right', render: (m) => <button type="button" className="dz-icon-btn" aria-label={`Edit ${m.name}`} onClick={(e) => { e.stopPropagation(); setEditing(m); }}><Pencil size={14} /></button> },
            ]}
          />
        )
      )}
      {editing && mats.data && <MaterialDialog material={editing === 'new' ? null : editing} setup={mats.data} owner={owner} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); mats.load(); }} />}
    </div>
  );
}

// ---------------------------------------------------------------- on a lead

/** Shown in a won lead's details, so Sales follows the design without a new menu tab. */
export function LeadDesignCard({ leadId }: { leadId: number }) {
  const { data } = useLoad<JobRow[]>(`/design/jobs/?lead=${leadId}`);
  if (!data?.length) return null;
  return (
    <section className="dz-lead">
      <h3><Layers size={14} aria-hidden="true" /> Design</h3>
      {data.map((j) => (
        <Link key={j.id} to={`/design/jobs/${j.id}`} className="dz-lead-job">
          <span><strong>{j.title}</strong><span className="muted"><span className="num">{j.job_code}</span> · {j.designer_name || 'No designer yet'}</span></span>
          <span className="ad-row-end"><JobPill job={j} /><small>{j.status === 'Drawing With Customer' ? 'Record the customer’s answer' : j.revision}</small></span>
        </Link>
      ))}
    </section>
  );
}
