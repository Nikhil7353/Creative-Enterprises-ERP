import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { EmptyState, ErrorBanner, LoadingState, PageHeader, StatusBadge, formatINR, formatQty } from '../components/UI';

interface OrderSummary {
  id: number;
  order_number: string;
  project: number;
  project_code: string;
  project_title: string;
  customer_name: string;
  title: string;
  quantity: string;
  unit_code: string;
  committed_delivery_date: string | null;
  selling_price_inr: string;
  status: string;
  work_order_count: number;
  qc_accepted_qty: string;
  shipped_qty: string;
  invoiced_amount_inr: string;
}

export function OrdersPage() {
  const navigate = useNavigate();
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');

  const loadOrders = useCallback(async () => {
    setError('');
    try {
      const params = new URLSearchParams();
      if (statusFilter !== 'All') params.set('status', statusFilter);
      if (search.trim()) params.set('search', search.trim());
      const res = await api.get<OrderSummary[]>(`/sales/orders/?${params.toString()}`);
      setOrders(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load sales orders.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  return (
    <div>
      <PageHeader
        title="Sales Orders"
        subtitle="Confirmed customer orders created from accepted quotations with approved product specs and estimated costs."
      />

      {error && <ErrorBanner message={error} onRetry={loadOrders} />}

      <div className="card">
        <div className="card-header">
          <div className="row-actions">
            {['All', 'Confirmed', 'In Production', 'Ready for Dispatch', 'Partially Shipped', 'Dispatched'].map((st) => (
              <button
                key={st}
                type="button"
                className={`btn btn-sm ${statusFilter === st ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setStatusFilter(st)}
              >
                {st}
              </button>
            ))}
          </div>
          <input
            type="search"
            className="input"
            style={{ width: 250 }}
            placeholder="Search order #, customer or project..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search sales orders"
          />
        </div>

        {loading ? (
          <div className="card-body"><LoadingState label="Loading sales orders..." /></div>
        ) : orders.length === 0 ? (
          <div className="card-body">
            <EmptyState
              title="No sales orders found"
              description="Accept a project quotation and convert it to a sales order from the Project Linked Orders tab."
              action={<Link to="/projects" className="btn btn-primary">Go to Projects</Link>}
            />
          </div>
        ) : (
          <div className="table-wrap">
            <table className="erp-table">
              <thead>
                <tr>
                  <th>Order #</th>
                  <th>Project</th>
                  <th>Customer &amp; Item</th>
                  <th>Order Qty</th>
                  <th>QC Cleared</th>
                  <th>Shipped</th>
                  <th>Committed Delivery</th>
                  <th>Selling Value</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id} style={{ cursor: 'pointer' }} onClick={() => navigate(`/orders/${o.id}`)}>
                    <td><Link to={`/orders/${o.id}`} style={{ fontWeight: 700 }} onClick={(e) => e.stopPropagation()}>{o.order_number}</Link></td>
                    <td><Link to={`/projects/${o.project}`} onClick={(e) => e.stopPropagation()}>{o.project_code} — {o.project_title}</Link></td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{o.title}</div>
                      <div style={{ fontSize: 12, color: '#64748b' }}>{o.customer_name}</div>
                    </td>
                    <td className="num">{formatQty(o.quantity, o.unit_code)}</td>
                    <td className="num">{formatQty(o.qc_accepted_qty, o.unit_code)}</td>
                    <td className="num">{formatQty(o.shipped_qty, o.unit_code)}</td>
                    <td className="num">{o.committed_delivery_date || '—'}</td>
                    <td className="num" style={{ fontWeight: 600 }}>{formatINR(o.selling_price_inr)}</td>
                    <td><StatusBadge status={o.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
