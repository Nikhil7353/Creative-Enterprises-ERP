import { useRef, useState } from 'react';
import { CheckCircle2, Send, Undo2, Upload, X } from 'lucide-react';
import { api } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { CustomDatePicker, Modal, SelectDropdown } from '../../components/ui';
import { ACCEPT_FILES, announceChange, errorText, fileSize } from './shared';
import type { JobDetail, Revision } from './types';

/** What a decision button does: the address to call, and whether a reason must be typed. */
export interface Decision {
  title: string;
  text: string;
  url: string;
  body?: Record<string, unknown>;
  button: string;
  success: string;
  tone: 'success' | 'warning';
  reason?: { label: string; placeholder: string; required: boolean };
}

export const ownerDecision = (kind: 'drawing' | 'bom', id: number, ref: string, approve: boolean): Decision => {
  const url = `/design/${kind === 'drawing' ? 'revisions' : 'boms'}/${id}/${approve ? 'approve' : 'send_back'}/`;
  if (!approve) {
    return {
      title: `Send ${ref} back`, text: 'It goes back to the designer with your reason.', url, button: 'Send back', tone: 'warning', success: `${ref} sent back to the designer.`,
      reason: { label: 'What should change? *', placeholder: kind === 'drawing' ? 'e.g. Add brakes on two wheels' : 'e.g. Use 50 mm pipe for the base', required: true },
    };
  }
  return kind === 'drawing'
    ? { title: `Approve ${ref}?`, text: 'Sales will be told to send this drawing to the customer.', url, button: 'Approve drawing', tone: 'success', success: `${ref} approved. Sales has been notified.` }
    : { title: `Approve ${ref}?`, text: 'The design is then finished and Production can use this BOM. Its sizes are locked.', url, button: 'Approve BOM', tone: 'success', success: `${ref} approved.` };
};

export const customerAnswer = (rev: Pick<Revision, 'id' | 'label'>, jobCode: string, approved: boolean): Decision => ({
  title: approved ? `Customer approved ${jobCode} ${rev.label}?` : `Customer wants changes to ${jobCode} ${rev.label}`,
  text: approved ? 'The designer can then finish the BOM.' : 'The designer will make a new version.',
  url: `/design/revisions/${rev.id}/customer/`, body: { approved }, button: approved ? 'Yes, customer approved' : 'Send to designer', tone: approved ? 'success' : 'warning',
  success: approved ? 'Customer approval recorded.' : 'The designer has been told what to change.',
  reason: approved
    ? { label: 'How did they approve? (optional)', placeholder: 'e.g. On WhatsApp from Mr. Patil', required: false }
    : { label: 'What does the customer want changed? *', placeholder: 'e.g. Handle 100 mm higher', required: true },
});

