import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { api } from '../../api/client';
import { formatINR, SelectDropdown } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import type { LeadItem, SalesContactItem } from '../../types/erp';
import { formatDate } from './leadUi';

const STAGES: LeadItem['stage'][] = ['New', 'Contacted', 'Qualified', 'Proposal Sent', 'Negotiation', 'Won', 'Lost'];

/** The lead a follow-up belongs to: key facts, stage change and notes. Empty fields are left out. */
export function FollowupLeadDetails({ lead, contact, onUpdate, onOpenLead, showOwner = true }: {
  lead: LeadItem;
  contact?: SalesContactItem;
  onUpdate: (lead: LeadItem) => void;
  onOpenLead?: () => void;
  showOwner?: boolean;
}) {
  const { showSuccess, showError } = useToast();
  const [stage, setStage] = useState(lead.stage);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const contactName = contact?.full_name || lead.contact_display_name || lead.contact_name || '';
  const value = Number(lead.estimated_value_inr || 0);
  const products = lead.product_lines?.length
    ? lead.product_lines.map((p) => ({ key: p.id, name: p.custom_name || p.product_name, qty: p.quantity }))
    : lead.product_name ? [{ key: 0, name: lead.product_name, qty: lead.quantity }] : [];

  async function save(kind: 'stage' | 'note') {
    setSaving(true);
    try {
      const path = `/sales/crm/leads/${lead.id}/`;
      const updated = kind === 'stage'
        ? await api.post<LeadItem>(path + 'change_stage/', { stage, lost_reason: stage === 'Lost' ? reason.trim() : '' })
        : await api.post<LeadItem>(path + 'add_note/', { note: note.trim() });
      onUpdate(updated);
      if (kind === 'note') setNote('');
      showSuccess(kind === 'stage' ? `Lead moved to ${updated.stage}.` : 'Note saved on the lead.');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to save the lead.');
    } finally {
      setSaving(false);
    }
  }

  const facts = ([
    ['Company', lead.company_display_name],
    ['Contact', contactName],
    ['Value', value > 0 ? formatINR(lead.estimated_value_inr) : ''],
    ['Source', lead.source],
    ['Pipeline', lead.pipeline],
    ['Expected close', formatDate(lead.expected_close_date)],
    ['Closed on', formatDate(lead.actual_close_date)],
    ...(showOwner ? [['Owner', lead.assigned_to_name || 'Unassigned']] : []),
  ] as Array<[string, string]>).filter(([, v]) => v);

  return (
    <>
      <div className="lead-notes-card fu-lead-card">
        <div className="fu-section-head">
          <span className="lead-section-label">Lead</span>
          {onOpenLead && (
            <button type="button" className="lead-link-btn" onClick={onOpenLead}>
              Open lead <ChevronRight size={13} aria-hidden="true" />
            </button>
          )}
        </div>
        <div className="fu-lead-title">
          <span>{lead.title}</span>
          <small>{lead.lead_code}</small>
        </div>

        <div className="fu-stage-row">
          <div className="lead-detail-label">Stage</div>
          <div className="fu-stage-edit">
            <SelectDropdown
              ariaLabel="Lead stage"
              value={stage}
              searchable={false}
              highlightWhenSet={false}
              disabled={saving}
              minWidth={170}
              onChange={(v) => setStage(v as LeadItem['stage'])}
              options={STAGES.map((s) => ({ value: s, label: s }))}
            />
            {stage === lead.stage
              ? null
              : (
                <>
                  <button type="button" className="btn btn-primary btn-sm"
                    disabled={saving || (stage === 'Lost' && !reason.trim() && !lead.lost_reason)}
                    onClick={() => save('stage')}>
                    Save stage
                  </button>
                  <button type="button" className="lead-link-btn" disabled={saving} onClick={() => { setStage(lead.stage); setReason(''); }}>
                    Cancel
                  </button>
                </>
              )}
          </div>
          {stage !== lead.stage && stage === 'Lost' && (
            <input className="input" aria-label="Lost reason" placeholder="Why was it lost? e.g. Price too high"
              value={reason} onChange={(e) => setReason(e.target.value)} />
          )}
        </div>

        {facts.length > 0 && (
          <div className="lead-details-card fu-lead-facts">
            {facts.map(([label, v]) => (
              <div key={label}>
                <div className="lead-detail-label">{label}</div>
                <div className="lead-detail-value">{v}</div>
              </div>
            ))}
          </div>
        )}

        {products.length > 0 && (
          <div className="fu-lead-products">
            <div className="lead-detail-label">Interested in</div>
            <div className="fu-chip-row">
              {products.map((p) => (
                <span key={p.key} className="contact-tag">{p.name}{p.qty ? ` × ${Number(p.qty)}` : ''}</span>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="lead-notes-card">
        <div className="lead-section-label">Lead notes</div>
        {lead.notes
          ? <div className="lead-notes-text">{lead.notes}</div>
          : <div className="lead-empty" style={{ marginTop: 4 }}>No notes yet.</div>}
        <textarea className="textarea fu-note-input" aria-label="New lead note" placeholder="Add a note to the lead…" value={note}
          onChange={(e) => setNote(e.target.value)} />
        {note.trim() && (
          <div className="fu-note-actions">
            <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={() => save('note')}>
              {saving ? 'Saving…' : 'Save note'}
            </button>
          </div>
        )}
      </div>
    </>
  );
}
