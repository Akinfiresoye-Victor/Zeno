import React, { useMemo, useState } from 'react';
import { marked } from 'marked';
import { CodeEditorViewer } from './CodeEditorViewer';

interface MarkdownViewerProps {
  initialText: string;
  fileName: string;
  onSave?: (newText: string) => Promise<void>;
}

const SAFE_TAGS = new Set(
  'a p br hr h1 h2 h3 h4 h5 h6 ul ol li pre code blockquote em strong del table thead tbody tr th td img input'.split(' ')
);

const sanitize = (html: string): string => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  Array.from(doc.body.querySelectorAll('*')).forEach((el) => {
    const tag = el.tagName.toLowerCase();
    if (!SAFE_TAGS.has(tag)) {
      if (['script', 'style', 'iframe', 'object', 'template'].includes(tag)) el.remove();
      else el.replaceWith(...Array.from(el.childNodes));
      return;
    }
    Array.from(el.attributes).forEach(({ name, value }) => {
      const ok =
        ['alt', 'title', 'class', 'align', 'start', 'checked', 'disabled'].includes(name) ||
        (name === 'type' && value === 'checkbox') ||
        (name === 'href' && /^(#|mailto:|https?:)/i.test(value)) ||
        (name === 'src' && /^data:image\//i.test(value));
      if (!ok) el.removeAttribute(name);
    });
  });
  return doc.body.innerHTML;
};

export const MarkdownViewer: React.FC<MarkdownViewerProps> = ({ initialText, fileName, onSave }) => {
  const [mode, setMode] = useState<'preview' | 'edit'>('preview');
  const [text, setText] = useState(initialText);

  const rendered = useMemo(() => sanitize(marked.parse(text) as string), [text]);

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex items-center justify-between border-b border-white/10 pb-2 text-[12px]">
        <div className="flex gap-1 rounded bg-white/[0.05] p-0.5">
          <button
            type="button"
            onClick={() => setMode('preview')}
            className={`rounded px-2.5 py-1 ${mode === 'preview' ? 'bg-white text-black font-medium' : 'text-white/60 hover:text-white'}`}
          >
            Preview
          </button>
          <button
            type="button"
            onClick={() => setMode('edit')}
            className={`rounded px-2.5 py-1 ${mode === 'edit' ? 'bg-white text-black font-medium' : 'text-white/60 hover:text-white'}`}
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
