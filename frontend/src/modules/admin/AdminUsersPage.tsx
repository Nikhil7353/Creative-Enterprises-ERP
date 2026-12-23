import { useCallback, useEffect, useMemo, useState } from 'react';
import { Eye, EyeOff, KeyRound, Pencil, Plus, Search, ShieldCheck, UserCheck, UserX, Users } from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { DataTable, EntityAvatar, ErrorBanner, LoadingState, Modal, PageHeader } from '../../components/ui';
import type { RoleInfo, RoleName, StaffUser } from '../../types/erp';

const ROLE_ORDER: RoleName[] = ['Owner', 'Sales', 'Stores', 'Purchase', 'Production', 'QC', 'Dispatch', 'Finance'];

interface UserForm {
  username: string;
  first_name: string;
  last_name: string;
  email: string;
  password: string;
  roles: RoleName[];
}

const blankForm: UserForm = { username: '', first_name: '', last_name: '', email: '', password: '', roles: [] };

function lastSeen(iso: string | null) {
  if (!iso) return 'Never signed in';
  return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** API errors come back as "field: message | field: message"; split them per field for the form. */
function fieldErrors(err: unknown): Record<string, string> {
  const data = (err as { data?: unknown })?.data;
  if (!data || typeof data !== 'object') return {};
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(data as Record<string, unknown>)) {
    out[key] = Array.isArray(val) ? val.join(' ') : String(val);
  }
  return out;
}