export function DecisionDialog({ decision, onClose, onDone }: { decision: Decision; onClose: () => void; onDone: () => void }) {
  const { showSuccess, showError } = useToast();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (decision.reason?.required && reason.trim().length < 5) return setError('Write at least 5 characters.');
    setSaving(true);
    try {
      await api.post(decision.url, { ...decision.body, reason: reason.trim() });
      showSuccess(decision.success);
      announceChange();
      onDone();
    } catch (err) {
      showError(errorText(err, 'Could not save this.'));
      setSaving(false);
    }
  }

  return (
    <Modal open onClose={() => !saving && onClose()} title={decision.title}>
      <form onSubmit={submit} className="dz-form">
        <p className="dz-text">{decision.text}</p>
        {decision.reason && (
          <div className="field">
            <label htmlFor="dz-reason">{decision.reason.label}</label>
            <textarea
              id="dz-reason" className="textarea" rows={3} autoFocus maxLength={1000} value={reason} placeholder={decision.reason.placeholder}
              aria-invalid={Boolean(error)} onChange={(e) => { setReason(e.target.value); setError(''); }}
            />
            {error && <div className="field-error" role="alert">{error}</div>}
          </div>
        )}
        <div className="dz-form-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className={`btn btn-${decision.tone}`} disabled={saving}>
            {decision.tone === 'success' ? <CheckCircle2 size={15} /> : <Undo2 size={15} />} {saving ? 'Saving…' : decision.button}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Upload a drawing version, or reference photos for the job. */
export function UploadDialog({ job, kind, onClose, onDone }: { job: JobDetail; kind: 'drawing' | 'reference'; onClose: () => void; onDone: () => void }) {
  const { showSuccess, showError } = useToast();
  const draft = job.revisions[0]?.status === 'Draft' ? job.revisions[0] : null;
  const input = useRef<HTMLInputElement | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [note, setNote] = useState(draft?.note || '');
  const [saving, setSaving] = useState('');
  const [over, setOver] = useState(false);
  const tooBig = files.find((f) => f.size > 25 * 1048576);

  const add = (list: globalThis.FileList | null) => {
    if (list) setFiles((now) => [...now, ...Array.from(list)].slice(0, 10));
    if (input.current) input.current.value = '';
  };

  async function send(submit: boolean) {
    const body = new FormData();
    files.forEach((f) => body.append('files', f));
    if (kind === 'drawing') {
      body.append('note', note.trim());
      if (submit) body.append('submit', 'true');
    }
    setSaving(submit ? 'submit' : 'draft');
    try {
      await api.post(`/design/jobs/${job.id}/${kind === 'drawing' ? 'revisions' : 'files'}/`, body);
      showSuccess(kind === 'reference' ? 'Files added.' : submit ? 'Drawing sent to the Owner.' : 'Drawing saved as a draft.');
      if (submit) announceChange();
      onDone();
    } catch (err) {
      showError(errorText(err, 'Could not upload.'));
      setSaving('');
    }
  }

  return (
    <Modal open onClose={() => !saving && onClose()} title={kind === 'reference' ? 'Add photos or sketches' : draft ? `Add files to ${draft.label}` : 'Add a drawing'}>
      <div className="dz-form">
        <button
          type="button" className={`dz-drop ${over ? 'over' : ''}`} onClick={() => input.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}
        >
          <Upload size={20} aria-hidden="true" />
          <strong>Choose files or drop them here</strong>
          <span>PDF, photos, AutoCAD, SolidWorks, STEP. Up to 25 MB each.</span>
        </button>
        <input ref={input} type="file" multiple hidden accept={ACCEPT_FILES} onChange={(e) => add(e.target.files)} />
        {files.length > 0 && (
          <ul className="dz-picked">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`}>
                <span>{f.name}</span> <span className="muted">{fileSize(f.size)}</span>
                <button type="button" className="dz-icon-btn" onClick={() => setFiles(files.filter((_, x) => x !== i))} aria-label={`Remove ${f.name}`}><X size={14} /></button>
              </li>
            ))}
          </ul>
        )}
        {tooBig && <div className="field-error" role="alert">{tooBig.name} is bigger than 25 MB.</div>}
        {kind === 'drawing' && (
          <>
            <p className="dz-text">Add a PDF too if you upload a CAD file, so the Owner and customer can open it.</p>
            <div className="field">
              <label htmlFor="dz-note">What is in this version? (optional)</label>
              <textarea id="dz-note" className="textarea" rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Added brakes, handle at 950 mm" />
            </div>
          </>
        )}
        <div className="dz-form-actions">
          {kind === 'reference' ? (
            <button type="button" className="btn btn-primary" disabled={!files.length || Boolean(tooBig) || Boolean(saving)} onClick={() => send(false)}>
              <Upload size={15} /> {saving ? 'Uploading…' : 'Add files'}
            </button>
          ) : (
            <>
              <button type="button" className="btn btn-secondary" disabled={!files.length || Boolean(tooBig) || Boolean(saving)} onClick={() => send(false)}>
                {saving === 'draft' ? 'Saving…' : 'Save as draft'}
              </button>
              <button type="button" className="btn btn-primary" disabled={!files.length || Boolean(tooBig) || Boolean(saving)} onClick={() => send(true)}>
                <Send size={15} /> {saving === 'submit' ? 'Sending…' : 'Send to Owner'}
              </button>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

const BRIEF_FIELDS = [
  ['dimensions', 'Size', 'e.g. 1000 × 600 × 900 mm'],
  ['load_capacity', 'Load', 'e.g. 300 kg'],
  ['material', 'Material', 'e.g. MS square pipe, MS sheet'],
  ['finish', 'Finish', 'e.g. Powder coated, RAL 5015'],
  ['wheel_details', 'Wheels', 'e.g. 5 inch PU, 2 fixed + 2 swivel with brake'],
] as const;

export function BriefDialog({ job, onClose, onDone }: { job: JobDetail; onClose: () => void; onDone: () => void }) {
  const { showSuccess, showError } = useToast();
  const [form, setForm] = useState({
    title: job.title, quantity: String(Number(job.quantity)), dimensions: job.dimensions, load_capacity: job.load_capacity, material: job.material,
    finish: job.finish, wheel_details: job.wheel_details, brief: job.brief, due_date: job.due_date || '', priority: job.priority as string,
  });
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const { quantity, ...rest } = form;
      await api.patch(`/design/jobs/${job.id}/`, job.order_number ? rest : { ...rest, quantity });
      showSuccess('Details saved. The designer can see them.');
      onDone();
    } catch (err) {
      showError(errorText(err, 'Could not save.'));
      setSaving(false);
    }
  }

  return (
    <Modal open onClose={() => !saving && onClose()} title={`${job.job_code}: what the customer needs`}>
      <form onSubmit={save} className="dz-form">
        <div className="field">
          <label htmlFor="b-title">Product *</label>
          <input id="b-title" className="input" value={form.title} maxLength={200} required onChange={(e) => set({ title: e.target.value })} />
        </div>
        <div className="dz-form-grid">
          <div className="field">
            <label htmlFor="b-qty">Quantity *</label>
            <input id="b-qty" className="input num" type="number" min="0.001" step="any" required value={form.quantity} disabled={Boolean(job.order_number)} title={job.order_number ? 'Comes from the sales order' : undefined} onChange={(e) => set({ quantity: e.target.value })} />
          </div>
          <div className="field">
            <label>Needed by</label>
            <CustomDatePicker value={form.due_date} onChange={(v) => set({ due_date: v })} ariaLabel="Design needed by" />
          </div>
          <div className="field">
            <label>Priority</label>
            <SelectDropdown value={form.priority} onChange={(v) => set({ priority: v })} ariaLabel="Priority" highlightWhenSet={false} options={['Normal', 'High', 'Urgent'].map((v) => ({ value: v, label: v }))} />
          </div>
          {BRIEF_FIELDS.map(([key, label, hint]) => (
            <div className="field" key={key}>
              <label htmlFor={`b-${key}`}>{label}</label>
              <input id={`b-${key}`} className="input" maxLength={160} value={form[key]} placeholder={hint} onChange={(e) => set({ [key]: e.target.value })} />
            </div>
          ))}
        </div>
        <div className="field">
          <label htmlFor="b-brief">Anything else</label>
          <textarea id="b-brief" className="textarea" rows={3} maxLength={4000} value={form.brief} onChange={(e) => set({ brief: e.target.value })} placeholder="How it will be used, what to avoid, what the customer said" />
        </div>
        <div className="dz-form-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save details'}</button>
        </div>
      </form>
    </Modal>
  );
}
