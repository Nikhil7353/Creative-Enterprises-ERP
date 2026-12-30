import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, FileBox, FileImage, FileText, Loader2, Trash2, X } from 'lucide-react';
import { fetchFile } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import type { DesignFile, JobRow, JobStatus, RevisionStatus } from './types';

export const ACCEPT_FILES = '.pdf,.png,.jpg,.jpeg,.webp,.dwg,.dxf,.dwf,.sldprt,.sldasm,.slddrw,.step,.stp,.iges,.igs,.x_t,.stl,.ipt,.iam,.idw,.zip';

type Tone = 'blue' | 'orange' | 'green' | 'red' | 'slate';

/** Plain words for each step, and who has to act. */
export const JOB_STATUS: Record<JobStatus, { label: string; tone: Tone }> = {
  New: { label: 'New', tone: 'blue' },
  'In Progress': { label: 'Drawing in progress', tone: 'blue' },
  'Drawing With Owner': { label: 'Drawing: Owner to check', tone: 'orange' },
  'Drawing With Customer': { label: 'Drawing: with customer', tone: 'orange' },
  'Changes Needed': { label: 'Changes needed', tone: 'red' },
  'Make BOM': { label: 'Make BOM', tone: 'blue' },
  'BOM With Owner': { label: 'BOM: Owner to check', tone: 'orange' },
  Ready: { label: 'Ready for production', tone: 'green' },
  'Not Needed': { label: 'No design needed', tone: 'slate' },
};

export const REVISION_STATUS: Record<RevisionStatus, { label: string; tone: Tone }> = {
  Draft: { label: 'Draft, not sent', tone: 'slate' },
  'With Owner': { label: 'Owner to check', tone: 'orange' },
  'Sent Back': { label: 'Sent back by Owner', tone: 'red' },
  'With Customer': { label: 'With customer', tone: 'orange' },
  'Customer Changes': { label: 'Customer wants changes', tone: 'red' },
  Approved: { label: 'Customer approved', tone: 'green' },
};

export function Pill({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function JobPill({ job }: { job: Pick<JobRow, 'status' | 'on_hold'> }) {
  if (job.on_hold) return <Pill tone="red">On hold</Pill>;
  const s = JOB_STATUS[job.status];
  return <Pill tone={s.tone}>{s.label}</Pill>;
}

export function DueText({ job }: { job: Pick<JobRow, 'due_date' | 'days_left'> }) {
  if (!job.due_date) return <span className="muted">No date</span>;
  const date = shortDate(job.due_date);
  if (job.days_left === null) return <span className="num">{date}</span>;
  const d = job.days_left;
  const text = d < 0 ? `${-d} day${d === -1 ? '' : 's'} late` : d === 0 ? 'Due today' : `${d} day${d === 1 ? '' : 's'} left`;
  return (
    <span>
      <span className="num">{date}</span>
      <span className={`dz-due ${d < 0 ? 'late' : d <= 2 ? 'soon' : ''}`}>{text}</span>
    </span>
  );
}

export function shortDate(iso: string) {
  return new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

export function dateTime(iso: string | null) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

export function waitingText(hours: number) {
  if (hours < 1) return 'Just now';
  if (hours < 24) return `Waiting ${Math.floor(hours)} h`;
  const days = Math.floor(hours / 24);
  return `Waiting ${days} day${days === 1 ? '' : 's'}`;
}

export function fileSize(bytes: number) {
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** "280.640" -> "280.64" with Indian commas. */
export function qty(value: string | number, digits = 2) {
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: digits }).format(Number(value || 0));
}

export const errorText = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

/** Reloads the approval badges and any open list. */
export const announceChange = () => window.dispatchEvent(new Event('ce-erp-approvals-changed'));

async function download(file: DesignFile) {
  const url = URL.createObjectURL(await fetchFile(`/design/files/${file.id}/`));
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** File chips. PDFs and photos open here; CAD files download. */
export function FileList({ files, onDelete }: { files: DesignFile[]; onDelete?: (file: DesignFile) => void }) {
  const { showError } = useToast();
  const [open, setOpen] = useState<DesignFile | null>(null);
  const [busy, setBusy] = useState<number | null>(null);

  async function click(file: DesignFile) {
    if (file.viewable) return setOpen(file);
    setBusy(file.id);
    try {
      await download(file);
    } catch (err) {
      showError(errorText(err, 'Could not download this file.'));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <ul className="dz-files">
        {files.map((f) => {
          const Icon = busy === f.id ? Loader2 : /\.pdf$/i.test(f.name) ? FileText : f.viewable ? FileImage : FileBox;
          return (
            <li key={f.id}>
              <button type="button" className="dz-file" onClick={() => click(f)} title={f.viewable ? `Open ${f.name}` : `Download ${f.name}`}>
                <Icon size={16} className={busy === f.id ? 'spin' : ''} aria-hidden="true" />
                <span className="dz-file-name">{f.name}</span>
                <span className="dz-file-size">{fileSize(f.size)}</span>
              </button>
              {onDelete && (
                <button type="button" className="dz-icon-btn" onClick={() => onDelete(f)} aria-label={`Remove ${f.name}`}>
                  <Trash2 size={14} />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {open && <FileViewer file={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function FileViewer({ file, onClose }: { file: DesignFile; onClose: () => void }) {
  const { showError } = useToast();
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let made = '';
    let gone = false;
    fetchFile(`/design/files/${file.id}/`)
      .then((blob) => {
        if (gone) return;
        made = URL.createObjectURL(blob);
        setUrl(made);
      })
      .catch((err) => !gone && setError(errorText(err, 'Could not open this file.')));
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      gone = true;
      window.removeEventListener('keydown', onKey);
      if (made) URL.revokeObjectURL(made);
    };
  }, [file.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Cards clip what is inside them, so the viewer is drawn at the top of the page.
  return createPortal(
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={file.name} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dz-viewer">
        <div className="dz-viewer-head">
          <strong>{file.name}</strong>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => download(file).catch((err) => showError(errorText(err, 'Could not download this file.')))}>
            <Download size={14} /> Download
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} aria-label="Close" autoFocus>
            <X size={16} />
          </button>
        </div>
        <div className="dz-viewer-body">
          {error ? <p>{error}</p> : !url ? <Loader2 className="spin" /> : /\.pdf$/i.test(file.name) ? <iframe src={url} title={file.name} /> : <img src={url} alt={file.name} />}
        </div>
      </div>
    </div>,
    document.body
  );
}
