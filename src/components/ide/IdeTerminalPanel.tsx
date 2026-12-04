import React, { useState, useRef, useEffect } from 'react';
import {
  Terminal as TerminalIcon,
  ShieldCheck,
  X,
  Trash2,
  CheckCircle2,
  XCircle,
  ExternalLink,
  Square,
  Columns2,
} from 'lucide-react';

export interface TerminalBlock {
  id: string;
  kind: 'prompt' | 'output' | 'exit';
  cwd?: string;
  command?: string;
  text?: string;
  exitCode?: number | null;
}

export interface RunOutputState {
  title: string;
  command?: string;
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs?: number;
  isGladiolus?: boolean;
  passed?: boolean;
  testFilePath?: string;
  testFileName?: string;
  issues?: string[];
}

export interface TerminalPaneState {
  cwd: string;
  blocks: TerminalBlock[];
  isProcessRunning: boolean;
}

interface IdeTerminalPanelProps {
  height: number;
  isLightTheme: boolean;
  activeSubTab: 'terminal' | 'output';
  onChangeSubTab: (tab: 'terminal' | 'output') => void;
  pane1: TerminalPaneState;
  pane2: TerminalPaneState | null;
  onSplitTerminal: () => void;
  onCloseSplitTerminal: () => void;
  onRunCommand: (paneIndex: 0 | 1, cmd: string) => Promise<void>;
  onSendInput: (paneIndex: 0 | 1, text: string) => Promise<void>;
  onInterrupt: (paneIndex: 0 | 1) => Promise<void>;
  onClearTerminal: (paneIndex: 0 | 1) => void;
  runOutput: RunOutputState | null;
  onOpenTestFile: (filePath: string) => void;
  onClose: () => void;
}

