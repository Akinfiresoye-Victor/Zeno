import React, { useEffect, useState } from 'react';

interface PdfViewerProps {
  base64?: string;
  extractedText?: string;
  pageCount?: number;
}

type FitMode = 'width' | 'page';
const FIT_KEY = 'zeno-pdf-fit';

const css = `
.pdfv{--pv-text:var(--text,#fff);--pv-text-2:var(--text-2,rgba(255,255,255,.64));--pv-text-3:var(--text-3,rgba(255,255,255,.4));--pv-line:var(--line,rgba(255,255,255,.1));--pv-s1:var(--surface-1,rgba(255,255,255,.04));--pv-s3:var(--surface-3,rgba(255,255,255,.11));
display:flex;flex:1;flex-direction:column;width:100%;height:100%;min-height:0;min-width:0;overflow:hidden;color:var(--pv-text)}
.pdfv-bar{display:flex;flex-shrink:0;align-items:center;justify-content:space-between;gap:12px;height:32px;padding:0 10px 0 14px;border-bottom:1px solid var(--pv-line);font-size:12px}
.pdfv-count{color:var(--pv-text-3);font-variant-numeric:tabular-nums}
.pdfv-controls{display:flex;align-items:center;gap:10px}
.pdfv-seg{display:flex;gap:1px;padding:2px;border-radius:5px;background:var(--pv-s1)}
.pdfv-seg button{padding:2px 9px;border:0;border-radius:3px;background:transparent;color:var(--pv-text-2);font-family:inherit;font-size:12px;font-weight:500;line-height:1.5;cursor:pointer;transition:background .12s,color .12s}
.pdfv-seg button:hover{color:var(--pv-text)}
.pdfv-seg button[aria-pressed=true]{background:var(--pv-s3);color:var(--pv-text)}
.pdfv-frame{display:block;flex:1;width:100%;min-height:0;border:0;background:transparent}
.pdfv-text{flex:1;min-height:0;margin:0;overflow:auto;padding:16px 20px;font-family:var(--font-mono,'JetBrains Mono',ui-monospace,Consolas,monospace);font-size:12.5px;line-height:1.7;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--pv-text)}
.pdfv-status{display:flex;flex:1;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px;color:var(--pv-text-2);font-size:13px;text-align:center}
.pdfv-status button{height:32px;padding:0 12px;border:1px solid var(--line-strong,rgba(255,255,255,.22));border-radius:6px;background:transparent;color:var(--pv-text);font-family:inherit;font-size:12px;font-weight:500;cursor:pointer}
.pdfv-status button:hover{background:var(--pv-s3)}
`;

const readFit = (): FitMode => {
  try {
    return localStorage.getItem(FIT_KEY) === 'page' ? 'page' : 'width';
  } catch {
    return 'width';
  }
};

export const PdfViewer: React.FC<PdfViewerProps> = ({ base64, extractedText, pageCount }) => {
  const [tab, setTab] = useState<'embed' | 'text'>(base64 ? 'embed' : 'text');
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [embedError, setEmbedError] = useState(false);
  const [fit, setFit] = useState<FitMode>(readFit);

  useEffect(() => {
    setTab(base64 ? 'embed' : 'text');
  }, [base64]);

  useEffect(() => {
    if (!base64) {
      setPdfUrl(null);
      return;
    }

    let url: string | null = null;
    try {
      const cleanBase64 = base64
        .replace(/^data:[^;]+;base64,/i, '')
        .replace(/\s/g, '');
      const binary = atob(cleanBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      setPdfUrl(url);
      setEmbedError(false);
    } catch (error) {
      console.error('Could not prepare PDF preview:', error);
      setPdfUrl(null);
      setEmbedError(true);
    }

    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [base64]);

  const changeFit = (next: FitMode) => {
    setFit(next);
    try {
      localStorage.setItem(FIT_KEY, next);
    } catch {}
  };

  // Open parameters understood by the built-in PDF viewer: fit the page to the
  // pane so nothing scrolls sideways, and keep the thumbnail rail closed.
  const src = pdfUrl ? `${pdfUrl}#view=${fit === 'page' ? 'Fit' : 'FitH'}&navpanes=0` : '';

  return (
    <div className="pdfv">
      <style>{css}</style>

      <div className="pdfv-bar">
        <span className="pdfv-count">{pageCount ? `${pageCount} ${pageCount === 1 ? 'page' : 'pages'}` : 'PDF'}</span>
        <div className="pdfv-controls">
          {tab === 'embed' && base64 && (
            <div className="pdfv-seg" role="group" aria-label="Fit">
              <button type="button" aria-pressed={fit === 'width'} onClick={() => changeFit('width')} title="Fit to width">
                Width
              </button>
              <button type="button" aria-pressed={fit === 'page'} onClick={() => changeFit('page')} title="Fit a whole page">
                Page
              </button>
            </div>
          )}
          <div className="pdfv-seg" role="group" aria-label="View">
            {base64 && (
              <button type="button" aria-pressed={tab === 'embed'} onClick={() => setTab('embed')}>
                PDF
              </button>
            )}
            <button type="button" aria-pressed={tab === 'text'} onClick={() => setTab('text')}>
              Text
            </button>
          </div>
        </div>
      </div>

      {tab === 'embed' && base64 ? (
        pdfUrl ? (
          <iframe key={src} title="PDF preview" src={src} className="pdfv-frame" />
        ) : (
          <div className="pdfv-status">
            <p>{embedError ? 'This PDF could not be displayed in the built-in viewer.' : 'Preparing PDF...'}</p>
            {embedError && (
              <button type="button" onClick={() => setTab('text')}>
                Read the text instead
              </button>
            )}
          </div>
        )
      ) : (
        <pre className="pdfv-text">{extractedText || 'No selectable text was found in this PDF.'}</pre>
      )}
    </div>
  );
};

export default PdfViewer;