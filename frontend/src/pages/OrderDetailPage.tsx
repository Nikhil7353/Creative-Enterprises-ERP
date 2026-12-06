import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Play, ShoppingCart, Wrench } from 'lucide-react';
import { api, newIdempotencyKey } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  EmptyState,
  ErrorBanner,
  LoadingState,
  Modal,
  PageHeader,
  StatusBadge,
  formatINR,
  formatQty,
} from '../components/UI';
import type { MaterialAlertItem, MaterialPlanRow, WorkOrderData } from '../types/erp';

type OrderTab = 'overview' | 'materials' | 'production' | 'qc' | 'dispatch' | 'finance' | 'activity';

interface OrderDetail {
  id: number;
  order_number: string;
  project: number;
  project_code: string;
  project_title: string;
  customer: number;
  customer_name: string;
  product_name: string;
  title: string;
  quantity: string;
  unit_code: string;
  committed_delivery_date: string | null;
  selling_price_inr: string;
  status: string;
  specs_snapshot: Record<string, unknown>;
  cost_estimate_snapshot: Record<string, string>;
  boms: Array<{
    id: number;
    bom_code: string;
    version: number;
    title: string;
    status: string;
    sales_order: number | null;
    lines: Array<{ id: number; item_code: string; item_name: string; qty_per_unit: string; unit_code: string; operation_step: string }>;
  }>;
  material_plan: {
    bom_id: number | null;
    bom_label: string | null;
    bom_status: string | null;
    items: MaterialPlanRow[];
  };
  work_orders: WorkOrderData[];
  qc_summary: {
    order_qty: string;
    produced_qty: string;
    initial_inspected_qty: string;
    pending_qc_qty: string;
    accepted_qty: string;
    open_rework_qty: string;
    inspections: Array<{
      id: number;
      qc_number: string;
      wo_number: string;
      inspected_qty: string;
      accepted_qty: string;
      rejected_qty: string;
      dimensions_ok: boolean;
      finish_ok: boolean;
      wheel_fitment_ok: boolean;
      defect_notes: string;
      is_reinspection: boolean;
      inspector_name: string;
      inspected_at: string;
    }>;
    rework_items: Array<{
      id: number;
      rework_number: string;
      wo_number: string;
      rework_qty: string;
      reinspected_qty: string;
      pending_reinspection_qty: string;
      status: string;
      defect_notes: string;
      rework_notes: string;
    }>;
  };
  dispatch_summary: {
    order_qty: string;
    qc_accepted_qty: string;
    shipped_qty: string;
    ready_to_ship_qty: string;
    open_order_qty: string;
    shipments: Array<{
      id: number;
      shipment_number: string;
      shipped_qty: string;
      vehicle_no: string;
      lr_number: string;
      carrier_name: string;
      status: string;
      dispatched_by_name: string;
      dispatched_at: string;
    }>;
  };
  finance_summary: {
    shipped_qty: string;
    billed_qty: string;
    billable_qty: string;
    total_invoiced_inr: string;
    total_paid_inr: string;
    open_balance_inr: string;
    cost_comparison: {
      estimated_material_inr: string;
      actual_material_inr: string;
      variance_material_inr: string;
      estimated_labor_inr: string;
      actual_labor_inr: string;
      variance_labor_inr: string;
      estimated_outside_inr: string;
      actual_outside_inr: string;
      variance_outside_inr: string;
      estimated_total_inr: string;
      actual_total_inr: string;
      variance_total_inr: string;
    };
    margin_ready: boolean;
    margin_inr: string | null;
    margin_pct: string | null;
    margin_note: string;
    invoices: Array<{
      id: number;
      invoice_number: string;
      billed_qty: string;
      subtotal_inr: string;
      gst_amount_inr: string;
      total_amount_inr: string;
      paid_amount_inr: string;
      open_balance_inr: string;
      status: string;
      external_accounting_note: string;
      issued_date: string;
      due_date: string | null;
      payments: Array<{ id: number; amount_inr: string; payment_date: string; method: string; reference_no: string }>;
    }>;
  };
}

