import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, PackageCheck, Plus } from 'lucide-react';
import { api, newIdempotencyKey } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { EmptyState, ErrorBanner, LoadingState, Modal, PageHeader, StatusBadge, formatINR, formatQty } from '../components/UI';
import type { MaterialAlertItem, ProjectSummary } from '../types/erp';

interface PurchaseRequestItem {
  id: number;
  pr_number: string;
  item: number;
  item_code: string;
  item_name: string;
  unit_code: string;
  requested_qty: string;
  project: number | null;
  project_code: string;
  project_title: string;
  sales_order: number | null;
  order_number: string;
  preferred_vendor: number | null;
  vendor_code: string;
  vendor_name: string;
  needed_by_date: string | null;
  reason: string;
  status: string;
}

interface PurchaseOrderItem {
  id: number;
  po_number: string;
  vendor: number;
  vendor_code: string;
  vendor_name: string;
  project: number | null;
  project_code: string;
  project_title: string;
  promised_date: string | null;
  status: string;
  notes: string;
  lines: Array<{
    id: number;
    item: number;
    item_code: string;
    item_name: string;
    unit_code: string;
    ordered_qty: string;
    received_qty: string;
    open_qty: string;
    unit_price_inr: string;
    sales_order: number | null;
    order_number: string;
  }>;
  receipts: Array<{
    id: number;
    grn_number: string;
    received_at: string;
    location_name: string;
  }>;
}

