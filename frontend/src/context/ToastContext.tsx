import React, { createContext, useCallback, useContext, useState } from 'react';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';

interface Toast {
  id: number;
  type: 'success' | 'error' | 'warning';
  message: string;
}

interface ToastContextValue {
  showSuccess: (msg: string) => void;
  showError: (msg: string) => void;
  showWarning: (msg: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const push = useCallback((type: Toast['type'], message: string) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5500);
  }, []);

  return (
    <ToastContext.Provider
      value={{
        showSuccess: (m) => push('success', m),
        showError: (m) => push('error', m),
        showWarning: (m) => push('warning', m),
      }}
    >
      {children}
      <div
        style={{
          position: 'fixed',
          bottom: 20,
          right: 20,
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          zIndex: 100,
          maxWidth: 420,
        }}
        aria-live="polite"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className="ui-glass-toast"
            style={{
              padding: '12px 14px',
              borderRadius: 11,
              fontWeight: 600,
              fontSize: 13,
              backgroundColor:
                t.type === 'error'
                  ? 'rgba(254, 242, 242, 0.9)'
                  : t.type === 'warning'
                    ? 'rgba(255, 244, 232, 0.92)'
                    : 'rgba(236, 253, 245, 0.9)',
              color: t.type === 'error' ? '#b91c1c' : t.type === 'warning' ? '#c2410c' : '#15803d',
              border:
                t.type === 'success'
                  ? '1px solid rgba(134, 239, 172, 0.85)'
                  : t.type === 'error'
                    ? '1px solid rgba(252, 165, 165, 0.85)'
                    : '1px solid rgba(253, 186, 116, 0.85)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {t.type === 'success' ? (
                <CheckCircle2 size={16} style={{ flexShrink: 0 }} />
              ) : (
                <AlertTriangle size={16} style={{ flexShrink: 0 }} />
              )}
              <span>{t.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setToasts((p) => p.filter((x) => x.id !== t.id))}
              style={{
                border: 'none',
                background: 'transparent',
                cursor: 'pointer',
                color: 'inherit',
                display: 'inline-flex',
                alignItems: 'center',
                padding: 2,
                opacity: 0.75,
              }}
              aria-label="Dismiss notification"
            >
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside ToastProvider');
  return ctx;
}