function PasswordInput({
  id,
  value,
  onChange,
  invalid,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  invalid?: boolean;
}) {
  const [show, setShow] = useState(false);
  return (
    <div style={{ position: 'relative' }}>
      <input
        id={id}
        className="input"
        type={show ? 'text' : 'password'}
        autoComplete="new-password"
        value={value}
        aria-invalid={invalid}
        style={{ paddingRight: 40 }}
        onChange={(e) => onChange(e.target.value)}
      />
      <button
        type="button"
        className="password-toggle"
        onClick={() => setShow((s) => !s)}
        aria-label={show ? 'Hide password' : 'Show password'}
        aria-pressed={show}
      >
        {show ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );
}

export function AdminUsersPage() {
  const { user: me } = useAuth();
  const { showSuccess, showError } = useToast();
  const [users, setUsers] = useState<StaffUser[]>([]);
  const [roles, setRoles] = useState<RoleInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<RoleName | ''>('');
  const [showInactive, setShowInactive] = useState(false);

  const [editing, setEditing] = useState<StaffUser | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<UserForm>(blankForm);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const [pwUser, setPwUser] = useState<StaffUser | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [pwError, setPwError] = useState('');

  const [statusUser, setStatusUser] = useState<StaffUser | null>(null);

  const load = useCallback(() => {
    setError('');
    Promise.all([api.get<StaffUser[]>('/admin/users/'), api.get<RoleInfo[]>('/admin/roles/')])
      .then(([u, r]) => {
        setUsers(u);
        setRoles(r);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load users.'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (!showInactive && !u.is_active) return false;
      if (roleFilter && !u.roles.includes(roleFilter)) return false;
      if (q && !`${u.full_name} ${u.username} ${u.email}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [users, search, roleFilter, showInactive]);

  const inactiveCount = users.filter((u) => !u.is_active).length;

  function openCreate() {
    setEditing(null);
    setForm(blankForm);
    setErrors({});
    setFormOpen(true);
  }

  function openEdit(u: StaffUser) {
    setEditing(u);
    setForm({ username: u.username, first_name: u.first_name, last_name: u.last_name, email: u.email, password: '', roles: u.roles });
    setErrors({});
    setFormOpen(true);
  }

  function toggleRole(role: RoleName) {
    setForm((f) => ({ ...f, roles: f.roles.includes(role) ? f.roles.filter((r) => r !== role) : [...f.roles, role] }));
    setErrors((e) => ({ ...e, roles: '' }));
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const local: Record<string, string> = {};
    if (!editing && !form.username.trim()) local.username = 'Enter a username.';
    if (!form.first_name.trim()) local.first_name = 'Enter a first name.';
    if (!form.roles.length) local.roles = 'Pick at least one role.';
    if (!editing && !form.password) local.password = 'Set a starting password.';
    if (form.email && !/^\S+@\S+\.\S+$/.test(form.email)) local.email = 'Enter a valid email or leave it empty.';
    if (Object.keys(local).length) {
      setErrors(local);
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        await api.patch(`/admin/users/${editing.id}/`, {
          first_name: form.first_name.trim(),
          last_name: form.last_name.trim(),
          email: form.email.trim(),
          roles: form.roles,
        });
        showSuccess(`${form.first_name} updated.`);
      } else {
        await api.post('/admin/users/', {
          username: form.username.trim(),
          first_name: form.first_name.trim(),
          last_name: form.last_name.trim(),
          email: form.email.trim(),
          password: form.password,
          roles: form.roles,
        });
        showSuccess(`Account created for ${form.first_name}. Share the username and password with them.`);
      }
      setFormOpen(false);
      load();
    } catch (err) {
      const fe = fieldErrors(err);
      if (Object.keys(fe).length) setErrors(fe);
      showError(err instanceof Error ? err.message : 'Unable to save this user.');
    } finally {
      setSaving(false);
    }
  }

  async function savePassword(event: React.FormEvent) {
    event.preventDefault();
    if (!pwUser) return;
    if (!newPassword) {
      setPwError('Enter a new password.');
      return;
    }
    setSaving(true);
    try {
      await api.post(`/admin/users/${pwUser.id}/set_password/`, { password: newPassword });
      showSuccess(`Password changed for ${pwUser.full_name}.`);
      setPwUser(null);
    } catch (err) {
      setPwError(fieldErrors(err).password || (err instanceof Error ? err.message : 'Unable to change the password.'));
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive() {
    if (!statusUser) return;
    setSaving(true);
    try {
      await api.patch(`/admin/users/${statusUser.id}/`, { is_active: !statusUser.is_active });
      showSuccess(`${statusUser.full_name} ${statusUser.is_active ? 'deactivated' : 'reactivated'}.`);
      setStatusUser(null);
      load();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to change this account.');
    } finally {
      setSaving(false);
    }
  }

  if (loading && !users.length) return <LoadingState label="Loading users…" />;

  return (
    <div>
      <PageHeader
        title="Users & Roles"
        subtitle="Staff accounts and what each department can access"
        icon={Users}
        actions={
          <button type="button" className="btn btn-primary" onClick={openCreate}>
            <Plus size={15} /> Add user
          </button>
        }
      />
      {error && <ErrorBanner message={error} onRetry={load} />}

      <div className="role-chips" role="group" aria-label="Filter by role">
        <button type="button" className={roleFilter === '' ? 'active' : ''} aria-pressed={roleFilter === ''} onClick={() => setRoleFilter('')}>
          All roles <span>{users.filter((u) => u.is_active).length}</span>
        </button>
        {ROLE_ORDER.map((name) => {
          const info = roles.find((r) => r.name === name);
          return (
            <button
              key={name}
              type="button"
              className={roleFilter === name ? 'active' : ''}
              aria-pressed={roleFilter === name}
              title={info?.description}
              onClick={() => setRoleFilter(roleFilter === name ? '' : name)}
            >
              {name} <span>{info?.active_users ?? 0}</span>
            </button>
          );
        })}
      </div>

      <div className="card users-toolbar">
        <label className="users-search">
          <Search size={15} aria-hidden="true" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, username or email…" aria-label="Search users" />
        </label>
        {inactiveCount > 0 && (
          <label className="users-inactive-toggle">
            <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
            Show deactivated ({inactiveCount})
          </label>
        )}
      </div>

      <div className="users-table">
        <DataTable<StaffUser>
          rows={visible}
          rowKey={(u) => u.id}
          pagination={{ pageSize: 10, itemLabel: 'users', resetKey: `${search}|${roleFilter}|${showInactive}` }}
          emptyTitle="No users match"
          emptyDescription="Change the search or role filter, or add a new user."
          rowClassName={(u) => (u.is_active ? '' : 'user-row-inactive')}
          columns={[
            {
              key: 'name',
              header: 'User',
              width: '32%',
              render: (u) => (
                <div className="user-cell">
                  <EntityAvatar name={u.full_name} size={34} />
                  <div style={{ minWidth: 0 }}>
                    <div className="user-name">
                      {u.full_name}
                      {u.id === me?.id && <span className="user-you">You</span>}
                    </div>
                    <div className="muted user-sub">@{u.username}{u.email ? ` · ${u.email}` : ''}</div>
                  </div>
                </div>
              ),
            },
            {
              key: 'roles',
              header: 'Roles',
              render: (u) => (
                <div className="user-roles">
                  {u.roles.length ? u.roles.map((r) => <span key={r} className={`role-pill role-${r.toLowerCase()}`}>{r}</span>) : <span className="muted">No role</span>}
                </div>
              ),
            },
            {
              key: 'status',
              header: 'Status',
              width: 110,
              render: (u) => <span className={`user-status ${u.is_active ? 'on' : 'off'}`}>{u.is_active ? 'Active' : 'Deactivated'}</span>,
            },
            {
              key: 'last',
              header: 'Last sign-in',
              width: 170,
              render: (u) => <span className="muted" style={{ fontSize: 12.5 }}>{lastSeen(u.last_login)}</span>,
            },
            {
              key: 'actions',
              header: '',
              width: 128,
              align: 'right',
              render: (u) => (
                <div className="user-actions">
                  <button type="button" className="icon-btn" title="Edit" aria-label={`Edit ${u.full_name}`} onClick={() => openEdit(u)}>
                    <Pencil size={15} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    title="Change password"
                    aria-label={`Change password for ${u.full_name}`}
                    onClick={() => {
                      setPwUser(u);
                      setNewPassword('');
                      setPwError('');
                    }}
                  >
                    <KeyRound size={15} />
                  </button>
                  {u.id !== me?.id && (
                    <button
                      type="button"
                      className={`icon-btn ${u.is_active ? 'danger' : ''}`}
                      title={u.is_active ? 'Deactivate' : 'Reactivate'}
                      aria-label={`${u.is_active ? 'Deactivate' : 'Reactivate'} ${u.full_name}`}
                      onClick={() => setStatusUser(u)}
                    >
                      {u.is_active ? <UserX size={15} /> : <UserCheck size={15} />}
                    </button>
                  )}
                </div>
              ),
            },
          ]}
        />
      </div>

      <Modal open={formOpen} onClose={() => !saving && setFormOpen(false)} title={editing ? `Edit ${editing.full_name}` : 'Add user'}>
        <form onSubmit={save} noValidate style={{ display: 'grid', gap: 14 }}>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="u-first">First name *</label>
              <input id="u-first" className="input" value={form.first_name} aria-invalid={Boolean(errors.first_name)}
                onChange={(e) => { setForm({ ...form, first_name: e.target.value }); setErrors({ ...errors, first_name: '' }); }} />
              {errors.first_name && <div className="field-error">{errors.first_name}</div>}
            </div>
            <div className="field">
              <label htmlFor="u-last">Last name</label>
              <input id="u-last" className="input" value={form.last_name} onChange={(e) => setForm({ ...form, last_name: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="u-username">Username *</label>
              <input id="u-username" className="input" autoComplete="off" value={form.username} disabled={Boolean(editing)}
                aria-invalid={Boolean(errors.username)}
                onChange={(e) => { setForm({ ...form, username: e.target.value.replace(/\s/g, '').toLowerCase() }); setErrors({ ...errors, username: '' }); }} />
              {errors.username ? <div className="field-error">{errors.username}</div> : editing && <div className="muted" style={{ fontSize: 11.5 }}>Usernames can't be changed.</div>}
            </div>
            <div className="field">
              <label htmlFor="u-email">Email</label>
              <input id="u-email" className="input" type="email" value={form.email} aria-invalid={Boolean(errors.email)}
                onChange={(e) => { setForm({ ...form, email: e.target.value }); setErrors({ ...errors, email: '' }); }} />
              {errors.email && <div className="field-error">{errors.email}</div>}
            </div>
            {!editing && (
              <div className="field" style={{ gridColumn: '1 / -1' }}>
                <label htmlFor="u-password">Starting password *</label>
                <PasswordInput id="u-password" value={form.password} invalid={Boolean(errors.password)}
                  onChange={(v) => { setForm({ ...form, password: v }); setErrors({ ...errors, password: '' }); }} />
                {errors.password ? <div className="field-error">{errors.password}</div> : <div className="muted" style={{ fontSize: 11.5 }}>At least 8 characters, not too similar to their name.</div>}
              </div>
            )}
          </div>

          <fieldset className="role-picker" aria-invalid={Boolean(errors.roles)}>
            <legend>Roles *</legend>
            {ROLE_ORDER.map((name) => {
              const info = roles.find((r) => r.name === name);
              const locked = editing?.id === me?.id && name === 'Owner';
              return (
                <label key={name} className={`role-option ${form.roles.includes(name) ? 'checked' : ''}`}>
                  <input type="checkbox" checked={form.roles.includes(name)} disabled={locked} onChange={() => toggleRole(name)} />
                  <span>
                    <strong>{name}</strong>
                    <small>{locked ? "You can't remove your own Owner role" : info?.description}</small>
                  </span>
                </label>
              );
            })}
            {errors.roles && <div className="field-error">{errors.roles}</div>}
          </fieldset>

          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setFormOpen(false)} disabled={saving}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              <ShieldCheck size={15} /> {saving ? 'Saving…' : editing ? 'Save changes' : 'Create account'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(pwUser)} onClose={() => !saving && setPwUser(null)} title={`Change password · ${pwUser?.full_name || ''}`}>
        <form onSubmit={savePassword} noValidate style={{ display: 'grid', gap: 14 }}>
          <div className="field">
            <label htmlFor="u-newpw">New password</label>
            <PasswordInput id="u-newpw" value={newPassword} invalid={Boolean(pwError)} onChange={(v) => { setNewPassword(v); setPwError(''); }} />
            {pwError ? <div className="field-error">{pwError}</div> : <div className="muted" style={{ fontSize: 11.5 }}>They'll use this the next time they sign in.</div>}
          </div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setPwUser(null)} disabled={saving}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Change password'}</button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(statusUser)} onClose={() => !saving && setStatusUser(null)} title={statusUser?.is_active ? `Deactivate ${statusUser?.full_name}?` : `Reactivate ${statusUser?.full_name}?`}>
        <p style={{ margin: '0 0 16px', fontSize: 13, color: '#334155', lineHeight: 1.6 }}>
          {statusUser?.is_active
            ? 'They will no longer be able to sign in. Their leads, quotations and history stay as they are, and you can reactivate them later.'
            : 'They will be able to sign in again with their existing password.'}
        </p>
        <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-secondary" onClick={() => setStatusUser(null)} disabled={saving}>Cancel</button>
          <button type="button" className={`btn ${statusUser?.is_active ? 'btn-danger' : 'btn-primary'}`} onClick={toggleActive} disabled={saving}>
            {saving ? 'Saving…' : statusUser?.is_active ? 'Deactivate' : 'Reactivate'}
          </button>
        </div>
      </Modal>
    </div>
  );
}
