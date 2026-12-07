import React, { useState, useRef, useEffect } from 'react';
import { marked } from 'marked';
import {
  Send,
  Square,
  Shield,
  CheckCircle2,
  Sparkles,
  X,
  Trash2,
  RotateCcw,
  Save,
  Loader2,
} from 'lucide-react';

export interface IdeUndoSnapshot {
  path: string;
  existed: boolean;
  previous_content: string | null;
}

export interface IdeAgentMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolsUsed?: string[];
  touchedFiles?: string[];
  undoSnapshots?: IdeUndoSnapshot[];
  actionStatus?: 'pending' | 'saved' | 'undone';
  orchidChecked?: boolean;
  verified?: boolean;
  verificationSummary?: string;
}

interface IdeAgentPanelProps {
  width: number;
  projectFolder: string;
  activeFilePath: string | null;
  activeFileName: string | null;
  activeFileContent: string;
  activeModel: string;
  apiKey: string;
  messages: IdeAgentMessage[];
  isSending: boolean;
  liveEvents: string[];
  onSend: (message: string, includeActiveFile: boolean) => Promise<void>;
  onStop: () => void;
  onClear: () => void;
  onClose: () => void;
  onOpenTouchedFile: (filePath: string) => void;
  onSaveEdit: (messageId: string) => Promise<void>;
  onUndoEdit: (messageId: string) => Promise<void>;
}

const markdownCss = `
.ide-prose { font-size: 12px; line-height: 1.55; color: var(--text-prose); word-break: break-word; }
.ide-prose h1, .ide-prose h2, .ide-prose h3 { font-weight: 600; color: var(--text); margin: 8px 0 4px; }
.ide-prose h1 { font-size: 14px; }
.ide-prose h2 { font-size: 13px; }
.ide-prose h3 { font-size: 12px; }
.ide-prose p { margin: 4px 0; }
.ide-prose ul, .ide-prose ol { margin: 4px 0 6px 16px; padding: 0; }
.ide-prose ul { list-style: disc; }
.ide-prose ol { list-style: decimal; }
.ide-prose li { margin: 2px 0; }
.ide-prose strong { color: var(--text); font-weight: 600; }
.ide-prose code { font-family: var(--font-mono); font-size: 11px; background: var(--surface-2); padding: 1px 4px; border-radius: 4px; }
.ide-prose pre { margin: 6px 0; padding: 8px; border-radius: 6px; background: var(--surface-2); border: 1px solid var(--line); overflow-x: auto; }
.ide-prose pre code { background: transparent; padding: 0; font-size: 11px; }
.ide-prose a { color: #ff7b45; text-decoration: underline; }
`;

