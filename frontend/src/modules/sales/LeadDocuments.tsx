import { useRef, useState } from 'react';
import { Download, FileText, Image, Loader2, Plus, Trash2, Upload, X } from 'lucide-react';
import { api, fetchFile } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import type { LeadDocumentItem, LeadItem } from '../../types/erp';

const ACCEPT = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'txt', 'png', 'jpg', 'jpeg'];
const ACCEPT_ATTR = ACCEPT.map((e) => `.${e}`).join(',');
const MAX_MB = 10;
const MAX_FILES = 10;

const sizeText = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const isImage = (name: string) => /\.(png|jpe?g)$/i.test(name);
const opensHere = (name: string) => /\.pdf$/i.test(name) || isImage(name);

/** Keeps the files that can be attached and says why the others can't. */
function sortFiles(now: File[], added: FileList | File[]): { files: File[]; problem: string } {
  const problems: string[] = [];
  const files = [...now];
  Array.from(added).forEach((f) => {
    const type = f.name.split('.').pop()?.toLowerCase() || '';
    if (!ACCEPT.includes(type)) problems.push(`${f.name}: this file type can't be attached.`);
    else if (f.size > MAX_MB * 1048576) problems.push(`${f.name} is bigger than ${MAX_MB} MB.`);
    else if (files.some((x) => x.name === f.name && x.size === f.size)) return;
    else if (files.length >= MAX_FILES) problems.push(`${f.name}: attach up to ${MAX_FILES} files at a time.`);
    else files.push(f);
  });
  return { files, problem: problems.join(' ') };
}

/** The upload box on the lead form. */
export function LeadDocumentPicker({ files, onChange }: { files: File[]; onChange: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement | null>(null);
  const [problem, setProblem] = useState('');
  const add = (list: FileList | null) => {
    if (list?.length) {
      const next = sortFiles(files, list);
      setProblem(next.problem);
      onChange(next.files);
    }
    if (input.current) input.current.value = '';
  };
  return (
    <>
      <input ref={input} id="lead-document" type="file" multiple accept={ACCEPT_ATTR} style={{ display: 'none' }} onChange={(e) => add(e.target.files)} />
      <label htmlFor="lead-document" className={`lead-upload${files.length ? ' has-file' : ''}`} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); add(e.dataTransfer.files); }}>
        <span className="lead-upload-icon"><Upload size={16} /></span>
        <span className="lead-upload-text">
          <span className="lead-upload-name">{files.length ? `${files.length} file${files.length === 1 ? '' : 's'} ready to upload` : 'Click or drop files to attach them'}</span>
          <span className="lead-upload-hint">PDF, Word, Excel, text or images. Up to {MAX_FILES} at a time, {MAX_MB} MB each</span>
        </span>
        <span className="lead-upload-actions"><span className="btn btn-secondary btn-sm" style={{ pointerEvents: 'none' }}>{files.length ? 'Add more' : 'Browse'}</span></span>
      </label>
      {problem && <span className="field-error" role="alert">{problem}</span>}
      {files.length > 0 && (
        <ul className="lead-docs">
          {files.map((f) => (
            <li key={`${f.name}-${f.size}`}>
              <span className="lead-doc is-new">{isImage(f.name) ? <Image size={15} aria-hidden="true" /> : <FileText size={15} aria-hidden="true" />}<span className="lead-doc-name">{f.name}</span><span className="lead-doc-size">{sizeText(f.size)}</span></span>
              <button type="button" className="lead-doc-remove" aria-label={`Don't attach ${f.name}`} onClick={() => { setProblem(''); onChange(files.filter((x) => x !== f)); }}><X size={14} /></button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** The files already on a lead: open, download or remove, and add more when `canAdd`. */
export function LeadDocuments({ lead, canAdd = false, onChanged }: { lead: LeadItem; canAdd?: boolean; onChanged: () => void }) {
  const { showSuccess, showError } = useToast();
  const input = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState<number | 'add' | null>(null);
  const base = `/sales/crm/leads/${lead.id}/documents/`;
  const fail = (err: unknown, text: string) => showError(err instanceof Error ? err.message : text);

  async function open(doc: LeadDocumentItem) {
    // Opened before the download starts, otherwise the browser blocks it as a pop-up.
    const tab = opensHere(doc.name) ? window.open('', '_blank') : null;
    setBusy(doc.id);
    try {
      const url = URL.createObjectURL(await fetchFile(`${base}${doc.id}/`));
      if (tab) tab.location.href = url;
      else {
        const a = document.createElement('a');
        a.href = url;
        a.download = doc.name;
        a.click();
      }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      tab?.close();
      fail(err, 'Could not open this document.');
    } finally {
      setBusy(null);
    }
  }

  async function remove(doc: LeadDocumentItem) {
    if (!window.confirm(`Remove ${doc.name} from this lead? It can't be brought back.`)) return;
    setBusy(doc.id);
    try {
      await api.delete(`${base}${doc.id}/`);
      showSuccess(`${doc.name} removed.`);
      onChanged();
    } catch (err) {
      fail(err, 'Could not remove this document.');
    } finally {
      setBusy(null);
    }
  }

  async function add(list: FileList | null) {
    const { files, problem } = sortFiles([], list || []);
    if (input.current) input.current.value = '';
    if (problem) showError(problem);
    if (!files.length) return;
    const body = new FormData();
    files.forEach((f) => body.append('documents', f));
    setBusy('add');
    try {
      await api.post(base, body);
      showSuccess(`${files.length} document${files.length === 1 ? '' : 's'} added.`);
      onChanged();
    } catch (err) {
      fail(err, 'Could not upload.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      {lead.documents.length > 0 && (
        <ul className="lead-docs">
          {lead.documents.map((d) => (
            <li key={d.id}>
              <button type="button" className="lead-doc" disabled={busy === d.id} onClick={() => open(d)} title={opensHere(d.name) ? `Open ${d.name}` : `Download ${d.name}`}>
                {busy === d.id ? <Loader2 size={15} className="spin" aria-hidden="true" /> : isImage(d.name) ? <Image size={15} aria-hidden="true" /> : opensHere(d.name) ? <FileText size={15} aria-hidden="true" /> : <Download size={15} aria-hidden="true" />}
                <span className="lead-doc-name">{d.name}</span>
                {d.size > 0 && <span className="lead-doc-size">{sizeText(d.size)}</span>}
              </button>
              <button type="button" className="lead-doc-remove" aria-label={`Remove ${d.name}`} disabled={busy !== null} onClick={() => remove(d)}><Trash2 size={14} /></button>
            </li>
          ))}
        </ul>
      )}
      {canAdd && (
        <>
          {lead.documents.length === 0 && <div className="lead-notes-text">No documents yet.</div>}
          <input ref={input} type="file" multiple hidden accept={ACCEPT_ATTR} onChange={(e) => add(e.target.files)} />
          <button type="button" className="btn btn-secondary btn-sm lead-docs-add" disabled={busy !== null} onClick={() => input.current?.click()}>
            <Plus size={14} /> {busy === 'add' ? 'Uploading…' : 'Add documents'}
          </button>
        </>
      )}
    </>
  );
}
