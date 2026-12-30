import { useState } from 'react';
import { api } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { Modal, SelectDropdown } from '../../components/ui';
import { errorText } from './shared';
import type { Material, MaterialForm, MaterialsResponse } from './types';

const GRADES: Array<{ label: string; density: number }> = [
  { label: 'MS', density: 7850 },
  { label: 'GI', density: 7850 },
  { label: 'SS 304', density: 7930 },
  { label: 'Aluminium', density: 2700 },
];

/** Which size boxes each type needs. */
const SIZES: Partial<Record<MaterialForm, Array<['size_a_mm' | 'size_b_mm' | 'thickness_mm', string]>>> = {
  square_pipe: [['size_a_mm', 'Side (mm)'], ['thickness_mm', 'Wall (mm)']],
  rect_pipe: [['size_a_mm', 'Width (mm)'], ['size_b_mm', 'Height (mm)'], ['thickness_mm', 'Wall (mm)']],
  round_pipe: [['size_a_mm', 'Outside diameter (mm)'], ['thickness_mm', 'Wall (mm)']],
  round_bar: [['size_a_mm', 'Diameter (mm)']],
  square_bar: [['size_a_mm', 'Side (mm)']],
  flat: [['size_a_mm', 'Width (mm)'], ['thickness_mm', 'Thickness (mm)']],
  angle: [['size_a_mm', 'Side 1 (mm)'], ['size_b_mm', 'Side 2 (mm)'], ['thickness_mm', 'Thickness (mm)']],
  sheet: [['thickness_mm', 'Thickness (mm)']],
  mesh: [],
};

const NAMES: Partial<Record<MaterialForm, string>> = {
  square_pipe: 'square pipe', rect_pipe: 'rectangular pipe', round_pipe: 'round pipe', round_bar: 'round bar', square_bar: 'square bar', flat: 'flat', angle: 'angle', sheet: 'sheet', mesh: 'wire mesh',
};

const isSheet = (form: MaterialForm) => form === 'sheet' || form === 'mesh';
const show = (n: number | undefined) => (n ? String(n) : '');

