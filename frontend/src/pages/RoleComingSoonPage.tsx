import { Layers, ShieldCheck } from 'lucide-react';
import { ROLE_DESCRIPTIONS } from '../config/rbac';
import { useAuth } from '../context/AuthContext';
import { PageHeader } from '../components/ui';

export function RoleComingSoonPage() {
  const { user } = useAuth();
  const role = user?.primary_role || 'Team Member';

  return (
    <div>
      <PageHeader
        title={`${role} Workspace`}
      />

      <div className="card" style={{ maxWidth: 680, padding: 'clamp(16px, 4vw, 28px)', overflowWrap: 'anywhere' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
          <div
            style={{
              width: 40,
              height: 40,
              borderRadius: 8,
              backgroundColor: '#EFF6FF',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#1D4ED8',
            }}
          >
            <Layers size={20} />
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: 16, color: '#0f172a' }}>
              {role} Dashboard — Coming Next
            </div>
            <div style={{ fontSize: 12, color: '#64748b' }}>
              Signed in as {user?.full_name} (@{user?.username})
            </div>
          </div>
        </div>

        <p style={{ margin: '0 0 16px', fontSize: 13, color: '#334155', lineHeight: 1.6 }}>
          {ROLE_DESCRIPTIONS[role] || 'This role module is scheduled in the upcoming build phase.'}
        </p>

        <div
          style={{
            padding: '12px 14px',
            borderRadius: 6,
            backgroundColor: '#F8FAFC',
            border: '1px solid #DBE3EE',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            fontSize: 13,
            color: '#475569',
          }}
        >
          <ShieldCheck size={17} color="#15803d" />
          <span>
            Active module live now: <strong>Sales &amp; Marketing Workspace</strong>. Admin, Production, Stores, Purchase, QC, Dispatch, and Finance modules will follow in order.
          </span>
        </div>
      </div>
    </div>
  );
}
