import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, ShieldAlert } from 'lucide-react';
import { api, newIdempotencyKey } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { EmptyState, ErrorBanner, LoadingState, Modal, PageHeader, StatusBadge, formatQty } from '../components/UI';
import type { MaterialAlertItem, WorkOrderData } from '../types/erp';

interface BalanceRow {
  id: number;
  item: number;
  item_code: string;
  item_name: string;
  unit_code: string;
  min_stock: string;
  reorder_qty: string;
  store_location: number;
  location_name: string;
  quantity_on_hand: string;
  reserved_total: string;
  unreserved_available: string;
}

interface MovementRow {
  id: number;
  movement_type: string;
  item_code: string;
  item_name: string;
  quantity: string;
  unit_code: string;
  from_location_name: string;
  to_location_name: string;
  wo_number: string;
  order_number: string;
  reference_number: string;
  reason: string;
  created_by_name: string;
  approved_by_name: string;
  created_at: string;
}

interface AdjRow {
  id: number;
  item_code: string;
  item_name: string;
  unit_code: string;
  location_name: string;
  direction: string;
  quantity: string;
  reason: string;
  status: string;
  requested_by_name: string;
  approved_by_name: string;
}

export function StoresPage() {
  const { hasRole } = useAuth();
  const { showSuccess, showError } = useToast();

  const [balances, setBalances] = useState<BalanceRow[]>([]);
  const [movements, setMovements] = useState<MovementRow[]>([]);
  const [alerts, setAlerts] = useState<MaterialAlertItem[]>([]);
  const [adjustments, setAdjustments] = useState<AdjRow[]>([]);
  const [workOrders, setWorkOrders] = useState<WorkOrderData[]>([]);
  const [items, setItems] = useState<Array<{ id: number; code: string; name: string; unit: number; unit_code: string; default_location: number }>>([]);
  const [locations, setLocations] = useState<Array<{ id: number; name: string; location_type: string }>>([]);
  const [orders, setOrders] = useState<Array<{ id: number; order_number: string; title: string; project_code: string }>>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [moveModal, setMoveModal] = useState(false);
  const [adjModal, setAdjModal] = useState(false);
  const [resModal, setResModal] = useState(false);

  const [moveForm, setMoveForm] = useState({
    movement_type: 'ISSUE',
    item: '',
    quantity: '',
    store_location: '',
    work_order: '',
    reference_number: '',
    reason: '',
  });
  const [adjForm, setAdjForm] = useState({ item: '', store_location: '', direction: 'DECREASE', quantity: '', reason: '' });
  const [resForm, setResForm] = useState({ sales_order: '', item: '', quantity: '', store_location: '' });

  const loadStores = useCallback(async () => {
    setError('');
    try {
      const [bal, mvs, alts, adjs, wos, itms, locs, ords] = await Promise.all([
        api.get<BalanceRow[]>('/inventory/balances/'),
        api.get<MovementRow[]>('/inventory/movements/'),
        api.get<MaterialAlertItem[]>('/inventory/alerts/?status=Open'),
        api.get<AdjRow[]>('/inventory/adjustments/'),
        api.get<WorkOrderData[]>('/production/work-orders/'),
        api.get<Array<{ id: number; code: string; name: string; unit: number; unit_code: string; default_location: number }>>('/masters/items/'),
        api.get<Array<{ id: number; name: string; location_type: string }>>('/masters/locations/'),
        api.get<Array<{ id: number; order_number: string; title: string; project_code: string }>>('/sales/orders/'),
      ]);
      setBalances(bal);
      setMovements(mvs);
      setAlerts(alts);
      setAdjustments(adjs);
      setWorkOrders(wos);
      setItems(itms);
      setLocations(locs);
      setOrders(ords);
      if (itms[0]) {
        setMoveForm((f) => ({ ...f, item: f.item || String(itms[0].id), store_location: f.store_location || String(itms[0].default_location) }));
        setAdjForm((f) => ({ ...f, item: f.item || String(itms[0].id), store_location: f.store_location || String(itms[0].default_location) }));
        setResForm((f) => ({ ...f, item: f.item || String(itms[0].id), store_location: f.store_location || String(itms[0].default_location) }));
      }
      if (wos[0]) setMoveForm((f) => ({ ...f, work_order: f.work_order || String(wos[0].id) }));
      if (ords[0]) setResForm((f) => ({ ...f, sales_order: f.sales_order || String(ords[0].id) }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load stores data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStores();
  }, [loadStores]);

  async function submitMovement(e: React.FormEvent) {
    e.preventDefault();
    try {
      const itm = items.find((i) => String(i.id) === moveForm.item);
      await api.post(
        '/inventory/movements/',
        {
          movement_type: moveForm.movement_type,
          item: Number(moveForm.item),
          quantity: moveForm.quantity,
          unit: itm?.unit,
          store_location: Number(moveForm.store_location),
          work_order: moveForm.movement_type === 'RECEIPT' ? null : (moveForm.work_order ? Number(moveForm.work_order) : null),
          reference_number: moveForm.reference_number,
          reason: moveForm.reason,
        },
        newIdempotencyKey('stores-mv')
      );
      showSuccess(`Stock ${moveForm.movement_type} posted and alerts refreshed.`);
      setMoveModal(false);
      setMoveForm((f) => ({ ...f, quantity: '', reference_number: '', reason: '' }));
      loadStores();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Stock movement rejected');
    }
  }

  async function submitReservation(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.post('/inventory/reservations/', {
        sales_order: Number(resForm.sales_order),
        item: Number(resForm.item),
        store_location: Number(resForm.store_location),
        quantity: resForm.quantity,
      });
      showSuccess('Stock reserved to sales order.');
      setResModal(false);
      loadStores();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Reservation failed');
    }
  }

  async function submitAdjustmentReq(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.post('/inventory/adjustments/', {
        item: Number(adjForm.item),
        store_location: Number(adjForm.store_location),
        direction: adjForm.direction,
        quantity: adjForm.quantity,
        reason: adjForm.reason,
      });
      showSuccess('Physical count adjustment submitted for Owner approval.');
      setAdjModal(false);
      setAdjForm((f) => ({ ...f, quantity: '', reason: '' }));
      loadStores();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Adjustment request failed');
    }
  }

  async function decideAdjustment(adjId: number, action: 'approve' | 'reject') {
    try {
      await api.post(`/inventory/adjustments/${adjId}/${action}/`, {});
      showSuccess(`Stock adjustment ${action}d.`);
      loadStores();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to process adjustment');
    }
  }

  const issueAlerts = alerts.filter((a) => a.alert_type === 'STORES_ISSUE');

  return (
    <div>
      <PageHeader
        title="Inventory, Stock &amp; Issue History"
        subtitle="Check stock in stores, issue materials to work orders, reserve stock for customer orders, and request stock count corrections."
        actions={
          <>
            {hasRole('Stores', 'Production') && (
              <button type="button" className="btn btn-primary" onClick={() => setMoveModal(true)}>
                <Plus size={16} /> Issue / Receive Stock
              </button>
            )}
            {hasRole('Stores') && (
              <>
                <button type="button" className="btn btn-secondary" onClick={() => setResModal(true)}>
                  Reserve Stock for Order
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => setAdjModal(true)}>
                  <ShieldAlert size={15} /> Stock Count Correction
                </button>
              </>
            )}
          </>
        }
      />

      {error && <ErrorBanner message={error} onRetry={loadStores} />}

      {loading ? (
        <LoadingState label="Loading stores balances and ledger..." />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {/* Open Stores Material-to-Issue Alerts */}
          {issueAlerts.length > 0 && (
            <div className="card">
              <div className="card-header">
                <h2 className="card-title">Material to Issue Alerts ({issueAlerts.length} Open)</h2>
              </div>
              <div className="table-wrap">
                <table className="erp-table">
                  <thead><tr><th>Material</th><th>Order / WO</th><th>Material to Issue</th><th>Next Action</th><th></th></tr></thead>
                  <tbody>
                    {issueAlerts.map((a) => (
                      <tr key={a.id} className="row-exception">
                        <td><strong>{a.item_code}</strong> — {a.item_name}</td>
                        <td>
                          {a.sales_order ? (
                            <Link to={`/orders/${a.sales_order}?tab=materials`}>{a.order_number} ({a.wo_number})</Link>
                          ) : '—'}
                        </td>
                        <td className="num"><span className="badge badge-orange">{formatQty(a.quantity_needed, a.unit_code)}</span></td>
                        <td>{a.next_action}</td>
                        <td>
                          {hasRole('Stores') && (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => {
                                const itm = items.find((i) => i.id === a.item);
                                setMoveForm({
                                  movement_type: 'ISSUE',
                                  item: String(a.item),
                                  quantity: a.quantity_needed,
                                  store_location: itm ? String(itm.default_location) : '',
                                  work_order: a.work_order ? String(a.work_order) : '',
                                  reference_number: `ISS-${a.wo_number}`,
                                  reason: a.next_action,
                                });
                                setMoveModal(true);
                              }}
                            >
                              Issue Now
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Side-by-side Balances and Ledger */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(460px, 1fr))', gap: 16 }}>
            <div className="card">
              <div className="card-header"><h2 className="card-title">Current Stock Balances</h2></div>
              <div className="table-wrap">
                <table className="erp-table">
                  <thead>
                    <tr><th>Item</th><th>Location</th><th>On Hand</th><th>Reserved</th><th>Unreserved</th><th>Min / Reorder</th></tr>
                  </thead>
                  <tbody>
                    {balances.map((b) => {
                      const low = Number(b.min_stock) > 0 && Number(b.quantity_on_hand) < Number(b.min_stock);
                      return (
                        <tr key={b.id} className={low ? 'row-exception' : undefined}>
                          <td>
                            <div style={{ fontWeight: 600 }}>{b.item_code}</div>
                            <div style={{ fontSize: 12, color: '#475569' }}>{b.item_name}</div>
                          </td>
                          <td>{b.location_name}</td>
                          <td className="num" style={{ fontWeight: 700 }}>{formatQty(b.quantity_on_hand, b.unit_code)}</td>
                          <td className="num">{formatQty(b.reserved_total, b.unit_code)}</td>
                          <td className="num">{formatQty(b.unreserved_available, b.unit_code)}</td>
                          <td className="num">
                            {formatQty(b.min_stock)} / {formatQty(b.reorder_qty, b.unit_code)}
                            {low && <div><span className="badge badge-orange">Below Min</span></div>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="card">
              <div className="card-header"><h2 className="card-title">Recent Stock Activity</h2></div>
              {movements.length === 0 ? (
                <div className="card-body"><EmptyState title="No stock activity yet" description="Incoming deliveries, issues to floor, material usage and returns appear here." /></div>
              ) : (
                <div className="table-wrap">
                  <table className="erp-table">
                    <thead>
                      <tr><th>Type</th><th>Item</th><th>Qty</th><th>WO / Order</th><th>By / Reason</th></tr>
                    </thead>
                    <tbody>
                      {movements.slice(0, 25).map((m) => (
                        <tr key={m.id}>
                          <td><StatusBadge status={m.movement_type} /></td>
                          <td><strong>{m.item_code}</strong></td>
                          <td className="num" style={{ fontWeight: 700 }}>{formatQty(m.quantity, m.unit_code)}</td>
                          <td>{m.wo_number || m.order_number || m.to_location_name || '—'}</td>
                          <td style={{ fontSize: 12 }}>
                            <div>{m.created_by_name} {m.approved_by_name ? `(Appr: ${m.approved_by_name})` : ''}</div>
                            <div className="muted">{m.reason || m.reference_number}</div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* Physical Count Adjustment Requests */}
          {adjustments.length > 0 && (
            <div className="card">
              <div className="card-header"><h3 className="card-title">Stock Count Corrections (Owner Approval Needed)</h3></div>
              <div className="table-wrap">
                <table className="erp-table">
                  <thead><tr><th>Item</th><th>Location</th><th>Adjustment</th><th>Reason</th><th>Requested By</th><th>Status</th><th></th></tr></thead>
                  <tbody>
                    {adjustments.map((a) => (
                      <tr key={a.id} className={a.status === 'Pending' ? 'row-exception' : undefined}>
                        <td><strong>{a.item_code}</strong> — {a.item_name}</td>
                        <td>{a.location_name}</td>
                        <td className="num">{a.direction === 'INCREASE' ? '+' : '-'}{formatQty(a.quantity, a.unit_code)}</td>
                        <td>{a.reason}</td>
                        <td>{a.requested_by_name}</td>
                        <td><StatusBadge status={a.status} /></td>
                        <td>
                          {a.status === 'Pending' && hasRole('Owner') && (
                            <div className="row-actions">
                              <button type="button" className="btn btn-primary btn-sm" onClick={() => decideAdjustment(a.id, 'approve')}>Approve &amp; Post</button>
                              <button type="button" className="btn btn-secondary btn-sm" onClick={() => decideAdjustment(a.id, 'reject')}>Reject</button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modal: Record Stock Movement */}
      <Modal open={moveModal} onClose={() => setMoveModal(false)} title="Issue or Receive Stock">
        <form onSubmit={submitMovement} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="form-grid">
            <div className="field">
              <label>Action Type</label>
              <select className="select" value={moveForm.movement_type} onChange={(e) => setMoveForm({ ...moveForm, movement_type: e.target.value })}>
                <option value="ISSUE">Issue from Stores to Work Order</option>
                <option value="CONSUMPTION">Material Used on Shop Floor</option>
                <option value="SCRAP">Damaged / Scrap Material</option>
                <option value="RETURN">Return Unused Stock to Stores</option>
                <option value="RECEIPT">Add New Stock to Stores</option>
              </select>
            </div>
            <div className="field">
              <label>Item</label>
              <select
                className="select"
                value={moveForm.item}
                onChange={(e) => {
                  const itm = items.find((i) => String(i.id) === e.target.value);
                  setMoveForm({ ...moveForm, item: e.target.value, store_location: itm ? String(itm.default_location) : moveForm.store_location });
                }}
              >
                {items.map((i) => <option key={i.id} value={i.id}>{i.code} — {i.name} ({i.unit_code})</option>)}
              </select>
            </div>
          </div>

          <div className="form-grid">
            <div className="field"><label>Quantity</label><input type="number" step="0.001" min="0.001" className="input" value={moveForm.quantity} onChange={(e) => setMoveForm({ ...moveForm, quantity: e.target.value })} required /></div>
            <div className="field">
              <label>Stores Location</label>
              <select className="select" value={moveForm.store_location} onChange={(e) => setMoveForm({ ...moveForm, store_location: e.target.value })}>
                {locations.filter((l) => l.location_type === 'STORES').map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </div>
            {moveForm.movement_type !== 'RECEIPT' && (
              <div className="field">
                <label>Work Order</label>
                <select className="select" value={moveForm.work_order} onChange={(e) => setMoveForm({ ...moveForm, work_order: e.target.value })} required>
                  {workOrders.map((w) => <option key={w.id} value={w.id}>{w.wo_number} — {w.order_number} ({w.project_code})</option>)}
                </select>
              </div>
            )}
          </div>

          <div className="field"><label>Reference / Reason</label><input className="input" value={moveForm.reason} onChange={(e) => setMoveForm({ ...moveForm, reason: e.target.value })} /></div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setMoveModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Post Movement</button>
          </div>
        </form>
      </Modal>

      {/* Modal: Reserve Stock */}
      <Modal open={resModal} onClose={() => setResModal(false)} title="Reserve Stores Stock to Sales Order">
        <form onSubmit={submitReservation} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="field">
            <label>Sales Order</label>
            <select className="select" value={resForm.sales_order} onChange={(e) => setResForm({ ...resForm, sales_order: e.target.value })}>
              {orders.map((o) => <option key={o.id} value={o.id}>{o.order_number} — {o.title} ({o.project_code})</option>)}
            </select>
          </div>
          <div className="form-grid">
            <div className="field">
              <label>Item</label>
              <select
                className="select"
                value={resForm.item}
                onChange={(e) => {
                  const itm = items.find((i) => String(i.id) === e.target.value);
                  setResForm({ ...resForm, item: e.target.value, store_location: itm ? String(itm.default_location) : resForm.store_location });
                }}
              >
                {items.map((i) => <option key={i.id} value={i.id}>{i.code} — {i.name} ({i.unit_code})</option>)}
              </select>
            </div>
            <div className="field"><label>Quantity to Reserve</label><input type="number" step="0.001" min="0.001" className="input" value={resForm.quantity} onChange={(e) => setResForm({ ...resForm, quantity: e.target.value })} required /></div>
          </div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setResModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Reserve Stock</button>
          </div>
        </form>
      </Modal>

      {/* Modal: Physical Count Adjustment */}
      <Modal open={adjModal} onClose={() => setAdjModal(false)} title="Request Stock Count Correction">
        <form onSubmit={submitAdjustmentReq} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="form-grid">
            <div className="field">
              <label>Item</label>
              <select className="select" value={adjForm.item} onChange={(e) => setAdjForm({ ...adjForm, item: e.target.value })}>
                {items.map((i) => <option key={i.id} value={i.id}>{i.code} — {i.name}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Direction</label>
              <select className="select" value={adjForm.direction} onChange={(e) => setAdjForm({ ...adjForm, direction: e.target.value })}>
                <option value="DECREASE">Decrease (-)</option>
                <option value="INCREASE">Increase (+)</option>
              </select>
            </div>
            <div className="field"><label>Quantity</label><input type="number" step="0.001" min="0.001" className="input" value={adjForm.quantity} onChange={(e) => setAdjForm({ ...adjForm, quantity: e.target.value })} required /></div>
          </div>
          <div className="field"><label>Reason for Count Difference (Required)</label><textarea className="textarea" value={adjForm.reason} onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })} required /></div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setAdjModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Send for Owner Approval</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
