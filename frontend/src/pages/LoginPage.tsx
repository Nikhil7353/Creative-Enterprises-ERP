import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Lock, User } from 'lucide-react';
import brandLogo from '../creative-enterprises-logo.svg';
import { getDefaultRouteForUser } from '../config/rbac';
import { useAuth } from '../context/AuthContext';
import { ErrorBanner } from '../components/ui';

// Remembers whether "Keep me signed in" was ticked last time on this device.
const REMEMBER_PREF_KEY = 'ce_erp_keep_signed_in';

// A single-page app never reloads after signing in, so browsers often miss the
// login and skip their "Save password?" prompt. Chrome and Edge (desktop and
// Android) let us hand the credential over directly; other browsers fall back
// to detecting the form via its name/autocomplete attributes.
async function offerToSavePassword(id: string, password: string, name: string) {
  const PasswordCredentialCtor = (window as unknown as {
    PasswordCredential?: new (data: { id: string; password: string; name?: string }) => Credential;
  }).PasswordCredential;
  if (!PasswordCredentialCtor || !navigator.credentials?.store) return;
  try {
    await navigator.credentials.store(new PasswordCredentialCtor({ id, password, name }));
  } catch {
    // Saving is optional; never block sign-in because of it.
  }
}

export function LoginPage() {
  const { login, user } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(() => localStorage.getItem(REMEMBER_PREF_KEY) === '1');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const signedUser = await login(username.trim(), password, remember);
      localStorage.setItem(REMEMBER_PREF_KEY, remember ? '1' : '0');
      await offerToSavePassword(username.trim(), password, signedUser.full_name);
      navigate(getDefaultRouteForUser(signedUser), { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid username or password.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      style={{
        minHeight: '100vh',
        backgroundColor: '#09192e',
        backgroundImage:
          'linear-gradient(155deg, #173754, #066c91 38%, #a5d8e6 70%, #eff4f7)',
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
          maxWidth: 440,
          padding: 'clamp(20px, 5vw, 32px)',
          backgroundColor: 'rgba(255, 255, 255, 0.91)',
          backdropFilter: 'blur(22px) saturate(165%)',
          WebkitBackdropFilter: 'blur(22px) saturate(165%)',
          border: '1px solid rgba(255, 255, 255, 0.85)',
          boxShadow: '0 8px 24px rgba(16, 49, 69, 0.16)',
        }}
      >
        <div className="login-brand">
          <img src={brandLogo} width="48" height="48" alt="" />
          <div><strong>Creative Enterprises</strong><br />Manufacturing Excellence</div>
        </div>

        {user && (
          <div
            style={{
              marginBottom: 16,
              padding: '10px 12px',
              borderRadius: 6,
              backgroundColor: '#EFF6FF',
              border: '1px solid #BFDBFE',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              fontSize: 12,
            }}
          >
            <span>
              Signed in as <strong>{user.full_name}</strong> ({user.primary_role})
            </span>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => navigate(getDefaultRouteForUser(user))}
            >
              Continue
            </button>
          </div>
        )}

        {error && <ErrorBanner message={error} />}

        <form className="login-form" method="post" action="/login" autoComplete="on" onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="field">
            <label htmlFor="login-username">Username</label>
            <div style={{ position: 'relative' }}>
              <User
                size={15}
                color="#64748b"
                style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }}
              />
              <input
                id="login-username"
                name="username"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                className="input"
                style={{ paddingLeft: 32 }}
                placeholder="Enter username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                autoFocus
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor="login-password">Password</label>
            <div style={{ position: 'relative' }}>
              <Lock
                size={15}
                color="#64748b"
                style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }}
              />
              <input
                id="login-password"
                name="password"
                autoComplete="current-password"
                type={showPassword ? 'text' : 'password'}
                className="input"
                style={{ paddingLeft: 32, paddingRight: 40 }}
                placeholder="Enter password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
                title={showPassword ? 'Hide password' : 'Show password'}
                style={{
                  position: 'absolute',
                  right: 4,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  width: 32,
                  height: 32,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  border: 'none',
                  borderRadius: 6,
                  background: 'transparent',
                  color: '#64748b',
                  cursor: 'pointer',
                }}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <label className="login-remember">
            <input
              type="checkbox"
              name="remember"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
            />
            Keep me signed in on this device
          </label>

          <button type="submit" className="btn btn-primary btn-touch" disabled={submitting} style={{ marginTop: 4 }}>
            {submitting ? 'Signing in...' : 'Sign In'}
          </button>
        </form>
      </div>
    </div>
  );
}
