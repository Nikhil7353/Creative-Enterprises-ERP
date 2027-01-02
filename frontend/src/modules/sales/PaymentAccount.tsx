/** Which UPI app the customer used, and whose account the money reached. Shared by every payment form. */
import { useEffect, useState } from 'react';
import { api } from '../../api/client';
import { SelectDropdown } from '../../components/ui';

export const UPI_APPS = ['PhonePe', 'Google Pay', 'Paytm', 'BHIM', 'Other'];

export function UpiAppField({ id, value, onChange }: { id: string; value: string; onChange: (app: string) => void }) {
  return (
    <div className="field">
      <label htmlFor={id}>UPI app <span className="muted">(optional)</span></label>
      <select id={id} className="select" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Not known</option>
        {UPI_APPS.map((app) => <option key={app} value={app}>{app}</option>)}
      </select>
    </div>
  );
}

/** Pick a name used before, or type a new one. Names only: account numbers are refused by the server. */
export function PaidToField({ id, value, onChange, cash, required, error }: {
  id: string; value: string; onChange: (name: string) => void; cash: boolean; required: boolean; error?: string;
}) {
  const [names, setNames] = useState<string[] | null>(null);
  const [typing, setTyping] = useState(false);
  const label = cash ? 'Cash received by' : 'Paid to (account name)';

  useEffect(() => {
    api.get<{ names: string[] }>('/sales/crm/payments/accounts/').then((res) => setNames(res.names)).catch(() => setNames([]));
  }, []);

  const options = [...new Set([...(names || []), ...(value && !typing ? [value] : [])])];
  const typeIt = typing || (names !== null && options.length === 0);
  return (
    <div className="field">
      <label htmlFor={id}>{label}{required ? ' *' : ''}</label>
      {typeIt ? (
        <>
          <input id={id} className="input" value={value} maxLength={80} autoFocus={typing} aria-invalid={Boolean(error)}
            placeholder={cash ? 'e.g. Vishal Rathod' : 'e.g. Creative Enterprises'} onChange={(e) => onChange(e.target.value)} />
          {typing && names && names.length > 0 && (
            <button type="button" className="lead-link-btn" onClick={() => { setTyping(false); onChange(''); }}>Pick from the list</button>
          )}
        </>
      ) : (
        <SelectDropdown ariaLabel={label} value={value} placeholder={names ? 'Pick the name…' : 'Loading…'} disabled={!names} searchable
          options={options.map((name) => ({ value: name, label: name }))} onChange={onChange}
          footerAction={{ label: 'Add new name', onClick: (text) => { onChange((text || '').trim()); setTyping(true); } }} />
      )}
      {error ? <div className="field-error">{error}</div>
        : typeIt && <small className="lead-contact-hint">Only the name. Do not write the account number.</small>}
    </div>
  );
}
