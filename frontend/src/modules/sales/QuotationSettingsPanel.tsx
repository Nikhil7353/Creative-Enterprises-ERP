import { useEffect, useState } from 'react';
import { api } from '../../api/client';
import { ErrorBanner, LoadingState } from '../../components/ui';
import { useToast } from '../../context/ToastContext';

export interface QuotationLetterhead {
  company_name: string;
  address: string;
  phone: string;
  gstin: string;
  bank_name: string;
  bank_account_no: string;
  bank_branch_ifsc: string;
  gst_text: string;
  terms: string;
}

const FIELDS: Array<{ key: keyof QuotationLetterhead; label: string; rows?: number; max?: number; hint?: string }> = [
  { key: 'company_name', label: 'Company name', max: 120 },
  { key: 'phone', label: 'Telephone', max: 40 },
  { key: 'address', label: 'Address', rows: 2 },
  { key: 'gstin', label: 'GSTIN', max: 20 },
  { key: 'bank_name', label: 'Bank name', max: 120 },
  { key: 'bank_account_no', label: 'Bank account number', max: 40 },
  { key: 'bank_branch_ifsc', label: 'Branch & IFS code', max: 120 },
  { key: 'gst_text', label: 'Printed in the SGST and CGST boxes', max: 40 },
  { key: 'terms', label: 'Standard terms and conditions', rows: 16, hint: 'Leave a blank line between clauses. The first line of each clause is its heading.' },
];

export function QuotationSettingsPanel({ canEdit }: { canEdit: boolean }) {
  const { showSuccess, showError } = useToast();
  const [form, setForm] = useState<QuotationLetterhead | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  function load() {
    setError('');
    api.get<QuotationLetterhead>('/sales/quotation-settings/').then(setForm)
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load quotation settings.'));
  }
  useEffect(load, []);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!form) return;
    setSaving(true);
    try {
      const body = Object.fromEntries(FIELDS.map(({ key }) => [key, form[key]]));
      setForm(await api.patch<QuotationLetterhead>('/sales/quotation-settings/', body));
      showSuccess('Quotation settings saved. Every quotation printed from now on uses them.');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to save quotation settings.');
    } finally {
      setSaving(false);
    }
  }

  if (error) return <ErrorBanner message={error} onRetry={load} />;
  if (!form) return <LoadingState label="Loading quotation settings…" />;
  return (
    <form className="card quotation-form" onSubmit={save}>
      <p className="muted" style={{ margin: 0 }}>
        {canEdit ? 'These details print on every quotation.' : 'These details print on every quotation. Only the Owner can change them.'}
      </p>
      {!form.bank_account_no && (
        <p className="quote-sent-back" role="note" style={{ margin: 0 }}>
          The bank account number is empty, so quotations print without it.{canEdit ? ' Add it below.' : ' Ask the Owner to add it.'}
        </p>
      )}
      <div className="quotation-form-grid" style={{ alignItems: 'start' }}>
        {FIELDS.map(({ key, label, rows, max, hint }) => (
          <label className="field" key={key} style={key === 'terms' ? { gridColumn: '1 / -1' } : undefined}>
            <span>{label}</span>
            {rows
              ? <textarea className="textarea" rows={rows} readOnly={!canEdit} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
              : <input className="input" maxLength={max} readOnly={!canEdit} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />}
            {hint && <small className="muted">{hint}</small>}
          </label>
        ))}
      </div>
      {canEdit && <div className="quotation-submit"><button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save settings'}</button></div>}
    </form>
  );
}
