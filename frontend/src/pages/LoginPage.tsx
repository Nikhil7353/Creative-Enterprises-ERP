import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ErrorBanner } from '../components/UI';

const DEMO_ACCOUNTS = [
  { username: 'owner', role: 'Owner', name: 'Sandeep Phadatare', note: 'Full access, approvals & demo date settings' },
  { username: 'sales', role: 'Sales', name: 'Sneha Deshmukh', note: 'Customer enquiries, specs, quotes & orders' },
  { username: 'stores', role: 'Stores', name: 'Vikram Joshi', note: 'Stock levels, issuing materials & count checks' },
  { username: 'purchase', role: 'Purchase', name: 'Anjali Patwardhan', note: 'Shortages, supplier orders & incoming deliveries' },
  { username: 'production', role: 'Production', name: 'Mahesh Pawar', note: 'Work orders, shop-floor steps & material used' },
  { username: 'qc', role: 'QC', name: 'Pooja Kale', note: 'Quality inspections & repair re-checks' },
  { username: 'dispatch', role: 'Dispatch', name: 'Rohan Shinde', note: 'Sending out quality-approved goods' },
  { username: 'finance', role: 'Finance', name: 'Nitin Gokhale', note: 'Customer bills, payments & order costs' },
];

export function LoginPage() {
  const { login, user } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState('owner');
  const [password, setPassword] = useState('creative123');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await login(username.trim(), password);
      navigate('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      style={{
        minHeight: '100vh',
        backgroundColor: '#0F2742',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}
    >
      <div
        className="card"
        style={{
          width: '100%',
          maxWidth: 880,
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
          overflow: 'hidden',
        }}
      >
        <div style={{ padding: 28, borderRight: '1px solid #dbe3ee' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
            <ShieldCheck size={22} color="#1D4ED8" />
            <span style={{ fontWeight: 700, fontSize: 18, color: '#0F172A' }}>Creative Enterprises ERP</span>
          </div>
          <div style={{ fontSize: 13, color: '#475569', marginBottom: 20 }}>
            Pune Manufacturing Operations Demo · Choose your team role to sign in
          </div>

          {user && (
            <div className="badge badge-blue" style={{ marginBottom: 14 }}>
              Active session: {user.username} ({user.primary_role})
            </div>
          )}

          {error && <ErrorBanner message={error} />}

          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="field">
              <label htmlFor="login-username">Username</label>
              <input
                id="login-username"
                className="input"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                autoFocus
              />
            </div>

            <div className="field">
              <label htmlFor="login-password">Password</label>
              <input
                id="login-password"
                type="password"
                className="input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>

            <button type="submit" className="btn btn-primary btn-touch" disabled={submitting}>
              {submitting ? 'Signing in...' : 'Sign In to Workspace'}
            </button>
          </form>
        </div>

        <div style={{ padding: 24, backgroundColor: '#F4F7FB' }}>
          <div style={{ fontWeight: 700, fontSize: 14, color: '#0F172A', marginBottom: 4 }}>
            Team Role Accounts (Password: <code>creative123</code>)
          </div>
          <div style={{ fontSize: 12, color: '#475569', marginBottom: 12 }}>
            Click any team member below to fill their login and test what each role can view and do.
          </div>

          <div style={{ display: 'grid', gap: 8 }}>
            {DEMO_ACCOUNTS.map((acc) => (
              <button
                key={acc.username}
                type="button"
                onClick={() => {
                  setUsername(acc.username);
                  setPassword('creative123');
                }}
                style={{
                  textAlign: 'left',
                  padding: '9px 12px',
                  borderRadius: 6,
                  border: username === acc.username ? '1.5px solid #1D4ED8' : '1px solid #dbe3ee',
                  backgroundColor: username === acc.username ? '#EFF6FF' : '#ffffff',
                  cursor: 'pointer',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ fontSize: 13, color: '#0F172A' }}>
                    {acc.role} — {acc.name}
                  </strong>
                  <code style={{ fontSize: 12, color: '#1D4ED8' }}>{acc.username}</code>
                </div>
                <div style={{ fontSize: 11, color: '#475569', marginTop: 2 }}>{acc.note}</div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
