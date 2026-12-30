import { useCallback, useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, ImagePlus, Pencil, Play, Send, Undo2, Upload, XCircle } from 'lucide-react';
import { api } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { AdminHead, ErrorBanner, LoadingState, Panel, SegTabs, SelectDropdown } from '../../components/ui';
import { BomEditor } from './BomEditor';
import { DesignTasksPanel } from './DesignTasksPage';
import { BriefDialog, DecisionDialog, UploadDialog, customerAnswer, ownerDecision, type Decision } from './dialogs';
import { DueText, FileList, JobPill, Pill, REVISION_STATUS, announceChange, dateTime, errorText, qty } from './shared';
import type { DesignFile, JobDetail, Revision } from './types';

const STEPS = ['Drawing', 'Owner approves', 'Customer approves', 'BOM', 'Owner approves BOM', 'Ready'];

function stepOf(job: JobDetail): number {
  switch (job.status) {
    case 'Drawing With Owner': return 1;
    case 'Drawing With Customer': return 2;
    case 'Make BOM': return 3;
    case 'BOM With Owner': return 4;
    case 'Ready': return 6;
    default: return 0;
  }
}

export function DesignJobPage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const { showSuccess, showError } = useToast();
  const [job, setJob] = useState<JobDetail | null>(null);
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState<'drawing' | 'reference' | 'brief' | null>(null);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [designers, setDesigners] = useState<Array<{ id: number; name: string }>>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setError('');
    api.get<JobDetail>(`/design/jobs/${id}/`).then(setJob).catch((err) => setError(errorText(err, 'Could not load this design job.')));
  }, [id]);

  useEffect(() => { setJob(null); load(); }, [load]);
  useEffect(() => {
    if (job?.can.assign) api.get<Array<{ id: number; name: string }>>('/design/designers/').then(setDesigners).catch(() => undefined);
  }, [job?.can.assign]);

  async function run(call: Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await call;
      showSuccess(done);
      announceChange();
      load();
    } catch (err) {
      showError(errorText(err, 'Could not do this.'));
    } finally {
      setBusy(false);
    }
  }

  const back = <Link to="/design/jobs" className="dz-back"><ArrowLeft size={14} /> Design jobs</Link>;
  if (error && !job) return <div className="ad-page">{back}<ErrorBanner message={error} onRetry={load} /></div>;
  if (!job) return <LoadingState label="Loading design job…" />;

  const tab = params.get('tab') === 'bom' && job.can.see_bom ? 'bom' : 'drawing';
  const latest = job.revisions[0];
  const step = stepOf(job);
  const active = !job.on_hold && job.status !== 'Not Needed';
  const canUpload = job.can.draw && active && latest?.status !== 'With Owner' && latest?.status !== 'With Customer' && job.status !== 'BOM With Owner';
  const facts: Array<[string, string]> = [['Size', job.dimensions], ['Load', job.load_capacity], ['Material', job.material], ['Finish', job.finish], ['Wheels', job.wheel_details]];
  const known = facts.filter(([, v]) => v);

  const skip: Decision = {
    title: 'No design needed?', text: 'For a standard product. Production will then use the product’s own BOM. The Owner is told.', url: `/design/jobs/${job.id}/skip/`,
    button: 'No design needed', tone: 'warning', success: 'Marked as not needing a design.', reason: { label: 'Why? *', placeholder: 'e.g. Same as our standard 4-shelf rack', required: true },
  };

  return (
    <div className="ad-page">
      {back}
      <AdminHead
        title={job.title}
        meta={<span className="num">{job.job_code}</span>}
        subtitle={[job.customer_name, `Quantity ${qty(job.quantity)}`, job.salesperson && `Sales: ${job.salesperson}`, job.order_number].filter(Boolean).join(' · ')}
        actions={
          <>
            {job.status === 'New' && job.can.draw && active && (
              <>
                <button type="button" className="btn btn-secondary" onClick={() => setDecision(skip)}><XCircle size={15} /> No design needed</button>
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => run(api.post(`/design/jobs/${job.id}/start/`, {}), 'Started.')}><Play size={15} /> Start</button>
              </>
            )}
            {job.status === 'Not Needed' && job.can.draw && (
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => run(api.post(`/design/jobs/${job.id}/skip/`, { reopen: true }), 'Opened again.')}><Undo2 size={15} /> Open again</button>
            )}
            {canUpload && tab === 'drawing' && <button type="button" className="btn btn-primary" onClick={() => setDialog('drawing')}><Upload size={15} /> {latest?.status === 'Draft' ? `Add files to ${latest.label}` : latest ? 'Upload new version' : 'Upload drawing'}</button>}
          </>
        }
      />

      {job.on_hold && <p className="dz-note late">This job is on hold. {job.hold_reason}</p>}
      {job.status === 'Not Needed' && <p className="dz-note">No design needed: {job.skip_reason}</p>}

      <section className="card dz-status">
        <div className="dz-status-top">
          <JobPill job={job} />
          <DueText job={job} />
          {job.priority !== 'Normal' && <Pill tone={job.priority === 'Urgent' ? 'red' : 'orange'}>{job.priority}</Pill>}
          <span className="dz-designer">
            Designer:{' '}
            {job.can.assign && designers.length > 0 ? (
              <SelectDropdown
                value={job.designer ? String(job.designer) : ''} placeholder="Not assigned" ariaLabel="Designer" highlightWhenSet={false} minWidth={170}
                onChange={(v) => run(api.patch(`/design/jobs/${job.id}/`, { designer: Number(v) }), 'Designer changed.')}
                options={designers.map((d) => ({ value: String(d.id), label: d.name }))}
              />
            ) : <strong>{job.designer_name || 'Not assigned'}</strong>}
          </span>
        </div>
        {job.status !== 'Not Needed' && (
          <ol className="dz-steps">
            {STEPS.map((label, i) => (
              <li key={label} className={i < step ? 'done' : i === step ? 'now' : ''} aria-current={i === step ? 'step' : undefined}>
                <span className="dz-step-dot">{i < step ? <CheckCircle2 size={16} /> : i + 1}</span>{label}
              </li>
            ))}
          </ol>
        )}
      </section>

      {job.can.see_bom && (
        <SegTabs label="Design job" value={tab} onChange={(t) => setParams(t === 'bom' ? { tab: 'bom' } : {}, { replace: true })} tabs={[{ key: 'drawing', label: 'Drawing' }, { key: 'bom', label: 'BOM' }]} />
      )}

      {tab === 'bom' ? (
        <BomEditor job={job} onChanged={load} />
      ) : (
        <div className="ad-cols">
          <Panel title="Drawing versions" flush>
            {job.revisions.length === 0 && <p className="ad-empty">No drawing yet.</p>}
            {job.revisions.map((rev, i) => (
              <RevisionCard
                key={rev.id} rev={rev} job={job} newest={i === 0} busy={busy} active={active} onDecide={setDecision}
                onSubmit={() => run(api.post(`/design/revisions/${rev.id}/submit/`, {}), `${rev.label} sent to the Owner.`)}
                onTakeBack={() => run(api.post(`/design/revisions/${rev.id}/take_back/`, {}), `${rev.label} taken back.`)}
                onDeleteFile={(f) => window.confirm(`Remove ${f.name}?`) && run(api.delete(`/design/files/${f.id}/`), 'File removed.')}
              />
            ))}
          </Panel>
          <div className="ad-page">
            <Panel title="What the customer needs" flush action={job.can.edit_brief && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDialog('brief')}><Pencil size={13} /> Edit</button>}>
              {known.length > 0 && <dl className="dz-facts">{known.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
              {job.brief && <p className="dz-brief">{job.brief}</p>}
              {!known.length && !job.brief && <p className="ad-empty">Sales has not written the size, load or finish yet.</p>}
              {job.lead_code && <p className="ad-note"><span>From lead <span className="num">{job.lead_code}</span>, {dateTime(job.created_at)}</span></p>}
            </Panel>
            <Panel title="Photos and sketches" flush action={active && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDialog('reference')}><ImagePlus size={13} /> Add</button>}>
              {job.references.length ? <div className="ad-panel-body"><FileList files={job.references} onDelete={(f) => window.confirm(`Remove ${f.name}?`) && run(api.delete(`/design/files/${f.id}/`), 'File removed.')} /></div> : <p className="ad-empty">None added.</p>}
            </Panel>
            {job.can.see_bom && <DesignTasksPanel job={job.id} />}
          </div>
        </div>
      )}

      {dialog === 'brief' && <BriefDialog job={job} onClose={() => setDialog(null)} onDone={() => { setDialog(null); load(); }} />}
      {(dialog === 'drawing' || dialog === 'reference') && <UploadDialog job={job} kind={dialog} onClose={() => setDialog(null)} onDone={() => { setDialog(null); load(); }} />}
      {decision && <DecisionDialog decision={decision} onClose={() => setDecision(null)} onDone={() => { setDecision(null); load(); }} />}
    </div>
  );
}

