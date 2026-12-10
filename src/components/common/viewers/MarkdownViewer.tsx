import React, { useEffect, useMemo, useState } from 'react';
import { marked } from 'marked';
import { CodeEditorViewer } from './CodeEditorViewer';
import { sanitizeMarkdownHtml } from '../../../utils/markdown';

interface MarkdownViewerProps {
  initialText: string;
  fileName: string;
  onSave?: (newText: string) => Promise<void>;
}

export const MarkdownViewer: React.FC<MarkdownViewerProps> = ({ initialText, fileName, onSave }) => {
  const [mode, setMode] = useState<'preview' | 'edit'>('preview');
  const [text, setText] = useState(initialText);

  useEffect(() => {
    setText(initialText);
  }, [initialText]);

  const rendered = useMemo(() => sanitizeMarkdownHtml(marked.parse(text) as string), [text]);

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex items-center justify-between border-b border-[var(--line)] pb-2 text-[12px]">
        <div className="flex gap-1 rounded bg-[var(--surface-1)] p-0.5">
          <button
            type="button"
            onClick={() => setMode('preview')}
            className={`rounded px-2.5 py-1 ${mode === 'preview' ? 'bg-[var(--text)] text-[var(--bg)] font-medium' : 'text-[var(--text-2)] hover:text-[var(--text)]'}`}
          >
            Preview
          </button>
          <button
            type="button"
            onClick={() => setMode('edit')}
            className={`rounded px-2.5 py-1 ${mode === 'edit' ? 'bg-[var(--text)] text-[var(--bg)] font-medium' : 'text-[var(--text-2)] hover:text-[var(--text)]'}`}
          >
            Edit
          </button>
        </div>
      </div>

      {mode === 'edit' ? (
        <div className="min-h-0 flex-1">
          <CodeEditorViewer
            initialText={text}
            fileName={fileName}
            onSave={async (updated) => {
              setText(updated);
              if (onSave) await onSave(updated);
            }}
          />
        </div>
      ) : (
        <div
          className="markdown-content flex-1 overflow-auto pr-2"
          dangerouslySetInnerHTML={{ __html: rendered }}
        />
      )}
    </div>
  );
};

export default MarkdownViewer;
