import {
  Activity,
  Building2,
  CalendarCheck,
  CalendarClock,
  Contact,
  IndianRupee,
  Package,
  Target,
} from 'lucide-react';
import { EmptyState } from './Primitives';
import type { AuditLogItem } from '../../types/erp';

function getActionVisual(action: string) {
  const a = action.toUpperCase();
  if (a.includes('PAYMENT')) return { icon: IndianRupee, color: '#15803d', bg: '#ecfdf5' };
  if (a.includes('FOLLOWUP')) {
    return a.includes('COMPLETE')
      ? { icon: CalendarCheck, color: '#15803d', bg: '#ecfdf5' }
      : { icon: CalendarClock, color: '#c2410c', bg: '#fff4e8' };
  }
  if (a.includes('LEAD')) return { icon: Target, color: '#1d4ed8', bg: '#eff6ff' };
  if (a.includes('CONTACT')) return { icon: Contact, color: '#7c3aed', bg: '#f5f3ff' };
  if (a.includes('COMPANY') || a.includes('CUSTOMER')) return { icon: Building2, color: '#0369a1', bg: '#f0f9ff' };
  if (a.includes('PRODUCT')) return { icon: Package, color: '#0f766e', bg: '#f0fdfa' };
  return { icon: Activity, color: '#475569', bg: '#f1f5f9' };
}

export function ActivityTimeline({
  logs,
  emptyTitle = 'No activity logged yet',
  emptyDescription = 'Actions across leads, contacts, companies, followups, and payments appear here automatically.',
}: {
  logs: AuditLogItem[];
  emptyTitle?: string;
  emptyDescription?: string;
}) {
  if (logs.length === 0) {
    return <EmptyState title={emptyTitle} description={emptyDescription} />;
  }

  return (
    <div className="timeline">
      {logs.map((log) => {
        const vis = getActionVisual(log.action);
        const Icon = vis.icon;
        return (
          <div key={log.id} className="timeline-item">
            <div className="timeline-dot" style={{ backgroundColor: vis.bg, borderColor: '#dbe3ee', color: vis.color }}>
              <Icon size={15} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span style={{ fontWeight: 700, fontSize: 13, color: '#0f172a' }}>
                    {log.action.charAt(0).toUpperCase() + log.action.slice(1).toLowerCase().replace(/_/g, ' ')}
                  </span>
                  <span className="badge badge-slate" style={{ fontSize: 11 }}>
                    {log.entity_type}
                  </span>
                </div>
                <span style={{ fontSize: 11, color: '#64748b', whiteSpace: 'nowrap' }}>
                  {new Date(log.timestamp).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                </span>
              </div>
              <div style={{ fontSize: 13, color: '#1e293b', fontWeight: 500, marginTop: 3 }}>
                {log.entity_label || log.entity_id}
              </div>
              {(log.previous_state || log.new_state) && (
                <div style={{ fontSize: 12, color: '#475569', marginTop: 2 }}>
                  {log.previous_state ? `${log.previous_state.replace(/->/g, '→')} → ` : ''}
                  <strong>{(log.new_state || '').replace(/->/g, '→')}</strong>
                </div>
              )}
              {log.reason && (
                <div
                  style={{
                    marginTop: 5,
                    padding: '6px 10px',
                    borderRadius: 8,
                    backgroundColor: 'rgba(248, 250, 252, 0.78)',
                    border: '1px solid rgba(203, 213, 225, 0.65)',
                    fontSize: 12,
                    color: '#334155',
                  }}
                >
                  {log.reason.replace(/\s*->\s*/g, ' → ')}
                </div>
              )}
              <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>
                By <strong>{log.actor_username || 'system'}</strong> ({log.actor_role || 'System'})
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