function renderColorizedOutput(text: string, isLight: boolean, isErrorStream = false): React.ReactNode {
  const lines = text.split('\n');
  return lines.map((line, i) => {
    let cls = isErrorStream
      ? isLight ? 'text-rose-700' : 'text-flare-300'
      : isLight ? 'text-slate-800' : 'text-slate-200';
    if (/\b(error|exception|traceback|failed|fail|fatal|veto)\b/i.test(line)) {
      cls = isLight ? 'text-rose-600' : 'text-flare-400';
    } else if (/\b(pass|passed|success|ok|done|built|verified)\b/i.test(line) || line.trim().startsWith('✓')) {
      cls = isLight ? 'text-emerald-700' : 'text-acid-400';
    } else if (/\b(warn|warning|deprecated)\b/i.test(line)) {
      cls = isLight ? 'text-amber-700' : 'text-solar-300';
    } else if (/^\s*(File "|at |Line )/.test(line)) {
      cls = isLight ? 'text-sky-700' : 'text-sky-300';
    }
    return (
      <span key={i} className={`${cls} block`}>
        {line === '' ? '\u00A0' : line}
      </span>
    );
  });
}

interface SinglePaneProps {
  paneIndex: 0 | 1;
  label?: string;
  pane: TerminalPaneState;
  isLightTheme: boolean;
  canCloseSplit?: boolean;
  onCloseSplit?: () => void;
  onClear: () => void;
  onRunCommand: (cmd: string) => Promise<void>;
  onSendInput: (text: string) => Promise<void>;
  onInterrupt: () => Promise<void>;
}

const SingleTerminalPane: React.FC<SinglePaneProps> = ({
  label,
  pane,
  isLightTheme,
  canCloseSplit,
  onCloseSplit,
  onClear,
  onRunCommand,
  onSendInput,
  onInterrupt,
}) => {
  const [input, setInput] = useState('');
  const [cmdHistory, setCmdHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [pane.blocks, pane.isProcessRunning]);

  const submitLine = async (raw: string) => {
    if (pane.isProcessRunning) {
      setInput('');
      await onSendInput(raw);
      inputRef.current?.focus();
      return;
    }
    const cmd = raw.trim();
    if (!cmd) return;
    if (cmd.toLowerCase() === 'clear' || cmd.toLowerCase() === 'cls') {
      onClear();
      setInput('');
      return;
    }
    setCmdHistory((prev) => [cmd, ...prev.slice(0, 49)]);
    setHistoryIdx(-1);
    setInput('');
    await onRunCommand(cmd);
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && pane.isProcessRunning) {
      const sel = window.getSelection()?.toString() || '';
      if (!sel) {
        e.preventDefault();
        onInterrupt();
        return;
      }
    }
    if (pane.isProcessRunning) return;

    if (e.key === 'ArrowUp') {
      if (cmdHistory.length === 0) return;
      e.preventDefault();
      const nextIdx = Math.min(historyIdx + 1, cmdHistory.length - 1);
      setHistoryIdx(nextIdx);
      setInput(cmdHistory[nextIdx]);
    } else if (e.key === 'ArrowDown') {
      if (historyIdx <= 0) {
        setHistoryIdx(-1);
        setInput('');
        return;
      }
      e.preventDefault();
      const nextIdx = historyIdx - 1;
      setHistoryIdx(nextIdx);
      setInput(cmdHistory[nextIdx]);
    }
  };

  const folderShort = pane.cwd.split(/[\\/]/).pop() || pane.cwd;

  return (
    <div
      className="flex min-w-0 flex-1 flex-col overflow-hidden"
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && pane.isProcessRunning) {
          const sel = window.getSelection()?.toString() || '';
          if (!sel) {
            e.preventDefault();
            onInterrupt();
          }
        }
      }}
    >
      {(label || pane.isProcessRunning || canCloseSplit) && (
        <div className="flex h-7 shrink-0 items-center justify-between border-b border-[var(--line)] bg-[var(--surface-1)] px-2.5 text-[11px]">
          <div className="flex items-center gap-1.5 text-[var(--text-2)]">
            {label && <span className="font-medium">{label}</span>}
            {pane.isProcessRunning && (
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-acid-400" />
            )}
          </div>
          <div className="flex items-center gap-1">
            {pane.isProcessRunning && (
              <button
                type="button"
                onClick={onInterrupt}
                title="Stop running process (Ctrl+C)"
                className="flex h-5 items-center gap-1 rounded border border-flare-500/40 bg-flare-950/40 px-1.5 text-[10px] font-medium text-flare-400 hover:bg-flare-900/50"
              >
                <Square size={9} />
                <span>Ctrl+C</span>
              </button>
            )}
            {pane.blocks.length > 0 && (
              <button
                type="button"
                onClick={onClear}
                title="Clear this terminal"
                className="flex h-5 w-5 items-center justify-center rounded text-[var(--text-3)] hover:text-[var(--text)]"
              >
                <Trash2 size={11} />
              </button>
            )}
            {canCloseSplit && onCloseSplit && (
              <button
                type="button"
                onClick={onCloseSplit}
                title="Close split terminal"
                className="flex h-5 w-5 items-center justify-center rounded text-[var(--text-3)] hover:text-[var(--text)]"
              >
                <X size={12} />
              </button>
            )}
          </div>
        </div>
      )}

      <div
        ref={scrollRef}
        onClick={() => inputRef.current?.focus()}
        className="min-h-0 flex-1 overflow-y-auto p-3 font-mono text-[12px] leading-relaxed"
      >
        <div className="space-y-1">
          {pane.blocks.length === 0 && (
            <div className="mb-2 rounded-control border border-[var(--line)] bg-[var(--surface-1)] px-2.5 py-1.5 text-[11px] text-[var(--text-2)]">
              <span className="font-semibold text-ember-400">thistle-shell</span> in{' '}
              <span className={isLightTheme ? 'text-sky-700' : 'text-sky-300'}>{pane.cwd}</span>
            </div>
          )}

          {pane.blocks.map((blk) => {
            if (blk.kind === 'prompt') {
              return (
                <div key={blk.id} className="flex items-center gap-1.5 pt-1 text-[12px]">
                  <span className="font-semibold text-ember-400">thistle</span>
                  <span className="text-[var(--text-3)]">in</span>
                  <span className={isLightTheme ? 'text-sky-700' : 'text-sky-400'}>
                    {(blk.cwd || pane.cwd).split(/[\\/]/).pop() || blk.cwd}
                  </span>
                  <span className={isLightTheme ? 'text-emerald-700' : 'text-acid-400'}>❯</span>
                  <span className={`font-semibold ${isLightTheme ? 'text-amber-800' : 'text-amber-200'}`}>
                    {blk.command}
                  </span>
                </div>
              );
            }
            if (blk.kind === 'exit') {
              return (
                <div key={blk.id} className="pb-1 text-[10px] text-[var(--text-3)]">
                  [process exited with code {blk.exitCode ?? 0}]
                </div>
              );
            }
            return (
              <div key={blk.id} className="whitespace-pre-wrap break-words">
                {renderColorizedOutput(blk.text || '', isLightTheme)}
              </div>
            );
          })}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitLine(input);
            }}
            className="flex items-center gap-1.5 pt-1"
          >
            {pane.isProcessRunning ? (
              <>
                <span className={isLightTheme ? 'text-emerald-700' : 'text-acid-400'}>›</span>
                <input
                  ref={inputRef}
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  autoFocus
                  placeholder="Type input + Enter (Ctrl+C to stop)..."
                  className="min-w-0 flex-1 bg-transparent text-[12px] text-[var(--text)] outline-none placeholder:text-[var(--text-3)]"
                />
              </>
            ) : (
              <>
                <span className="font-semibold text-ember-400">thistle</span>
                <span className="text-[var(--text-3)]">in</span>
                <span className={isLightTheme ? 'text-sky-700' : 'text-sky-400'}>{folderShort}</span>
                <span className={isLightTheme ? 'text-emerald-700' : 'text-acid-400'}>❯</span>
                <input
                  ref={inputRef}
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Type command..."
                  className={`min-w-0 flex-1 bg-transparent text-[12px] outline-none placeholder:text-[var(--text-3)] ${
                    isLightTheme ? 'text-slate-900' : 'text-amber-100'
                  }`}
                />
              </>
            )}
          </form>
        </div>
      </div>
    </div>
  );
};

