import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Copy, Pencil, Plus, Save, Send, Trash2, Undo2 } from 'lucide-react';
import { api } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { EmptyState, ErrorBanner, LoadingState, Modal, Panel, SelectDropdown, formatINR } from '../../components/ui';
import { DecisionDialog, ownerDecision, type Decision } from './dialogs';
import { MaterialDialog } from './MaterialDialog';
import { Pill, announceChange, dateTime, errorText, qty } from './shared';
import type { Bom, BomRow, BomStatus, Calculated, CalculatedLine, JobBom, JobDetail, Material, MaterialsResponse } from './types';

interface PieceDraft { key: number; label: string; length: string; width: string; count: string }
interface LineDraft { key: number; item: number; waste: string; coated: boolean; base: string; notes: string; step: string; pieces: PieceDraft[] }

let nextKey = 1;
const newPiece = (): PieceDraft => ({ key: nextKey++, label: '', length: '', width: '', count: '1' });
const isSheet = (m: Material) => m.form === 'sheet' || m.form === 'mesh';
const isCut = (m: Material) => m.form !== 'count' && m.form !== 'powder';
const canCoat = (m: Material) => isCut(m) && m.form !== 'mesh';
const text = (n: number) => (n ? String(n) : '');

const BOM_TONE: Record<BomStatus, 'slate' | 'orange' | 'green'> = { Draft: 'slate', 'With Owner': 'orange', Approved: 'green', Archived: 'slate' };
export const BomPill = ({ status }: { status: BomStatus }) => <Pill tone={BOM_TONE[status]}>{status === 'Archived' ? 'Old version' : status === 'With Owner' ? 'Owner to check' : status}</Pill>;

const toDraft = (bom: Bom): LineDraft[] =>
  bom.lines.map((l) => ({
    key: nextKey++, item: l.item, waste: text(l.wastage_percent), coated: l.coated, base: text(l.base_qty), notes: l.notes, step: l.operation_step,
    pieces: l.pieces.map((p) => ({ key: nextKey++, label: p.label, length: text(p.length_mm), width: text(p.width_mm), count: String(p.count) })),
  }));

const toBody = (lines: LineDraft[]) =>
  lines.map((l) => ({
    item: l.item, wastage_percent: l.waste || 0, coated: l.coated, base_qty: l.base || 0, notes: l.notes, operation_step: l.step,
    pieces: l.pieces.map((p) => ({ label: p.label, length_mm: p.length || 0, width_mm: p.width || 0, count: p.count || 0 })),
  }));

const pieceOk = (p: PieceDraft, m: Material) => Number(p.length) > 0 && Number.isInteger(Number(p.count)) && Number(p.count) > 0 && (!isSheet(m) || Number(p.width) > 0);