export const IdeAgentPanel: React.FC<IdeAgentPanelProps> = ({
  width,
  projectFolder,
  activeFileName,
  activeModel,
  messages,
  isSending,
  liveEvents,
  onSend,
  onStop,
  onClear,
  onClose,
  onOpenTouchedFile,
  onSaveEdit,
  onUndoEdit,
}) => {
  const [input, setInput] = useState('');
  const [includeActiveFile, setIncludeActiveFile] = useState(true);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [stopRequested, setStopRequested] = useState(false);
  const [busyMsgId, setBusyMsgId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isSending, liveEvents]);

  useEffect(() => {
    if (!isSending) {
      setElapsedSec(0);
      setStopRequested(false);
      return;
    }
    const timer = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [isSending]);

  const submitPrompt = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || isSending) return;
    setInput('');
    await onSend(trimmed, includeActiveFile);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitPrompt(input);
  };

  const quickPrompts = ['Explain this file', 'Find and fix bugs', 'Refactor for clarity'];

  return (
    <aside
      style={{ width }}
      className="flex shrink-0 flex-col border-l border-[var(--line)] bg-[var(--bg)] text-[var(--text)]"
    >
      <style>{markdownCss}</style>
      {/* Header */}
      <div
        data-mascot-ceiling="true"
        className="flex h-10 shrink-0 items-center justify-between border-b border-[var(--line)] bg-[var(--surface-1)] px-3"
      >
        <div className="flex items-center gap-2">
          <Sparkles size={14} className="text-ember-400" />
          <span className="text-[12px] font-semibold text-[var(--text)]">ZenoThistle</span>
          <span
            title="All AI edits and commands are audited by Zeno Orchid and verified by the IDE"
            className="inline-flex items-center gap-1 rounded border border-acid-500/30 bg-acid-950/40 px-1.5 py-0.5 text-[10px] font-medium text-acid-400"
          >
            <Shield size={10} />
            Orchid
          </span>
        </div>
        <div className="flex items-center gap-1">
          {messages.length > 0 && (
            <button
              type="button"
              onClick={onClear}
              title="Clear agent chat"
              className="flex h-6 w-6 items-center justify-center rounded text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
            >
              <Trash2 size={12} />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            title="Hide ZenoThistle panel"
            className="flex h-6 w-6 items-center justify-center rounded text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Scope indicator */}
      <div className="flex items-center justify-between border-b border-[var(--line)] px-3 py-1.5 text-[11px] text-[var(--text-3)]">
        <span className="truncate font-mono" title={projectFolder}>
          {projectFolder.split(/[\\/]/).pop() || projectFolder}
        </span>
        <span className="shrink-0 font-mono text-[10px]">{activeModel}</span>
      </div>

      {/* Messages */}
      <div ref={scrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {messages.length === 0 ? (
          <div className="space-y-3 py-4 text-[12px] text-[var(--text-2)]">
            <p className="leading-relaxed">
              Ask <span className="font-semibold text-[var(--text)]">ZenoThistle</span> to write, edit, or debug code in this project. Every AI edit is checked by <span className="text-acid-400">Orchid</span> and verified by the IDE, with <span className="text-ember-300">Save</span> &amp; <span className="text-solar-300">Undo</span> controls.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {quickPrompts.map((qp) => (
                <button
                  key={qp}
                  type="button"
                  onClick={() => submitPrompt(qp)}
                  className="rounded-control border border-[var(--line)] bg-[var(--surface-1)] px-2.5 py-1 text-[11px] text-[var(--text-2)] transition-colors hover:border-[var(--line-strong)] hover:text-[var(--text)]"
                >
                  {qp}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const hasEditableChanges =
              msg.role === 'assistant' &&
              ((msg.undoSnapshots && msg.undoSnapshots.length > 0) ||
                (msg.touchedFiles && msg.touchedFiles.length > 0));
            return (
              <div
                key={msg.id}
                className={`rounded-sheet border p-2.5 text-[12px] leading-relaxed ${
                  msg.role === 'user'
                    ? 'border-[var(--line-strong)] bg-[var(--surface-2)] text-[var(--text)]'
                    : 'border-[var(--line)] bg-[var(--surface-1)] text-[var(--text-prose)]'
                }`}
              >
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-[var(--text)]">
                    {msg.role === 'user' ? 'You' : 'ZenoThistle'}
                  </span>
                  {msg.role === 'assistant' && msg.orchidChecked && (
                    <span className="inline-flex items-center gap-1 text-[10px] text-acid-400">
                      <CheckCircle2 size={10} />
                      {msg.verificationSummary || 'Done • Orchid & IDE checked'}
                    </span>
                  )}
                </div>

                {msg.role === 'assistant' ? (
                  <div
                    className="ide-prose"
                    dangerouslySetInnerHTML={{
                      __html: marked.parse(msg.content || '', { breaks: true }) as string,
                    }}
                  />
                ) : (
                  <div className="whitespace-pre-wrap break-words font-sans">{msg.content}</div>
                )}

                {msg.touchedFiles && msg.touchedFiles.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1 border-t border-[var(--line)] pt-2">
                    {msg.touchedFiles.map((fp) => {
                      const name = fp.split(/[\\/]/).pop() || fp;
                      return (
                        <button
                          key={fp}
                          type="button"
                          onClick={() => onOpenTouchedFile(fp)}
                          className="rounded border border-[var(--line)] bg-[var(--bg)] px-1.5 py-0.5 font-mono text-[10px] text-ember-400 hover:border-ember-400"
                        >
                          {name}
                        </button>
                      );
                    })}
                  </div>
                )}

                {hasEditableChanges && (
                  <div className="mt-2 flex items-center justify-between gap-2 border-t border-[var(--line)] pt-2">
                    <span className="text-[10px] text-[var(--text-3)]">
                      {msg.actionStatus === 'saved'
                        ? 'Changes saved'
                        : msg.actionStatus === 'undone'
                          ? 'Changes undone'
                          : `${msg.touchedFiles?.length || 0} file(s) changed`}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busyMsgId === msg.id || msg.actionStatus === 'undone'}
                        onClick={async () => {
                          setBusyMsgId(msg.id);
                          try {
                            await onSaveEdit(msg.id);
                          } finally {
                            setBusyMsgId(null);
                          }
                        }}
                        className="flex items-center gap-1 rounded border border-acid-500/40 bg-acid-950/40 px-2 py-0.5 text-[11px] font-medium text-acid-400 hover:bg-acid-900/50 disabled:opacity-40"
                      >
                        <Save size={11} />
                        <span>{msg.actionStatus === 'saved' ? 'Saved' : 'Save'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={
                          busyMsgId === msg.id ||
                          msg.actionStatus === 'undone' ||
                          !msg.undoSnapshots ||
                          msg.undoSnapshots.length === 0
                        }
                        onClick={async () => {
                          setBusyMsgId(msg.id);
                          try {
                            await onUndoEdit(msg.id);
                          } finally {
                            setBusyMsgId(null);
                          }
                        }}
                        className="flex items-center gap-1 rounded border border-solar-500/40 bg-solar-950/40 px-2 py-0.5 text-[11px] font-medium text-solar-300 hover:bg-solar-900/50 disabled:opacity-40"
                      >
                        <RotateCcw size={11} />
                        <span>{msg.actionStatus === 'undone' ? 'Undone' : 'Undo'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {msg.toolsUsed && msg.toolsUsed.length > 0 && (
                  <div className="mt-1.5 text-[10px] text-[var(--text-3)]">
                    Tools: {msg.toolsUsed.join(', ')}
                  </div>
                )}
              </div>
            );
          })
        )}

        {isSending && (
          <div className="rounded-sheet border border-ember-500/40 bg-ember-950/20 p-3 text-[12px]">
            <div className="flex items-center justify-between gap-2 text-ember-400">
              <div className="flex items-center gap-2 font-medium">
                <Loader2 size={13} className="animate-spin" />
                <span>{stopRequested ? 'Stop requested; stopping safely...' : 'ZenoThistle is working...'}</span>
              </div>
              <span className="font-mono text-[10px] opacity-80">{elapsedSec}s</span>
            </div>
            {liveEvents.length > 0 ? (
              <ul className="mt-2 space-y-1 border-t border-[var(--line)] pt-2 font-mono text-[10px] text-[var(--text-2)]">
                {liveEvents.slice(-6).map((ev, idx) => (
                  <li key={idx} className="truncate">
                    • {ev}
                  </li>
                ))}
              </ul>
            ) : (
              <div className="mt-1 text-[11px] text-[var(--text-2)]">
                Inspecting project &amp; auditing with Orchid...
              </div>
            )}
          </div>
        )}
      </div>

      {/* Input */}
      <form onSubmit={handleSubmit} className="border-t border-[var(--line)] bg-[var(--surface-1)] p-2.5">
        {activeFileName && (
          <label className="mb-2 flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--text-2)]">
            <input
              type="checkbox"
              checked={includeActiveFile}
              onChange={(e) => setIncludeActiveFile(e.target.checked)}
              className="accent-ember-500"
            />
            <span>Attach active file:</span>
            <span className="truncate font-mono text-[var(--text)]">{activeFileName}</span>
          </label>
        )}

        <div className="flex items-end gap-1.5">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submitPrompt(input);
              }
            }}
            rows={2}
            placeholder="Ask ZenoThistle to edit code..."
            className="min-w-0 flex-1 resize-none rounded-control border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1.5 text-[12px] text-[var(--text)] outline-none focus:border-ember-400"
          />
          {isSending ? (
            <button
              type="button"
              onClick={() => {
                if (stopRequested) return;
                setStopRequested(true);
                onStop();
              }}
              disabled={stopRequested}
              title={stopRequested ? 'Stop requested' : 'Stop agent'}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control border border-flare-500/40 bg-flare-950/60 text-flare-300 hover:bg-flare-900/60 disabled:opacity-50"
            >
              <Square size={13} />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim()}
              title="Send to ZenoThistle"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-[var(--text)] text-[var(--bg)] transition-opacity hover:opacity-90 disabled:opacity-35"
            >
              <Send size={13} />
            </button>
          )}
        </div>
      </form>
    </aside>
  );
};
