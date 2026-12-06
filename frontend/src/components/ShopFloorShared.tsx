import React, { useEffect, useState } from 'react';
import { Modal } from './UI';
import type { WorkOrderData } from '../types/erp';

export function summarizeFloorAlerts(balances: WorkOrderData['floor_balances']) {
  let toIssueCount = 0;
  let shortageCount = 0;
  for (const row of balances) {
    if (Number(row.floor_issue_requirement) > 0) toIssueCount += 1;
    if (Number(row.purchase_shortage) > 0) shortageCount += 1;
  }
  return { toIssueCount, shortageCount };
}

export function HoldReasonModal({
  open,
  title,
  subjectLabel,
  busy = false,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  subjectLabel: string;
  busy?: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void> | void;
}) {
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (open) setReason('');
  }, [open, subjectLabel]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = reason.trim();
    if (!trimmed) return;
    await onConfirm(trimmed);
  }

  return (
    <Modal open={open} onClose={onClose} title={title}>
      <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ fontSize: 13, color: '#475569' }}>
          Target: <strong style={{ color: '#0f172a' }}>{subjectLabel}</strong>
        </div>
        <div className="field">
          <label htmlFor="hold-reason-input">Hold Reason</label>
          <textarea
            id="hold-reason-input"
            className="textarea"
            rows={3}
            style={{ minHeight: 84, fontSize: 14 }}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Describe why production is paused (e.g. awaiting raw material, tooling check)..."
            required
          />
        </div>
        <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-warning" disabled={busy || !reason.trim()}>
            {busy ? 'Saving...' : 'Place On Hold'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
