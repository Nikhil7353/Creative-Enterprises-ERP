import React from 'react';
import { Search } from 'lucide-react';

export function FilterBar({
  search,
  onSearchChange,
  searchPlaceholder = 'Search...',
  filters,
  rightSlot,
  singleRow = false,
}: {
  search: string;
  onSearchChange: (val: string) => void;
  searchPlaceholder?: string;
  filters?: React.ReactNode;
  rightSlot?: React.ReactNode;
  singleRow?: boolean;
}) {
  return (
    <div className={`card filter-panel${singleRow ? ' filter-panel-single-row' : ''}`} style={{ marginBottom: 16, padding: 12 }}>
      <div className="row-actions" style={{ justifyContent: 'space-between', gap: 10 }}>
        <div className="row-actions" style={{ flex: '1 1 320px' }}>
          <div style={{ position: 'relative', flex: '1 1 240px', maxWidth: 340 }}>
            <Search
              size={15}
              color="#64748b"
              style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }}
            />
            <input
              type="search"
              aria-label={searchPlaceholder}
              className="input"
              style={{ paddingLeft: 32 }}
              placeholder={searchPlaceholder}
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
            />
          </div>
          {filters}
        </div>
        {rightSlot && <div className="row-actions">{rightSlot}</div>}
      </div>
    </div>
  );
}

export interface TabPillItem<K extends string = string> {
  key: K;
  label: string;
  count?: number;
}

export function TabPills<K extends string = string>({
  items,
  active,
  onChange,
  ariaLabel = 'Filter tabs',
}: {
  items: TabPillItem<K>[];
  active: K;
  onChange: (key: K) => void;
  ariaLabel?: string;
}) {
  return (
    <div className="erp-tabs" role="tablist" aria-label={ariaLabel}>
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          role="tab"
          aria-selected={active === item.key}
          className={`erp-tab ${active === item.key ? 'active' : ''}`}
          onClick={() => onChange(item.key)}
        >
          <span>{item.label}</span>
          {item.count !== undefined && (
            <span className="erp-tab-count">({item.count})</span>
          )}
        </button>
      ))}
    </div>
  );
}
