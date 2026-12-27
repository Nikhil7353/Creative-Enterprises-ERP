import React, { useState } from 'react';
import { Search, SlidersHorizontal } from 'lucide-react';

/**
 * The search-and-filter box at the top of a list page.
 * `tabs` (usually a TabPills) sit at the start of the same box, so a page
 * needs one row for tabs, search and filters instead of two.
 * On a phone the `filters` fold behind a "Filters" button; search, tabs and
 * the right-hand slot stay visible.
 */
export function FilterBar({
  search,
  onSearchChange,
  searchPlaceholder = 'Search...',
  filters,
  rightSlot,
  tabs,
  activeFilters = 0,
  singleRow = false,
}: {
  search: string;
  onSearchChange: (val: string) => void;
  searchPlaceholder?: string;
  filters?: React.ReactNode;
  rightSlot?: React.ReactNode;
  tabs?: React.ReactNode;
  /** How many filters are set away from their default; shown on the phone "Filters" button. */
  activeFilters?: number;
  singleRow?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const panelId = React.useId();
  return (
    <div className={`card filter-panel${singleRow ? ' filter-panel-single-row' : ''}${tabs ? ' has-tabs' : ''}`}>
      <div className="row-actions filter-panel-row">
        {tabs && <div className="filter-panel-tabs">{tabs}</div>}
        <div className="row-actions filter-panel-main">
          <div className="filter-panel-search">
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
          {filters && (
            <button
              type="button"
              className={`btn btn-secondary filter-panel-toggle${activeFilters > 0 ? ' is-set' : ''}`}
              aria-expanded={open}
              aria-controls={panelId}
              onClick={() => setOpen((o) => !o)}
            >
              <SlidersHorizontal size={15} />
              <span>{activeFilters > 0 ? `Filters · ${activeFilters}` : 'Filters'}</span>
            </button>
          )}
          {filters && (
            <div id={panelId} className="filter-panel-more" data-open={open ? 'true' : 'false'}>
              {filters}
            </div>
          )}
        </div>
        {rightSlot && <div className="row-actions filter-panel-right">{rightSlot}</div>}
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
