import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, Sparkles } from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { EmptyState, ErrorBanner, LoadingState, Modal, PageHeader, StatusBadge, TimingBadge } from '../components/UI';
import type { ProjectSummary, UserSummary } from '../types/erp';

interface CustomerOpt {
  id: number;
  code: string;
  name: string;
}

const STATUS_FILTERS = ['All', 'New', 'In Review', 'Active', 'Blocked', 'Completed'] as const;

const EMPTY_FORM = {
  customer: '',
  title: '',
  description: '',
  owner: '',
  committed_delivery_date: '',
  next_action: '',
};

export function ProjectsPage() {
  const { hasRole } = useAuth();
  const { showSuccess, showError } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [customers, setCustomers] = useState<CustomerOpt[]>([]);
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const [modalOpen, setModalOpen] = useState(searchParams.get('new') === '1');
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 200);
    return () => clearTimeout(t);
  }, [search]);

  const loadAll = useCallback(async () => {
    setError('');
    try {
      const params = new URLSearchParams();
      if (statusFilter !== 'All') params.set('status', statusFilter);
      if (debouncedSearch) params.set('search', debouncedSearch);
      const [prjs, custs, usrs] = await Promise.all([
        api.get<ProjectSummary[]>(`/projects/list/?${params.toString()}`),
        api.get<CustomerOpt[]>('/masters/customers/'),
        api.get<UserSummary[]>('/users/'),
      ]);
      setProjects(prjs);
      setCustomers(custs);
      setUsers(usrs);
      setForm((f) => ({
        ...f,
        customer: f.customer || (custs[0] ? String(custs[0].id) : ''),
        owner:
          f.owner ||
          (usrs.find((u) => u.primary_role === 'Owner')?.id
            ? String(usrs.find((u) => u.primary_role === 'Owner')!.id)
            : usrs[0]
              ? String(usrs[0].id)
              : ''),
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load projects.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, debouncedSearch]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (searchParams.get('new') === '1') {
      setModalOpen(true);
    }
  }, [searchParams]);

  function openNewModal() {
    setForm((f) => ({
      ...EMPTY_FORM,
      customer: f.customer || (customers[0] ? String(customers[0].id) : ''),
      owner:
        f.owner ||
        (users.find((u) => u.primary_role === 'Owner')?.id
          ? String(users.find((u) => u.primary_role === 'Owner')!.id)
          : users[0]
            ? String(users[0].id)
            : ''),
    }));
    setModalOpen(true);
  }

  function closeModal() {
    setModalOpen(false);
    if (searchParams.get('new')) {
      setSearchParams({});
    }
  }

  function fillDemoTrolleySample() {
    setForm((f) => ({
      ...f,
      customer: customers.find((c) => c.code === 'CUST-001')?.id ? String(customers.find((c) => c.code === 'CUST-001')!.id) : f.customer,
      title: '20 Custom Wire-Mesh Warehouse Trolleys',
      description: 'Custom heavy-duty 4-sided wire-mesh trolleys for Pune warehouse floor movement.',
      next_action: 'Capture dimensions, load capacity and finish requirements',
    }));
  }

  async function createProject(e: React.FormEvent) {
    e.preventDefault();
    if (!form.customer || !form.owner) {
      showError('Select both customer and project owner.');
      return;
    }
    setSaving(true);
    try {
      const created = await api.post<{ id: number; project_code: string }>('/projects/list/', {
        customer: Number(form.customer),
        title: form.title.trim(),
        description: form.description.trim(),
        owner: Number(form.owner),
        committed_delivery_date: form.committed_delivery_date || null,
        status: 'New',
        latest_update: 'Enquiry logged',
        next_action: form.next_action.trim() || 'Capture & approve customer requirements',
      });
      showSuccess(`Created project enquiry ${created.project_code}.`);
      setForm(EMPTY_FORM);
      setModalOpen(false);
      setSearchParams({});
      navigate(`/projects/${created.id}`);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Could not create project');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Projects &amp; Customer Enquiries"
        subtitle="Follow every customer request from initial enquiry and agreed specs through production stages, delivery dates, and linked orders."
        actions={
          hasRole('Sales') && (
            <button type="button" className="btn btn-primary" onClick={openNewModal}>
              <Plus size={16} />
              New Customer Enquiry
            </button>
          )
        }
      />

      {error && <ErrorBanner message={error} onRetry={loadAll} />}

      <div className="card">
        <div className="card-header">
          <div className="row-actions">
            {STATUS_FILTERS.map((st) => (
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
          <div className="row-actions">
            <span style={{ fontSize: 12, color: '#64748b' }}>
              {projects.length} {projects.length === 1 ? 'project' : 'projects'}
            </span>
            <input
              type="search"
              className="input"
              style={{ width: 250 }}
              placeholder="Search project ID, customer or title..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search projects"
            />
          </div>
        </div>

        {loading ? (
          <div className="card-body">
            <LoadingState label="Loading project register..." />
          </div>
        ) : projects.length === 0 ? (
          <div className="card-body">
            <EmptyState
              title="No projects match this filter"
              description="Try another status filter or record a new customer enquiry."
              action={
                (statusFilter !== 'All' || search.trim()) ? (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      setStatusFilter('All');
                      setSearch('');
                      setDebouncedSearch('');
                    }}
                  >
                    Reset Filters
                  </button>
                ) : hasRole('Sales') ? (
                  <button type="button" className="btn btn-primary btn-sm" onClick={openNewModal}>
                    <Plus size={14} /> New Project Enquiry
                  </button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <div className="table-wrap">
            <table className="erp-table">
              <thead>
                <tr>
                  <th>Project ID</th>
                  <th>Customer &amp; Item</th>
                  <th>Status</th>
                  <th>Received</th>
                  <th>Handled By</th>
                  <th>Promised Delivery</th>
                  <th>Next Deadline</th>
                  <th>Work Progress</th>
                  <th>Latest Update &amp; Next Step</th>
                </tr>
              </thead>
              <tbody>
                {projects.map((p) => (
                  <tr
                    key={p.id}
                    className={p.status === 'Blocked' ? 'row-exception' : undefined}
                    style={{ cursor: 'pointer' }}
                    onClick={() => navigate(`/projects/${p.id}`)}
                  >
                    <td>
                      <Link to={`/projects/${p.id}`} style={{ fontWeight: 700 }} onClick={(e) => e.stopPropagation()}>
                        {p.project_code}
                      </Link>
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{p.title}</div>
                      <div style={{ fontSize: 12, color: '#475569' }}>{p.customer_name}</div>
                    </td>
                    <td>
                      <StatusBadge status={p.status} />
                    </td>
                    <td className="num">{p.received_date}</td>
                    <td>{p.owner_name}</td>
                    <td>
                      {p.committed_delivery_date ? (
                        <div>
                          <div className="num" style={{ fontWeight: 600 }}>{p.committed_delivery_date}</div>
                          <TimingBadge timingState={p.delivery_timing_state} deltaDays={p.delivery_delta_days} />
                        </div>
                      ) : (
                        <span className="muted">Not committed</span>
                      )}
                    </td>
                    <td>
                      {p.nearest_deadline ? (
                        <div>
                          <div style={{ fontSize: 12, fontWeight: 600 }}>
                            {p.nearest_deadline.title} ({p.nearest_deadline.due_date})
                          </div>
                          <TimingBadge
                            timingState={p.nearest_deadline.timing_state}
                            deltaDays={p.nearest_deadline.delta_days}
                            isBlocked={p.nearest_deadline.is_blocked}
                          />
                          <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>
                            Owner: {p.nearest_deadline.owner_name}
                          </div>
                        </div>
                      ) : (
                        <span className="muted">No open deadline</span>
                      )}
                    </td>
                    <td style={{ minWidth: 130 }}>
                      <div style={{ fontWeight: 600, fontSize: 12 }} className="num">
                        {p.progress.progress_pct}% ({p.progress.completed_count}/{p.progress.total_count})
                      </div>
                      <div style={{ height: 6, background: '#e2e8f0', borderRadius: 999, marginTop: 5, overflow: 'hidden' }}>
                        <div
                          style={{
                            width: `${p.progress.progress_pct}%`,
                            height: '100%',
                            background:
                              p.status === 'Blocked'
                                ? '#C2410C'
                                : p.progress.progress_pct >= 100
                                  ? '#15803d'
                                  : '#1D4ED8',
                          }}
                        />
                      </div>
                    </td>
                    <td style={{ maxWidth: 260 }}>
                      <div style={{ fontSize: 12 }}>{p.latest_update || '—'}</div>
                      {p.next_action && (
                        <div style={{ fontSize: 12, fontWeight: 600, color: '#1D4ED8', marginTop: 3 }}>
                          Next: {p.next_action}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal open={modalOpen} onClose={closeModal} title="New Customer Enquiry">
        <form onSubmit={createProject} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12, color: '#64748b' }}>Fill in the customer enquiry details, or load the warehouse trolley example.</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={fillDemoTrolleySample}>
              <Sparkles size={13} /> Load Trolley Demo Sample
            </button>
          </div>

          <div className="form-grid">
            <div className="field">
              <label htmlFor="prj-cust">Customer</label>
              <select
                id="prj-cust"
                className="select"
                value={form.customer}
                onChange={(e) => setForm({ ...form, customer: e.target.value })}
                required
              >
                {customers.length === 0 && <option value="">No customers available</option>}
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} — {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="prj-owner">Assign Project Owner</label>
              <select
                id="prj-owner"
                className="select"
                value={form.owner}
                onChange={(e) => setForm({ ...form, owner: e.target.value })}
                required
              >
                {users.length === 0 && <option value="">No users available</option>}
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.full_name} ({u.primary_role})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="field">
            <label htmlFor="prj-title">Project Title</label>
            <input
              id="prj-title"
              className="input"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="e.g. 20 Custom Wire-Mesh Warehouse Trolleys"
              required
            />
          </div>

          <div className="form-grid">
            <div className="field">
              <label htmlFor="prj-del">Target / Committed Delivery Date</label>
              <input
                id="prj-del"
                type="date"
                className="input"
                value={form.committed_delivery_date}
                onChange={(e) => setForm({ ...form, committed_delivery_date: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="prj-next">Next Action</label>
              <input
                id="prj-next"
                className="input"
                value={form.next_action}
                onChange={(e) => setForm({ ...form, next_action: e.target.value })}
                placeholder="e.g. Capture dimensions, load capacity and finish specs"
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor="prj-desc">Notes / Site Details</label>
            <textarea
              id="prj-desc"
              className="textarea"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="Site usage, trolley/rack type, load range, wheel preference or special fabrication notes..."
            />
          </div>

          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={closeModal} disabled={saving}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving...' : 'Save Customer Enquiry'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
