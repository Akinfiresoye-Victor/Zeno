import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { Save, Check } from 'lucide-react';

interface CodeEditorViewerProps {
  initialText: string;
  fileName: string;
  onSave?: (newText: string) => Promise<void>;
  readOnly?: boolean;
}

export const CodeEditorViewer: React.FC<CodeEditorViewerProps> = ({
  initialText,
  fileName,
  onSave,
  readOnly = false,
}) => {
  const [text, setText] = useState(initialText);
  const [savedText, setSavedText] = useState(initialText);
  const [isSaving, setIsSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [saveError, setSaveError] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const pendingSelectionRef = useRef<{ start: number; end: number } | null>(null);

  useEffect(() => {
    setText(initialText);
    setSavedText(initialText);
  }, [initialText]);

  useLayoutEffect(() => {
    const selection = pendingSelectionRef.current;
    const textarea = textareaRef.current;
    if (!selection || !textarea) return;
    pendingSelectionRef.current = null;
    if (document.activeElement !== textarea) textarea.focus();
    textarea.setSelectionRange(selection.start, selection.end);
  }, [text]);

  const isDirty = text !== savedText;
  const lineCount = Math.max(1, text.split('\n').length);

  const handleSave = async () => {
    if (!onSave || !isDirty || isSaving) return;
    setIsSaving(true);
    setSaveError('');
    try {
      await onSave(text);
      setSavedText(text);
      setJustSaved(true);
      setTimeout(() => setJustSaved(false), 1800);
    } catch (err: any) {
      setSaveError(err?.message || 'Failed to save file.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      handleSave();
      return;
    }
    if (e.key === 'Tab' && !readOnly) {
      e.preventDefault();
      const ta = e.currentTarget;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const next = text.slice(0, start) + '  ' + text.slice(end);
      setText(next);
      requestAnimationFrame(() => {
        ta.selectionStart = ta.selectionEnd = start + 2;
      });
    }
  };

  return (
    <div className="flex h-full flex-col gap-2">
      <div className="flex items-center justify-between border-b border-[var(--line)] pb-2 text-[12px]">
        <div className="flex items-center gap-2 text-[var(--text-2)]">
          <span className="font-mono">{fileName}</span>
          <span>•</span>
          <span>{lineCount} lines</span>
          {isDirty && <span className="text-acid-400">• Unsaved changes</span>}
          {saveError && <span className="text-flare-400">• {saveError}</span>}
        </div>
        {!readOnly && onSave && (
          <button
            type="button"
            onClick={handleSave}
            disabled={!isDirty || isSaving}
            className="flex h-7 items-center gap-1.5 rounded border border-[var(--line-strong)] px-3 text-[12px] font-medium text-[var(--text)] transition-colors hover:bg-[var(--surface-2)] disabled:opacity-40"
          >
            {justSaved ? <Check size={13} className="text-acid-400" /> : <Save size={13} />}
            <span>{isSaving ? 'Saving...' : justSaved ? 'Saved' : 'Save (Ctrl+S)'}</span>
          </button>
        )}
      </div>

      <div className="flex min-h-0 flex-1 overflow-hidden rounded-control border border-[var(--line)] bg-[var(--bg)]">
        <div
          ref={gutterRef}
          aria-hidden="true"
          className="select-none overflow-hidden border-r border-[var(--line)] bg-[var(--surface-1)] px-2.5 py-3 text-right font-mono text-[12px] leading-[20px] text-[var(--text-3)]"
        >
          {Array.from({ length: lineCount }, (_, i) => (
            <div key={i + 1}>{i + 1}</div>
          ))}
        </div>
        <textarea
          ref={textareaRef}
          value={text}
          readOnly={readOnly}
          spellCheck={false}
          onChange={(e) => {
            pendingSelectionRef.current = {
              start: e.currentTarget.selectionStart,
              end: e.currentTarget.selectionEnd,
            };
            setText(e.currentTarget.value);
          }}
          onKeyDown={handleKeyDown}
          onScroll={(e) => {
            if (gutterRef.current) {
              gutterRef.current.scrollTop = e.currentTarget.scrollTop;
            }
          }}
          className="h-full w-full flex-1 resize-none bg-transparent p-3 font-mono text-[13px] leading-[20px] text-[var(--text)] outline-none selection:bg-[var(--surface-2)]"
        />
      </div>
    </div>
  );
};

export default CodeEditorViewer;
