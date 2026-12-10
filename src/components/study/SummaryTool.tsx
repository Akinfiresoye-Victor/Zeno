import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, Loader2, Sparkles, X } from 'lucide-react';
import { useStudyTools } from '../../context/StudyToolsContext';
import { api } from '../../services/api';
import { renderMarkdown } from '../../utils/markdown';
import type { StudySummary, SummaryKind } from '../../types/studyTools';
import { StudyMaterialBar } from './StudyMaterialBar';

interface SummaryToolProps {
  activeModel: string;
  apiKey: string;
}

const KINDS: { id: SummaryKind; label: string }[] = [
  { id: 'short', label: 'Short Summary' },
  { id: 'detailed', label: 'Detailed Summary' },
  { id: 'key_terms', label: 'Key Terms' },
  { id: 'cheat_sheet', label: 'Cheat Sheet' },
];

export const SummaryTool: React.FC<SummaryToolProps> = ({ activeModel, apiKey }) => {
  const { activeTool, openTool, studyMaterial, focusSession } = useStudyTools();
  const [kind, setKind] = useState<SummaryKind>('cheat_sheet');
  const [summaries, setSummaries] = useState<StudySummary[]>([]);
  const [selected, setSelected] = useState<StudySummary | null>(null);
  const [generating, setGenerating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  const isOpen = activeTool === 'summary';

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    api.studyTools.getSummaries().then((list) => {
      setSummaries(list);
      if (list[0] && !selected) setSelected(list[0]);
    }).catch(() => {});
  }, [isOpen]);

  if (!isOpen) return null;

  const handleGenerate = async () => {
    if (!studyMaterial?.content?.trim()) {
      setError('Open a study note or file in Study Mode first.');
      return;
    }
    setGenerating(true);
    setError('');
    try {
      const created = await api.studyTools.generateSummary({
        material: studyMaterial.content,
        sourceName: studyMaterial.name,
        kind,
        model: activeModel,
        customApiKey: apiKey,
      });
      setSummaries((prev) => [created, ...prev]);
      setSelected(created);
    } catch (err: any) {
      setError(err?.message || 'Could not generate summary.');
    } finally {
      setGenerating(false);
    }
  };

  const handleExportMd = () => {
    if (!selected) return;
    const blob = new Blob([selected.content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${selected.kind}_${selected.sourceName.replace(/\s+/g, '_')}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Smart Summary and Cheat Sheet"
        style={{ background: 'var(--bg)', borderColor: 'var(--line-strong)', color: 'var(--text)' }}
        className="w-full max-w-4xl h-[85vh] rounded-[14px] border flex flex-col overflow-hidden shadow-2xl"
      >
        <div
          style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
          className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {KINDS.map((k) => (
              <button
                key={k.id}
                type="button"
                onClick={() => setKind(k.id)}
                style={{
                  borderColor: kind === k.id ? 'var(--color-ember-500)' : 'var(--line)',
                  background: kind === k.id ? 'var(--surface-3)' : 'var(--bg)',
                }}
                className="px-2.5 py-1 rounded-[6px] border text-xs font-medium"
              >
                {k.label}
              </button>
            ))}
            <button
              type="button"
              disabled={generating || focusSession.active}
              onClick={handleGenerate}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] bg-ember-500 hover:bg-ember-600 text-white text-xs font-semibold disabled:opacity-45"
            >
              {generating ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
              Generate
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            {selected && (
              <>
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard.writeText(selected.content);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  }}
                  style={{ borderColor: 'var(--line)', background: 'var(--surface-2)' }}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-[6px] border text-xs"
                >
                  {copied ? <Check size={12} className="text-acid-400" /> : <Copy size={12} />}
                  Copy
                </button>
                <button
                  type="button"
                  onClick={handleExportMd}
                  style={{ borderColor: 'var(--line)', background: 'var(--surface-2)' }}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-[6px] border text-xs"
                >
                  <Download size={12} /> Export .md
                </button>
              </>
            )}
            <button type="button" onClick={() => openTool(null)} aria-label="Close Summary" className="p-1.5 rounded hover:bg-white/10">
              <X size={16} />
            </button>
          </div>
        </div>

        <StudyMaterialBar />

        <div className="flex-1 min-h-0 flex">
          {summaries.length > 0 && (
            <aside
              style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
              className="w-48 border-r p-2 space-y-1 overflow-y-auto hidden sm:block"
            >
              {summaries.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSelected(s)}
                  style={{
                    borderColor: selected?.id === s.id ? 'var(--color-ember-500)' : 'transparent',
                    background: selected?.id === s.id ? 'var(--surface-3)' : 'transparent',
                  }}
                  className="w-full text-left p-2 rounded-[6px] border text-xs"
                >
                  <div className="font-medium truncate">{s.sourceName}</div>
                  <div className="text-[10px] text-[var(--text-3)] capitalize">{s.kind.replace('_', ' ')}</div>
                </button>
              ))}
            </aside>
          )}

          <div className="flex-1 overflow-y-auto p-5">
            {error && (
              <div className="mb-3 p-2.5 rounded-[6px] bg-flare-500/15 border border-flare-500/40 text-xs text-flare-300">
                {error}
              </div>
            )}
            {selected ? (
              <div
                className="prose prose-invert max-w-none text-sm leading-relaxed"
                dangerouslySetInnerHTML={{ __html: renderMarkdown(selected.content) }}
              />
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-[var(--text-3)]">
                Select a format above and click Generate to create a summary or cheat sheet from your open study material.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
