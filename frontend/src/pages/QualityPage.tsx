import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { EmptyState, ErrorBanner, LoadingState, PageHeader, StatusBadge, formatQty } from '../components/UI';
import type { WorkOrderData } from '../types/erp';

interface QCInspectionRow {
  id: number;
  qc_number: string;
  work_order: number;
  wo_number: string;
  sales_order: number;
  order_number: string;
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
}

interface ReworkRow {
  id: number;
  rework_number: string;
  work_order: number;
  wo_number: string;
  sales_order: number;
  order_number: string;
  rework_qty: string;
  reinspected_qty: string;
  pending_reinspection_qty: string;
  status: string;
  defect_notes: string;
}

export function QualityPage() {
  const { hasRole } = useAuth();
  const { showSuccess, showError } = useToast();

  const [workOrders, setWorkOrders] = useState<WorkOrderData[]>([]);
  const [inspections, setInspections] = useState<QCInspectionRow[]>([]);
  const [reworks, setReworks] = useState<ReworkRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [form, setForm] = useState({
    work_order: '',
    inspected_qty: '',
    accepted_qty: '',
    rejected_qty: '0',
    dimensions_ok: true,
    finish_ok: true,
    wheel_fitment_ok: true,
    defect_notes: '',
  });

  const loadQc = useCallback(async () => {
    setError('');
    try {
      const [wos, ins, rw] = await Promise.all([
        api.get<WorkOrderData[]>('/production/work-orders/'),
        api.get<QCInspectionRow[]>('/quality/inspections/'),
        api.get<ReworkRow[]>('/quality/rework/'),
      ]);
      setWorkOrders(wos);
      setInspections(ins);
      setReworks(rw);
      if (wos[0] && !form.work_order) setForm((f) => ({ ...f, work_order: String(wos[0].id) }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load QC records.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadQc();
  }, [loadQc]);

  async function submitInspection(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.post('/quality/inspections/', {
        ...form,
        work_order: Number(form.work_order),
      });
      showSuccess('QC inspection recorded.');
      setForm((f) => ({ ...f, inspected_qty: '', accepted_qty: '', rejected_qty: '0', defect_notes: '' }));
      loadQc();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'QC inspection failed');
    }
  }

  async function completeRework(id: number) {
    try {
      await api.post(`/quality/rework/${id}/complete_rework/`, { rework_notes: 'Reworked & verified' });
      showSuccess('Rework marked ready for QC reinspection.');
      loadQc();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to update rework');
    }
  }

  async function reinspect(rw: ReworkRow) {
    try {
      await api.post(`/quality/rework/${rw.id}/reinspect/`, {
        inspected_qty: rw.pending_reinspection_qty,
        accepted_qty: rw.pending_reinspection_qty,
        rejected_qty: '0',
        defect_notes: 'Passed reinspection',
      });
      showSuccess(`Accepted ${rw.pending_reinspection_qty} reworked unit(s) without double counting.`);
      loadQc();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Reinspection failed');
    }
  }

  return (
    <div>
      <PageHeader
        title="Quality Control &amp; Rework"
        subtitle="Check measurements, finish and wheels/base; send rejected pieces for repair and re-check them before dispatch."
      />
      {error && <ErrorBanner message={error} onRetry={loadQc} />}

      {loading ? (
        <LoadingState label="Loading QC records..." />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {hasRole('QC') && workOrders.length > 0 && (
            <div className="card">
              <div className="card-header"><h2 className="card-title">Record New QC Inspection</h2></div>
              <form className="card-body" onSubmit={submitInspection} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div className="form-grid">
                  <div className="field">
                    <label>Work Order</label>
                    <select className="select" value={form.work_order} onChange={(e) => setForm({ ...form, work_order: e.target.value })}>
                      {workOrders.map((w) => (
                        <option key={w.id} value={w.id}>{w.wo_number} ({w.order_number}) — Produced {formatQty(w.completed_qty, w.unit_code)}</option>
                      ))}
                    </select>
                  </div>
                  <div className="field"><label>Inspected Qty</label><input type="number" step="0.001" className="input" value={form.inspected_qty} onChange={(e) => setForm({ ...form, inspected_qty: e.target.value })} required /></div>
                  <div className="field"><label>Accepted Qty</label><input type="number" step="0.001" className="input" value={form.accepted_qty} onChange={(e) => setForm({ ...form, accepted_qty: e.target.value })} required /></div>
                  <div className="field"><label>Rejected Qty</label><input type="number" step="0.001" className="input" value={form.rejected_qty} onChange={(e) => setForm({ ...form, rejected_qty: e.target.value })} required /></div>
                </div>
                <div className="row-actions">
                  <label><input type="checkbox" checked={form.dimensions_ok} onChange={(e) => setForm({ ...form, dimensions_ok: e.target.checked })} /> Dimensions OK</label>
                  <label><input type="checkbox" checked={form.finish_ok} onChange={(e) => setForm({ ...form, finish_ok: e.target.checked })} /> Finish OK</label>
                  <label><input type="checkbox" checked={form.wheel_fitment_ok} onChange={(e) => setForm({ ...form, wheel_fitment_ok: e.target.checked })} /> Wheel / Base Fitment OK</label>
                </div>
                <div className="field"><label>Defect Notes</label><input className="input" value={form.defect_notes} onChange={(e) => setForm({ ...form, defect_notes: e.target.value })} /></div>
                <div><button type="submit" className="btn btn-primary">Submit Inspection</button></div>
              </form>
            </div>
          )}

          <div className="card">
            <div className="card-header"><h2 className="card-title">Rework Queue</h2></div>
            {reworks.length === 0 ? (
              <div className="card-body"><EmptyState title="Rework queue is empty" description="Rejected units automatically appear here for rework and reinspection." /></div>
            ) : (
              <div className="table-wrap">
                <table className="erp-table">
                  <thead><tr><th>Rework #</th><th>Order / WO</th><th>Qty</th><th>Pending Reinspection</th><th>Defect Notes</th><th>Status</th><th>Actions</th></tr></thead>
                  <tbody>
                    {reworks.map((rw) => (
                      <tr key={rw.id} className={rw.status !== 'Closed' ? 'row-exception' : undefined}>
                        <td style={{ fontWeight: 700 }}>{rw.rework_number}</td>
                        <td><Link to={`/orders/${rw.sales_order}?tab=qc`}>{rw.order_number} ({rw.wo_number})</Link></td>
                        <td className="num">{rw.rework_qty}</td>
                        <td className="num">{rw.pending_reinspection_qty}</td>
                        <td>{rw.defect_notes}</td>
                        <td><StatusBadge status={rw.status} /></td>
                        <td>
                          <div className="row-actions">
                            {rw.status === 'Pending Rework' && hasRole('Production') && (
                              <button type="button" className="btn btn-secondary btn-sm" onClick={() => completeRework(rw.id)}>Mark Rework Done</button>
                            )}
                            {rw.status === 'Ready for Reinspection' && hasRole('QC') && (
                              <button type="button" className="btn btn-primary btn-sm" onClick={() => reinspect(rw)}>Reinspect &amp; Accept</button>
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

          <div className="card">
            <div className="card-header"><h2 className="card-title">Inspection Log</h2></div>
            <div className="table-wrap">
              <table className="erp-table">
                <thead><tr><th>QC #</th><th>Order / WO</th><th>Type</th><th>Inspected</th><th>Accepted</th><th>Rejected</th><th>Notes</th></tr></thead>
                <tbody>
                  {inspections.map((q) => (
                    <tr key={q.id}>
                      <td style={{ fontWeight: 700 }}>{q.qc_number}</td>
                      <td><Link to={`/orders/${q.sales_order}?tab=qc`}>{q.order_number} ({q.wo_number})</Link></td>
                      <td>{q.is_reinspection ? 'Reinspection' : 'Initial'}</td>
                      <td className="num">{q.inspected_qty}</td>
                      <td className="num" style={{ fontWeight: 700, color: '#15803d' }}>{q.accepted_qty}</td>
                      <td className="num" style={{ color: Number(q.rejected_qty) > 0 ? '#C2410C' : undefined }}>{q.rejected_qty}</td>
                      <td>{q.defect_notes || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
