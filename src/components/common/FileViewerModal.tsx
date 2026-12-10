import React, { useState, useEffect, useRef, Suspense } from 'react';
import { api } from '../../services/api';

// Lazy-load each viewer engine ONLY when a file of that format is opened.
const ImageViewer = React.lazy(() => import('./viewers/ImageViewer'));
const CodeEditorViewer = React.lazy(() => import('./viewers/CodeEditorViewer'));
const MarkdownViewer = React.lazy(() => import('./viewers/MarkdownViewer'));
const SpreadsheetViewer = React.lazy(() => import('./viewers/SpreadsheetViewer'));
const PdfViewer = React.lazy(() => import('./viewers/PdfViewer'));
const DocxViewer = React.lazy(() => import('./viewers/DocxViewer'));
const MediaViewer = React.lazy(() => import('./viewers/MediaViewer'));
const ArchiveViewer = React.lazy(() => import('./viewers/ArchiveViewer'));

interface FileViewerModalProps {
  filePath: string;
  onClose: () => void;
  onFileSaved?: () => void;
}

const css = `
.fv { position: fixed; inset: 0; z-index: 50; display: flex; align-items: center; justify-content: center; padding: 24px; background: rgba(0,0,0,.76); color: var(--text); font: 400 14px/21px 'Hanken Grotesk Variable', 'Hanken Grotesk', 'Segoe UI', sans-serif; }
.fv-sheet { display: flex; flex-direction: column; width: 100%; max-width: 520px; max-height: 100%; overflow: hidden; background: #000; border: 1px solid var(--line-strong); border-radius: 14px; outline: none; }
.fv-sheet.is-wide { max-width: 1040px; height: 88vh; }
[data-theme='light'] .fv-sheet { background: #fff; }
.fv-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 12px 16px; border-bottom: 1px solid var(--line); }
.fv-head > div:first-child { min-width: 0; }
.fv h2 { margin: 0; font: 700 20px/26px 'Bricolage Grotesque Variable', 'Bricolage Grotesque', 'Segoe UI', sans-serif; font-variation-settings: 'wdth' 82; overflow-wrap: anywhere; }
.fv-path { margin-top: 2px; overflow: hidden; color: var(--text-2); font: 400 12px/16px 'JetBrains Mono', Consolas, monospace; text-overflow: ellipsis; white-space: nowrap; user-select: text; }
.fv-message { padding: 24px; overflow-y: auto; }
.fv-message p { margin: 8px 0 12px; color: var(--text-2); }
.fv-actions { display: flex; flex-shrink: 0; justify-content: flex-end; gap: 8px; }
.fv-message .fv-actions { margin-top: 24px; }
.fv-btn { height: 34px; padding: 0 12px; border-radius: 6px; border: 1px solid var(--line-strong); background: transparent; color: var(--text); font: inherit; font-weight: 600; cursor: pointer; }
.fv-btn:hover { background: var(--surface-2); }
.fv-btn:focus-visible { outline: 2px solid var(--text); outline-offset: 2px; }
.fv-body { flex: 1; display: flex; flex-direction: column; overflow: hidden; padding: 16px 20px; user-select: text; }
.fv .markdown-content { width: 100%; max-width: none; font-size: 15px; line-height: 24px; color: var(--text); }
.fv .markdown-content pre { padding: 12px; overflow-x: auto; background: var(--surface-1); border: 1px solid var(--line); border-radius: 6px; }
.fv .markdown-content a { color: inherit; text-decoration: underline; }
.fv .markdown-content th, .fv .markdown-content td { padding: 4px 12px 4px 0; border-bottom: 1px solid var(--line); text-align: left; }
`;