export const IdeTerminalPanel: React.FC<IdeTerminalPanelProps> = ({
  height,
  isLightTheme,
  activeSubTab,
  onChangeSubTab,
  pane1,
  pane2,
  onSplitTerminal,
  onCloseSplitTerminal,
  onRunCommand,
  onSendInput,
  onInterrupt,
  onClearTerminal,
  runOutput,
  onOpenTestFile,
  onClose,
}) => {
  return (
    <div
      style={{ height }}
      className="flex shrink-0 flex-col border-t border-[var(--line)] bg-[var(--bg)] text-[var(--text)]"
    >
      {/* Header */}
      <div
        data-mascot-ceiling="true"
        className="flex h-9 shrink-0 items-center justify-between border-b border-[var(--line)] bg-[var(--surface-1)] px-3"
      >
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onChangeSubTab('terminal')}
            className={`flex items-center gap-1.5 rounded-control px-2.5 py-1 text-[12px] font-medium transition-colors ${
              activeSubTab === 'terminal'
                ? 'bg-[var(--surface-3)] text-[var(--text)]'
                : 'text-[var(--text-2)] hover:text-[var(--text)]'
            }`}
          >
            <TerminalIcon size={13} className="text-sky-400" />
            <span>Terminal</span>
            {(pane1.isProcessRunning || pane2?.isProcessRunning) && (
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-acid-400" title="Process running" />
            )}
          </button>
          <button
            type="button"
            onClick={() => onChangeSubTab('output')}
            className={`flex items-center gap-1.5 rounded-control px-2.5 py-1 text-[12px] font-medium transition-colors ${
              activeSubTab === 'output'
                ? 'bg-[var(--surface-3)] text-[var(--text)]'
                : 'text-[var(--text-2)] hover:text-[var(--text)]'
            }`}
          >
            <ShieldCheck size={13} className="text-acid-400" />
            <span>Gladiolus Tests</span>
          </button>

          <span className="ml-2 hidden rounded border border-sky-500/30 bg-sky-950/25 px-2 py-0.5 text-[10px] font-medium text-sky-400 sm:inline-block">
            {activeSubTab === 'terminal'
              ? 'Interactive Shell • Direct (No Orchid)'
              : 'ZenoGladiolus Test Runner'}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {activeSubTab === 'terminal' && !pane2 && (
            <button
              type="button"
              onClick={onSplitTerminal}
              title="Split terminal side-by-side"
              className="flex h-6 items-center gap-1 rounded border border-[var(--line)] px-2 text-[11px] text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
            >
              <Columns2 size={12} />
              <span className="hidden sm:inline">Split</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            title="Close panel"
            className="flex h-6 w-6 items-center justify-center rounded text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Body */}
      {activeSubTab === 'terminal' ? (
        <div className="flex min-h-0 flex-1 divide-x divide-[var(--line)] overflow-hidden">
          <SingleTerminalPane
            paneIndex={0}
            label={pane2 ? 'Terminal 1' : undefined}
            pane={pane1}
            isLightTheme={isLightTheme}
            onClear={() => onClearTerminal(0)}
            onRunCommand={(cmd) => onRunCommand(0, cmd)}
            onSendInput={(txt) => onSendInput(0, txt)}
            onInterrupt={() => onInterrupt(0)}
          />
          {pane2 && (
            <SingleTerminalPane
              paneIndex={1}
              label="Terminal 2"
              pane={pane2}
              isLightTheme={isLightTheme}
              canCloseSplit
              onCloseSplit={onCloseSplitTerminal}
              onClear={() => onClearTerminal(1)}
              onRunCommand={(cmd) => onRunCommand(1, cmd)}
              onSendInput={(txt) => onSendInput(1, txt)}
              onInterrupt={() => onInterrupt(1)}
            />
          )}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-3 font-mono text-[12px] leading-relaxed">
          {runOutput ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] pb-2">
                <div className="flex items-center gap-2">
                  {runOutput.passed ? (
                    <CheckCircle2 size={15} className="text-acid-400" />
                  ) : (
                    <XCircle size={15} className="text-flare-400" />
                  )}
                  <span className="font-sans text-[13px] font-semibold text-[var(--text)]">
                    {runOutput.title}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  {runOutput.testFilePath && (
                    <button
                      type="button"
                      onClick={() => onOpenTestFile(runOutput.testFilePath!)}
                      className="flex items-center gap-1 rounded border border-[var(--line)] px-2 py-0.5 font-sans text-[11px] text-acid-400 hover:bg-[var(--surface-2)]"
                    >
                      <ExternalLink size={11} />
                      <span>Open {runOutput.testFileName || 'Test File'}</span>
                    </button>
                  )}
                  {typeof runOutput.durationMs === 'number' && (
                    <span className="text-[11px] text-[var(--text-3)]">
                      exit {runOutput.exitCode} • {runOutput.durationMs}ms
                    </span>
                  )}
                </div>
              </div>

              {runOutput.issues && runOutput.issues.length > 0 && (
                <div className="rounded border border-solar-500/40 bg-solar-950/30 p-2 text-[11px] text-solar-300">
                  {runOutput.issues.map((iss, idx) => (
                    <div key={idx}>• {iss}</div>
                  ))}
                </div>
              )}

              {runOutput.stdout && (
                <div className="whitespace-pre-wrap break-words">
                  {renderColorizedOutput(runOutput.stdout, isLightTheme)}
                </div>
              )}
              {runOutput.stderr && (
                <div className="whitespace-pre-wrap break-words">
                  {renderColorizedOutput(runOutput.stderr, isLightTheme, true)}
                </div>
              )}
            </div>
          ) : (
            <div className="text-[var(--text-3)]">
              Click "Test" in the toolbar to have ZenoGladiolus write and run automated tests.
            </div>
          )}
        </div>
      )}
    </div>
  );
};
