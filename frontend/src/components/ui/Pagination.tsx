import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { SelectDropdown } from './SelectDropdown';

/** Page numbers to show, with 'gap' where pages are skipped: 1 … 4 5 6 … 12 */
function pageList(current: number, total: number): (number | 'gap')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages = new Set([1, total, current - 1, current, current + 1]);
  if (current <= 3) [2, 3, 4].forEach((p) => pages.add(p));
  if (current >= total - 2) [total - 3, total - 2, total - 1].forEach((p) => pages.add(p));
  const sorted = [...pages].filter((p) => p >= 1 && p <= total).sort((a, b) => a - b);
  const out: (number | 'gap')[] = [];
  sorted.forEach((p, i) => {
    const prev = sorted[i - 1];
    if (i > 0 && p - prev === 2) out.push(prev + 1); // a gap of one page shows the page itself
    else if (i > 0 && p - prev > 2) out.push('gap');
    out.push(p);
  });
  return out;
}

/**
 * Client-side paging for a list. `resetKey` should change whenever filters or search change,
 * so the list goes back to page 1.
 */
export function usePagination<T>(rows: T[], { pageSize: initialSize = 10, resetKey = '' }: { pageSize?: number; resetKey?: string } = {}) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(initialSize);
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));

  useEffect(() => {
    setPage(1);
  }, [resetKey, pageSize]);

  // Deleting the last row of the last page should not leave an empty page.
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const pageRows = useMemo(() => {
    const start = (Math.min(page, totalPages) - 1) * pageSize;
    return rows.slice(start, start + pageSize);
  }, [rows, page, pageSize, totalPages]);

  return { page: Math.min(page, totalPages), setPage, pageSize, setPageSize, totalPages, pageRows, total: rows.length };
}

export function Pagination({
  page,
  totalPages,
  total,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 25, 50, 100],
  itemLabel = 'records',
}: {
  page: number;
  totalPages: number;
  total: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  pageSizeOptions?: number[];
  itemLabel?: string;
}) {
  if (total === 0) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);

  return (
    <nav className="pagination-bar" aria-label="Pagination">
      <div className="pagination-summary" aria-live="polite">
        Showing <strong>{from}–{to}</strong> of <strong>{total}</strong> {itemLabel}
      </div>

      <div className="pagination-controls">
        {onPageSizeChange && (
          <div className="pagination-size">
            <span>Rows per page</span>
            <SelectDropdown
              value={String(pageSize)}
              defaultValue={String(pageSizeOptions[0])}
              highlightWhenSet={false}
              minWidth={72}
              ariaLabel="Rows per page"
              onChange={(v) => onPageSizeChange(Number(v))}
              options={pageSizeOptions.map((n) => ({ value: String(n), label: String(n) }))}
            />
          </div>
        )}

        {totalPages > 1 && (
          <div className="pagination-pages">
            <button
              type="button"
              className="pagination-btn"
              onClick={() => onPageChange(page - 1)}
              disabled={page === 1}
              aria-label="Previous page"
            >
              <ChevronLeft size={15} />
            </button>
            {pageList(page, totalPages).map((p, i) =>
              p === 'gap' ? (
                <span key={`gap-${i}`} className="pagination-gap" aria-hidden="true">
                  …
                </span>
              ) : (
                <button
                  key={p}
                  type="button"
                  className={`pagination-btn ${p === page ? 'active' : ''}`}
                  onClick={() => onPageChange(p)}
                  aria-label={`Page ${p}`}
                  aria-current={p === page ? 'page' : undefined}
                >
                  {p}
                </button>
              )
            )}
            <button
              type="button"
              className="pagination-btn"
              onClick={() => onPageChange(page + 1)}
              disabled={page === totalPages}
              aria-label="Next page"
            >
              <ChevronRight size={15} />
            </button>
          </div>
        )}
      </div>
    </nav>
  );
}
