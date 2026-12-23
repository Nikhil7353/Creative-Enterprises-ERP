import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { EmptyState } from './Primitives';

export interface ReportColumn<T = Record<string, unknown>> {
  key: string;
  header: string;
  align?: 'left' | 'right' | 'center';
  render: (row: T) => React.ReactNode;
  csvValue: (row: T) => string | number;
}

export interface ReportTabConfig<T = any> {
  key: string;
  label: string;
  rows: T[];
  columns: ReportColumn<T>[];
  rowKey: (row: T, index: number) => string | number;
  csvFilename?: string;
  emptyTitle?: string;
  emptyDescription?: string;
}

export function TabbedReportCard({
  title,
  tabs,
}: {
  title?: string;
  tabs: ReportTabConfig[];
}) {
  const [activeKey, setActiveKey] = useState(tabs[0]?.key || '');
  const activeTab = tabs.find((t) => t.key === activeKey) || tabs[0];

  if (!activeTab) return null;

  function exportCsv() {
    if (!activeTab) return;
    const headers = activeTab.columns.map((c) => `"${c.header.replace(/"/g, '""')}"`).join(',');
    const body = activeTab.rows
      .map((row) =>
        activeTab.columns
          .map((c) => `"${String(c.csvValue(row) ?? '').replace(/"/g, '""')}"`)
          .join(',')
      )
      .join('\n');
    const blob = new Blob([`${headers}\n${body}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activeTab.csvFilename || `${activeTab.key}-report.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="card">
      <div
        className="card-header"
        style={{
          padding: '0 14px',
          minHeight: 48,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, overflowX: 'auto', flex: 1 }}>
          {title && (
            <span style={{ fontWeight: 700, fontSize: 13, color: '#0f172a', whiteSpace: 'nowrap' }}>
              {title}
            </span>
          )}
          <div style={{ display: 'flex', gap: 8 }}>
            {tabs.map((tab) => {
              const isActive = tab.key === activeTab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  className={`erp-tab ${isActive ? 'active' : ''}`}
                  onClick={() => setActiveKey(tab.key)}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={exportCsv}
          disabled={activeTab.rows.length === 0}
          title="Download active report as CSV"
        >
          <Download size={14} />
          <span>CSV</span>
        </button>
      </div>

      {activeTab.rows.length === 0 ? (
        <div className="card-body">
          <EmptyState
            title={activeTab.emptyTitle || 'No data available'}
            description={activeTab.emptyDescription || 'No records match the current filters.'}
          />
        </div>
      ) : (
        <div className="table-wrap">
          <table className="erp-table">
            <thead>
              <tr>
                {activeTab.columns.map((col) => (
                  <th key={col.key} style={{ textAlign: col.align || 'left' }}>
                    {col.header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {activeTab.rows.map((row, idx) => (
                <tr key={activeTab.rowKey(row, idx)}>
                  {activeTab.columns.map((col) => (
                    <td key={col.key} style={{ textAlign: col.align || 'left' }}>
                      {col.render(row)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