export function OrderDetailPage() {
  const { id } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const { hasRole } = useAuth();
  const { showSuccess, showError } = useToast();

  const initialTab = (searchParams.get('tab') as OrderTab) || 'overview';
  const [tab, setTab] = useState<OrderTab>(initialTab);
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [alerts, setAlerts] = useState<MaterialAlertItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<Array<{ id: number; timestamp: string; actor_username: string; actor_role: string; entity_type: string; entity_label: string; action: string; previous_state: string; new_state: string; reason: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Quick action modals / forms
  const [moveModal, setMoveModal] = useState<{ type: 'ISSUE' | 'CONSUMPTION' | 'SCRAP' | 'RETURN' | 'RESERVE'; row: MaterialPlanRow } | null>(null);
  const [moveQty, setMoveQty] = useState('');
  const [moveReason, setMoveReason] = useState('');

  const [qcForm, setQcForm] = useState({
    work_order: '',
    inspected_qty: '',
    accepted_qty: '',
    rejected_qty: '0',
    dimensions_ok: true,
    finish_ok: true,
    wheel_fitment_ok: true,
    defect_notes: '',
  });
  const [shipForm, setShipForm] = useState({ shipped_qty: '', vehicle_no: 'MH-14-CE-2040', lr_number: 'LR-PUNE-201', carrier_name: 'Sahyadri Freight', notes: '' });
  const [invQty, setInvQty] = useState('');
  const [payModal, setPayModal] = useState<{ id: number; invoice_number: string; open_balance_inr: string } | null>(null);
  const [payForm, setPayForm] = useState({ amount_inr: '', method: 'NEFT', reference_no: 'UTR-2026-8841' });
  const [opModal, setOpModal] = useState<{ id: number; name: string; status: string; completed_qty: string; labor_hours: string; outside_processing_cost_inr: string } | null>(null);

  const loadOrder = useCallback(async () => {
    if (!id) return;
    setError('');
    try {
      const [ord, altList, logs] = await Promise.all([
        api.get<OrderDetail>(`/sales/orders/${id}/`),
        api.get<MaterialAlertItem[]>(`/inventory/alerts/?sales_order=${id}`),
        api.get<Array<{ id: number; timestamp: string; actor_username: string; actor_role: string; entity_type: string; entity_label: string; action: string; previous_state: string; new_state: string; reason: string }>>(`/audit-logs/?sales_order_id_ref=${id}`),
      ]);
      setOrder(ord);
      setAlerts(altList);
      setAuditLogs(logs);
      if (ord.work_orders[0] && !qcForm.work_order) {
        setQcForm((f) => ({ ...f, work_order: String(ord.work_orders[0].id) }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load sales order.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadOrder();
  }, [loadOrder]);

  useEffect(() => {
    const t = searchParams.get('tab') as OrderTab;
    if (t) setTab(t);
  }, [searchParams]);

  function switchTab(next: OrderTab) {
    setTab(next);
    setSearchParams({ tab: next });
  }

  async function approveBom(bomId: number) {
    try {
      await api.post(`/sales/boms/${bomId}/approve/`, {});
      showSuccess('BOM approved! Ready to release Work Order.');
      loadOrder();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to approve BOM');
    }
  }

  async function releaseWorkOrder() {
    if (!order) return;
    try {
      const wo = await api.post<WorkOrderData>('/production/work-orders/', {
        sales_order: order.id,
        bom: order.material_plan.bom_id,
        planned_qty: order.quantity,
        release: true,
      });
      showSuccess(`Work Order ${wo.wo_number} released with operations & shortage alerts.`);
      loadOrder();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to release Work Order');
    }
  }

  async function submitStockMove(e: React.FormEvent) {
    e.preventDefault();
    if (!moveModal || !order) return;
    const wo = order.work_orders[0];
    try {
      if (moveModal.type === 'RESERVE') {
        await api.post('/inventory/reservations/', {
          sales_order: order.id,
          item: moveModal.row.item_id,
          quantity: moveQty,
        });
        showSuccess(`Reserved ${moveQty} ${moveModal.row.unit_code} of ${moveModal.row.item_code} to ${order.order_number}.`);
      } else {
        if (!wo) {
          showError('Release a Work Order first before issuing or consuming material.');
          return;
        }
        await api.post(
          '/inventory/movements/',
          {
            movement_type: moveModal.type,
            item: moveModal.row.item_id,
            quantity: moveQty,
            unit: moveModal.row.unit_id,
            work_order: wo.id,
            reason: moveReason || `${moveModal.type} for ${wo.wo_number}`,
          },
          newIdempotencyKey(`mv-${moveModal.type.toLowerCase()}`)
        );
        showSuccess(`Posted ${moveModal.type} of ${moveQty} ${moveModal.row.unit_code} (${moveModal.row.item_code}).`);
      }
      setMoveModal(null);
      setMoveQty('');
      setMoveReason('');
      loadOrder();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Stock transaction failed');
    }
  }

  async function createPrFromAlert(alert: MaterialAlertItem) {
    try {
      const pr = await api.post<{ pr_number: string }>('/purchasing/requests/', { alert_id: alert.id });
      showSuccess(`Draft Purchase Request ${pr.pr_number} created for ${alert.quantity_needed} ${alert.unit_code}.`);
      loadOrder();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Could not create PR');
    }
  }

  async function completeWorkOrder(woId: number, plannedQty: string) {
    try {
      await api.post(`/production/work-orders/${woId}/complete_production/`, { completed_qty: plannedQty });
      showSuccess('Production completed and ready for QC inspection.');
      loadOrder();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to complete production');
    }
  }

  async function updateOperationStatus(opId: number, nextStatus: string, holdReason = '') {
    try {
      await api.post(`/production/operations/${opId}/update_operation/`, {
        status: nextStatus,
        hold_reason: holdReason,
      });
      showSuccess(`Operation updated to ${nextStatus}.`);
      loadOrder();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Operation update failed');
    }
  }

  async function submitOpEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!opModal) return;
    try {
      await api.post(`/production/operations/${opModal.id}/update_operation/`, {
        status: opModal.status,
        completed_qty: opModal.completed_qty,
        labor_hours: opModal.labor_hours,
        outside_processing_cost_inr: opModal.outside_processing_cost_inr,
      });
      showSuccess(`Saved hours & progress for ${opModal.name}.`);
      setOpModal(null);
      loadOrder();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Operation save failed');
    }
  }

  async function cloneCustomOrderBom(bomId: number) {
    if (!order) return;
    try {
      await api.post(`/sales/boms/${bomId}/clone_for_order/`, { sales_order: order.id });
      showSuccess('Created custom Draft Order BOM version.');
      loadOrder();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Could not clone BOM');
    }
  }

  async function submitQcInspection(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.post('/quality/inspections/', {
        work_order: Number(qcForm.work_order || order?.work_orders[0]?.id),
        inspected_qty: qcForm.inspected_qty,
        accepted_qty: qcForm.accepted_qty,
        rejected_qty: qcForm.rejected_qty,
        dimensions_ok: qcForm.dimensions_ok,
        finish_ok: qcForm.finish_ok,
        wheel_fitment_ok: qcForm.wheel_fitment_ok,
        defect_notes: qcForm.defect_notes,
      });
      showSuccess('QC inspection recorded.');
      setQcForm((f) => ({ ...f, inspected_qty: '', accepted_qty: '', rejected_qty: '0', defect_notes: '' }));
      loadOrder();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'QC inspection failed');
    }
  }

  async function completeRework(rwId: number) {
    try {
      await api.post(`/quality/rework/${rwId}/complete_rework/`, { rework_notes: 'Touch-up & alignment corrected' });
      showSuccess('Rework completed — ready for QC reinspection.');
      loadOrder();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to update rework');
    }
  }

  async function reinspectRework(rwId: number, pendingQty: string) {
    try {
      await api.post(`/quality/rework/${rwId}/reinspect/`, {
        inspected_qty: pendingQty,
        accepted_qty: pendingQty,
        rejected_qty: '0',
        defect_notes: 'Passed reinspection without double-counting',
      });
      showSuccess(`Reinspected and accepted ${pendingQty} unit(s).`);
      loadOrder();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Reinspection failed');
    }
  }

  async function submitShipment(e: React.FormEvent) {
    e.preventDefault();
    if (!order) return;
    try {
      const shp = await api.post<{ shipment_number: string }>(
        '/logistics/shipments/',
        {
          sales_order: order.id,
          shipped_qty: shipForm.shipped_qty,
          vehicle_no: shipForm.vehicle_no,
          lr_number: shipForm.lr_number,
          carrier_name: shipForm.carrier_name,
          notes: shipForm.notes,
        },
        newIdempotencyKey('shp')
      );
      showSuccess(`Shipment ${shp.shipment_number} dispatched.`);
      setShipForm((f) => ({ ...f, shipped_qty: '' }));
      loadOrder();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Dispatch rejected');
    }
  }

  async function createDemoInvoice(e: React.FormEvent) {
    e.preventDefault();
    if (!order) return;
    try {
      const inv = await api.post<{ invoice_number: string }>(
        '/finance/invoices/',
        {
          sales_order: order.id,
          billed_qty: invQty || order.finance_summary.billable_qty,
        },
        newIdempotencyKey('inv')
      );
      showSuccess(`Demo Invoice ${inv.invoice_number} created.`);
      setInvQty('');
      loadOrder();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Invoice creation failed');
    }
  }

  async function submitPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!payModal) return;
    try {
      await api.post(
        '/finance/payments/',
        {
          invoice: payModal.id,
          amount_inr: payForm.amount_inr,
          method: payForm.method,
          reference_no: payForm.reference_no,
        },
        newIdempotencyKey('pay')
      );
      showSuccess(`Payment of ${formatINR(payForm.amount_inr)} recorded against ${payModal.invoice_number}.`);
      setPayModal(null);
      loadOrder();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Payment failed');
    }
  }

  if (loading && !order) return <LoadingState label="Loading order workspace..." />;
  if (error && !order) return <ErrorBanner message={error} onRetry={loadOrder} />;
  if (!order) return null;

  const activeBom = order.boms.find((b) => b.id === order.material_plan.bom_id) || order.boms[0];

  return (
    <div>
      <div style={{ marginBottom: 10 }}>
        <Link to="/orders" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 13 }}>
          <ArrowLeft size={14} /> Back to Sales Orders
        </Link>
        {' · '}
        <Link to={`/projects/${order.project}`} style={{ fontSize: 13 }}>
          {order.project_code} — {order.project_title}
        </Link>
      </div>

      <PageHeader
        title={`${order.order_number} — ${order.title}`}
        subtitle={`${order.customer_name} · Ordered: ${formatQty(order.quantity, order.unit_code)} · Committed Delivery: ${order.committed_delivery_date || 'Unset'}`}
        actions={
          <>
            <StatusBadge status={order.status} />
            {order.work_orders[0] && (
              <Link to={`/production/tablet/${order.work_orders[0].id}`} className="btn btn-secondary btn-sm">
                <Wrench size={15} /> Shop Floor View ({order.work_orders[0].wo_number})
              </Link>
            )}
          </>
        }
      />

      {/* Horizontal Order Tabs */}
      <div className="erp-tabs" role="tablist">
        {(
          [
            ['overview', 'Overview'],
            ['materials', 'Materials'],
            ['production', 'Production'],
            ['qc', 'QC'],
            ['dispatch', 'Dispatch'],
            ['finance', 'Finance'],
            ['activity', 'Activity'],
          ] as Array<[OrderTab, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={`erp-tab ${tab === key ? 'active' : ''}`}
            onClick={() => switchTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: OVERVIEW */}
      {tab === 'overview' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-label">Order Quantity</div>
              <div className="kpi-value num">{formatQty(order.quantity, order.unit_code)}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Produced</div>
              <div className="kpi-value num">{formatQty(order.qc_summary.produced_qty, order.unit_code)}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">QC Cleared</div>
              <div className="kpi-value num">{formatQty(order.qc_summary.accepted_qty, order.unit_code)}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Shipped / Open</div>
              <div className="kpi-value num">
                {formatQty(order.dispatch_summary.shipped_qty)} / {formatQty(order.dispatch_summary.open_order_qty, order.unit_code)}
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Price (Before GST)</div>
              <div className="kpi-value num">{formatINR(order.selling_price_inr)}</div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
            <div className="card">
              <div className="card-header"><h2 className="card-title">Approved Product Specifications</h2></div>
              <div className="card-body">
                <div style={{ display: 'grid', gap: 8, fontSize: 13 }}>
                  <div><strong>Quote Reference:</strong> {String(order.specs_snapshot?.quote_number || 'Direct Seed')}</div>
                  <div><strong>Dimensions:</strong> {String(order.specs_snapshot?.dimensions || '—')}</div>
                  <div><strong>Load Capacity:</strong> {String(order.specs_snapshot?.load_capacity || '—')}</div>
                  <div><strong>Finish:</strong> {String(order.specs_snapshot?.finish || '—')}</div>
                  <div><strong>Wheel Details:</strong> {String(order.specs_snapshot?.wheel_details || '—')}</div>
                </div>
              </div>
            </div>

            <div className="card">
              <div className="card-header"><h2 className="card-title">Estimated Order Cost</h2></div>
              <div className="card-body">
                <div style={{ display: 'grid', gap: 8, fontSize: 13 }}>
                  <div><strong>Est. Material Cost:</strong> {formatINR(order.cost_estimate_snapshot?.material_inr)}</div>
                  <div><strong>Est. Labor Cost:</strong> {formatINR(order.cost_estimate_snapshot?.labor_inr)}</div>
                  <div><strong>Est. Outside Job-Work:</strong> {formatINR(order.cost_estimate_snapshot?.outside_processing_inr)}</div>
                  <div style={{ paddingTop: 8, borderTop: '1px solid #dbe3ee' }}>
                    <strong>Total Estimated Cost:</strong> {formatINR(order.cost_estimate_snapshot?.total_estimated_cost_inr)}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: MATERIALS */}
      {tab === 'materials' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="card">
            <div className="card-header">
              <div>
                <h2 className="card-title">
                  Material List (BOM) &amp; Stock Needed{' '}
                  {order.material_plan.bom_label ? `(${order.material_plan.bom_label})` : ''}
                </h2>
                <div style={{ fontSize: 12, color: '#475569' }}>
                  Required vs Reserved vs On Shop Floor vs Available in Stores (excludes stock reserved for other orders) vs Need to Buy
                </div>
              </div>
              <div className="row-actions">
                {activeBom && activeBom.sales_order === null && hasRole('Production') && (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => cloneCustomOrderBom(activeBom.id)}>
                    Customize Material List
                  </button>
                )}
                {activeBom && activeBom.status === 'Draft' && hasRole('Production') && (
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => approveBom(activeBom.id)}>
                    <CheckCircle2 size={14} /> Approve Material List
                  </button>
                )}
                {activeBom && activeBom.status === 'Approved' && order.work_orders.length === 0 && hasRole('Production') && (
                  <button type="button" className="btn btn-primary btn-sm" onClick={releaseWorkOrder}>
                    <Play size={14} /> Release Work Order
                  </button>
                )}
              </div>
            </div>

            {order.material_plan.items.length === 0 ? (
              <div className="card-body">
                <EmptyState title="No BOM linked" description="Create and approve a Bill of Materials for this product or sales order." />
              </div>
            ) : (
              <div className="table-wrap">
                <table className="erp-table">
                  <thead>
                    <tr>
                      <th>Material</th>
                      <th>Required</th>
                      <th>Reserved (Order)</th>
                      <th>Reserved for Other Orders</th>
                      <th>On Shop Floor</th>
                      <th>Available (Stores)</th>
                      <th>Material to Issue</th>
                      <th>Need to Buy</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {order.material_plan.items.map((row) => {
                      const hasIssue = Number(row.floor_issue_requirement) > 0;
                      const hasShort = Number(row.short_qty) > 0;
                      return (
                        <tr key={row.item_id} className={hasShort ? 'row-exception' : undefined}>
                          <td>
                            <div style={{ fontWeight: 600 }}>{row.item_code}</div>
                            <div style={{ fontSize: 12, color: '#475569' }}>{row.item_name}</div>
                          </td>
                          <td className="num">{formatQty(row.required_qty, row.unit_code)}</td>
                          <td className="num">{formatQty(row.reserved_qty, row.unit_code)}</td>
                          <td className="num muted">{formatQty(row.reserved_other_orders, row.unit_code)}</td>
                          <td className="num" style={{ fontWeight: 700 }}>{formatQty(row.shop_floor_qty, row.unit_code)}</td>
                          <td className="num">{formatQty(row.available_qty, row.unit_code)}</td>
                          <td className="num">
                            {hasIssue ? <span className="badge badge-orange">{formatQty(row.floor_issue_requirement, row.unit_code)}</span> : '0'}
                          </td>
                          <td className="num">
                            {hasShort ? <span className="badge badge-orange">{formatQty(row.short_qty, row.unit_code)}</span> : <span className="badge badge-green">Covered</span>}
                          </td>
                          <td>
                            <div className="row-actions">
                              {hasRole('Stores') && (
                                <>
                                  <button
                                    type="button"
                                    className="btn btn-primary btn-sm"
                                    onClick={() => {
                                      setMoveModal({ type: 'ISSUE', row });
                                      setMoveQty(row.floor_issue_requirement !== '0.000' ? String(Math.min(Number(row.floor_issue_requirement), Number(row.available_qty))) : '');
                                    }}
                                  >
                                    Issue
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-sm"
                                    onClick={() => {
                                      setMoveModal({ type: 'RESERVE', row });
                                      setMoveQty(row.unreserved_stores_qty);
                                    }}
                                  >
                                    Reserve
                                  </button>
                                </>
                              )}
                              {hasRole('Production', 'Stores') && (
                                <>
                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-sm"
                                    onClick={() => {
                                      setMoveModal({ type: 'CONSUMPTION', row });
                                      setMoveQty(row.shop_floor_qty);
                                    }}
                                  >
                                    Record Usage
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-sm"
                                    onClick={() => {
                                      setMoveModal({ type: 'SCRAP', row });
                                      setMoveQty('');
                                    }}
                                  >
                                    Scrap / Return
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Open Order Material Alerts */}
          <div className="card">
            <div className="card-header"><h3 className="card-title">Order Material Alerts</h3></div>
            <div className="card-body">
              {alerts.length === 0 ? (
                <div className="muted" style={{ fontSize: 13 }}>No material alerts generated for this order yet.</div>
              ) : (
                <div className="table-wrap">
                  <table className="erp-table">
                    <thead>
                      <tr><th>Alert</th><th>Material</th><th>Balance Needed</th><th>Owner</th><th>Status</th><th>Next Action</th><th></th></tr>
                    </thead>
                    <tbody>
                      {alerts.map((a) => (
                        <tr key={a.id} className={a.status === 'Open' ? 'row-exception' : undefined}>
                          <td><StatusBadge status={a.alert_label} /></td>
                          <td><strong>{a.item_code}</strong> — {a.item_name}</td>
                          <td className="num" style={{ fontWeight: 700 }}>{formatQty(a.quantity_needed, a.unit_code)}</td>
                          <td>{a.owner_role}</td>
                          <td><StatusBadge status={a.status} /></td>
                          <td>{a.next_action}</td>
                          <td>
                            {a.status === 'Open' && a.alert_type === 'PURCHASE_SHORTAGE' && hasRole('Purchase') && (
                              <button type="button" className="btn btn-warning btn-sm" onClick={() => createPrFromAlert(a)}>
                                <ShoppingCart size={13} /> Request Purchase
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: PRODUCTION */}
      {tab === 'production' && (
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Work Orders &amp; Shop-Floor Operations</h2>
            {order.work_orders.length === 0 && activeBom?.status === 'Approved' && hasRole('Production') && (
              <button type="button" className="btn btn-primary btn-sm" onClick={releaseWorkOrder}>
                <Play size={14} /> Release Work Order
              </button>
            )}
          </div>
          <div className="card-body">
            {order.work_orders.length === 0 ? (
              <EmptyState title="No Work Order released yet" description="Approve the order BOM in the Materials tab and click Release Work Order." />
            ) : (
              order.work_orders.map((wo) => (
                <div key={wo.id} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                    <div>
                      <strong style={{ fontSize: 16 }}>{wo.wo_number}</strong> · Planned: {formatQty(wo.planned_qty, wo.unit_code)} · Completed: {formatQty(wo.completed_qty, wo.unit_code)}{' '}
                      <StatusBadge status={wo.status} />
                    </div>
                    <div className="row-actions">
                      <Link to={`/production/tablet/${wo.id}`} className="btn btn-secondary btn-sm">
                        <Wrench size={14} /> Shop Floor View
                      </Link>
                      {wo.status !== 'Completed' && hasRole('Production') && (
                        <button type="button" className="btn btn-primary btn-sm" onClick={() => completeWorkOrder(wo.id, wo.planned_qty)}>
                          Complete All ({wo.planned_qty} {wo.unit_code})
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="table-wrap">
                    <table className="erp-table">
                      <thead>
                        <tr><th>Seq</th><th>Operation</th><th>Assignee</th><th>Planned / Completed</th><th>Labor Hrs</th><th>Outside Cost</th><th>Status</th><th>Actions</th></tr>
                      </thead>
                      <tbody>
                        {wo.operations.map((op) => (
                          <tr key={op.id} className={op.status === 'On Hold' ? 'row-exception' : undefined}>
                            <td className="num">{op.sequence}</td>
                            <td style={{ fontWeight: 600 }}>{op.name}</td>
                            <td>{op.assignee_name || 'Unassigned'}</td>
                            <td className="num">{formatQty(op.completed_qty)} / {formatQty(op.planned_qty)}</td>
                            <td className="num">{op.labor_hours} h</td>
                            <td className="num">{formatINR(op.outside_processing_cost_inr)}</td>
                            <td>
                              <StatusBadge status={op.status} />
                              {op.hold_reason && <div style={{ fontSize: 11, color: '#C2410C' }}>{op.hold_reason}</div>}
                            </td>
                            <td>
                              {hasRole('Production') && (
                                <div className="row-actions">
                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-sm"
                                    onClick={() =>
                                      setOpModal({
                                        id: op.id,
                                        name: op.name,
                                        status: op.status,
                                        completed_qty: op.completed_qty,
                                        labor_hours: op.labor_hours,
                                        outside_processing_cost_inr: op.outside_processing_cost_inr,
                                      })
                                    }
                                  >
                                    Log Hours / Cost
                                  </button>
                                  {op.status !== 'Completed' && (
                                    <>
                                      {op.status === 'Pending' && (
                                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => updateOperationStatus(op.id, 'In Progress')}>Start</button>
                                      )}
                                      <button type="button" className="btn btn-primary btn-sm" onClick={() => updateOperationStatus(op.id, 'Completed')}>Complete</button>
                                      <button
                                        type="button"
                                        className="btn btn-warning btn-sm"
                                        onClick={() => {
                                          const reason = window.prompt('Hold reason:');
                                          if (reason) updateOperationStatus(op.id, 'On Hold', reason);
                                        }}
                                      >
                                        Hold
                                      </button>
                                    </>
                                  )}
                                </div>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 4: QC */}
      {tab === 'qc' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="kpi-grid">
            <div className="kpi-card"><div className="kpi-label">Produced</div><div className="kpi-value num">{formatQty(order.qc_summary.produced_qty, order.unit_code)}</div></div>
            <div className="kpi-card"><div className="kpi-label">Pending QC</div><div className="kpi-value num">{formatQty(order.qc_summary.pending_qc_qty, order.unit_code)}</div></div>
            <div className="kpi-card"><div className="kpi-label">QC Accepted</div><div className="kpi-value num">{formatQty(order.qc_summary.accepted_qty, order.unit_code)}</div></div>
            <div className={`kpi-card ${Number(order.qc_summary.open_rework_qty) > 0 ? 'kpi-alert' : ''}`}><div className="kpi-label">Open Rework Queue</div><div className="kpi-value num">{formatQty(order.qc_summary.open_rework_qty, order.unit_code)}</div></div>
          </div>

          {hasRole('QC') && order.work_orders.length > 0 && (
            <div className="card">
              <div className="card-header"><h2 className="card-title">Record Quality Inspection</h2></div>
              <form className="card-body" onSubmit={submitQcInspection} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div className="form-grid">
                  <div className="field"><label>Inspected Qty</label><input type="number" step="0.001" className="input" value={qcForm.inspected_qty} onChange={(e) => setQcForm({ ...qcForm, inspected_qty: e.target.value })} required /></div>
                  <div className="field"><label>Accepted Qty</label><input type="number" step="0.001" className="input" value={qcForm.accepted_qty} onChange={(e) => setQcForm({ ...qcForm, accepted_qty: e.target.value })} required /></div>
                  <div className="field"><label>Rejected Qty (Sent to Rework)</label><input type="number" step="0.001" className="input" value={qcForm.rejected_qty} onChange={(e) => setQcForm({ ...qcForm, rejected_qty: e.target.value })} required /></div>
                </div>
                <div className="row-actions">
                  <label><input type="checkbox" checked={qcForm.dimensions_ok} onChange={(e) => setQcForm({ ...qcForm, dimensions_ok: e.target.checked })} /> Dimensions OK</label>
                  <label><input type="checkbox" checked={qcForm.finish_ok} onChange={(e) => setQcForm({ ...qcForm, finish_ok: e.target.checked })} /> Powder Coat Finish OK</label>
                  <label><input type="checkbox" checked={qcForm.wheel_fitment_ok} onChange={(e) => setQcForm({ ...qcForm, wheel_fitment_ok: e.target.checked })} /> Wheel / Base Fitment &amp; Brakes OK</label>
                </div>
                <div className="field"><label>Defect / Inspection Notes (Required if rejected &gt; 0)</label><input className="input" value={qcForm.defect_notes} onChange={(e) => setQcForm({ ...qcForm, defect_notes: e.target.value })} /></div>
                <div><button type="submit" className="btn btn-primary">Record QC Inspection</button></div>
              </form>
            </div>
          )}

          {order.qc_summary.rework_items.length > 0 && (
            <div className="card">
              <div className="card-header"><h3 className="card-title">Rework Queue &amp; Reinspection</h3></div>
              <div className="table-wrap">
                <table className="erp-table">
                  <thead><tr><th>Rework #</th><th>Rework Qty</th><th>Pending Reinspection</th><th>Defect Notes</th><th>Status</th><th>Actions</th></tr></thead>
                  <tbody>
                    {order.qc_summary.rework_items.map((rw) => (
                      <tr key={rw.id} className={rw.status !== 'Closed' ? 'row-exception' : undefined}>
                        <td style={{ fontWeight: 700 }}>{rw.rework_number}</td>
                        <td className="num">{formatQty(rw.rework_qty, order.unit_code)}</td>
                        <td className="num">{formatQty(rw.pending_reinspection_qty, order.unit_code)}</td>
                        <td>{rw.defect_notes}</td>
                        <td><StatusBadge status={rw.status} /></td>
                        <td>
                          <div className="row-actions">
                            {rw.status === 'Pending Rework' && hasRole('Production') && (
                              <button type="button" className="btn btn-secondary btn-sm" onClick={() => completeRework(rw.id)}>Mark Rework Done</button>
                            )}
                            {rw.status === 'Ready for Reinspection' && hasRole('QC') && (
                              <button type="button" className="btn btn-primary btn-sm" onClick={() => reinspectRework(rw.id, rw.pending_reinspection_qty)}>
                                Reinspect &amp; Accept ({rw.pending_reinspection_qty})
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="card">
            <div className="card-header"><h3 className="card-title">QC Inspection History</h3></div>
            <div className="table-wrap">
              <table className="erp-table">
                <thead><tr><th>QC #</th><th>Type</th><th>Inspected</th><th>Accepted</th><th>Rejected</th><th>Checks</th><th>Notes</th></tr></thead>
                <tbody>
                  {order.qc_summary.inspections.map((q) => (
                    <tr key={q.id}>
                      <td style={{ fontWeight: 700 }}>{q.qc_number}</td>
                      <td>{q.is_reinspection ? <span className="badge badge-blue">Reinspection</span> : 'Initial'}</td>
                      <td className="num">{q.inspected_qty}</td>
                      <td className="num" style={{ color: '#15803d', fontWeight: 700 }}>{q.accepted_qty}</td>
                      <td className="num" style={{ color: Number(q.rejected_qty) > 0 ? '#C2410C' : undefined }}>{q.rejected_qty}</td>
                      <td>{q.dimensions_ok ? 'Dim✓ ' : 'Dim✗ '}{q.finish_ok ? 'Finish✓ ' : 'Finish✗ '}{q.wheel_fitment_ok ? 'Wheels✓' : 'Wheels✗'}</td>
                      <td>{q.defect_notes || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: DISPATCH */}
      {tab === 'dispatch' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="kpi-grid">
            <div className="kpi-card"><div className="kpi-label">QC Cleared</div><div className="kpi-value num">{formatQty(order.dispatch_summary.qc_accepted_qty, order.unit_code)}</div></div>
            <div className="kpi-card"><div className="kpi-label">Ready to Ship</div><div className="kpi-value num">{formatQty(order.dispatch_summary.ready_to_ship_qty, order.unit_code)}</div></div>
            <div className="kpi-card"><div className="kpi-label">Shipped to Date</div><div className="kpi-value num">{formatQty(order.dispatch_summary.shipped_qty, order.unit_code)}</div></div>
            <div className="kpi-card"><div className="kpi-label">Remaining Open Order</div><div className="kpi-value num">{formatQty(order.dispatch_summary.open_order_qty, order.unit_code)}</div></div>
          </div>

          {hasRole('Dispatch') && (
            <div className="card">
              <div className="card-header"><h2 className="card-title">Create Partial or Full Shipment (QC-Cleared Units Only)</h2></div>
              <form className="card-body" onSubmit={submitShipment} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div className="form-grid">
                  <div className="field"><label>Shipped Quantity (Max ready: {order.dispatch_summary.ready_to_ship_qty})</label><input type="number" step="0.001" className="input" value={shipForm.shipped_qty} onChange={(e) => setShipForm({ ...shipForm, shipped_qty: e.target.value })} required /></div>
                  <div className="field"><label>Vehicle No.</label><input className="input" value={shipForm.vehicle_no} onChange={(e) => setShipForm({ ...shipForm, vehicle_no: e.target.value })} /></div>
                  <div className="field"><label>LR / Docket No.</label><input className="input" value={shipForm.lr_number} onChange={(e) => setShipForm({ ...shipForm, lr_number: e.target.value })} /></div>
                  <div className="field"><label>Transporter</label><input className="input" value={shipForm.carrier_name} onChange={(e) => setShipForm({ ...shipForm, carrier_name: e.target.value })} /></div>
                </div>
                <div><button type="submit" className="btn btn-primary">Dispatch Shipment</button></div>
              </form>
            </div>
          )}

          <div className="card">
            <div className="card-header"><h3 className="card-title">Shipment History</h3></div>
            <div className="table-wrap">
              <table className="erp-table">
                <thead><tr><th>Shipment #</th><th>Qty Shipped</th><th>Vehicle</th><th>LR #</th><th>Transporter</th><th>Status</th><th>Dispatched At</th></tr></thead>
                <tbody>
                  {order.dispatch_summary.shipments.map((s) => (
                    <tr key={s.id}>
                      <td style={{ fontWeight: 700 }}>{s.shipment_number}</td>
                      <td className="num">{formatQty(s.shipped_qty, order.unit_code)}</td>
                      <td>{s.vehicle_no}</td>
                      <td>{s.lr_number}</td>
                      <td>{s.carrier_name}</td>
                      <td><StatusBadge status={s.status} /></td>
                      <td className="num">{new Date(s.dispatched_at).toLocaleString('en-IN')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 6: FINANCE */}
      {tab === 'finance' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="demo-banner">
            <span>DEMO BILLING — Sample bills for walkthrough only (not connected to live Tally or GST portal)</span>
          </div>

          <div className="kpi-grid">
            <div className="kpi-card"><div className="kpi-label">Shipped / Billed Qty</div><div className="kpi-value num">{formatQty(order.finance_summary.shipped_qty)} / {formatQty(order.finance_summary.billed_qty, order.unit_code)}</div></div>
            <div className="kpi-card"><div className="kpi-label">Total Billed (Inc. GST)</div><div className="kpi-value num">{formatINR(order.finance_summary.total_invoiced_inr)}</div></div>
            <div className="kpi-card"><div className="kpi-label">Paid Amount</div><div className="kpi-value num">{formatINR(order.finance_summary.total_paid_inr)}</div></div>
            <div className={`kpi-card ${Number(order.finance_summary.open_balance_inr) > 0 ? 'kpi-alert' : ''}`}><div className="kpi-label">Balance Due</div><div className="kpi-value num">{formatINR(order.finance_summary.open_balance_inr)}</div></div>
          </div>

          {hasRole('Finance') && Number(order.finance_summary.billable_qty) > 0 && (
            <div className="card">
              <div className="card-header"><h2 className="card-title">Create Demo Invoice (Shipped &amp; Unbilled Qty: {order.finance_summary.billable_qty} {order.unit_code})</h2></div>
              <form className="card-body row-actions" onSubmit={createDemoInvoice}>
                <input
                  type="number"
                  step="0.001"
                  className="input"
                  style={{ width: 220 }}
                  placeholder={`Qty (max ${order.finance_summary.billable_qty})`}
                  value={invQty}
                  onChange={(e) => setInvQty(e.target.value)}
                />
                <button type="submit" className="btn btn-primary">Generate Demo Invoice (18% GST)</button>
              </form>
            </div>
          )}

          <div className="card">
            <div className="card-header"><h3 className="card-title">Demo Invoices &amp; Payments</h3></div>
            <div className="table-wrap">
              <table className="erp-table">
                <thead><tr><th>Demo Invoice #</th><th>Billed Qty</th><th>Subtotal</th><th>GST</th><th>Total</th><th>Paid</th><th>Open Balance</th><th>Status</th><th></th></tr></thead>
                <tbody>
                  {order.finance_summary.invoices.map((inv) => (
                    <tr key={inv.id} className={Number(inv.open_balance_inr) > 0 ? 'row-exception' : undefined}>
                      <td style={{ fontWeight: 700 }}>{inv.invoice_number}</td>
                      <td className="num">{formatQty(inv.billed_qty, order.unit_code)}</td>
                      <td className="num">{formatINR(inv.subtotal_inr)}</td>
                      <td className="num">{formatINR(inv.gst_amount_inr)}</td>
                      <td className="num" style={{ fontWeight: 700 }}>{formatINR(inv.total_amount_inr)}</td>
                      <td className="num">{formatINR(inv.paid_amount_inr)}</td>
                      <td className="num" style={{ fontWeight: 700 }}>{formatINR(inv.open_balance_inr)}</td>
                      <td><StatusBadge status={inv.status} /></td>
                      <td>
                        {Number(inv.open_balance_inr) > 0 && hasRole('Finance') && (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => {
                              setPayModal(inv);
                              setPayForm({ amount_inr: inv.open_balance_inr, method: 'NEFT', reference_no: `UTR-${Date.now().toString().slice(-6)}` });
                            }}
                          >
                            Record Payment
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <div className="card-header"><h3 className="card-title">Approved Estimate vs Actual Cost Variance &amp; Margin</h3></div>
            <div className="card-body">
              <div className="table-wrap">
                <table className="erp-table">
                  <thead><tr><th>Cost Head</th><th>Approved Estimate</th><th>Posted Actual</th><th>Variance (Actual - Est)</th></tr></thead>
                  <tbody>
                    <tr><td>Material Cost</td><td className="num">{formatINR(order.finance_summary.cost_comparison.estimated_material_inr)}</td><td className="num">{formatINR(order.finance_summary.cost_comparison.actual_material_inr)}</td><td className="num">{formatINR(order.finance_summary.cost_comparison.variance_material_inr)}</td></tr>
                    <tr><td>Labor Cost</td><td className="num">{formatINR(order.finance_summary.cost_comparison.estimated_labor_inr)}</td><td className="num">{formatINR(order.finance_summary.cost_comparison.actual_labor_inr)}</td><td className="num">{formatINR(order.finance_summary.cost_comparison.variance_labor_inr)}</td></tr>
                    <tr><td>Outside Processing</td><td className="num">{formatINR(order.finance_summary.cost_comparison.estimated_outside_inr)}</td><td className="num">{formatINR(order.finance_summary.cost_comparison.actual_outside_inr)}</td><td className="num">{formatINR(order.finance_summary.cost_comparison.variance_outside_inr)}</td></tr>
                    <tr style={{ fontWeight: 700 }}><td>Total Cost</td><td className="num">{formatINR(order.finance_summary.cost_comparison.estimated_total_inr)}</td><td className="num">{formatINR(order.finance_summary.cost_comparison.actual_total_inr)}</td><td className="num">{formatINR(order.finance_summary.cost_comparison.variance_total_inr)}</td></tr>
                  </tbody>
                </table>
              </div>
              <div style={{ marginTop: 14, padding: 12, borderRadius: 6, backgroundColor: order.finance_summary.margin_ready ? '#ECFDF5' : '#FFF4E8', border: order.finance_summary.margin_ready ? '1px solid #86EFAC' : '1px solid #FDBA74' }}>
                {order.finance_summary.margin_ready ? (
                  <div>
                    <strong>Order Gross Margin: {formatINR(order.finance_summary.margin_inr)} ({order.finance_summary.margin_pct}%)</strong>
                    <div style={{ fontSize: 12, marginTop: 2 }}>{order.finance_summary.margin_note}</div>
                  </div>
                ) : (
                  <div style={{ color: '#C2410C', fontWeight: 600 }}>{order.finance_summary.margin_note}</div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 7: ACTIVITY */}
      {tab === 'activity' && (
        <div className="card">
          <div className="card-header"><h2 className="card-title">Order History &amp; Change Log</h2></div>
          <div className="table-wrap">
            <table className="erp-table">
              <thead><tr><th>Time (IST)</th><th>Updated By</th><th>Record</th><th>Action</th><th>Change</th><th>Note / Reason</th></tr></thead>
              <tbody>
                {auditLogs.map((a) => (
                  <tr key={a.id}>
                    <td className="num">{new Date(a.timestamp).toLocaleString('en-IN')}</td>
                    <td>{a.actor_username} ({a.actor_role})</td>
                    <td>{a.entity_type} · {a.entity_label}</td>
                    <td style={{ fontWeight: 600 }}>{a.action}</td>
                    <td>{a.previous_state ? `${a.previous_state} -> ` : ''}{a.new_state}</td>
                    <td>{a.reason || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODAL: Stock Movement / Reserve */}
      <Modal
        open={Boolean(moveModal)}
        onClose={() => setMoveModal(null)}
        title={moveModal ? `${moveModal.type}: ${moveModal.row.item_code} (${moveModal.row.item_name})` : ''}
      >
        <form onSubmit={submitStockMove} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {moveModal && moveModal.type !== 'RESERVE' && (
            <div className="field">
              <label>Movement Type</label>
              <select
                className="select"
                value={moveModal.type}
                onChange={(e) => setMoveModal({ ...moveModal, type: e.target.value as 'ISSUE' | 'CONSUMPTION' | 'SCRAP' | 'RETURN' })}
              >
                <option value="ISSUE">Issue from Stores to Work Order</option>
                <option value="CONSUMPTION">Shop-Floor Usage (Consumption)</option>
                <option value="SCRAP">Shop-Floor Scrap</option>
                <option value="RETURN">Return Usable Stock to Stores</option>
              </select>
            </div>
          )}
          <div className="field">
            <label>Quantity ({moveModal?.row.unit_code})</label>
            <input type="number" step="0.001" min="0.001" className="input" value={moveQty} onChange={(e) => setMoveQty(e.target.value)} required />
          </div>
          {moveModal?.type !== 'RESERVE' && (
            <div className="field">
              <label>Reference / Notes</label>
              <input className="input" value={moveReason} onChange={(e) => setMoveReason(e.target.value)} placeholder="Operation or issue slip reference" />
            </div>
          )}
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setMoveModal(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Confirm {moveModal?.type}</button>
          </div>
        </form>
      </Modal>

      {/* MODAL: Record Payment */}
      <Modal open={Boolean(payModal)} onClose={() => setPayModal(null)} title={`Record Payment — ${payModal?.invoice_number}`}>
        <form onSubmit={submitPayment} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="field"><label>Amount (INR) — Open Balance: {formatINR(payModal?.open_balance_inr)}</label><input type="number" step="0.01" className="input" value={payForm.amount_inr} onChange={(e) => setPayForm({ ...payForm, amount_inr: e.target.value })} required /></div>
          <div className="form-grid">
            <div className="field">
              <label>Payment Method</label>
              <select className="select" value={payForm.method} onChange={(e) => setPayForm({ ...payForm, method: e.target.value })}>
                <option value="NEFT">NEFT</option>
                <option value="RTGS">RTGS</option>
                <option value="UPI">UPI</option>
                <option value="Cheque">Cheque</option>
              </select>
            </div>
            <div className="field"><label>UTR / Reference No.</label><input className="input" value={payForm.reference_no} onChange={(e) => setPayForm({ ...payForm, reference_no: e.target.value })} /></div>
          </div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setPayModal(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Post Payment</button>
          </div>
        </form>
      </Modal>

      {/* MODAL: Update Operation Hours / Cost */}
      <Modal open={Boolean(opModal)} onClose={() => setOpModal(null)} title={`Operation Progress & Cost — ${opModal?.name}`}>
        <form onSubmit={submitOpEdit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="form-grid">
            <div className="field"><label>Completed Qty</label><input type="number" step="0.001" min="0" className="input" value={opModal?.completed_qty || ''} onChange={(e) => opModal && setOpModal({ ...opModal, completed_qty: e.target.value })} required /></div>
            <div className="field"><label>Labor Hours</label><input type="number" step="0.25" min="0" className="input" value={opModal?.labor_hours || ''} onChange={(e) => opModal && setOpModal({ ...opModal, labor_hours: e.target.value })} required /></div>
            <div className="field"><label>Outside Processing Cost (INR)</label><input type="number" step="0.01" min="0" className="input" value={opModal?.outside_processing_cost_inr || ''} onChange={(e) => opModal && setOpModal({ ...opModal, outside_processing_cost_inr: e.target.value })} required /></div>
          </div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setOpModal(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Save Operation</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