export const FileViewerModal: React.FC<FileViewerModalProps> = ({ filePath, onClose, onFileSaved }) => {
  const [fileData, setFileData] = useState<Awaited<ReturnType<typeof api.files.readFileBase64>> | null>(null);
  const [copied, setCopied] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');
  const sheetRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    let isMounted = true;
    const loadContent = async () => {
      setIsLoading(true);
      setLoadError(null);
      try {
        const res = await api.files.readFileBase64(filePath);
        if (!isMounted) return;
        if (res && res.ok !== false) {
          setFileData(res);
        } else {
          const errMsg = res?.error || 'Failed to read file preview.';
          setLoadError(errMsg);
          setFileData({
            ok: false,
            name: filePath.split(/[/\\]/).pop() || 'file',
            error: errMsg,
          });
        }
      } catch (err: any) {
        if (isMounted) {
          setLoadError(err?.message || 'Unknown error loading file.');
        }
      } finally {
        if (isMounted) setIsLoading(false);
      }
    };
    loadContent();
    return () => {
      isMounted = false;
    };
  }, [filePath]);

  useEffect(() => {
    const active = document.activeElement;
    if (!active || !sheetRef.current?.contains(active)) {
      sheetRef.current?.focus();
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const handleCopy = async () => {
    if (!fileData?.text) return;
    try {
      await navigator.clipboard.writeText(fileData.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setActionError('Could not copy to the clipboard.');
    }
  };

  const handleReveal = async () => {
    try {
      await api.files.revealInExplorer(filePath);
    } catch {
      setActionError('Could not open Explorer.');
    }
  };

  const handleSaveText = async (newText: string) => {
    const res = await api.files.saveFile(fileData?.path || filePath, newText);
    if (!res.ok) {
      throw new Error(res.error || 'Could not save file.');
    }
    onFileSaved?.();
  };

  const fileName = fileData?.name || filePath.split(/[/\\]/).pop() || 'File';
  const kind = fileData?.viewer_kind;
  const isDirectory = fileData?.is_directory || false;
  const isUnsupported = fileData?.is_unsupported || kind === 'unsupported';
  const isPreview = !isLoading && !loadError && !isDirectory && !isUnsupported && !!kind;

  const title = isLoading
    ? 'Booting viewer...'
    : isPreview
    ? fileName
    : isDirectory
    ? 'Folder'
    : loadError
    ? 'Could not open this file'
    : 'Preview unavailable';

  const renderLazyViewer = () => {
    if (!fileData) return null;
    switch (kind) {
      case 'image':
        return (
          <ImageViewer
            base64={fileData.base64 || ''}
            mimeType={fileData.mime_type || 'image/png'}
            name={fileName}
          />
        );
      case 'markdown':
        return (
          <MarkdownViewer
            initialText={fileData.text || ''}
            fileName={fileName}
            onSave={handleSaveText}
          />
        );
      case 'code':
        return (
          <CodeEditorViewer
            initialText={fileData.text || ''}
            fileName={fileName}
            onSave={handleSaveText}
          />
        );
      case 'spreadsheet':
        return (
          <SpreadsheetViewer
            sheets={fileData.sheets || []}
            fileName={fileName}
            rawText={fileData.text}
            editable={fileData.editable}
            onSave={fileData.editable ? handleSaveText : undefined}
          />
        );
      case 'pdf':
        return (
          <PdfViewer
            base64={fileData.base64}
            extractedText={fileData.text}
            pageCount={fileData.page_count}
          />
        );
      case 'docx':
        return <DocxViewer paragraphs={fileData.paragraphs} tables={fileData.tables} />;
      case 'audio':
      case 'video':
        return (
          <MediaViewer
            kind={kind}
            base64={fileData.base64 || ''}
            mimeType={fileData.mime_type || 'application/octet-stream'}
          />
        );
      case 'archive':
        return <ArchiveViewer entries={fileData.entries || []} />;
      default:
        return null;
    }
  };

  return (
    <div
      className="fv"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <style>{css}</style>
      <div
        ref={sheetRef}
        className={`fv-sheet${isPreview ? ' is-wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
      >
        {isPreview ? (
          <>
            <div className="fv-head">
              <div>
                <h2>{title}</h2>
                <div className="fv-path" title={fileData?.path || filePath}>
                  {fileData?.path || filePath}
                </div>
              </div>
              <div className="fv-actions">
                {fileData?.text && (
                  <button type="button" className="fv-btn" onClick={handleCopy}>
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                )}
                <button type="button" className="fv-btn" onClick={handleReveal}>
                  Show in Explorer
                </button>
                <button type="button" className="fv-btn" onClick={onClose}>
                  Close
                </button>
              </div>
            </div>
            {actionError && (
              <div className="fv-head" role="alert">
                {actionError}
              </div>
            )}
            <div className="fv-body">
              <Suspense
                fallback={
                  <div className="flex flex-1 items-center justify-center text-[13px] text-[var(--text-3)]">
                    Loading {kind} viewer engine...
                  </div>
                }
              >
                {renderLazyViewer()}
              </Suspense>
            </div>
          </>
        ) : (
          <div className="fv-message">
            <h2>{title}</h2>
            {!isLoading && (
              <p>{loadError || fileData?.message || 'Open it in Explorer to use another app.'}</p>
            )}
            <div className="fv-path" title={filePath}>
              {filePath}
            </div>
            {actionError && <p role="alert">{actionError}</p>}
            <div className="fv-actions">
              {!isLoading && (
                <button type="button" className="fv-btn" onClick={handleReveal}>
                  Show in Explorer
                </button>
              )}
              <button type="button" className="fv-btn" onClick={onClose}>
                Close
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default FileViewerModal;