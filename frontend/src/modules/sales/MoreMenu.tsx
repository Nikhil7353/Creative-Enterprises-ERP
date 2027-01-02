/** A ⋮ button with a short menu. Like every menu, it closes when you click elsewhere. */
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MoreVertical } from 'lucide-react';

export interface MoreItem { key: string; label: string; icon: React.ReactNode; onSelect: () => void; danger?: boolean }

const WIDTH = 232;

export function MoreMenu({ label, items }: { label: string; items: MoreItem[] }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    if (!at) return undefined;
    menu.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const close = () => setAt(null);
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!menu.current?.contains(target) && !trigger.current?.contains(target)) close();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { close(); trigger.current?.focus(); } };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [at]);

  function toggle() {
    if (at) { setAt(null); return; }
    const rect = trigger.current!.getBoundingClientRect();
    const height = items.length * 42 + 12;
    setAt({
      left: Math.max(8, Math.min(rect.right - WIDTH, window.innerWidth - WIDTH - 8)),
      top: rect.bottom + height + 8 > window.innerHeight ? Math.max(8, rect.top - height - 4) : rect.bottom + 4,
    });
  }

  return (
    <>
      <button ref={trigger} type="button" className="btn btn-secondary btn-sm more-trigger" aria-haspopup="menu" aria-expanded={Boolean(at)} aria-label={label} title="More options" onClick={toggle}>
        <MoreVertical size={15} />
      </button>
      {at && createPortal(
        <div ref={menu} className="lead-action-menu" role="menu" aria-label={label} style={at}>
          {items.map((item) => (
            <button key={item.key} type="button" role="menuitem" className={`lead-action-item${item.danger ? ' lead-action-item-danger lead-action-group-start' : ''}`}
              onClick={() => { setAt(null); item.onSelect(); }}>
              {item.icon}<span className="lead-action-label">{item.label}</span>
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}
