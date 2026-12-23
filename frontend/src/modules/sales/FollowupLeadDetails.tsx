import { useState } from 'react';
import { api } from '../../api/client';
import { formatINR } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import type { LeadItem, SalesContactItem } from '../../types/erp';

export function FollowupLeadDetails({ lead, contact, onUpdate }: {
  lead: LeadItem;
  contact?: SalesContactItem;
  onUpdate: (lead: LeadItem) => void;
}) {
  const { showSuccess, showError } = useToast();
  const [stage, setStage] = useState(lead.stage);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const email = contact?.email || lead.contact_email;
  const phone = contact?.phone || lead.contact_phone;

  async function save(kind: 'stage' | 'note') {
    setSaving(true);
    try {
      const path = `/sales/crm/leads/${lead.id}/`;
      const updated = kind === 'stage'
        ? await api.post<LeadItem>(path + 'change_stage/', { stage, lost_reason: stage === 'Lost' ? reason.trim() : '' })
        : await api.post<LeadItem>(path + 'add_note/', { note: note.trim() });
      onUpdate(updated);
      if (kind === 'note') setNote('');
      showSuccess(kind === 'stage' ? 'Lead stage updated.' : 'Lead note saved.');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to save the lead.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <dl className="followup-detail-fields">
        <dt>Pipeline</dt><dd>{lead.pipeline || '—'}</dd>
        <dt>Stage</dt><dd>
          <select className="select" aria-label="Lead stage" value={stage} disabled={saving}
            onChange={(e) => setStage(e.target.value as LeadItem['stage'])}>
            {['New', 'Contacted', 'Qualified', 'Proposal Sent', 'Negotiation', 'Won', 'Lost'].map((s) => <option key={s}>{s}</option>)}
          </select>
          {stage !== lead.stage && <>
            {stage === 'Lost' && <input className="input" aria-label="Lost reason" placeholder="Reason for loss"
              value={reason} onChange={(e) => setReason(e.target.value)} />}
            <button className="btn btn-secondary btn-sm" disabled={saving || (stage === 'Lost' && !reason.trim() && !lead.lost_reason)}
              onClick={() => save('stage')}>Save stage</button>
          </>}
        </dd>
        <dt>Assigned to</dt><dd>{lead.assigned_to_name || 'Unassigned'}</dd>
        <dt>Amount</dt><dd>{formatINR(lead.estimated_value_inr)}</dd>
        <dt>Source</dt><dd>{lead.source || '—'}</dd>
        <dt>Expected close</dt><dd>{lead.expected_close_date || '—'}</dd>
        {lead.actual_close_date && <><dt>Closed on</dt><dd>{lead.actual_close_date}</dd></>}
      </dl>
      <h3>Contact details</h3>
      <dl className="followup-detail-fields">
        <dt>Name</dt><dd>{contact?.full_name || lead.contact_display_name || lead.contact_name || '—'}</dd>
        <dt>Company</dt><dd>{lead.company_display_name || '—'}</dd>
        <dt>Email</dt><dd>{email ? <a href={`mailto:${email}`}>{email}</a> : '—'}</dd>
        <dt>Phone</dt><dd>{phone ? <a href={`tel:${phone}`}>{phone}</a> : '—'}</dd>
        {contact && <>
          <dt>Created</dt><dd>{new Date(contact.created_at).toLocaleString('en-IN')}</dd>
          <dt>Updated</dt><dd>{new Date(contact.updated_at).toLocaleString('en-IN')}</dd>
        </>}
      </dl>
      <h3>Notes</h3>
      {lead.notes && <p style={{ whiteSpace: 'pre-wrap' }}>{lead.notes}</p>}
      <textarea className="textarea" aria-label="New lead note" placeholder="Add a note…" value={note}
        onChange={(e) => setNote(e.target.value)} />
      <button className="btn btn-primary btn-sm" disabled={saving || !note.trim()} onClick={() => save('note')}>Save note</button>
    </>
  );
}
