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
                idx === activeSheetIdx ? 'bg-white text-black font-medium' : 'bg-white/[0.05] text-white/60 hover:text-white'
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
              className="h-7 rounded border border-white/15 bg-white/[0.04] px-2.5 text-[12px] text-white outline-none placeholder:text-white/35"
            />
          )}
          {editable && rawText !== undefined && (
            <button
              type="button"
              onClick={() => setViewMode(viewMode === 'table' ? 'raw' : 'table')}
              className="h-7 rounded border border-white/15 px-2.5 text-white/75 hover:bg-white/10"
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
        <div className="flex-1 overflow-auto rounded-control border border-white/12">
          <table className="w-full border-collapse text-left font-mono text-[12px]">
            <thead className="sticky top-0 bg-[#111114] text-white/80">
              <tr>
                <th className="border-b border-r border-white/10 px-2.5 py-1.5 text-white/35">#</th>
                {headers.map((h, i) => (
                  <th key={i} className="border-b border-r border-white/10 px-2.5 py-1.5 font-semibold">
                    {h || `Col ${i + 1}`}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bodyRows.map((row, rIdx) => (
                <tr key={rIdx} className="border-b border-white/8 hover:bg-white/[0.03]">
                  <td className="border-r border-white/10 px-2.5 py-1 text-white/35">{rIdx + 1}</td>
                  {headers.map((_, cIdx) => (
                    <td key={cIdx} className="border-r border-white/10 px-2.5 py-1 text-white/80">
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
