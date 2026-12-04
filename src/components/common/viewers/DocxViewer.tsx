import React from 'react';

interface DocxViewerProps {
  paragraphs?: string[];
  tables?: string[][][];
}

export const DocxViewer: React.FC<DocxViewerProps> = ({ paragraphs = [], tables = [] }) => {
  return (
    <div className="flex-1 space-y-4 overflow-auto pr-2 text-[14px] leading-relaxed text-white/85">
      {paragraphs.length === 0 && tables.length === 0 && (
        <p className="text-white/45">This Word document has no readable text.</p>
      )}
      {paragraphs.map((p, idx) => (
        <p key={idx} className="whitespace-pre-wrap">
          {p}
        </p>
      ))}
      {tables.map((tbl, tIdx) => (
        <div key={tIdx} className="overflow-auto rounded-control border border-white/15">
          <table className="w-full border-collapse text-left text-[12px]">
            <tbody>
              {tbl.map((row, rIdx) => (
                <tr key={rIdx} className="border-b border-white/10">
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className="border-r border-white/10 px-3 py-1.5">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
};

export default DocxViewer;
