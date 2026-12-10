import React, { useState } from 'react';
import { FileText, FolderOpen, Type, X } from 'lucide-react';
import { useStudyTools } from '../../context/StudyToolsContext';
import { api } from '../../services/api';

/**
 * Compact, self-contained bar for picking or pasting study material directly
 * inside any Study Tool modal without requiring manual "Link" steps elsewhere.
 */
export const StudyMaterialBar: React.FC = () => {
  const { studyMaterial, setStudyMaterial } = useStudyTools();
  const [pasting, setPasting] = useState(false);
  const [draft, setDraft] = useState('');
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState('');

  const handlePickFile = async () => {
    setPicking(true);
    setError('');
    try {
      const picked = await api.ide.pickFile();
      if (!picked.ok || !picked.path) return;
      const res = await api.files.readFileBase64(picked.path);
      if (res && res.ok !== false && typeof res.text === 'string' && res.text.trim()) {
        const name = res.name || picked.path.split(/[\\/]/).pop() || 'Study file';
        setStudyMaterial({ name, path: picked.path, content: res.text });
        setPasting(false);
      } else {
        setError('Could not read text from that file. Try a .pdf, .docx, .md, or .txt file.');
      }
    } catch (err: any) {
      setError(err?.message || 'Could not open file.');
    } finally {
      setPicking(false);
    }
  };

  const handleApplyText = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    setStudyMaterial({
      name: `Pasted notes (${trimmed.slice(0, 24)}${trimmed.length > 24 ? '…' : ''})`,
      path: `pasted-${Date.now()}`,
      content: trimmed,
    });
    setPasting(false);
    setDraft('');
  };

  return (
    <div
      style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
      className="border-b px-4 py-2 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <FileText size={13} className="shrink-0 text-[var(--text-3)]" />
          <span className="truncate text-[var(--text-2)]">
            {studyMaterial?.name ? (
              <>
                Material: <strong className="font-medium text-[var(--text)]">{studyMaterial.name}</strong>
              </>
            ) : (
              'No material loaded yet — pick a file or paste notes'
            )}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={picking}
            onClick={() => void handlePickFile()}
            className="inline-flex items-center gap-1 rounded border border-[var(--line-strong)] px-2 py-1 text-[11px] text-[var(--text)] hover:bg-[var(--surface-2)] disabled:opacity-50"
          >
            <FolderOpen size={12} />
            {picking ? 'Loading...' : 'Choose File'}
          </button>
          <button
            type="button"
            onClick={() => setPasting((v) => !v)}
            className="inline-flex items-center gap-1 rounded border border-[var(--line)] px-2 py-1 text-[11px] text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <Type size={12} />
            {pasting ? 'Cancel' : 'Paste Text'}
          </button>
        </div>
      </div>

      {error && <p className="mt-1.5 text-[11px] text-flare-300">{error}</p>}

      {pasting && (
        <div className="mt-2 space-y-2">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={3}
            placeholder="Paste notes, lecture text, or a topic description here..."
            style={{ background: 'var(--bg)', borderColor: 'var(--line-strong)', color: 'var(--text)' }}
            className="w-full resize-y rounded border p-2 text-xs outline-none"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setPasting(false)}
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-[var(--text-2)] hover:text-[var(--text)]"
            >
              <X size={11} /> Close
            </button>
            <button
              type="button"
              disabled={!draft.trim()}
              onClick={handleApplyText}
              className="rounded bg-[var(--text)] px-2.5 py-1 text-[11px] font-medium text-[var(--bg)] disabled:opacity-40"
            >
              Use This Text
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
