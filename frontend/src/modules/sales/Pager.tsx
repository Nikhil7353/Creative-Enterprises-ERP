import { SelectDropdown } from '../../components/ui';

export const PAGE_SIZES = [25, 50, 100];

/** "1–25 of 46 entries · Show 25 · Previous · Page 1 of 2 · Next" under a list. */
export function Pager({
  page,
  pageSize,
  total,
  onPage,
  onPageSize,
  noun = 'entries',
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
  noun?: string;
}) {
  if (total === 0) return null;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(page, pages);
  const first = (current - 1) * pageSize + 1;
  const last = Math.min(total, current * pageSize);
  return (
    <nav className="act-pager" aria-label="Pages">
      <span className="muted" aria-live="polite">{first}–{last} of {total} {noun}</span>
      <div className="act-pager-controls">
        <label className="act-pager-size">
          Show
          <SelectDropdown ariaLabel="Rows per page" value={String(pageSize)} searchable={false} highlightWhenSet={false} minWidth={76}
            options={PAGE_SIZES.map((n) => ({ value: String(n), label: String(n) }))}
            onChange={(value) => { onPageSize(Number(value)); onPage(1); }} />
        </label>
        <button type="button" className="btn btn-secondary btn-sm" disabled={current <= 1} onClick={() => onPage(current - 1)}>Previous</button>
        <span className="act-pager-page">Page {current} of {pages}</span>
        <button type="button" className="btn btn-secondary btn-sm" disabled={current >= pages} onClick={() => onPage(current + 1)}>Next</button>
      </div>
    </nav>
  );
}

/** The rows for one page, and the page number kept inside the list's range. */
export function pageOf<T>(rows: T[], page: number, pageSize: number): T[] {
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(Math.max(1, page), pages);
  return rows.slice((current - 1) * pageSize, current * pageSize);
}