function RevisionCard({ rev, job, newest, active, busy, onDecide, onSubmit, onTakeBack, onDeleteFile }: {
  rev: Revision;
  job: JobDetail;
  newest: boolean;
  active: boolean;
  busy: boolean;
  onDecide: (d: Decision) => void;
  onSubmit: () => void;
  onTakeBack: () => void;
  onDeleteFile: (f: DesignFile) => void;
}) {
  const s = REVISION_STATUS[rev.status];
  const ref = `${job.job_code} ${rev.label}`;
  const act = newest && active;
  return (
    <article className={`dz-rev ${newest ? '' : 'old'}`}>
      <div className="dz-rev-head">
        <strong>{rev.label}</strong> <Pill tone={s.tone}>{s.label}</Pill>
        <span className="muted">{rev.created_by}, {dateTime(rev.created_at)}</span>
      </div>
      {rev.note && <p className="dz-rev-note">{rev.note}</p>}
      <FileList files={rev.files} onDelete={act && rev.status === 'Draft' && job.can.draw ? onDeleteFile : undefined} />
      {rev.owner_at && <p className="dz-said"><strong>{rev.owner_by}</strong> (Owner) {rev.owner_note ? `sent it back: “${rev.owner_note}”` : 'approved it'}, {dateTime(rev.owner_at)}</p>}
      {rev.customer_at && <p className="dz-said"><strong>Customer</strong> {rev.status === 'Approved' ? 'approved it' : 'wants changes'}{rev.customer_note ? `: “${rev.customer_note}”` : ''}. Recorded by {rev.customer_by}, {dateTime(rev.customer_at)}</p>}
      {act && (
        <div className="dz-actions">
          {rev.status === 'Draft' && job.can.draw && <button type="button" className="btn btn-primary btn-sm" disabled={busy || !rev.files.length} onClick={onSubmit}><Send size={14} /> Send to Owner</button>}
          {rev.status === 'With Owner' && job.can.draw && !job.can.decide && <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={onTakeBack}><Undo2 size={14} /> Take back</button>}
          {rev.status === 'With Owner' && job.can.decide && (
            <>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => onDecide(ownerDecision('drawing', rev.id, ref, false))}><Undo2 size={14} /> Send back</button>
              <button type="button" className="btn btn-success btn-sm" onClick={() => onDecide(ownerDecision('drawing', rev.id, ref, true))}><CheckCircle2 size={14} /> Approve</button>
            </>
          )}
          {rev.status === 'With Customer' && job.can.record_customer && (
            <>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => onDecide(customerAnswer(rev, job.job_code, false))}><Undo2 size={14} /> Customer wants changes</button>
              <button type="button" className="btn btn-success btn-sm" onClick={() => onDecide(customerAnswer(rev, job.job_code, true))}><CheckCircle2 size={14} /> Customer approved</button>
            </>
          )}
          {rev.status === 'With Customer' && !job.can.record_customer && <span className="muted">{job.salesperson || 'Sales'} will record the customer’s answer.</span>}
        </div>
      )}
    </article>
  );
}
