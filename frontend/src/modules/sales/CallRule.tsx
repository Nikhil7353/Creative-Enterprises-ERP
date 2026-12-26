/** The 3-call rule: after 3 completed calls with no stage change, the salesperson is asked to move the lead to Lost. */
import { useState } from 'react';
import { Info, PhoneCall } from 'lucide-react';
import { api } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { Modal } from '../../components/ui';

export const CALL_LIMIT = 3;
export const AUTO_LOST_REASON = 'No response after 3 call follow-ups';

export interface SuggestLost {
  lead_id: number;
  lead_code: string;
  lead_title: string;
  stage: string;
  calls: number;
}

export function CallRuleNote({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`call-rule-note ${compact ? 'compact' : ''}`} role="note">
      <Info size={13} aria-hidden="true" />
      <span>Note: after {CALL_LIMIT} completed call follow-ups with no stage change, you'll be asked to move this lead to Lost.</span>
    </div>
  );
}

export function CallAttempts({ count, limit = CALL_LIMIT }: { count: number; limit?: number }) {
  const reached = count >= limit;
  return (
    <div className={`call-attempts ${reached ? 'reached' : count === limit - 1 ? 'warn' : ''}`}>
      <PhoneCall size={12} aria-hidden="true" />
      <span>Calls since last stage change: <strong>{count} of {limit}</strong></span>
      <span className="call-pips" aria-hidden="true">
        {Array.from({ length: limit }, (_, i) => <i key={i} className={i < count ? 'on' : ''} />)}
      </span>
    </div>
  );
}

/** Shown after the 3rd call: move to Lost, or keep the lead open (the count starts again). */
export function SuggestLostDialog({ suggestion, onClose, onDone }: {
  suggestion: SuggestLost | null;
  onClose: () => void;
  onDone: (result: 'lost' | 'kept') => void;
}) {
  const { showSuccess, showError } = useToast();
  const [reason, setReason] = useState(AUTO_LOST_REASON);
  const [busy, setBusy] = useState<'' | 'lost' | 'kept'>('');

  async function act(kind: 'lost' | 'kept') {
    if (!suggestion) return;
    if (kind === 'lost' && reason.trim().length < 5) {
      showError('Give a short reason for marking the lead Lost.');
      return;
    }
    setBusy(kind);
    try {
      if (kind === 'lost') {
        await api.post(`/sales/crm/leads/${suggestion.lead_id}/change_stage/`, { stage: 'Lost', lost_reason: reason.trim() });
        showSuccess(`${suggestion.lead_code} moved to Lost.`);
      } else {
        await api.post(`/sales/crm/leads/${suggestion.lead_id}/keep_open/`, { note: reason === AUTO_LOST_REASON ? '' : reason.trim() });
        showSuccess(`${suggestion.lead_code} kept open. The call count starts again.`);
      }
      setReason(AUTO_LOST_REASON);
      onDone(kind);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Could not update the lead.');
    } finally {
      setBusy('');
    }
  }

  return (
    <Modal open={Boolean(suggestion)} onClose={() => !busy && onClose()} title="Move this lead to Lost?">
      {suggestion && (
        <div style={{ display: 'grid', gap: 14 }}>
          <p style={{ margin: 0, fontSize: 13.5, color: '#334155', lineHeight: 1.6 }}>
            <strong>{suggestion.lead_code} · {suggestion.lead_title}</strong> has had <strong>{suggestion.calls} completed calls</strong> and
            is still in <strong>{suggestion.stage}</strong>.
          </p>
          <div className="field">
            <label htmlFor="suggest-lost-reason">Reason</label>
            <textarea id="suggest-lost-reason" className="textarea" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
            <span className="muted" style={{ fontSize: 11 }}>Used as the lost reason, or saved as a note if you keep it open.</span>
          </div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => act('kept')} disabled={Boolean(busy)}>
              {busy === 'kept' ? 'Saving…' : 'Keep open'}
            </button>
            <button type="button" className="btn btn-danger" onClick={() => act('lost')} disabled={Boolean(busy)}>
              {busy === 'lost' ? 'Moving…' : 'Move to Lost'}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
