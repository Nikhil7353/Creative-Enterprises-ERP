/** Tells a salesperson, while they type, that the company or customer is already in the system and whose it is. */
import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Info } from 'lucide-react';
import { ApiError, api } from '../../api/client';
import type { CompanyItem } from '../../types/erp';
import { formatDate } from './leadUi';

export type CompanyMatch = Pick<CompanyItem, 'id' | 'code' | 'name' | 'company_type' | 'city' | 'contact_person' | 'phone' | 'email' | 'is_active'> & {
  strong: boolean;
  reasons: string[];
  created_by_name: string;
  created_by_me: boolean;
  created_at: string | null;
};

const day = (value: string | null) => (value ? formatDate(value.slice(0, 10)) : '');
const addedBy = (m: { created_by_name: string; created_by_me: boolean; created_at: string | null }) => {
  const who = m.created_by_me ? 'you' : m.created_by_name;
  return [who && `Added by ${who}`, day(m.created_at)].filter(Boolean).join(' on ');
};

/** Runs `ask` shortly after the last change to `key`; an empty key means there is nothing to ask. */
function useDelayed(key: string, ask: () => Promise<void>, clear: () => void) {
  useEffect(() => {
    if (!key) { clear(); return undefined; }
    const timer = setTimeout(() => { void ask(); }, 450);
    return () => clearTimeout(timer);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
}

/* ---------- adding a company ---------- */

interface CompanyFields { name: string; phone: string; email: string; city: string; company_type: string; gstin?: string }

export function useCompanyCheck(fields: CompanyFields, active: boolean) {
  const [matches, setMatches] = useState<CompanyMatch[]>([]);
  const [canOverride, setCanOverride] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const worth = active && (fields.name.trim().length >= 3 || fields.phone.replace(/\D/g, '').length >= 10 || (fields.gstin || '').length === 15);
  const key = worth ? JSON.stringify(fields) : '';
  const clear = useCallback(() => { setMatches([]); setConfirmed(false); }, []);

  useDelayed(key, async () => {
    try {
      const res = await api.post<{ matches: CompanyMatch[]; can_override: boolean }>('/masters/customers/check/', fields);
      setMatches(res.matches);
      setCanOverride(res.can_override);
      setConfirmed(false);
    } catch { /* the server checks again on save */ }
  }, clear);

  const strong = matches.some((m) => m.strong);
  return {
    matches, strong, confirmed, setConfirmed,
    mayConfirm: !strong || canOverride,
    blocked: matches.length > 0 && !confirmed,
    /** The save itself found a match (typed faster than the check): show it. True when that was the reason. */
    take(err: unknown) {
      const data = err instanceof ApiError && err.status === 409 ? (err.data as { duplicates?: CompanyMatch[]; can_confirm?: boolean }) : null;
      if (!data?.duplicates) return false;
      setMatches(data.duplicates);
      setCanOverride(Boolean(data.can_confirm));
      setConfirmed(false);
      return true;
    },
  };
}

export function CompanyMatches({ check, onUse, useLabel = 'Use this company' }: {
  check: ReturnType<typeof useCompanyCheck>;
  onUse: (match: CompanyMatch) => void;
  useLabel?: string;
}) {
  if (!check.matches.length) return null;
  return (
    <div className={`dup-box${check.strong ? ' strong' : ''}`} role="alert">
      <div className="dup-title"><AlertTriangle size={16} aria-hidden="true" />{check.strong ? 'This company is already in the system' : 'This may already be in the system'}</div>
      <MatchList matches={check.matches} onUse={onUse} useLabel={useLabel} />
      {check.mayConfirm ? (
        <label className="dup-confirm"><input type="checkbox" checked={check.confirmed} onChange={(e) => check.setConfirmed(e.target.checked)} /> It is a different company. Add it anyway.</label>
      ) : <p>Use the company above. If a separate entry is really needed, ask the Owner to add it.</p>}
    </div>
  );
}

function MatchList({ matches, onUse, useLabel }: { matches: CompanyMatch[]; onUse: (match: CompanyMatch) => void; useLabel: string }) {
  return (
    <ul>
      {matches.map((m) => (
        <li key={m.id}>
          <span>
            <strong>{m.name}</strong>
            <span>{[m.code, m.city, m.reasons.join(', ')].filter(Boolean).join(' · ')}</span>
            {addedBy(m) && <span className="dup-by">{addedBy(m)}</span>}
          </span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onUse(m)}>{useLabel}</button>
        </li>
      ))}
    </ul>
  );
}

/* ---------- making a lead ---------- */

interface Overlap {
  people: { user_id: number; name: string; open: number; won: number; since: string }[];
  companies: CompanyMatch[];
  company: { name: string; code: string; created_by_name: string; created_by_me: boolean; created_at: string | null } | null;
}
interface LeadFields { company: string; company_name: string; contact_phone: string; company_type: string; assigned_to: string }

const NOTHING: Overlap = { people: [], companies: [], company: null };

export function useLeadOverlap(fields: LeadFields, active: boolean) {
  const [found, setFound] = useState<Overlap>(NOTHING);
  const [confirmed, setConfirmed] = useState(false);
  const worth = active && (fields.company || fields.company_name.trim().length >= 3 || fields.contact_phone.replace(/\D/g, '').length >= 10);
  const clear = useCallback(() => { setFound(NOTHING); setConfirmed(false); }, []);

  useDelayed(worth ? JSON.stringify(fields) : '', async () => {
    try {
      setFound(await api.post<Overlap>('/sales/crm/leads/overlap/', fields));
      setConfirmed(false);
    } catch { /* the server checks again on save */ }
  }, clear);

  return {
    found, confirmed, setConfirmed,
    blocked: (found.people.length > 0 || found.companies.some((c) => c.strong)) && !confirmed,
    take(err: unknown) {
      const data = err instanceof ApiError && err.status === 409 ? (err.data as { overlap?: Overlap }) : null;
      if (!data?.overlap) return false;
      setFound(data.overlap);
      setConfirmed(false);
      return true;
    },
  };
}

const countText = (p: { open: number; won: number }) => [[p.open, 'open'], [p.won, 'won']]
  .filter(([n]) => n).map(([n, word]) => `${n} ${word} lead${n === 1 ? '' : 's'}`).join(' and ');

export function LeadOverlapNotice({ check, onUse }: { check: ReturnType<typeof useLeadOverlap>; onUse: (match: CompanyMatch) => void }) {
  const { people, companies, company } = check.found;
  const mustAnswer = people.length > 0 || companies.some((c) => c.strong);
  if (!mustAnswer && !companies.length) {
    // Nothing to decide: only say whose company it is, when it is somebody else's.
    return company && !company.created_by_me && company.created_by_name
      ? <p className="dup-info"><Info size={14} aria-hidden="true" /> {addedBy(company)}. No other salesperson has a lead with them.</p>
      : null;
  }
  return (
    <div className={`dup-box${mustAnswer ? ' strong' : ''}`} role="alert">
      <div className="dup-title"><AlertTriangle size={16} aria-hidden="true" />
        {people.length ? 'Another salesperson is already working with this customer' : mustAnswer ? 'This company is already in the system' : 'This may already be in the system'}
      </div>
      {people.length > 0 && (
        <ul>
          {people.map((p) => <li key={p.user_id}><span><strong>{p.name}</strong><span>{countText(p)} · since {day(p.since)}</span></span></li>)}
        </ul>
      )}
      {company && addedBy(company) && <p>{company.name} ({company.code}): {addedBy(company).replace('Added', 'added')}.</p>}
      {companies.length > 0 && <MatchList matches={companies} onUse={onUse} useLabel="Use this company" />}
      {mustAnswer && (
        <label className="dup-confirm">
          <input type="checkbox" checked={check.confirmed} onChange={(e) => check.setConfirmed(e.target.checked)} />
          {people.length ? ` Make a separate lead anyway. ${people.map((p) => p.name.split(' ')[0]).join(', ')} and the Owner will be told.` : ' It is a different customer. Make the lead anyway.'}
        </label>
      )}
    </div>
  );
}
