import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Loader2, Plus, Search, X, type LucideIcon } from 'lucide-react';

export interface SelectOption {
  value: string;
  label: string;
  badge?: string;
  subtext?: string;
  keywords?: string;
}

export interface SelectFooterAction {
  label: string;
  onClick: (searchQuery: string) => void;
}

export function SelectDropdown({
  value,
  onChange,
  options,
  placeholder = 'Select...',
  icon: Icon,
  labelPrefix,
  searchable,
  highlightWhenSet = true,
  defaultValue = '',
  minWidth = 155,
  disabled = false,
  ariaLabel,
  footerAction,
  onSearch,
  searchLoading = false,
  maxVisible = 60,
  menuMaxWidth,
}: {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  icon?: LucideIcon;
  labelPrefix?: string;
  searchable?: boolean;
  highlightWhenSet?: boolean;
  defaultValue?: string;
  minWidth?: number | string;
  disabled?: boolean;
  ariaLabel?: string;
  footerAction?: SelectFooterAction;
  onSearch?: (query: string) => void;
  searchLoading?: boolean;
  maxVisible?: number;
  menuMaxWidth?: number;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [menuPos, setMenuPos] = useState<{ top?: number; bottom?: number; left: number; minWidth: number; maxHeight?: number }>({
    top: 0,
    left: 0,
    minWidth: 160,
  });
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const isSearchable = searchable ?? (options.length > 6 || Boolean(onSearch));
  const selectedOpt = options.find((o) => o.value === value);
  const isActive = highlightWhenSet && value !== defaultValue;
  const resolvedMaxW = menuMaxWidth ?? (footerAction || options.some((o) => o.subtext) ? 370 : 310);

  const updateMenuPosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    // A searchable list with an "Add new…" footer needs about 340 px; open upwards when it fits better there.
    const openUp = spaceBelow < 340 && rect.top > spaceBelow;
    const clampedLeft = Math.min(rect.left, Math.max(8, window.innerWidth - Math.max(rect.width, resolvedMaxW) - 8));
    setMenuPos({
      top: openUp ? undefined : rect.bottom + 6,
      bottom: openUp ? window.innerHeight - rect.top + 6 : undefined,
      left: Math.max(8, clampedLeft),
      minWidth: rect.width,
      // Never run past the window edge: the list scrolls and the footer stays visible.
      maxHeight: Math.max(160, (openUp ? rect.top : spaceBelow) - 14),
    });
  }, [resolvedMaxW]);

  useLayoutEffect(() => {
    if (!open) return;
    updateMenuPosition();
  }, [open, updateMenuPosition]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        wrapRef.current &&
        !wrapRef.current.contains(target) &&
        (!menuRef.current || !menuRef.current.contains(target))
      ) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onReposition = () => updateMenuPosition();
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onReposition, true);
    window.addEventListener('resize', onReposition);
    if (isSearchable) {
      setTimeout(() => searchRef.current?.focus(), 20);
    }
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onReposition, true);
      window.removeEventListener('resize', onReposition);
    };
  }, [open, isSearchable, updateMenuPosition]);

  useEffect(() => {
    if (!open || !onSearch) return;
    const timer = setTimeout(() => {
      onSearch(query.trim());
    }, 200);
    return () => clearTimeout(timer);
  }, [open, query, onSearch]);

  const trimmedQuery = query.trim().toLowerCase();
  const filteredOptions = trimmedQuery
    ? options.filter(
        (o) =>
          o.label.toLowerCase().includes(trimmedQuery) ||
          (o.subtext || '').toLowerCase().includes(trimmedQuery) ||
          (o.badge || '').toLowerCase().includes(trimmedQuery) ||
          (o.keywords || '').toLowerCase().includes(trimmedQuery)
      )
    : options;
  const visibleOptions = filteredOptions.slice(0, maxVisible);
  const hasMoreOptions = filteredOptions.length > maxVisible;

  const displayLabel = selectedOpt ? selectedOpt.label : placeholder;

  return (
    <div className="ui-select-wrap" ref={wrapRef} style={{ minWidth }}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel || labelPrefix || placeholder}
        className={`ui-select-trigger ${open ? 'open' : ''} ${isActive ? 'active-filter' : ''}`}
        onClick={() => setOpen((o) => !o)}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0, overflow: 'hidden' }}>
          {Icon && <Icon size={14} style={{ flexShrink: 0, color: isActive ? '#1d4ed8' : '#64748b' }} />}
          <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {labelPrefix && (
              <span style={{ color: isActive ? '#1d4ed8' : '#64748b', fontWeight: 500, marginRight: 4 }}>
                {labelPrefix}:
              </span>
            )}
            <span>{displayLabel}</span>
          </span>
        </span>

        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
          {isActive && value !== defaultValue && (
            <span
              role="button"
              tabIndex={-1}
              title="Clear selection"
              onClick={(e) => {
                e.stopPropagation();
                onChange(defaultValue);
                setOpen(false);
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 16,
                height: 16,
                borderRadius: 999,
                backgroundColor: '#dbeafe',
                color: '#1e40af',
              }}
            >
              <X size={11} />
            </span>
          )}
          <ChevronDown
            size={14}
            style={{
              color: isActive ? '#1d4ed8' : '#64748b',
              transform: open ? 'rotate(180deg)' : 'rotate(0deg)',
              transition: 'transform 0.15s ease',
            }}
          />
        </span>
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            className="ui-select-menu"
            role="listbox"
            style={{
              position: 'fixed',
              top: menuPos.top !== undefined ? menuPos.top : 'auto',
              bottom: menuPos.bottom !== undefined ? menuPos.bottom : 'auto',
              left: menuPos.left,
              minWidth: menuPos.minWidth,
              maxWidth: resolvedMaxW,
              maxHeight: menuPos.maxHeight,
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              zIndex: 95,
            }}
          >
            {isSearchable && (
              <div className="ui-select-search" style={{ flex: 'none' }}>
                <div style={{ position: 'relative' }}>
                  <Search
                    size={13}
                    color="#64748b"
                    style={{ position: 'absolute', left: 8, top: '50%', transform: 'translateY(-50%)' }}
                  />
                  <input
                    ref={searchRef}
                    type="text"
                    className="input"
                    style={{ minHeight: 30, padding: '4px 28px 4px 26px', fontSize: 12 }}
                    placeholder="Type to filter..."
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  {searchLoading && (
                    <Loader2
                      size={13}
                      className="spin"
                      color="#1d4ed8"
                      style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)' }}
                    />
                  )}
                </div>
              </div>
            )}

            <div className="ui-select-list" style={{ flex: '1 1 auto', minHeight: 0 }}>
              {visibleOptions.length === 0 ? (
                <div style={{ padding: '12px 10px', fontSize: 12, color: '#64748b', textAlign: 'center' }}>
                  {searchLoading ? 'Searching companies...' : 'No matching options'}
                </div>
              ) : (
                <>
                  {visibleOptions.map((opt) => {
                    const isSelected = opt.value === value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        className={`ui-select-option ${isSelected ? 'selected' : ''}`}
                        onClick={() => {
                          onChange(opt.value);
                          setOpen(false);
                        }}
                      >
                        <span style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0, flex: 1 }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {opt.label}
                            </span>
                            {opt.badge && (
                              <span className="badge badge-slate" style={{ fontSize: 10, padding: '1px 6px', flexShrink: 0 }}>
                                {opt.badge}
                              </span>
                            )}
                          </span>
                          {opt.subtext && (
                            <span
                              style={{
                                fontSize: 11,
                                color: '#64748b',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {opt.subtext}
                            </span>
                          )}
                        </span>
                        {isSelected && <Check size={14} color="#1d4ed8" style={{ flexShrink: 0 }} />}
                      </button>
                    );
                  })}
                  {hasMoreOptions && (
                    <div style={{ padding: '6px 10px', fontSize: 11, color: '#64748b', textAlign: 'center' }}>
                      Showing {visibleOptions.length} of {filteredOptions.length} — type to narrow
                    </div>
                  )}
                </>
              )}
            </div>

            {footerAction && (
              <div
                style={{
                  flex: 'none',
                  padding: 6,
                  borderTop: '1px solid rgba(203, 213, 225, 0.7)',
                  backgroundColor: 'rgba(248, 250, 252, 0.88)',
                }}
              >
                <button
                  type="button"
                  className="ui-select-option"
                  style={{
                    color: '#1d4ed8',
                    fontWeight: 600,
                    justifyContent: 'flex-start',
                    gap: 7,
                    backgroundColor: 'rgba(239, 246, 255, 0.75)',
                    border: '1px solid rgba(191, 219, 254, 0.85)',
                  }}
                  onClick={() => {
                    const searchText = query.trim();
                    setOpen(false);
                    footerAction.onClick(searchText);
                  }}
                >
                  <Plus size={14} style={{ flexShrink: 0 }} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {query.trim() ? `${footerAction.label} "${query.trim()}"` : footerAction.label}
                  </span>
                </button>
              </div>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}
