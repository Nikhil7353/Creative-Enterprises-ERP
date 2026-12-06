import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import { EmptyState, ErrorBanner, LoadingState, PageHeader } from '../components/UI';

interface AuditRow {
  id: number;
  actor_username: string;
  actor_role: string;
  timestamp: string;
  module: string;
  entity_type: string;
  entity_label: string;
  action: string;
  previous_state: string;
  new_state: string;
  reason: string;
}

export function ActivityPage() {
  const [logs, setLogs] = useState<AuditRow[]>([]);
  const [search, setSearch] = useState('');
  const [moduleFilter, setModuleFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadLogs = useCallback(async () => {
    setError('');
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (moduleFilter) params.set('module', moduleFilter);
      const data = await api.get<AuditRow[]>(`/audit-logs/?${params.toString()}`);
      setLogs(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load activity history.');
    } finally {
      setLoading(false);
    }
  }, [search, moduleFilter]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  return (
    <div>
      <PageHeader
        title="Work History &amp; Change Log"
        subtitle="Record of who created or updated enquiries, approved quotes, moved stock, or changed dates."
      />
      {error && <ErrorBanner message={error} onRetry={loadLogs} />}

      <div className="card">
        <div className="card-header">
          <div className="row-actions">
            {['', 'projects', 'sales', 'inventory', 'purchasing', 'production', 'quality', 'logistics', 'finance'].map((m) => (
              <button key={m || 'all'} type="button" className={`btn btn-sm ${moduleFilter === m ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setModuleFilter(m)}>
                {m ? m.charAt(0).toUpperCase() + m.slice(1) : 'All Modules'}
              </button>
            ))}
          </div>
          <input
            type="search"
            className="input"
            style={{ width: 250 }}
            placeholder="Search actor, action, entity or reason..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {loading ? (
          <div className="card-body"><LoadingState label="Loading audit log..." /></div>
        ) : logs.length === 0 ? (
          <div className="card-body"><EmptyState title="No audit events match" description="Try clearing filters or perform a workflow action." /></div>
        ) : (
          <div className="table-wrap">
            <table className="erp-table">
              <thead><tr><th>Time (IST)</th><th>Updated By</th><th>Area</th><th>Record</th><th>Action</th><th>Change</th><th>Note / Reason</th></tr></thead>
              <tbody>
                {logs.map((a) => (
                  <tr key={a.id}>
                    <td className="num">{new Date(a.timestamp).toLocaleString('en-IN')}</td>
                    <td><strong>{a.actor_username}</strong> ({a.actor_role})</td>
                    <td>{a.module}</td>
                    <td>{a.entity_type} · {a.entity_label}</td>
                    <td style={{ fontWeight: 600 }}>{a.action}</td>
                    <td>{a.previous_state ? `${a.previous_state} -> ` : ''}{a.new_state}</td>
                    <td>{a.reason || '—'}</td>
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
