import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, newIdempotencyKey } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { EmptyState, ErrorBanner, LoadingState, PageHeader, StatusBadge, formatQty } from '../components/UI';

interface OrderReadyRow {
  id: number;
  order_number: string;
  customer_name: string;
  title: string;
  quantity: string;
  unit_code: string;
  qc_accepted_qty: string;
  shipped_qty: string;
  status: string;
}

interface ShipmentRow {
  id: number;
  shipment_number: string;
  sales_order: number;
  order_number: string;
  customer_name: string;
  unit_code: string;
  shipped_qty: string;
  vehicle_no: string;
  lr_number: string;
  carrier_name: string;
  status: string;
  dispatched_at: string;
}

export function DispatchPage() {
  const { hasRole } = useAuth();
  const { showSuccess, showError } = useToast();
  const [orders, setOrders] = useState<OrderReadyRow[]>([]);
  const [shipments, setShipments] = useState<ShipmentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ sales_order: '', shipped_qty: '', vehicle_no: 'MH-14-CE-2040', lr_number: 'LR-PUNE-310', carrier_name: 'Sahyadri Freight' });

  const loadDispatch = useCallback(async () => {
    setError('');
    try {
      const [ords, shps] = await Promise.all([
        api.get<OrderReadyRow[]>('/sales/orders/'),
        api.get<ShipmentRow[]>('/logistics/shipments/'),
      ]);
      setOrders(ords);
      setShipments(shps);
      const firstReady = ords.find((o) => Number(o.qc_accepted_qty) - Number(o.shipped_qty) > 0) || ords[0];
      if (firstReady && !form.sales_order) {
        setForm((f) => ({ ...f, sales_order: String(firstReady.id) }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dispatch data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDispatch();
  }, [loadDispatch]);

  async function submitShipment(e: React.FormEvent) {
    e.preventDefault();
    try {
      const shp = await api.post<ShipmentRow>(
        '/logistics/shipments/',
        { ...form, sales_order: Number(form.sales_order) },
        newIdempotencyKey('dispatch-shp')
      );
      showSuccess(`Dispatched ${shp.shipment_number} (${shp.shipped_qty} ${shp.unit_code}).`);
      setForm((f) => ({ ...f, shipped_qty: '' }));
      loadDispatch();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Dispatch rejected');
    }
  }

  return (
    <div>
      <PageHeader
        title="Dispatch &amp; Shipments"
        subtitle="Send out only quality-approved units and track remaining items to deliver."
      />
      {error && <ErrorBanner message={error} onRetry={loadDispatch} />}

      {loading ? (
        <LoadingState label="Loading dispatch queue..." />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {hasRole('Dispatch') && orders.length > 0 && (
            <div className="card">
              <div className="card-header"><h2 className="card-title">Create Shipment (Quality-Approved Units Only)</h2></div>
              <form className="card-body" onSubmit={submitShipment} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div className="form-grid">
                  <div className="field">
                    <label>Sales Order</label>
                    <select className="select" value={form.sales_order} onChange={(e) => setForm({ ...form, sales_order: e.target.value })}>
                      {orders.map((o) => {
                        const ready = Math.max(0, Number(o.qc_accepted_qty) - Number(o.shipped_qty));
                        return (
                          <option key={o.id} value={o.id}>
                            {o.order_number} — {o.customer_name} (Ready: {ready} / Open: {Math.max(0, Number(o.quantity) - Number(o.shipped_qty))} {o.unit_code})
                          </option>
                        );
                      })}
                    </select>
                  </div>
                  <div className="field"><label>Shipped Quantity</label><input type="number" step="0.001" min="0.001" className="input" value={form.shipped_qty} onChange={(e) => setForm({ ...form, shipped_qty: e.target.value })} required /></div>
                  <div className="field"><label>Vehicle No.</label><input className="input" value={form.vehicle_no} onChange={(e) => setForm({ ...form, vehicle_no: e.target.value })} /></div>
                  <div className="field"><label>LR / Transport Receipt No.</label><input className="input" value={form.lr_number} onChange={(e) => setForm({ ...form, lr_number: e.target.value })} /></div>
                </div>
                <div><button type="submit" className="btn btn-primary">Dispatch Shipment</button></div>
              </form>
            </div>
          )}

          <div className="card">
            <div className="card-header"><h2 className="card-title">Order Dispatch Readiness</h2></div>
            <div className="table-wrap">
              <table className="erp-table">
                <thead><tr><th>Order #</th><th>Customer</th><th>Ordered</th><th>QC Accepted</th><th>Ready to Ship</th><th>Shipped</th><th>Open Balance</th><th>Status</th></tr></thead>
                <tbody>
                  {orders.map((o) => {
                    const ready = Math.max(0, Number(o.qc_accepted_qty) - Number(o.shipped_qty));
                    const open = Math.max(0, Number(o.quantity) - Number(o.shipped_qty));
                    return (
                      <tr key={o.id} className={ready > 0 ? 'row-exception' : undefined}>
                        <td><Link to={`/orders/${o.id}?tab=dispatch`} style={{ fontWeight: 700 }}>{o.order_number}</Link></td>
                        <td>{o.customer_name}</td>
                        <td className="num">{formatQty(o.quantity, o.unit_code)}</td>
                        <td className="num">{formatQty(o.qc_accepted_qty, o.unit_code)}</td>
                        <td className="num">{ready > 0 ? <span className="badge badge-orange">{formatQty(ready, o.unit_code)}</span> : '0'}</td>
                        <td className="num">{formatQty(o.shipped_qty, o.unit_code)}</td>
                        <td className="num">{formatQty(open, o.unit_code)}</td>
                        <td><StatusBadge status={o.status} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <div className="card-header"><h2 className="card-title">Shipment History</h2></div>
            {shipments.length === 0 ? (
              <div className="card-body"><EmptyState title="No shipments yet" description="Cleared units dispatched to customers appear here." /></div>
            ) : (
              <div className="table-wrap">
                <table className="erp-table">
                  <thead><tr><th>Shipment #</th><th>Order</th><th>Customer</th><th>Shipped Qty</th><th>Vehicle / LR</th><th>Status</th><th>Dispatched</th></tr></thead>
                  <tbody>
                    {shipments.map((s) => (
                      <tr key={s.id}>
                        <td style={{ fontWeight: 700 }}>{s.shipment_number}</td>
                        <td><Link to={`/orders/${s.sales_order}?tab=dispatch`}>{s.order_number}</Link></td>
                        <td>{s.customer_name}</td>
                        <td className="num">{formatQty(s.shipped_qty, s.unit_code)}</td>
                        <td>{s.vehicle_no} · {s.lr_number}</td>
                        <td><StatusBadge status={s.status} /></td>
                        <td className="num">{new Date(s.dispatched_at).toLocaleString('en-IN')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
