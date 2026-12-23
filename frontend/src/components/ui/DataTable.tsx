import React, { useRef } from 'react';
import { EmptyState, LoadingState } from './Primitives';
import { Pagination, usePagination } from './Pagination';

export interface DataColumn<T> {
  key: string;
  header: string;
  render: (row: T) => React.ReactNode;
  align?: 'left' | 'right' | 'center';
  width?: string | number;
}

export function DataTable<T>({
  rows,
  columns,
  rowKey,
  loading = false,
  loadingLabel = 'Loading records...',
  emptyTitle = 'No records found',
  emptyDescription = 'Try adjusting your filters or create a new record.',
  emptyAction,
  onRowClick,
  rowClassName,
  pagination,
}: {
  rows: T[];
  columns: DataColumn<T>[];
  rowKey: (row: T) => string | number;
  loading?: boolean;
  loadingLabel?: string;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
  onRowClick?: (row: T) => void;
  rowClassName?: (row: T) => string;
  /** Show a page at a time. Change resetKey when filters or search change, to go back to page 1. */
  pagination?: { pageSize?: number; pageSizeOptions?: number[]; resetKey?: string; itemLabel?: string };
}) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const pager = usePagination(rows, { pageSize: pagination?.pageSize ?? 10, resetKey: pagination?.resetKey });
  const visibleRows = pagination ? pager.pageRows : rows;

  function goToPage(next: number) {
    pager.setPage(next);
    const top = cardRef.current?.getBoundingClientRect().top;
    if (top !== undefined && top < 0) cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  if (loading) {
    return <LoadingState label={loadingLabel} />;
  }
  if (rows.length === 0) {
    return <EmptyState title={emptyTitle} description={emptyDescription} action={emptyAction} />;
  }

  return (
    <div className="card" ref={cardRef}>
      <div className="table-wrap">
        <table className="erp-table">
          <thead>
            <tr>
              {columns.map((col) => (
                <th key={col.key} style={{ textAlign: col.align || 'left', width: col.width }}>
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row) => (
              <tr
                key={rowKey(row)}
                className={rowClassName ? rowClassName(row) : undefined}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                tabIndex={onRowClick ? 0 : undefined}
                onKeyDown={(event) => {
                  if (onRowClick && event.target === event.currentTarget && event.key === 'Enter') {
                    onRowClick(row);
                  }
                }}
                style={onRowClick ? { cursor: 'pointer' } : undefined}
              >
                {columns.map((col) => (
                  <td key={col.key} style={{ textAlign: col.align || 'left' }}>
                    {col.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pagination && (
        <Pagination
          page={pager.page}
          totalPages={pager.totalPages}
          total={pager.total}
          pageSize={pager.pageSize}
          onPageChange={goToPage}
          onPageSizeChange={pager.setPageSize}
          pageSizeOptions={pagination.pageSizeOptions}
          itemLabel={pagination.itemLabel}
        />
      )}
    </div>
  );
}