export function PurchasingPage() {
  const { hasRole } = useAuth();
  const { showSuccess, showError } = useToast();

  const [alerts, setAlerts] = useState<MaterialAlertItem[]>([]);
  const [prs, setPrs] = useState<PurchaseRequestItem[]>([]);
  const [pos, setPos] = useState<PurchaseOrderItem[]>([]);
  const [vendors, setVendors] = useState<Array<{ id: number; code: string; name: string }>>([]);
  const [items, setItems] = useState<Array<{ id: number; code: string; name: string; unit_code: string; standard_cost_inr: string; preferred_vendor: number | null }>>([]);
  const [orders, setOrders] = useState<Array<{ id: number; order_number: string; title: string; project: number; project_code: string }>>([]);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [prModal, setPrModal] = useState(false);
  const [prForm, setPrForm] = useState({ item: '', requested_qty: '', preferred_vendor: '', project: '', sales_order: '', needed_by_date: '', reason: '' });

  const [convertPrModal, setConvertPrModal] = useState<PurchaseRequestItem | null>(null);
  const [convertForm, setConvertForm] = useState({ vendor: '', project: '', promised_date: '', unit_price_inr: '', notes: '' });

  const [poModal, setPoModal] = useState(false);
  const [poForm, setPoForm] = useState({ vendor: '', project: '', item: '', ordered_qty: '', unit_price_inr: '', sales_order: '', promised_date: '', notes: '' });

  const [grnModal, setGrnModal] = useState<PurchaseOrderItem | null>(null);
  const [grnQtys, setGrnQtys] = useState<Record<number, string>>({});
  const [autoReserve, setAutoReserve] = useState(false);

  const loadPurchasing = useCallback(async () => {
    setError('');
    try {
      const [alts, prList, poList, vndList, itmList, ordList, prjList] = await Promise.all([
        api.get<MaterialAlertItem[]>('/inventory/alerts/?status=Open'),
        api.get<PurchaseRequestItem[]>('/purchasing/requests/'),
        api.get<PurchaseOrderItem[]>('/purchasing/orders/'),
        api.get<Array<{ id: number; code: string; name: string }>>('/masters/vendors/'),
        api.get<Array<{ id: number; code: string; name: string; unit_code: string; standard_cost_inr: string; preferred_vendor: number | null }>>('/masters/items/'),
        api.get<Array<{ id: number; order_number: string; title: string; project: number; project_code: string }>>('/sales/orders/'),
        api.get<ProjectSummary[]>('/projects/list/'),
      ]);
      setAlerts(alts.filter((a) => a.owner_role === 'Purchase'));
      setPrs(prList);
      setPos(poList);
      setVendors(vndList);
      setItems(itmList);
      setOrders(ordsFix(ordList));
      setProjects(prjList);
      if (vndList[0]) {
        setPoForm((f) => ({ ...f, vendor: f.vendor || String(vndList[0].id) }));
        setPrForm((f) => ({ ...f, preferred_vendor: f.preferred_vendor || String(vndList[0].id) }));
      }
      if (itmList[0]) {
        setPoForm((f) => ({ ...f, item: f.item || String(itmList[0].id), unit_price_inr: f.unit_price_inr || itmList[0].standard_cost_inr }));
        setPrForm((f) => ({ ...f, item: f.item || String(itmList[0].id) }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load purchasing workspace.');
    } finally {
      setLoading(false);
    }
  }, []);

  function ordsFix<T>(list: T): T {
    return list;
  }

  useEffect(() => {
    loadPurchasing();
  }, [loadPurchasing]);

  async function createDraftPr(alert: MaterialAlertItem) {
    try {
      const pr = await api.post<PurchaseRequestItem>('/purchasing/requests/', { alert_id: alert.id });
      showSuccess(`Draft Purchase Request ${pr.pr_number} created for ${pr.requested_qty} ${pr.unit_code}.`);
      loadPurchasing();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to create PR');
    }
  }

  async function createManualPr(e: React.FormEvent) {
    e.preventDefault();
    try {
      const pr = await api.post<PurchaseRequestItem>('/purchasing/requests/', {
        item: Number(prForm.item),
        requested_qty: prForm.requested_qty,
        preferred_vendor: prForm.preferred_vendor ? Number(prForm.preferred_vendor) : null,
        project: prForm.project ? Number(prForm.project) : null,
        sales_order: prForm.sales_order ? Number(prForm.sales_order) : null,
        needed_by_date: prForm.needed_by_date || null,
        reason: prForm.reason,
      });
      showSuccess(`Purchase Request ${pr.pr_number} created.`);
      setPrModal(false);
      setPrForm((f) => ({ ...f, requested_qty: '', reason: '' }));
      loadPurchasing();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to create PR');
    }
  }

  async function approvePr(prId: number) {
    try {
      await api.post(`/purchasing/requests/${prId}/approve/`, {});
      showSuccess('Purchase Request approved.');
      loadPurchasing();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'PR approval failed');
    }
  }

  function openConvertPrModal(pr: PurchaseRequestItem) {
    const itm = items.find((i) => i.id === pr.item);
    setConvertForm({
      vendor: String(pr.preferred_vendor || vendors[0]?.id || ''),
      project: pr.project ? String(pr.project) : '',
      promised_date: pr.needed_by_date || '',
      unit_price_inr: itm?.standard_cost_inr || '0.00',
      notes: pr.reason || '',
    });
    setConvertPrModal(pr);
  }

  async function submitConvertPr(e: React.FormEvent) {
    e.preventDefault();
    if (!convertPrModal) return;
    try {
      const po = await api.post<PurchaseOrderItem>(`/purchasing/requests/${convertPrModal.id}/convert_to_po/`, {
        vendor: Number(convertForm.vendor),
        project: convertForm.project ? Number(convertForm.project) : null,
        promised_date: convertForm.promised_date || null,
        unit_price_inr: convertForm.unit_price_inr,
        notes: convertForm.notes,
      });
      showSuccess(`Purchase Order ${po.po_number} issued to ${po.vendor_name}.`);
      setConvertPrModal(null);
      loadPurchasing();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to convert PR to PO');
    }
  }

  async function createDirectPo(e: React.FormEvent) {
    e.preventDefault();
    try {
      const po = await api.post<PurchaseOrderItem>('/purchasing/orders/', {
        vendor: Number(poForm.vendor),
        project: poForm.project ? Number(poForm.project) : null,
        promised_date: poForm.promised_date || null,
        notes: poForm.notes,
        lines: [
          {
            item: Number(poForm.item),
            ordered_qty: poForm.ordered_qty,
            unit_price_inr: poForm.unit_price_inr,
            sales_order: poForm.sales_order ? Number(poForm.sales_order) : null,
          },
        ],
      });
      showSuccess(`Purchase Order ${po.po_number} issued.`);
      setPoModal(false);
      setPoForm((f) => ({ ...f, ordered_qty: '', notes: '' }));
      loadPurchasing();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to create PO');
    }
  }

  async function submitGrn(e: React.FormEvent) {
    e.preventDefault();
    if (!grnModal) return;
    const lines = grnModal.lines
      .filter((l) => Number(l.open_qty) > 0 && Number(grnQtys[l.id] || 0) > 0)
      .map((l) => ({ po_line: l.id, accepted_qty: grnQtys[l.id], rejected_qty: '0' }));
    if (lines.length === 0) {
      showError('Enter accepted quantity for at least one open PO line.');
      return;
    }
    try {
      const grn = await api.post<{ grn_number: string }>(
        `/purchasing/orders/${grnModal.id}/receive_goods/`,
        { lines, auto_reserve: autoReserve },
        newIdempotencyKey('grn')
      );
      showSuccess(`Goods Receipt ${grn.grn_number} posted! Stock added and shortages refreshed.`);
      setGrnModal(null);
      loadPurchasing();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Goods receipt failed');
    }
  }

  return (
    <div>
      <PageHeader
        title="Purchasing &amp; Receiving Materials"
        subtitle="Turn material shortages into purchase requests, place orders with suppliers, and record incoming deliveries."
        actions={
          hasRole('Purchase') && (
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setPrModal(true)}>
                <Plus size={16} /> New Purchase Request
              </button>
              <button type="button" className="btn btn-primary" onClick={() => setPoModal(true)}>
                <Plus size={16} /> New Purchase Order
              </button>
            </>
          )
        }
      />

      {error && <ErrorBanner message={error} onRetry={loadPurchasing} />}

      {loading ? (
        <LoadingState label="Loading purchasing records..." />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {/* Open Purchasing Alerts */}
          <div className="card">
            <div className="card-header">
              <h2 className="card-title">Open Purchasing Shortages &amp; Replenishment Alerts ({alerts.length})</h2>
            </div>
            {alerts.length === 0 ? (
              <div className="card-body">
                <EmptyState title="No open material shortages" description="All active work order demands and minimum stock levels are covered." />
              </div>
            ) : (
              <div className="table-wrap">
                <table className="erp-table">
                  <thead><tr><th>Alert Type</th><th>Item</th><th>Order / WO</th><th>Short / Reorder Qty</th><th>Preferred Vendor</th><th>Next Action</th><th></th></tr></thead>
                  <tbody>
                    {alerts.map((a) => (
                      <tr key={a.id} className="row-exception">
                        <td><StatusBadge status={a.alert_label} /></td>
                        <td><strong>{a.item_code}</strong> — {a.item_name}</td>
                        <td>{a.sales_order ? <Link to={`/orders/${a.sales_order}?tab=materials`}>{a.order_number} ({a.wo_number})</Link> : 'Min-Stock Replenishment'}</td>
                        <td className="num"><span className="badge badge-orange">{formatQty(a.quantity_needed, a.unit_code)}</span></td>
                        <td>{a.preferred_vendor_name || '—'}</td>
                        <td>{a.next_action}</td>
                        <td>
                          {hasRole('Purchase') && (
                            <button type="button" className="btn btn-primary btn-sm" onClick={() => createDraftPr(a)}>
                              Create Purchase Request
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

          {/* Purchase Requests */}
          <div className="card">
            <div className="card-header"><h2 className="card-title">Purchase Requests</h2></div>
            {prs.length === 0 ? (
              <div className="card-body"><div className="muted">No purchase requests created yet.</div></div>
            ) : (
              <div className="table-wrap">
                <table className="erp-table">
                  <thead><tr><th>PR #</th><th>Item</th><th>Qty</th><th>Project</th><th>Linked Order</th><th>Preferred Vendor</th><th>Reason</th><th>Status</th><th>Actions</th></tr></thead>
                  <tbody>
                    {prs.map((pr) => (
                      <tr key={pr.id}>
                        <td style={{ fontWeight: 700 }}>{pr.pr_number}</td>
                        <td><strong>{pr.item_code}</strong> — {pr.item_name}</td>
                        <td className="num">{formatQty(pr.requested_qty, pr.unit_code)}</td>
                        <td>
                          {pr.project ? (
                            <Link to={`/projects/${pr.project}`}>{pr.project_code} — {pr.project_title}</Link>
                          ) : '—'}
                        </td>
                        <td>{pr.order_number || 'General Stock'}</td>
                        <td>{pr.vendor_code ? `${pr.vendor_code} — ${pr.vendor_name}` : '—'}</td>
                        <td>{pr.reason || '—'}</td>
                        <td><StatusBadge status={pr.status} /></td>
                        <td>
                          <div className="row-actions">
                            {pr.status === 'Draft' && hasRole('Purchase') && (
                              <button type="button" className="btn btn-primary btn-sm" onClick={() => approvePr(pr.id)}>
                                <Check size={13} /> Approve Request
                              </button>
                            )}
                            {pr.status === 'Approved' && hasRole('Purchase') && (
                              <button type="button" className="btn btn-primary btn-sm" onClick={() => openConvertPrModal(pr)}>
                                Create Purchase Order
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Purchase Orders & Partial Goods Receipts */}
          <div className="card">
            <div className="card-header"><h2 className="card-title">Purchase Orders &amp; Incoming Deliveries</h2></div>
            {pos.length === 0 ? (
              <div className="card-body"><div className="muted">No purchase orders issued yet.</div></div>
            ) : (
              <div className="table-wrap">
                <table className="erp-table">
                  <thead><tr><th>PO #</th><th>Vendor</th><th>Assigned Project</th><th>Promised Date</th><th>Lines (Ordered / Received / Open)</th><th>Status</th><th>Actions</th></tr></thead>
                  <tbody>
                    {pos.map((po) => (
                      <tr key={po.id}>
                        <td style={{ fontWeight: 700 }}>{po.po_number}</td>
                        <td><strong>{po.vendor_code}</strong> — {po.vendor_name}</td>
                        <td>
                          {po.project ? (
                            <Link to={`/projects/${po.project}`} style={{ fontWeight: 600 }}>
                              {po.project_code} — {po.project_title}
                            </Link>
                          ) : (
                            <span className="muted">General Stock</span>
                          )}
                        </td>
                        <td className="num">{po.promised_date || '—'}</td>
                        <td>
                          {po.lines.map((l) => (
                            <div key={l.id} style={{ fontSize: 12 }}>
                              <strong>{l.item_code}</strong>: Ordered {formatQty(l.ordered_qty)} · Rcvd {formatQty(l.received_qty)} · Open <strong>{formatQty(l.open_qty, l.unit_code)}</strong>
                              {l.order_number ? ` (${l.order_number})` : ''} · {formatINR(l.unit_price_inr)}/{l.unit_code}
                            </div>
                          ))}
                        </td>
                        <td><StatusBadge status={po.status} /></td>
                        <td>
                          {po.status !== 'Received' && po.status !== 'Cancelled' && hasRole('Purchase', 'Stores') && (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => {
                                const init: Record<number, string> = {};
                                po.lines.forEach((l) => {
                                  if (Number(l.open_qty) > 0) init[l.id] = l.open_qty;
                                });
                                setGrnQtys(init);
                                setAutoReserve(false);
                                setGrnModal(po);
                              }}
                            >
                              <PackageCheck size={14} /> Receive Delivery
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
      )}

      {/* Modal: Manual PR */}
      <Modal open={prModal} onClose={() => setPrModal(false)} title="Create Purchase Request">
        <form onSubmit={createManualPr} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="form-grid">
            <div className="field">
              <label>Item</label>
              <select
                className="select"
                value={prForm.item}
                onChange={(e) => {
                  const itm = items.find((i) => String(i.id) === e.target.value);
                  setPrForm({
                    ...prForm,
                    item: e.target.value,
                    preferred_vendor: itm?.preferred_vendor ? String(itm.preferred_vendor) : prForm.preferred_vendor,
                  });
                }}
              >
                {items.map((i) => <option key={i.id} value={i.id}>{i.code} — {i.name} ({i.unit_code})</option>)}
              </select>
            </div>
            <div className="field"><label>Requested Qty</label><input type="number" step="0.001" min="0.001" className="input" value={prForm.requested_qty} onChange={(e) => setPrForm({ ...prForm, requested_qty: e.target.value })} required /></div>
          </div>
          <div className="form-grid">
            <div className="field">
              <label>Preferred Vendor</label>
              <select className="select" value={prForm.preferred_vendor} onChange={(e) => setPrForm({ ...prForm, preferred_vendor: e.target.value })}>
                <option value="">Select vendor</option>
                {vendors.map((v) => <option key={v.id} value={v.id}>{v.code} — {v.name}</option>)}
              </select>
            </div>
            <div className="field"><label>Needed By Date</label><input type="date" className="input" value={prForm.needed_by_date} onChange={(e) => setPrForm({ ...prForm, needed_by_date: e.target.value })} /></div>
          </div>
          <div className="form-grid">
            <div className="field">
              <label>Assign to Project (Optional)</label>
              <select className="select" value={prForm.project} onChange={(e) => setPrForm({ ...prForm, project: e.target.value })}>
                <option value="">General Stock / Unassigned</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.project_code} — {p.title}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Link to Sales Order (Optional)</label>
              <select
                className="select"
                value={prForm.sales_order}
                onChange={(e) => {
                  const ord = orders.find((o) => String(o.id) === e.target.value);
                  setPrForm({
                    ...prForm,
                    sales_order: e.target.value,
                    project: ord ? String(ord.project) : prForm.project,
                  });
                }}
              >
                <option value="">None</option>
                {orders.map((o) => <option key={o.id} value={o.id}>{o.order_number} — {o.title} ({o.project_code})</option>)}
              </select>
            </div>
          </div>
          <div className="field"><label>Reason / Notes</label><input className="input" value={prForm.reason} onChange={(e) => setPrForm({ ...prForm, reason: e.target.value })} /></div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setPrModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Create Purchase Request</button>
          </div>
        </form>
      </Modal>

      {/* Modal: Convert PR to PO */}
      <Modal open={Boolean(convertPrModal)} onClose={() => setConvertPrModal(null)} title={`Convert ${convertPrModal?.pr_number} to Purchase Order`}>
        <form onSubmit={submitConvertPr} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="form-grid">
            <div className="field">
              <label>Vendor</label>
              <select className="select" value={convertForm.vendor} onChange={(e) => setConvertForm({ ...convertForm, vendor: e.target.value })} required>
                {vendors.map((v) => <option key={v.id} value={v.id}>{v.code} — {v.name}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Assign to Project</label>
              <select className="select" value={convertForm.project} onChange={(e) => setConvertForm({ ...convertForm, project: e.target.value })}>
                <option value="">General Stock / Unassigned</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.project_code} — {p.title}</option>)}
              </select>
            </div>
          </div>
          <div className="form-grid">
            <div className="field"><label>Promised Supplier Date</label><input type="date" className="input" value={convertForm.promised_date} onChange={(e) => setConvertForm({ ...convertForm, promised_date: e.target.value })} /></div>
            <div className="field"><label>Unit Price (INR)</label><input type="number" step="0.01" className="input" value={convertForm.unit_price_inr} onChange={(e) => setConvertForm({ ...convertForm, unit_price_inr: e.target.value })} required /></div>
          </div>
          <div className="field"><label>PO Notes</label><input className="input" value={convertForm.notes} onChange={(e) => setConvertForm({ ...convertForm, notes: e.target.value })} /></div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setConvertPrModal(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Issue Purchase Order</button>
          </div>
        </form>
      </Modal>

      {/* Modal: Direct PO */}
      <Modal open={poModal} onClose={() => setPoModal(false)} title="Create Direct Purchase Order">
        <form onSubmit={createDirectPo} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="form-grid">
            <div className="field">
              <label>Vendor</label>
              <select className="select" value={poForm.vendor} onChange={(e) => setPoForm({ ...poForm, vendor: e.target.value })} required>
                {vendors.map((v) => <option key={v.id} value={v.id}>{v.code} — {v.name}</option>)}
              </select>
            </div>
            <div className="field"><label>Promised Date</label><input type="date" className="input" value={poForm.promised_date} onChange={(e) => setPoForm({ ...poForm, promised_date: e.target.value })} /></div>
          </div>
          <div className="form-grid">
            <div className="field">
              <label>Item</label>
              <select
                className="select"
                value={poForm.item}
                onChange={(e) => {
                  const itm = items.find((i) => String(i.id) === e.target.value);
                  setPoForm({
                    ...poForm,
                    item: e.target.value,
                    unit_price_inr: itm?.standard_cost_inr || poForm.unit_price_inr,
                    vendor: itm?.preferred_vendor ? String(itm.preferred_vendor) : poForm.vendor,
                  });
                }}
              >
                {items.map((i) => <option key={i.id} value={i.id}>{i.code} — {i.name} ({i.unit_code})</option>)}
              </select>
            </div>
            <div className="field"><label>Ordered Qty</label><input type="number" step="0.001" min="0.001" className="input" value={poForm.ordered_qty} onChange={(e) => setPoForm({ ...poForm, ordered_qty: e.target.value })} required /></div>
            <div className="field"><label>Unit Price (INR)</label><input type="number" step="0.01" className="input" value={poForm.unit_price_inr} onChange={(e) => setPoForm({ ...poForm, unit_price_inr: e.target.value })} required /></div>
          </div>
          <div className="form-grid">
            <div className="field">
              <label>Assign to Project (Optional)</label>
              <select className="select" value={poForm.project} onChange={(e) => setPoForm({ ...poForm, project: e.target.value })}>
                <option value="">General Stores Stock</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.project_code} — {p.title}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Link to Sales Order (Optional)</label>
              <select
                className="select"
                value={poForm.sales_order}
                onChange={(e) => {
                  const ord = orders.find((o) => String(o.id) === e.target.value);
                  setPoForm({
                    ...poForm,
                    sales_order: e.target.value,
                    project: ord ? String(ord.project) : poForm.project,
                  });
                }}
              >
                <option value="">General Stores Stock</option>
                {orders.map((o) => <option key={o.id} value={o.id}>{o.order_number} — {o.title} ({o.project_code})</option>)}
              </select>
            </div>
          </div>
          <div className="field"><label>Notes</label><input className="input" value={poForm.notes} onChange={(e) => setPoForm({ ...poForm, notes: e.target.value })} /></div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setPoModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Issue Purchase Order</button>
          </div>
        </form>
      </Modal>

      {/* Modal: Receive Goods */}
      <Modal open={Boolean(grnModal)} onClose={() => setGrnModal(null)} title={`Receive Delivery — ${grnModal?.po_number}`}>
        <form onSubmit={submitGrn} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {grnModal?.lines.filter((l) => Number(l.open_qty) > 0).map((l) => (
            <div key={l.id} className="field">
              <label>{l.item_code} — {l.item_name} (Open: {formatQty(l.open_qty, l.unit_code)})</label>
              <input
                type="number"
                step="0.001"
                min="0"
                max={l.open_qty}
                className="input"
                value={grnQtys[l.id] || ''}
                onChange={(e) => setGrnQtys({ ...grnQtys, [l.id]: e.target.value })}
              />
            </div>
          ))}
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <input type="checkbox" checked={autoReserve} onChange={(e) => setAutoReserve(e.target.checked)} />
            Automatically reserve received stock for the linked Sales Order
          </label>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setGrnModal(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Save Received Stock</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
