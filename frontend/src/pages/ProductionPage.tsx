import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, PauseCircle, Play, PlayCircle, Wrench } from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { HoldReasonModal, summarizeFloorAlerts } from '../components/ShopFloorShared';
import { EmptyState, ErrorBanner, LoadingState, Modal, PageHeader, StatusBadge, formatQty } from '../components/UI';
import type { WorkOrderData } from '../types/erp';

const STATUS_FILTERS = ['All', 'Planned', 'Released', 'In Progress', 'On Hold', 'Completed'] as const;
type StatusFilter = (typeof STATUS_FILTERS)[number];

export function ProductionPage() {
  const { hasRole } = useAuth();
  const { showSuccess, showError } = useToast();
  const [workOrders, setWorkOrders] = useState<WorkOrderData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('All');
  const [search, setSearch] = useState('');
  const [busyWoId, setBusyWoId] = useState<number | null>(null);
  const [holdTarget, setHoldTarget] = useState<{ id: number; label: string } | null>(null);
  const [completeTarget, setCompleteTarget] = useState<WorkOrderData | null>(null);
  const [completeQty, setCompleteQty] = useState('');

  const loadWos = useCallback(async () => {
    setError('');
    try {
      const data = await api.get<WorkOrderData[]>('/production/work-orders/');
      setWorkOrders(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load work orders.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadWos();
  }, [loadWos]);

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { All: workOrders.length };
    for (const s of STATUS_FILTERS) {
      if (s !== 'All') counts[s] = 0;
    }
    for (const wo of workOrders) {
      counts[wo.status] = (counts[wo.status] || 0) + 1;
    }
    return counts;
  }, [workOrders]);

  const filteredWos = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workOrders.filter((wo) => {
      if (statusFilter !== 'All' && wo.status !== statusFilter) return false;
      if (!q) return true;
      return [wo.wo_number, wo.order_number, wo.project_code, wo.customer_name, wo.product_title].some((v) =>
        (v || '').toLowerCase().includes(q)
      );
    });
  }, [workOrders, statusFilter, search]);

  async function woAction(woId: number, action: 'release' | 'resume' | 'hold' | 'complete_production', payload = {}) {
    setBusyWoId(woId);
    try {
      await api.post(`/production/work-orders/${woId}/${action}/`, payload);
      showSuccess('Work order updated.');
      await loadWos();
      return true;
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Work order update failed');
      return false;
    } finally {
      setBusyWoId(null);
    }
  }

  async function submitCompleteBatch(e: React.FormEvent) {
    e.preventDefault();
    if (!completeTarget) return;
    const ok = await woAction(completeTarget.id, 'complete_production', { completed_qty: completeQty });
    if (ok) {
      setCompleteTarget(null);
      setCompleteQty('');
    }
  }

  return (
    <div>
      <PageHeader
        title="Production Board & Shop-Floor Operations"
        subtitle="Track Cutting, Bending, Assembly and Coating operations, floor material shortages, holds and completions."
        actions={
          <Link to="/production/tablet" className="btn btn-secondary">
            <Wrench size={15} /> Shop Floor Work Orders
          </Link>
        }
      />

      {error && <ErrorBanner message={error} onRetry={loadWos} />}

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-header">
          <div className="row-actions">
            {STATUS_FILTERS.map((st) => (
              <button
                key={st}
                type="button"
                className={`btn btn-sm ${statusFilter === st ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setStatusFilter(st)}
              >
                {st} ({statusCounts[st] ?? 0})
              </button>
            ))}
          </div>
          <input
            type="search"
            className="input"
            style={{ width: 260 }}
            placeholder="Search WO #, order, project or customer..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search work orders"
          />
        </div>
      </div>

      {loading ? (
        <LoadingState label="Loading production board..." />
      ) : workOrders.length === 0 ? (
        <EmptyState title="No work orders released" description="Release a work order from an approved Sales Order BOM." />
      ) : filteredWos.length === 0 ? (
        <EmptyState
          title="No work orders match this filter"
          description="Clear the search box or switch status filter to view other work orders."
          action={
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setStatusFilter('All');
                setSearch('');
              }}
            >
              Reset Filters
            </button>
          }
        />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {filteredWos.map((wo) => {
            const { toIssueCount, shortageCount } = summarizeFloorAlerts(wo.floor_balances || []);
            const isBusy = busyWoId === wo.id;
            const isOnHold = wo.status === 'On Hold';
            return (
              <div key={wo.id} className="card" style={{ borderColor: isOnHold ? '#FDBA74' : undefined }}>
                <div className="card-header" style={{ backgroundColor: isOnHold ? '#FFF4E8' : undefined }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: 16 }}>{wo.wo_number}</strong>
                      <Link to={`/orders/${wo.sales_order}?tab=production`}>{wo.order_number}</Link>
                      <Link to={`/projects/${wo.project}`} style={{ fontSize: 13 }}>{wo.project_code}</Link>
                      <span>— {wo.product_title}</span>
                      <StatusBadge status={wo.status} />
                      {(shortageCount > 0 || toIssueCount > 0) && wo.status !== 'Completed' && wo.status !== 'Cancelled' && (
                        <Link
                          to={`/orders/${wo.sales_order}?tab=materials`}
                          className="badge badge-orange"
                          style={{ textDecoration: 'none' }}
                          title="Open Order Materials & Allocations"
                        >
                          {shortageCount > 0
                            ? `${shortageCount} Purchase Shortage${shortageCount > 1 ? 's' : ''}`
                            : `${toIssueCount} Material${toIssueCount > 1 ? 's' : ''} to Issue`}
                        </Link>
                      )}
                    </div>
                    <div style={{ fontSize: 12, color: '#475569', marginTop: 3 }}>
                      {wo.customer_name} · Planned: {formatQty(wo.planned_qty, wo.unit_code)} · Completed: {formatQty(wo.completed_qty, wo.unit_code)}
                      {wo.hold_reason && <span style={{ color: '#C2410C', fontWeight: 600 }}> · Hold: {wo.hold_reason}</span>}
                    </div>
                  </div>
                  <div className="row-actions">
                    <Link to={`/production/tablet/${wo.id}`} className="btn btn-primary btn-sm">
                      <Wrench size={14} /> Shop Floor View
                    </Link>
                    {hasRole('Production') && wo.status === 'Planned' && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={isBusy}
                        onClick={() => woAction(wo.id, 'release')}
                      >
                        <Play size={14} /> Release
                      </button>
                    )}
                    {hasRole('Production') && wo.status === 'On Hold' && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={isBusy}
                        onClick={() => woAction(wo.id, 'resume')}
                      >
                        <PlayCircle size={14} /> Resume
                      </button>
                    )}
                    {hasRole('Production') && (wo.status === 'Released' || wo.status === 'In Progress') && (
                      <>
                        <button
                          type="button"
                          className="btn btn-warning btn-sm"
                          disabled={isBusy}
                          onClick={() => setHoldTarget({ id: wo.id, label: `${wo.wo_number} — ${wo.product_title}` })}
                        >
                          <PauseCircle size={14} /> Hold
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={isBusy}
                          onClick={() => {
                            setCompleteTarget(wo);
                            setCompleteQty(wo.planned_qty);
                          }}
                        >
                          <CheckCircle2 size={14} /> Complete Batch
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="card-body" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
                  {wo.operations.map((op) => (
                    <div
                      key={op.id}
                      style={{
                        padding: 12,
                        borderRadius: 6,
                        border: op.status === 'On Hold' ? '1px solid #FDBA74' : '1px solid #dbe3ee',
                        backgroundColor: op.status === 'On Hold' ? '#FFF4E8' : '#fafcff',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <strong>{op.sequence}. {op.name}</strong>
                        <StatusBadge status={op.status} />
                      </div>
                      <div style={{ fontSize: 12, color: '#475569', marginTop: 6 }}>
                        Qty: {formatQty(op.completed_qty, wo.unit_code)} / {formatQty(op.planned_qty, wo.unit_code)} · Labor: {op.labor_hours} h
                      </div>
                      {(op.assignee_name || op.is_outside_processing) && (
                        <div style={{ fontSize: 11, color: '#64748b', marginTop: 4, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                          {op.assignee_name && <span>Operator: {op.assignee_name}</span>}
                          {op.is_outside_processing && <span className="badge badge-slate">Outside Processing</span>}
                        </div>
                      )}
                      {op.status === 'On Hold' && op.hold_reason && (
                        <div style={{ fontSize: 12, color: '#C2410C', fontWeight: 600, marginTop: 5 }}>
                          Hold: {op.hold_reason}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <HoldReasonModal
        open={Boolean(holdTarget)}
        title="Place Work Order On Hold"
        subjectLabel={holdTarget?.label || ''}
        busy={holdTarget ? busyWoId === holdTarget.id : false}
        onClose={() => setHoldTarget(null)}
        onConfirm={async (reason) => {
          if (!holdTarget) return;
          const ok = await woAction(holdTarget.id, 'hold', { hold_reason: reason });
          if (ok) setHoldTarget(null);
        }}
      />

      <Modal
        open={Boolean(completeTarget)}
        onClose={() => setCompleteTarget(null)}
        title={`Complete Batch — ${completeTarget?.wo_number || ''}`}
      >
        {completeTarget && (
          <form onSubmit={submitCompleteBatch} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ fontSize: 13, color: '#475569' }}>
              Completing batch marks all remaining operations as <strong>Completed</strong> for{' '}
              <strong style={{ color: '#0f172a' }}>{completeTarget.product_title}</strong> ({completeTarget.order_number}).
            </div>
            <div className="field">
              <label htmlFor="complete-qty-input">Completed Quantity ({completeTarget.unit_code})</label>
              <input
                id="complete-qty-input"
                type="number"
                step="0.001"
                min="0.001"
                max={completeTarget.planned_qty}
                className="input"
                value={completeQty}
                onChange={(e) => setCompleteQty(e.target.value)}
                required
              />
              <span style={{ fontSize: 12, color: '#64748b' }}>
                Planned batch size: {formatQty(completeTarget.planned_qty, completeTarget.unit_code)}
              </span>
            </div>
            <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setCompleteTarget(null)}
                disabled={busyWoId === completeTarget.id}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={busyWoId === completeTarget.id}>
                {busyWoId === completeTarget.id ? 'Completing...' : 'Confirm Batch Completion'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