export function BomEditor({ job, onChanged }: { job: JobDetail; onChanged: () => void }) {
  const { showSuccess, showError } = useToast();
  const [data, setData] = useState<JobBom | null>(null);
  const [setup, setSetup] = useState<MaterialsResponse | null>(null);
  const [oldBoms, setOldBoms] = useState<BomRow[]>([]);
  const [viewing, setViewing] = useState<Bom | null>(null);
  const [lines, setLines] = useState<LineDraft[]>([]);
  const [notes, setNotes] = useState('');
  const [calc, setCalc] = useState<Calculated | null>(null);
  const [dirty, setDirty] = useState(false);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [copyOpen, setCopyOpen] = useState(false);
  const [materialFor, setMaterialFor] = useState<{ name: string; material: Material | null } | null>(null);
  const [decision, setDecision] = useState<Decision | null>(null);
  const request = useRef(0);

  const show = useCallback((bom: Bom | null) => {
    setLines(bom ? toDraft(bom) : []);
    setNotes(bom?.notes || '');
    setCalc(bom?.calculated || null);
    setDirty(false);
    setChecked(false);
  }, []);

  const load = useCallback(() => {
    setError('');
    setViewing(null);
    Promise.all([
      api.get<JobBom>(`/design/jobs/${job.id}/bom/`),
      api.get<MaterialsResponse>('/design/materials/'),
      api.get<BomRow[]>('/design/boms/'),
    ])
      .then(([d, m, b]) => { setData(d); setSetup(m); setOldBoms(b); show(d.bom); })
      .catch((err) => setError(errorText(err, 'Could not load the BOM.')));
  }, [job.id, show]);

  useEffect(load, [load, job.status]);

  const bom = viewing || data?.bom || null;
  const editable = !viewing && bom?.status === 'Draft' && !job.on_hold && job.can.draw;
  const byId = useMemo(() => new Map((setup?.materials || []).map((m) => [m.id, m])), [setup]);
  const owner = calc?.totals.cost !== undefined;

  // Work the figures out again shortly after typing stops.
  useEffect(() => {
    if (!editable || !dirty) return;
    const mine = ++request.current;
    const timer = setTimeout(() => {
      api.post<Calculated>(`/design/jobs/${job.id}/calculate/`, { lines: toBody(lines) })
        .then((c) => { if (mine === request.current) { setCalc(c); setError(''); } })
        .catch((err) => { if (mine === request.current) setError(errorText(err, 'Could not calculate.')); });
    }, 350);
    return () => clearTimeout(timer);
  }, [lines, dirty, editable, job.id]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const change = (next: LineDraft[]) => { setLines(next); setDirty(true); };
  const patchLine = (key: number, patch: Partial<LineDraft>) => change(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const patchPiece = (line: LineDraft, key: number, patch: Partial<PieceDraft>) => patchLine(line.key, { pieces: line.pieces.map((p) => (p.key === key ? { ...p, ...patch } : p)) });

  function addMaterial(m: Material) {
    change([...lines, { key: nextKey++, item: m.id, waste: text(m.wastage_percent), coated: canCoat(m), base: '', notes: '', step: 'Cutting', pieces: isCut(m) ? [newPiece()] : [] }]);
  }

  async function create(copyFrom?: number) {
    setBusy('create');
    try {
      await api.post(`/design/jobs/${job.id}/bom/`, copyFrom ? { copy_from: copyFrom } : {});
      setCopyOpen(false);
      onChanged();
      load();
    } catch (err) {
      showError(errorText(err, 'Could not start the BOM.'));
    } finally {
      setBusy('');
    }
  }

  async function save(): Promise<boolean> {
    if (!bom) return false;
    setChecked(true);
    const bad = lines.find((l) => { const m = byId.get(l.item); return m && isCut(m) && l.pieces.some((p) => !pieceOk(p, m)); });
    if (bad) {
      showError(`${byId.get(bad.item)?.name}: fill in every cut size, or remove the empty row.`);
      return false;
    }
    setBusy('save');
    try {
      const saved = await api.put<Bom>(`/design/boms/${bom.id}/`, { lines: toBody(lines), notes });
      setData((d) => d && { ...d, bom: saved });
      setCalc(saved.calculated);
      setDirty(false);
      return true;
    } catch (err) {
      showError(errorText(err, 'Could not save the BOM.'));
      return false;
    } finally {
      setBusy('');
    }
  }

  async function act(action: 'submit' | 'take_back') {
    if (!bom || (action === 'submit' && dirty && !(await save()))) return;
    setBusy(action);
    try {
      await api.post(`/design/boms/${bom.id}/${action}/`, {});
      showSuccess(action === 'submit' ? 'BOM sent to the Owner.' : 'BOM taken back. You can edit it again.');
      announceChange();
      onChanged();
      load();
    } catch (err) {
      showError(errorText(err, 'Could not do this.'));
    } finally {
      setBusy('');
    }
  }

  async function discard() {
    if (!bom || !window.confirm(`Delete ${bom.bom_code} v${bom.version}? ${bom.version > 1 ? 'The version before it stays as it was.' : 'Its materials and sizes are removed.'}`)) return;
    setBusy('discard');
    try {
      await api.delete(`/design/boms/${bom.id}/`);
      showSuccess('Draft deleted.');
      onChanged();
      load();
    } catch (err) {
      showError(errorText(err, 'Could not delete this draft.'));
    } finally {
      setBusy('');
    }
  }

  async function openVersion(id: number) {
    if (dirty && !window.confirm('Leave without saving your changes?')) return;
    if (id === data?.bom?.id) { setViewing(null); show(data.bom); return; }
    try {
      const old = await api.get<Bom>(`/design/boms/${id}/`);
      setViewing(old);
      show(old);
    } catch (err) {
      showError(errorText(err, 'Could not open this version.'));
    }
  }

  if (error && !data) return <ErrorBanner message={error} onRetry={load} />;
  if (!data || !setup) return <LoadingState label="Loading the BOM…" />;

  const copyable = oldBoms.filter((b) => b.job !== job.id && b.lines > 0);
  const copyDialog = copyOpen && (
    <Modal open onClose={() => setCopyOpen(false)} title="Copy an earlier BOM">
      <div className="dz-form">
        <p className="dz-text">All sizes are copied. You can change them for this job.</p>
        <ul className="dz-pick-list">
          {copyable.map((b) => (
            <li key={b.id}>
              <button type="button" disabled={Boolean(busy)} onClick={() => create(b.id)}>
                <strong>{b.title}</strong>
                <span>{b.customer_name} · {b.job_code} v{b.version} · {b.lines} materials</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );

  if (!bom) {
    return (
      <>
        <EmptyState
          title="No BOM yet"
          description="List the material for one piece. Weight, coating, whole pipes and sheets for the full order are worked out for you."
          action={job.can.draw && !job.on_hold && job.status !== 'Not Needed' ? (
            <div className="dz-actions center">
              <button type="button" className="btn btn-primary" disabled={Boolean(busy)} onClick={() => create()}><Plus size={15} /> Start BOM</button>
              {copyable.length > 0 && <button type="button" className="btn btn-secondary" onClick={() => setCopyOpen(true)}><Copy size={15} /> Copy an earlier BOM</button>}
            </div>
          ) : undefined}
        />
        {copyDialog}
      </>
    );
  }

  const used = new Set(lines.map((l) => l.item));
  const pieces = Math.max(1, Math.ceil(Number(job.quantity)));
  const unknown = calc?.totals.no_price || [];
  const ref = `${bom.bom_code} v${bom.version}`;

  return (
    <div className="ad-page">
      <div className="dz-bom-bar">
        <div className="dz-bom-title">
          <strong className="num">{ref}</strong> <BomPill status={bom.status} />
          {dirty && <span className="dz-unsaved">Not saved</span>}
          {data.versions.length > 1 && (
            <SelectDropdown
              value={String(bom.id)} onChange={(v) => openVersion(Number(v))} ariaLabel="BOM version" highlightWhenSet={false} minWidth={150}
              options={data.versions.map((x) => ({ value: String(x.id), label: `Version ${x.version}` }))}
            />
          )}
        </div>
        <div className="dz-actions">
          {editable && (
            <>
              <button type="button" className="btn btn-secondary" disabled={Boolean(busy)} onClick={discard}><Trash2 size={15} /> Delete draft</button>
              <button type="button" className="btn btn-secondary" disabled={!dirty || Boolean(busy)} onClick={async () => { if (await save()) showSuccess('BOM saved.'); }}>
                <Save size={15} /> {busy === 'save' ? 'Saving…' : 'Save'}
              </button>
              <button type="button" className="btn btn-primary" disabled={!lines.length || !bom.drawing_approved || Boolean(busy)} title={bom.drawing_approved ? undefined : 'The customer must approve the drawing first'} onClick={() => act('submit')}>
                <Send size={15} /> {busy === 'submit' ? 'Sending…' : 'Send to Owner'}
              </button>
            </>
          )}
          {!viewing && bom.status === 'With Owner' && job.can.draw && !job.can.decide && (
            <button type="button" className="btn btn-secondary" disabled={Boolean(busy)} onClick={() => act('take_back')}><Undo2 size={15} /> Take back</button>
          )}
          {!viewing && bom.status === 'With Owner' && job.can.decide && (
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setDecision(ownerDecision('bom', bom.id, ref, false))}><Undo2 size={15} /> Send back</button>
              <button type="button" className="btn btn-success" onClick={() => setDecision(ownerDecision('bom', bom.id, ref, true))}><CheckCircle2 size={15} /> Approve</button>
            </>
          )}
          {!viewing && bom.status === 'Approved' && job.can.draw && !job.on_hold && (
            <button type="button" className="btn btn-secondary" disabled={Boolean(busy)} onClick={() => create()}><Pencil size={15} /> Make version {bom.version + 1}</button>
          )}
        </div>
      </div>

      {bom.status === 'Draft' && bom.sent_back_reason && <p className="dz-note late"><Undo2 size={14} /> Sent back by the Owner: “{bom.sent_back_reason}”</p>}
      {!viewing && bom.drawing_outdated && <p className="dz-note late"><AlertTriangle size={14} /> The drawing changed after this BOM was approved. Make a new version, check it and send it again.</p>}
      {editable && !bom.drawing_approved && <p className="dz-note">You can prepare the BOM now. It can be sent once the customer approves the drawing.</p>}
      {bom.approved_at && <p className="dz-note ok"><CheckCircle2 size={14} /> Approved by {bom.approved_by}, {dateTime(bom.approved_at)}</p>}
      {error && <ErrorBanner message={error} />}

      <Panel
        title={`Material for one ${job.title}`} flush
        action={editable ? (
          <SelectDropdown
            value="" ariaLabel="Add a material" placeholder="+ Add material" searchable highlightWhenSet={false} minWidth={210}
            onChange={(id) => { const m = byId.get(Number(id)); if (m) addMaterial(m); }}
            options={setup.materials.filter((m) => m.is_active && !used.has(m.id)).map((m) => ({ value: String(m.id), label: m.name, subtext: [m.form_label, m.unit_weight ? `${m.unit_weight} kg per ${isSheet(m) ? 'm²' : 'm'}` : ''].filter(Boolean).join(' · ') }))}
            footerAction={{ label: 'New material', onClick: (name) => setMaterialFor({ name, material: null }) }}
          />
        ) : undefined}
      >
        {lines.length === 0 && <p className="ad-empty">Add the first material: a pipe, sheet, wheel or powder.</p>}
        {lines.map((line) => {
          const m = byId.get(line.item) || bom.lines.find((l) => l.item === line.item)?.material;
          if (!m) return null;
          return (
            <LineCard
              key={line.key} line={line} m={m} editable={editable} checked={checked} worked={calc?.lines.find((c) => c.item === line.item)}
              onPatch={(p) => patchLine(line.key, p)} onPiece={(k, p) => patchPiece(line, k, p)} onRemove={() => change(lines.filter((l) => l.key !== line.key))}
              onEditMaterial={() => setMaterialFor({ name: '', material: m })}
            />
          );
        })}
      </Panel>

      {calc && lines.length > 0 && (
        <Panel title={`For the full order of ${qty(job.quantity)}`} flush>
          <div className="table-wrap">
            <table className="erp-table dz-order-table">
              <thead>
                <tr>
                  <th>Material</th><th className="r">Needed</th><th className="r">Buy as</th><th className="r">In stock</th><th className="r">Short</th>
                  {owner && <th className="r">Cost for one</th>}
                </tr>
              </thead>
              <tbody>
                {calc.lines.map((c) => {
                  const m = byId.get(c.item) || bom.lines.find((l) => l.item === c.item)?.material;
                  const short = Number(c.short_qty) > 0;
                  return (
                    <tr key={c.item}>
                      <td>{m?.name}{c.problem && <div className="dz-problem"><AlertTriangle size={12} /> {c.problem}</div>}</td>
                      <td className="r num">{qty(c.order_qty)} {m?.unit_code}</td>
                      <td className="r">{c.whole_count ? <><strong className="num">{qty(c.whole_count)}</strong> × {c.whole_label}<div className="muted num">{qty(c.need_qty)} kg</div></> : '—'}</td>
                      <td className="r num">{qty(c.in_stock)} {m?.unit_code}</td>
                      <td className={`r num ${short ? 'dz-short' : 'dz-enough'}`}>{short ? <>{qty(c.short_qty)} {m?.unit_code}{c.short_whole > 0 && <div>about {c.short_whole} to buy</div>}</> : Number(c.order_qty) > 0 ? 'Enough' : '—'}</td>
                      {owner && <td className="r num">{Number(c.unit_cost) ? formatINR(c.cost) : <span className="muted">No price</span>}</td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <dl className="ad-facts">
            <div><dt>Steel weight, for one</dt><dd className="num">{qty(calc.totals.weight_kg)} kg</dd></div>
            <div><dt>Steel weight, full order</dt><dd className="num">{qty(calc.totals.order_weight_kg)} kg</dd></div>
            <div><dt>Coating area, for one</dt><dd className="num">{qty(calc.totals.area_m2)} m²</dd></div>
            {owner && <div><dt>Material cost, for one</dt><dd className="num">{Number(calc.totals.cost) ? formatINR(calc.totals.cost) : '—'}</dd></div>}
            {owner && <div><dt>Material cost, full order</dt><dd className="num">{Number(calc.totals.order_cost) ? formatINR(calc.totals.order_cost) : '—'}</dd></div>}
          </dl>
          <p className="ad-note">
            Pipes and sheets are planned with 3 mm lost per cut, cutting {pieces === 1 ? 'one at a time' : `all ${qty(pieces)} together`}.
            {owner && ' Cost is for material used, not full pipes or sheets.'}
            {owner && unknown.length > 0 && ` No price yet: ${unknown.join(', ')}. Set it in BOM & Materials.`}
          </p>
        </Panel>
      )}

      {(editable || notes) && (
        <div className="card dz-notes field">
          <label htmlFor="bom-notes">Notes for the Owner and Production</label>
          <textarea id="bom-notes" className="textarea" rows={2} maxLength={2000} value={notes} readOnly={!editable} onChange={(e) => { setNotes(e.target.value); setDirty(true); }} />
        </div>
      )}

      {copyDialog}
      {decision && <DecisionDialog decision={decision} onClose={() => setDecision(null)} onDone={() => { setDecision(null); onChanged(); load(); }} />}
      {materialFor && (
        <MaterialDialog
          material={materialFor.material} initialName={materialFor.name} setup={setup} owner={owner} onClose={() => setMaterialFor(null)}
          onSaved={(m) => {
            const isNew = !materialFor.material;
            setSetup((s) => s && { ...s, materials: [...s.materials.filter((x) => x.id !== m.id), m].sort((a, b) => a.name.localeCompare(b.name)) });
            setMaterialFor(null);
            if (isNew) addMaterial(m);
            else change([...lines]);
          }}
        />
      )}
    </div>
  );
}

function LineCard({ line, m, worked, editable, checked, onPatch, onPiece, onRemove, onEditMaterial }: {
  line: LineDraft;
  m: Material;
  worked?: CalculatedLine;
  editable: boolean;
  checked: boolean;
  onPatch: (p: Partial<LineDraft>) => void;
  onPiece: (key: number, p: Partial<PieceDraft>) => void;
  onRemove: () => void;
  onEditMaterial: () => void;
}) {
  const sheet = isSheet(m);
  const per = Number(worked?.qty_per_unit || 0);
  return (
    <section className="dz-line" aria-label={m.name}>
      <div className="dz-line-head">
        <div className="dz-line-name">
          <strong>{m.name}</strong>
          <span className="muted">
            {m.form_label}{m.unit_weight ? ` · ${qty(m.unit_weight, 3)} kg per ${sheet ? 'm²' : 'metre'}` : ''}
            {editable && <button type="button" className="link-btn" onClick={onEditMaterial}>Edit material</button>}
          </span>
        </div>
        <div className="dz-line-total">
          <span className="num">{per ? qty(per, 3) : '—'} {m.unit_code}</span>
          <small>for one</small>
        </div>
        {editable && <button type="button" className="dz-icon-btn" onClick={onRemove} aria-label={`Remove ${m.name}`}><Trash2 size={15} /></button>}
      </div>

      {isCut(m) && (
        <div className="dz-cuts">
          {line.pieces.length > 0 && (
            <div className={`dz-cut dz-cut-head ${sheet ? 'sheet' : ''}`} aria-hidden="true">
              <span>Part</span><span>Length (mm)</span>{sheet && <span>Width (mm)</span>}<span>Pieces</span><span />
            </div>
          )}
          {line.pieces.map((p, i) => {
            const bad = checked && !pieceOk(p, m);
            const box = (field: 'length' | 'width' | 'count', label: string) => (
              <input className="input num" type="number" min="0" step={field === 'count' ? 1 : 'any'} inputMode="decimal" value={p[field]} readOnly={!editable} aria-label={`${m.name}, part ${i + 1}: ${label}`} aria-invalid={bad} onChange={(e) => onPiece(p.key, { [field]: e.target.value })} />
            );
            return (
              <div key={p.key} className={`dz-cut ${sheet ? 'sheet' : ''}`}>
                <input className="input" value={p.label} maxLength={80} readOnly={!editable} placeholder={editable ? (sheet ? 'e.g. Deck' : 'e.g. Long side') : ''} aria-label={`${m.name}, part ${i + 1}: name`} onChange={(e) => onPiece(p.key, { label: e.target.value })} />
                {box('length', 'length in mm')}
                {sheet && box('width', 'width in mm')}
                {box('count', 'number of pieces')}
                {editable ? <button type="button" className="dz-icon-btn" onClick={() => onPatch({ pieces: line.pieces.filter((x) => x.key !== p.key) })} aria-label={`Remove part ${i + 1}`}><Trash2 size={14} /></button> : <span />}
              </div>
            );
          })}
          {editable && <button type="button" className="dz-add-cut" onClick={() => onPatch({ pieces: [...line.pieces, newPiece()] })}><Plus size={14} /> Add a cut size</button>}
        </div>
      )}

      <div className="dz-line-foot">
        {m.form === 'count' && (
          <label>Quantity for one <input className="input num" type="number" min="0" step="any" value={line.base} readOnly={!editable} onChange={(e) => onPatch({ base: e.target.value })} aria-label={`${m.name}: quantity for one`} /> {m.unit_code}</label>
        )}
        {m.form === 'powder' && <span className="muted">Worked out from the coated parts at {qty(m.coat_microns)} microns.</span>}
        <label>{m.form === 'powder' ? 'Lost in spraying' : 'Wastage'} <input className="input num" type="number" min="0" max="90" step="any" value={line.waste} placeholder="0" readOnly={!editable} onChange={(e) => onPatch({ waste: e.target.value })} aria-label={`${m.name}: wastage percent`} /> %</label>
        {canCoat(m) && (
          <label className="dz-check"><input type="checkbox" checked={line.coated} disabled={!editable} onChange={(e) => onPatch({ coated: e.target.checked })} /> Powder coated</label>
        )}
        {worked?.problem && <span className="dz-problem"><AlertTriangle size={13} /> {worked.problem}</span>}
      </div>
    </section>
  );
}
