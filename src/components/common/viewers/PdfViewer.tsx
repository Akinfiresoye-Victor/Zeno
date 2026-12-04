import React, { useState } from 'react';

interface PdfViewerProps {
  base64?: string;
  extractedText?: string;
  pageCount?: number;
}

export const PdfViewer: React.FC<PdfViewerProps> = ({ base64, extractedText, pageCount }) => {
  const [tab, setTab] = useState<'embed' | 'text'>(base64 ? 'embed' : 'text');

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex items-center justify-between border-b border-white/10 pb-2 text-[12px]">
        <span className="text-white/55">{pageCount ? `${pageCount} pages` : 'PDF Document'}</span>
        <div className="flex gap-1 rounded bg-white/[0.05] p-0.5">
          {base64 && (
            <button
              type="button"
              onClick={() => setTab('embed')}
              className={`rounded px-2.5 py-1 ${tab === 'embed' ? 'bg-white text-black font-medium' : 'text-white/60 hover:text-white'}`}
            >
              PDF View
            </button>
          )}
          <button
            type="button"
            onClick={() => setTab('text')}
            className={`rounded px-2.5 py-1 ${tab === 'text' ? 'bg-white text-black font-medium' : 'text-white/60 hover:text-white'}`}
          >
            Extracted Text
          </button>
        </div>
      </div>

      {tab === 'embed' && base64 ? (
        <iframe
          title="PDF Preview"
          src={`data:application/pdf;base64,${base64}`}
          className="h-full w-full flex-1 rounded-control border border-white/12 bg-white"
        />
      ) : (
        <pre className="flex-1 overflow-auto whitespace-pre-wrap rounded-control border border-white/12 bg-[#070709] p-4 font-mono text-[12px] leading-relaxed text-white/85">
          {extractedText || 'No selectable text extracted from this PDF.'}
        </pre>
      )}
    </div>
  );
};

export default PdfViewer;
