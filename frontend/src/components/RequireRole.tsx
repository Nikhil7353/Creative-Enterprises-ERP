import React from 'react';
import { ShieldAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { getDefaultRouteForUser } from '../config/rbac';
import type { RoleName } from '../types/erp';

export function RequireRole({
  roles,
  children,
}: {
  roles: RoleName[];
  children: React.ReactNode;
}) {
  const { user, hasRole } = useAuth();

  if (!user) {
    return null;
  }

  if (!hasRole(...roles)) {
    return (
      <div className="card" style={{ maxWidth: 560, margin: '40px auto', padding: 28, textAlign: 'center' }}>
        <ShieldAlert size={36} color="#C2410C" style={{ marginBottom: 10 }} />
        <h2 style={{ margin: '0 0 8px', fontSize: 18, color: '#0f172a' }}>Access Restricted (RBAC)</h2>
        <p style={{ margin: '0 0 18px', fontSize: 13, color: '#475569' }}>
          Your signed-in role (<strong>{user.primary_role}</strong>) does not have permission to open this module.
        </p>
        <Link to={getDefaultRouteForUser(user)} className="btn btn-primary">
          Go to Your Workspace
        </Link>
      </div>
    );
  }

  return <>{children}</>;
}
