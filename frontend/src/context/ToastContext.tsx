import React, { createContext, useCallback, useContext, useState } from 'react';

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
            style={{
              padding: '12px 16px',
              borderRadius: 8,
              fontWeight: 600,
              fontSize: 13,
              boxShadow: '0 8px 20px rgba(15,23,42,0.16)',
              backgroundColor:
                t.type === 'error' ? '#FFF4E8' : t.type === 'warning' ? '#FFF4E8' : '#ECFDF5',
              color: t.type === 'error' ? '#C2410C' : t.type === 'warning' ? '#C2410C' : '#15803D',
              border:
                t.type === 'success' ? '1px solid #86EFAC' : '1px solid #FDBA74',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
            }}
          >
            <span>{t.message}</span>
            <button
              type="button"
              onClick={() => setToasts((p) => p.filter((x) => x.id !== t.id))}
              style={{
                border: 'none',
                background: 'transparent',
                cursor: 'pointer',
                color: 'inherit',
                fontWeight: 700,
              }}
              aria-label="Dismiss notification"
            >
              ×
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
