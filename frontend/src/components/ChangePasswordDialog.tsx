import React, { useEffect, useState } from 'react';
import { ApiError, api } from '../api/client';
import { useToast } from '../context/ToastContext';
import { Modal } from './ui';

type Field = 'current' | 'next' | 'confirm';

function firstMessage(value: unknown): string {
  if (Array.isArray(value)) return value.map(String).join(' ');
  return typeof value === 'string' ? value : '';
}

/** "Change my password": the signed-in person types the current password and the new one twice. */
export function ChangePasswordDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { showSuccess } = useToast();
  const [values, setValues] = useState<Record<Field, string>>({ current: '', next: '', confirm: '' });
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) {
      setValues({ current: '', next: '', confirm: '' });
      setErrors({});
      setShow(false);
    }
  }, [open]);

  const set = (field: Field) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setValues((v) => ({ ...v, [field]: e.target.value }));
    setErrors((er) => ({ ...er, [field]: undefined }));
  };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const found: Partial<Record<Field, string>> = {};
    if (!values.current) found.current = 'Type your current password.';
    if (values.next.length < 8) found.next = 'Use at least 8 characters.';
    else if (values.next === values.current) found.next = 'Choose a password different from the current one.';
    if (!found.next && values.confirm !== values.next) found.confirm = 'This does not match the new password.';
    setErrors(found);
    if (Object.keys(found).length) return;
    setSaving(true);
    try {
      await api.post('/auth/change-password/', { current_password: values.current, new_password: values.next });
      showSuccess('Your password has been changed. Use the new one next time you sign in.');
      onClose();
    } catch (err) {
      const data = err instanceof ApiError && err.data && typeof err.data === 'object' ? (err.data as Record<string, unknown>) : {};
      setErrors({
        current: firstMessage(data.current_password) || undefined,
        next: firstMessage(data.new_password) || (data.current_password ? undefined : err instanceof Error ? err.message : 'Could not change the password.'),
      });
    } finally {
      setSaving(false);
    }
  }

  const field = (key: Field, label: string, autoComplete: string, hint?: string) => (
    <label className={`field${errors[key] ? ' has-error' : ''}`}>
      <span>{label}</span>
      <input
        className="input"
        type={show ? 'text' : 'password'}
        autoComplete={autoComplete}
        value={values[key]}
        onChange={set(key)}
        aria-invalid={Boolean(errors[key])}
        aria-describedby={errors[key] ? `pw-${key}-error` : undefined}
      />
      {errors[key] ? <small id={`pw-${key}-error`} className="field-error">{errors[key]}</small>
        : hint && <small className="muted">{hint}</small>}
    </label>
  );

  return (
    <Modal open={open} onClose={onClose} title="Change my password">
      <form className="change-password-form" onSubmit={save} noValidate>
        {field('current', 'Current password', 'current-password')}
        {field('next', 'New password', 'new-password', 'At least 8 characters. Avoid your name or username.')}
        {field('confirm', 'Type the new password again', 'new-password')}
        <label className="change-password-show">
          <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />
          Show passwords
        </label>
        <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Change password'}</button>
        </div>
      </form>
    </Modal>
  );
}
