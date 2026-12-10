import React, { useMemo, useState } from 'react';
import { CodeEditorViewer } from './CodeEditorViewer';

interface SheetData {
  name: string;
  rows: string[][];
}

interface SpreadsheetViewerProps {
  sheets: SheetData[];
  fileName: string;
  rawText?: string;
  editable?: boolean;
  onSave?: (newText: string) => Promise<void>;
}

export const SpreadsheetViewer: React.FC<SpreadsheetViewerProps> = ({
  sheets,
  fileName,
  rawText,
  editable = false,
  onSave,
}) => {
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [filter, setFilter] = useState('');
  const [viewMode, setViewMode] = useState<'table' | 'raw'>('table');

  const sheet = sheets[activeSheetIdx] || { name: 'Sheet1', rows: [] };
  const headers = sheet.rows[0] || [];
  const bodyRows = useMemo(() => {
    const data = sheet.rows.slice(1);
    const q = filter.trim().toLowerCase();
    if (!q) return data;
    return data.filter((row) => row.some((cell) => cell.toLowerCase().includes(q)));
  }, [sheet, filter]);

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2 text-[12px]">
        <div className="flex flex-wrap items-center gap-1.5">
          {sheets.map((s, idx) => (
            <button
              key={s.name}
              type="button"
              onClick={() => setActiveSheetIdx(idx)}
              className={`rounded px-2.5 py-1 ${
                idx === activeSheetIdx ? 'bg-[var(--text)] text-[var(--bg)] font-medium' : 'bg-[var(--surface-1)] text-[var(--text-2)] hover:text-[var(--text)]'
              }`}
            >
              {s.name}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {viewMode === 'table' && (
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter rows..."
              className="h-7 rounded border border-[var(--line-strong)] bg-[var(--surface-1)] px-2.5 text-[12px] text-[var(--text)] outline-none placeholder:text-[var(--text-3)]"
            />
          )}
          {editable && rawText !== undefined && (
            <button
              type="button"
              onClick={() => setViewMode(viewMode === 'table' ? 'raw' : 'table')}
              className="h-7 rounded border border-[var(--line-strong)] px-2.5 text-[var(--text-2)] hover:bg-[var(--surface-2)]"
            >
              {viewMode === 'table' ? 'Edit Raw' : 'Table View'}
            </button>
          )}
        </div>
      </div>

      {viewMode === 'raw' && rawText !== undefined ? (
        <div className="min-h-0 flex-1">
          <CodeEditorViewer initialText={rawText} fileName={fileName} onSave={onSave} />
        </div>
      ) : (
        <div className="flex-1 overflow-auto rounded-control border border-[var(--line)]">
          <table className="w-full border-collapse text-left font-mono text-[12px]">
            <thead className="sticky top-0 bg-[var(--surface-1)] text-[var(--text)]">
              <tr>
                <th className="border-b border-r border-[var(--line)] px-2.5 py-1.5 text-[var(--text-3)]">#</th>
                {headers.map((h, i) => (
                  <th key={i} className="border-b border-r border-[var(--line)] px-2.5 py-1.5 font-semibold">
                    {h || `Col ${i + 1}`}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bodyRows.map((row, rIdx) => (
                <tr key={rIdx} className="border-b border-[var(--line)] hover:bg-[var(--surface-1)]">
                  <td className="border-r border-[var(--line)] px-2.5 py-1 text-[var(--text-3)]">{rIdx + 1}</td>
                  {headers.map((_, cIdx) => (
                    <td key={cIdx} className="border-r border-[var(--line)] px-2.5 py-1 text-[var(--text)]">
                      {row[cIdx] ?? ''}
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
};

export default SpreadsheetViewer;
