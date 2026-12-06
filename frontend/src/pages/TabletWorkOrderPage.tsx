import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Info, PauseCircle, Play, PlayCircle, Wrench } from 'lucide-react';
import { api, newIdempotencyKey } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { HoldReasonModal, summarizeFloorAlerts } from '../components/ShopFloorShared';
import { EmptyState, ErrorBanner, LoadingState, PageHeader, StatusBadge, formatQty } from '../components/UI';
import type { WorkOrderData } from '../types/erp';

export function TabletWorkOrderPage() {
  const { woId } = useParams();
  const navigate = useNavigate();
  const { hasRole } = useAuth();
  const { showSuccess, showError } = useToast();

  const [allWos, setAllWos] = useState<WorkOrderData[]>([]);
  const [wo, setWo] = useState<WorkOrderData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Always-visible Record Usage form state
  const [usageItem, setUsageItem] = useState('');
  const [usageType, setUsageType] = useState<'CONSUMPTION' | 'SCRAP'>('CONSUMPTION');
  const [usageQty, setUsageQty] = useState('');
  const [usageReason, setUsageReason] = useState('');
  const [savingUsage, setSavingUsage] = useState(false);

  const [laborInputs, setLaborInputs] = useState<Record<number, { qty: string; hrs: string }>>({});
  const [busyOpId, setBusyOpId] = useState<number | null>(null);
  const [busyRelease, setBusyRelease] = useState(false);
  const [holdOpTarget, setHoldOpTarget] = useState<{ id: number; label: string } | null>(null);

  useEffect(() => {
    setUsageQty('');
    setUsageReason('');
    setHoldOpTarget(null);
  }, [woId]);

  const loadData = useCallback(async () => {
    setError('');
    try {
      const list = await api.get<WorkOrderData[]>('/production/work-orders/');
      setAllWos(list);
      const selected = woId ? list.find((w) => String(w.id) === woId) || list[0] : list[0];
      setWo(selected || null);
      if (selected) {
        setUsageItem((prev) => {
          if (selected.floor_balances.some((b) => String(b.item_id) === prev)) return prev;
          return selected.floor_balances[0] ? String(selected.floor_balances[0].item_id) : '';
        });
        const map: Record<number, { qty: string; hrs: string }> = {};
        selected.operations.forEach((op) => {
          map[op.id] = { qty: op.completed_qty, hrs: op.labor_hours };
        });
        setLaborInputs(map);
      } else {
        setUsageItem('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load shop floor work order.');
    } finally {
      setLoading(false);
    }
  }, [woId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const selectedMat = useMemo(
    () => wo?.floor_balances.find((b) => String(b.item_id) === usageItem) || null,
    [wo, usageItem]
  );

  const canManageOps = hasRole('Production');
  const isActiveWo = Boolean(wo && wo.status !== 'Planned' && wo.status !== 'Completed' && wo.status !== 'Cancelled');
  const canEditOps = Boolean(wo && canManageOps && isActiveWo);
  const canRecordUsage = Boolean(wo && hasRole('Production', 'Stores') && isActiveWo);

  const floorSummary = useMemo(
    () => summarizeFloorAlerts(wo?.floor_balances || []),
    [wo]
  );

  async function releaseWorkOrder() {
    if (!wo) return;
    setBusyRelease(true);
    try {
      await api.post(`/production/work-orders/${wo.id}/release/`, {});
      showSuccess(`${wo.wo_number} released to shop floor.`);
      await loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to release work order');
    } finally {
      setBusyRelease(false);
    }
  }

  async function submitUsage(e: React.FormEvent) {
    e.preventDefault();
    if (!wo) return;
    if (!selectedMat) {
      showError('Select a valid material from this work order BOM.');
      return;
    }
    const qtyNum = Number(usageQty);
    const floorNum = Number(selectedMat.shop_floor_qty);
    if (!qtyNum || qtyNum <= 0) {
      showError('Enter a quantity greater than zero.');
      return;
    }
    if (qtyNum > floorNum) {
      showError(`Only ${formatQty(selectedMat.shop_floor_qty, selectedMat.unit_code)} usable on floor for ${selectedMat.item_code}.`);
      return;
    }

    setSavingUsage(true);
    try {
      await api.post(
        '/inventory/movements/',
        {
          movement_type: usageType,
          item: selectedMat.item_id,
          quantity: usageQty,
          unit: selectedMat.unit_id,
          work_order: wo.id,
          reason: usageReason.trim() || `Shop floor ${usageType.toLowerCase()} entry on ${wo.wo_number}`,
        },
        newIdempotencyKey('shopfloor-use')
      );
      showSuccess(`Recorded ${usageQty} ${selectedMat.unit_code} ${usageType.toLowerCase()} for ${selectedMat.item_code}.`);
      setUsageQty('');
      setUsageReason('');
      await loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to record usage');
    } finally {
      setSavingUsage(false);
    }
  }

  async function updateOp(opId: number, statusVal: string, holdReason = '') {
    const inp = laborInputs[opId] || { qty: '0', hrs: '0' };
    setBusyOpId(opId);
    try {
      await api.post(`/production/operations/${opId}/update_operation/`, {
        status: statusVal,
        completed_qty: inp.qty,
        labor_hours: inp.hrs,
        hold_reason: holdReason,
      });
      showSuccess(`Operation saved (${statusVal}).`);
      await loadData();
      return true;
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to update operation');
      return false;
    } finally {
      setBusyOpId(null);
    }
  }

  return (
    <div>
      <div style={{ marginBottom: 10 }}>
        <Link to="/production" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 13 }}>
          <ArrowLeft size={14} /> Back to Production Board
        </Link>
      </div>

      <PageHeader
        title={wo ? `Shop Floor Work Order — ${wo.wo_number}` : 'Shop Floor Work Order'}
        subtitle={
          wo
            ? `${wo.order_number} · ${wo.project_code} · ${wo.product_title} (${formatQty(wo.planned_qty, wo.unit_code)})`
            : 'Shop-floor operation execution and material tracking'
        }
        actions={
          <>
            {wo && <StatusBadge status={wo.status} />}
            {wo && canManageOps && wo.status === 'Planned' && (
              <button type="button" className="btn btn-primary btn-sm" disabled={busyRelease} onClick={releaseWorkOrder}>
                <Play size={14} /> {busyRelease ? 'Releasing...' : 'Release Work Order'}
              </button>
            )}
            {allWos.length > 1 && (
              <select
                className="select"
                style={{ minWidth: 250 }}
                value={wo?.id || ''}
                onChange={(e) => navigate(`/production/tablet/${e.target.value}`)}
                aria-label="Select work order"
              >
                {allWos.map((w) => (
                  <option key={w.id} value={w.id}>{w.wo_number} — {w.order_number} ({w.status})</option>
                ))}
              </select>
            )}
          </>
        }
      />

      {error && <ErrorBanner message={error} onRetry={loadData} />}

      {loading ? (
        <LoadingState label="Loading shop floor work order..." />
      ) : !wo ? (
        <EmptyState title="No active work orders" description="Release a work order from an approved Sales Order first." />
      ) : (
        <>
          {/* Context strip & status / role banners */}
          <div className="card" style={{ marginBottom: 16 }}>
            <div className="card-body" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '12px 16px' }}>
              <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 13 }}>
                <span><strong>Customer:</strong> {wo.customer_name}</span>
                <span><strong>Completed:</strong> {formatQty(wo.completed_qty, wo.unit_code)} / {formatQty(wo.planned_qty, wo.unit_code)}</span>
                <span>
                  <strong>Sales Order:</strong>{' '}
                  <Link to={`/orders/${wo.sales_order}?tab=production`}>{wo.order_number}</Link>
                </span>
                <span>
                  <strong>Project:</strong>{' '}
                  <Link to={`/projects/${wo.project}`}>{wo.project_code}</Link>
                </span>
              </div>
              {isActiveWo && (floorSummary.shortageCount > 0 || floorSummary.toIssueCount > 0) && (
                <Link to={`/orders/${wo.sales_order}?tab=materials`} className="badge badge-orange" style={{ textDecoration: 'none' }}>
                  {floorSummary.shortageCount > 0
                    ? `${floorSummary.shortageCount} Purchase Shortage${floorSummary.shortageCount > 1 ? 's' : ''}`
                    : `${floorSummary.toIssueCount} Material${floorSummary.toIssueCount > 1 ? 's' : ''} to Issue`}
                  {' · Open Materials'}
                </Link>
              )}
            </div>
          </div>

          {wo.status === 'On Hold' && wo.hold_reason && (
            <div className="exception-box" style={{ marginBottom: 16, fontSize: 13 }}>
              <strong>Work Order On Hold:</strong> {wo.hold_reason}. Resolve the blocker or start/complete an operation to resume production.
            </div>
          )}

          {!isActiveWo && (
            <div className="card" style={{ marginBottom: 16, borderColor: '#cbd5e1', backgroundColor: '#f8fafc' }}>
              <div className="card-body" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', fontSize: 13, color: '#475569' }}>
                <Info size={16} />
                {wo.status === 'Planned' ? (
                  <span>This work order is still <strong>Planned</strong>. Release it before issuing stock or logging shop floor progress.</span>
                ) : (
                  <span>This work order is <strong>{wo.status}</strong>; operation edits and shop floor usage entries are locked.</span>
                )}
              </div>
            </div>
          )}

          {isActiveWo && !canManageOps && (
            <div className="card" style={{ marginBottom: 16, borderColor: '#cbd5e1', backgroundColor: '#f8fafc' }}>
              <div className="card-body" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', fontSize: 13, color: '#475569' }}>
                <Info size={16} />
                {canRecordUsage ? (
                  <span>Your active role can record material usage/scrap. Operation status updates require Production or Owner role.</span>
                ) : (
                  <span>Read-only view for your active role. Switch to Production or Owner to edit operations or log material usage.</span>
                )}
              </div>
            </div>
          )}

          <div className="tablet-stack" style={{ display: 'grid', gridTemplateColumns: 'minmax(320px, 1.1fr) minmax(300px, 0.9fr)', gap: 18, alignItems: 'start' }}>
            {/* LEFT: Vertically stacked Operation Cards with large touch targets */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {wo.operations.map((op) => {
                const inp = laborInputs[op.id] || { qty: op.completed_qty, hrs: op.labor_hours };
                const isOpBusy = busyOpId === op.id;
                return (
                  <div key={op.id} className="card" style={{ borderColor: op.status === 'On Hold' ? '#FDBA74' : undefined }}>
                    <div className="card-header" style={{ backgroundColor: op.status === 'On Hold' ? '#FFF4E8' : undefined }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: 16 }}>{op.sequence}. {op.name}</strong>
                          {op.is_outside_processing && <span className="badge badge-slate">Outside Processing</span>}
                        </div>
                        <div style={{ fontSize: 12, color: '#475569', marginTop: 2 }}>
                          Planned: {formatQty(op.planned_qty, wo.unit_code)} · Operator: {op.assignee_name || 'Unassigned'}
                        </div>
                      </div>
                      <StatusBadge status={op.status} />
                    </div>
                    <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      {op.status === 'On Hold' && op.hold_reason && (
                        <div className="exception-box" style={{ padding: '8px 12px', fontSize: 13 }}>
                          <strong>Hold Reason:</strong> {op.hold_reason}
                        </div>
                      )}

                      <div className="tablet-stack" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                        <div className="field">
                          <label htmlFor={`op-qty-${op.id}`}>Completed Qty ({wo.unit_code})</label>
                          <input
                            id={`op-qty-${op.id}`}
                            type="number"
                            step="0.001"
                            min="0"
                            max={op.planned_qty}
                            className="input"
                            style={{ minHeight: 46, fontSize: 16 }}
                            value={inp.qty}
                            disabled={!canEditOps || isOpBusy}
                            onChange={(e) => setLaborInputs({ ...laborInputs, [op.id]: { ...inp, qty: e.target.value } })}
                          />
                        </div>
                        <div className="field">
                          <label htmlFor={`op-hrs-${op.id}`}>Labor Time (Hours)</label>
                          <input
                            id={`op-hrs-${op.id}`}
                            type="number"
                            step="0.25"
                            min="0"
                            className="input"
                            style={{ minHeight: 46, fontSize: 16 }}
                            value={inp.hrs}
                            disabled={!canEditOps || isOpBusy}
                            onChange={(e) => setLaborInputs({ ...laborInputs, [op.id]: { ...inp, hrs: e.target.value } })}
                          />
                        </div>
                      </div>

                      <div className="tablet-stack" style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-touch"
                          style={{ flex: 1 }}
                          disabled={!canEditOps || isOpBusy}
                          onClick={() => updateOp(op.id, 'In Progress')}
                        >
                          <PlayCircle size={18} /> Start / Save
                        </button>
                        <button
                          type="button"
                          className="btn btn-primary btn-touch"
                          style={{ flex: 1 }}
                          disabled={!canEditOps || isOpBusy}
                          onClick={() => updateOp(op.id, 'Completed')}
                        >
                          <CheckCircle2 size={18} /> Complete Step
                        </button>
                        <button
                          type="button"
                          className="btn btn-warning btn-touch"
                          disabled={!canEditOps || isOpBusy}
                          onClick={() => setHoldOpTarget({ id: op.id, label: `${wo.wo_number} · ${op.sequence}. ${op.name}` })}
                        >
                          <PauseCircle size={18} /> Hold
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* RIGHT: Permanently Visible Record Usage Panel + Floor Balances */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16, position: 'sticky', top: 76 }}>
              <div className="card" style={{ border: '2px solid #1D4ED8' }}>
                <div className="card-header" style={{ backgroundColor: '#EFF6FF' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Wrench size={18} color="#1D4ED8" />
                    <h2 className="card-title">Record Usage</h2>
                  </div>
                </div>
                <form className="card-body" onSubmit={submitUsage} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div className="field">
                    <label htmlFor="usage-item-select">Material on Shop Floor</label>
                    <select
                      id="usage-item-select"
                      className="select"
                      style={{ minHeight: 46 }}
                      value={usageItem}
                      disabled={!canRecordUsage || wo.floor_balances.length === 0 || savingUsage}
                      onChange={(e) => setUsageItem(e.target.value)}
                    >
                      {wo.floor_balances.map((b) => (
                        <option key={b.item_id} value={b.item_id}>
                          {b.item_code} — {b.item_name} (Floor: {formatQty(b.shop_floor_qty, b.unit_code)})
                        </option>
                      ))}
                    </select>
                    {selectedMat && (
                      <div style={{ fontSize: 12, color: Number(selectedMat.shop_floor_qty) > 0 ? '#475569' : '#C2410C', fontWeight: 500 }}>
                        {Number(selectedMat.shop_floor_qty) > 0
                          ? `Usable on floor: ${formatQty(selectedMat.shop_floor_qty, selectedMat.unit_code)}`
                          : `No usable stock on floor yet — issue from Inventory first (${formatQty(selectedMat.floor_issue_requirement, selectedMat.unit_code)} to issue).`}
                      </div>
                    )}
                  </div>
                  <div className="field">
                    <label htmlFor="usage-type-select">Entry Type</label>
                    <select
                      id="usage-type-select"
                      className="select"
                      style={{ minHeight: 46 }}
                      value={usageType}
                      disabled={!canRecordUsage || savingUsage}
                      onChange={(e) => setUsageType(e.target.value as 'CONSUMPTION' | 'SCRAP')}
                    >
                      <option value="CONSUMPTION">Material Used in Production</option>
                      <option value="SCRAP">Damaged / Scrap Material</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="usage-qty-input">Quantity Used / Scrapped{selectedMat ? ` (${selectedMat.unit_code})` : ''}</label>
                    <input
                      id="usage-qty-input"
                      type="number"
                      step="0.001"
                      min="0.001"
                      className="input"
                      style={{ minHeight: 46, fontSize: 16 }}
                      value={usageQty}
                      disabled={!canRecordUsage || !selectedMat || Number(selectedMat.shop_floor_qty) <= 0 || savingUsage}
                      onChange={(e) => setUsageQty(e.target.value)}
                      placeholder="e.g. 10"
                      required
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="usage-note-input">Operator Note</label>
                    <input
                      id="usage-note-input"
                      className="input"
                      style={{ minHeight: 44 }}
                      value={usageReason}
                      disabled={!canRecordUsage || savingUsage}
                      onChange={(e) => setUsageReason(e.target.value)}
                      placeholder="Operation / batch note"
                    />
                  </div>
                  <button
                    type="submit"
                    className="btn btn-primary btn-touch"
                    disabled={!canRecordUsage || !selectedMat || Number(selectedMat.shop_floor_qty) <= 0 || savingUsage}
                  >
                    {savingUsage ? 'Recording...' : 'Record Usage'}
                  </button>
                </form>
              </div>

              <div className="card">
                <div className="card-header">
                  <h3 className="card-title">Live Work-Order Material Balance</h3>
                </div>
                <div className="table-wrap">
                  <table className="erp-table">
                    <thead>
                      <tr>
                        <th>Item</th>
                        <th>Issued</th>
                        <th>Used</th>
                        <th>On Floor</th>
                        <th>To Issue</th>
                        <th>Stores / Shortage</th>
                      </tr>
                    </thead>
                    <tbody>
                      {wo.floor_balances.map((b) => {
                        const hasIssueReq = Number(b.floor_issue_requirement) > 0;
                        const hasShortage = Number(b.purchase_shortage) > 0;
                        const hasStoresAvail = Number(b.available_in_stores) > 0;
                        return (
                          <tr key={b.item_id} className={hasIssueReq ? 'row-exception' : undefined}>
                            <td>
                              <strong>{b.item_code}</strong>
                              <div style={{ fontSize: 11, color: '#64748b' }}>{b.item_name}</div>
                            </td>
                            <td className="num">{formatQty(b.issued_qty)}</td>
                            <td className="num">
                              {formatQty(b.consumed_qty)}
                              {Number(b.scrapped_qty) > 0 && (
                                <div style={{ fontSize: 11, color: '#C2410C' }}>Scrap: {formatQty(b.scrapped_qty)}</div>
                              )}
                            </td>
                            <td className="num" style={{ fontWeight: 700 }}>{formatQty(b.shop_floor_qty, b.unit_code)}</td>
                            <td className="num">
                              {hasIssueReq ? (
                                <span className="badge badge-orange">{formatQty(b.floor_issue_requirement, b.unit_code)}</span>
                              ) : (
                                '0'
                              )}
                            </td>
                            <td className="num">
                              {hasShortage ? (
                                <span className="badge badge-orange">Short: {formatQty(b.purchase_shortage, b.unit_code)}</span>
                              ) : hasIssueReq && hasStoresAvail ? (
                                <span style={{ fontSize: 12, color: '#1D4ED8', fontWeight: 600 }}>
                                  Avail: {formatQty(b.available_in_stores, b.unit_code)}
                                </span>
                              ) : (
                                '—'
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {(floorSummary.toIssueCount > 0 || floorSummary.shortageCount > 0) && (
                  <div className="card-body" style={{ borderTop: '1px solid #e2e8f0', padding: '10px 14px', fontSize: 12 }}>
                    <Link to={`/orders/${wo.sales_order}?tab=materials`} style={{ fontWeight: 600 }}>
                      Go to {wo.order_number} Materials tab to issue stock or create PR →
                    </Link>
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      <HoldReasonModal
        open={Boolean(holdOpTarget)}
        title="Place Operation On Hold"
        subjectLabel={holdOpTarget?.label || ''}
        busy={holdOpTarget ? busyOpId === holdOpTarget.id : false}
        onClose={() => setHoldOpTarget(null)}
        onConfirm={async (reason) => {
          if (!holdOpTarget) return;
          const ok = await updateOp(holdOpTarget.id, 'On Hold', reason);
          if (ok) setHoldOpTarget(null);
        }}
      />
    </div>
  );
}