export function MaterialDialog({
  material, setup, owner, initialName = '', onClose, onSaved,
}: {
  material: Material | null;
  setup: Pick<MaterialsResponse, 'forms' | 'units'>;
  owner: boolean;
  initialName?: string;
  onClose: () => void;
  onSaved: (m: Material) => void;
}) {
  const { showSuccess, showError } = useToast();
  const [form, setForm] = useState<MaterialForm>(material?.form || 'square_pipe');
  const [grade, setGrade] = useState(material ? material.grade : 'MS');
  const [name, setName] = useState(material?.name || initialName);
  const [unit, setUnit] = useState(material?.unit_code || 'nos');
  const [v, setV] = useState({
    size_a_mm: show(material?.size_a_mm), size_b_mm: show(material?.size_b_mm), thickness_mm: show(material?.thickness_mm),
    density_kg_m3: show(material?.density_kg_m3 ?? 7850), chart_weight: show(material?.chart_weight),
    stock_length_mm: show(material ? material.stock_length_mm : 6000), stock_width_mm: show(material?.stock_width_mm),
    coat_microns: show(material?.coat_microns), wastage_percent: show(material?.wastage_percent), standard_cost_inr: material ? String(Number(material.standard_cost_inr || 0) || '') : '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const locked = Boolean(material?.size_locked);
  const sizes = SIZES[form];
  const steel = Boolean(sizes);
  const set = (key: keyof typeof v, value: string) => { setV((x) => ({ ...x, [key]: value })); setError(''); };

  const dims = form === 'square_pipe' || form === 'square_bar'
    ? [v.size_a_mm, v.size_a_mm, form === 'square_pipe' ? v.thickness_mm : '']
    : (sizes || []).map(([key]) => v[key]);
  const suggested = steel ? [grade, NAMES[form], dims.some(Boolean) && `${dims.filter(Boolean).join('×')} mm`].filter(Boolean).join(' ') : '';

  function changeForm(next: MaterialForm) {
    setForm(next);
    setError('');
    if (material) return;
    if (next === 'powder') setV((x) => ({ ...x, density_kg_m3: '1500', coat_microns: '70', wastage_percent: '40' }));
    else setV((x) => ({
      ...x, density_kg_m3: String(GRADES.find((g) => g.label === grade)?.density || 7850), wastage_percent: '',
      stock_length_mm: isSheet(next) ? '2500' : '6000', stock_width_mm: isSheet(next) ? '1250' : '',
    }));
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    const uses = (key: string) => sizes?.some(([k]) => k === key);
    const body: Record<string, unknown> = { name: name.trim() || suggested, wastage_percent: v.wastage_percent || 0 };
    if (!locked) {
      Object.assign(body, {
        form, grade: steel ? grade : '', size_a_mm: uses('size_a_mm') ? v.size_a_mm : 0, size_b_mm: uses('size_b_mm') ? v.size_b_mm : 0,
        thickness_mm: uses('thickness_mm') ? v.thickness_mm : 0, density_kg_m3: v.density_kg_m3 || 0, chart_weight: steel ? v.chart_weight || 0 : 0,
        coat_microns: form === 'powder' ? v.coat_microns || 0 : 0,
      });
      if (form === 'count') body.unit_code = unit;
    }
    if (steel) Object.assign(body, { stock_length_mm: v.stock_length_mm || 0, stock_width_mm: isSheet(form) ? v.stock_width_mm || 0 : 0 });
    if (owner) body.standard_cost_inr = v.standard_cost_inr || 0;
    setSaving(true);
    try {
      const saved = material ? await api.patch<Material>(`/design/materials/${material.id}/`, body) : await api.post<Material>('/design/materials/', body);
      showSuccess(`${saved.name} saved.`);
      onSaved(saved);
    } catch (err) {
      setError(errorText(err, 'Could not save this material.'));
      showError('The material was not saved.');
      setSaving(false);
    }
  }

  const num = (key: keyof typeof v, label: string, extra: { hint?: string; disabled?: boolean; required?: boolean } = {}) => (
    <div className="field" key={key}>
      <label htmlFor={`m-${key}`}>{label}{extra.required ? ' *' : ''}</label>
      <input id={`m-${key}`} className="input num" type="number" min="0" step="any" value={v[key]} disabled={extra.disabled} required={extra.required} onChange={(e) => set(key, e.target.value)} />
      {extra.hint && <div className="dz-hint">{extra.hint}</div>}
    </div>
  );

  return (
    <Modal open onClose={() => !saving && onClose()} title={material ? `Edit ${material.name}` : 'New material'}>
      <form onSubmit={save} className="dz-form">
        {locked && <p className="dz-note">This material is on a BOM that was already sent for approval, so its size is locked. Add a new material for a different size.</p>}
        <div className="dz-form-grid">
          <div className="field">
            <label>Type *</label>
            <SelectDropdown value={form} onChange={(x) => changeForm(x as MaterialForm)} ariaLabel="Type of material" highlightWhenSet={false} searchable={false} disabled={locked} options={setup.forms} />
          </div>
          {steel && (
            <div className="field">
              <label>Grade</label>
              <SelectDropdown
                value={grade} ariaLabel="Grade" highlightWhenSet={false} disabled={locked}
                onChange={(g) => { setGrade(g); set('density_kg_m3', String(GRADES.find((x) => x.label === g)?.density || 7850)); }}
                options={[...GRADES.map((g) => ({ value: g.label, label: g.label })), ...(grade && !GRADES.some((g) => g.label === grade) ? [{ value: grade, label: grade }] : [])]}
              />
            </div>
          )}
          {form === 'count' && (
            <div className="field">
              <label>Counted in</label>
              <SelectDropdown value={unit} onChange={setUnit} ariaLabel="Unit" highlightWhenSet={false} disabled={locked} options={setup.units.map((u) => ({ value: u.code, label: `${u.name} (${u.code})` }))} />
            </div>
          )}
          {sizes?.map(([key, label]) => num(key, label, { disabled: locked, required: true }))}
          {form === 'powder' && [num('coat_microns', 'Coating thickness (microns)', { disabled: locked, required: true }), num('density_kg_m3', 'Powder density (kg/m³)', { disabled: locked, required: true, hint: 'On the powder data sheet. 1500 = specific gravity 1.5' })]}
          {steel && num('stock_length_mm', isSheet(form) ? 'Full sheet length (mm)' : 'Full length you buy (mm)')}
          {isSheet(form) && num('stock_width_mm', 'Full sheet width (mm)')}
          {steel && num('chart_weight', isSheet(form) ? 'Weight, kg per m²' : 'Weight, kg per metre', { disabled: locked, required: form === 'mesh', hint: form === 'mesh' ? 'From the supplier' : 'Only if your supplier’s chart differs. Empty = calculated' })}
          {num('wastage_percent', form === 'powder' ? 'Powder lost in spraying (%)' : 'Usual wastage (%)')}
          {owner && num('standard_cost_inr', `Price per ${form === 'count' ? unit : 'kg'} (₹)`, { hint: 'Only you see this' })}
        </div>
        <div className="field">
          <label htmlFor="m-name">Name{steel ? '' : ' *'}</label>
          <input id="m-name" className="input" value={name} maxLength={200} required={!steel} placeholder={suggested || 'e.g. Castor wheel 5 inch PU, swivel'} onChange={(e) => { setName(e.target.value); setError(''); }} />
          {steel && !name && <div className="dz-hint">Leave empty to use “{suggested}”.</div>}
        </div>
        {error && <div className="field-error" role="alert">{error}</div>}
        <div className="dz-form-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save material'}</button>
        </div>
      </form>
    </Modal>
  );
}
