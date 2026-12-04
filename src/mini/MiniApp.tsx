import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  FolderOpen,
  RotateCcw,
  Send,
  Settings,
  ShieldAlert,
  Square,
  X,
} from 'lucide-react';
import { getMiniApi, subscribeMiniEvents, waitForMiniApi } from './bridge';
import { MiniBarMascot } from './mascot/MiniBarMascot';
import { isPraiseText, MiniBubbleContext, MiniMascotEventKind } from './mascot/MiniMascotEvents';
import { SettingsDrawer } from './SettingsDrawer';
import {
  ApprovalRequest,
  MiniContextSnapshot,
  MiniErrand,
  MiniSettings,
  MiniStats,
} from './types';

const SLASH_COMMANDS: { cmd: string; hint: string }[] = [
  { cmd: '/summarize', hint: 'Summarize text, URL, or file' },
  { cmd: '/explain', hint: 'Explain selected code or concept' },
  { cmd: '/fix', hint: 'Diagnose and fix an error' },
  { cmd: '/find', hint: 'Search files in workspace' },
  { cmd: '/run', hint: 'Run tests or check' },
  { cmd: '/git', hint: 'Git status & drafted commit' },
  { cmd: '/note', hint: 'Save quick note (instant)' },
  { cmd: '/remind', hint: 'Set reminder e.g. in 15m (instant)' },
  { cmd: '/search', hint: 'Web search' },
  { cmd: '/draft', hint: 'Draft email or message' },
  { cmd: '/clip', hint: 'Transform clipboard (/clip json)' },
];

export const MiniApp: React.FC = () => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const typingTimerRef = useRef<number | null>(null);
  const idleSleepTimerRef = useRef<number | null>(null);
  const lastShownAtRef = useRef<number>(Date.now());

  const [input, setInput] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<MiniSettings | null>(null);
  const [context, setContext] = useState<MiniContextSnapshot | null>(null);
  const [errands, setErrands] = useState<MiniErrand[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [stats, setStats] = useState<MiniStats | null>(null);
  const [selectedIdx, setSelectedIdx] = useState<number>(-1);
  const [isTyping, setIsTyping] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [mascotSignal, setMascotSignal] = useState<{
    kind: MiniMascotEventKind;
    seq: number;
    ctx?: MiniBubbleContext;
  } | null>(null);

  const fireMascot = useCallback((kind: MiniMascotEventKind, ctx?: MiniBubbleContext) => {
    setMascotSignal((prev) => ({ kind, seq: (prev?.seq ?? 0) + 1, ctx }));
  }, []);

  const applyDocumentThemeAndLite = useCallback((s: MiniSettings) => {
    document.documentElement.setAttribute('data-theme', s.theme || 'dark');
    if (s.lite_mode) {
      document.documentElement.setAttribute('data-lite', 'true');
    } else {
      document.documentElement.removeAttribute('data-lite');
    }
  }, []);

  const refreshAll = useCallback(async () => {
    const api = getMiniApi();
    if (!api) return;
    const [s, ctx, list, st] = await Promise.all([
      api.get_settings(),
      api.get_context(false),
      api.list_errands(30),
      api.get_stats(),
    ]);
    setSettings(s);
    applyDocumentThemeAndLite(s);
    setContext(ctx);
    setErrands(list);
    setStats(st);
    setApprovals(st.pending_approvals || []);
  }, [applyDocumentThemeAndLite]);

  // Initial load + event subscriptions
  useEffect(() => {
    waitForMiniApi().then((api) => {
      if (api) refreshAll();
    });

    const resetIdleSleep = () => {
      if (idleSleepTimerRef.current !== null) {
        window.clearTimeout(idleSleepTimerRef.current);
      }
      idleSleepTimerRef.current = window.setTimeout(() => {
        fireMascot('idle_sleep');
      }, 180_000); // 3 minutes
    };
    resetIdleSleep();

    const unsub = subscribeMiniEvents((ev) => {
      resetIdleSleep();
      if (ev.type === 'bar_shown') {
        lastShownAtRef.current = Date.now();
        const openSet = Boolean(ev.payload.open_settings);
        setSettingsOpen(openSet);
        if (openSet) setExpanded(true);
        fireMascot('summon', { app: context?.process_name });
        window.setTimeout(() => inputRef.current?.focus(), 30);
        refreshAll();
      } else if (ev.type === 'open_settings') {
        setSettingsOpen(true);
        setExpanded(true);
      } else if (ev.type === 'context_updated') {
        setContext(ev.payload as unknown as MiniContextSnapshot);
      } else if (ev.type === 'settings_updated') {
        const s = ev.payload as unknown as MiniSettings;
        setSettings(s);
        applyDocumentThemeAndLite(s);
      } else if (ev.type === 'errand_created') {
        const rec = ev.payload as unknown as MiniErrand;
        setErrands((prev) => [rec, ...prev.filter((e) => e.id !== rec.id)]);
        fireMascot('queued', {
          slash: rec.text.startsWith('/') ? rec.text.split(' ')[0] : undefined,
        });
      } else if (ev.type === 'errand_updated') {
        const rec = ev.payload as unknown as MiniErrand;
        setErrands((prev) => {
          const idx = prev.findIndex((e) => e.id === rec.id);
          if (idx === -1) return [rec, ...prev];
          const next = [...prev];
          next[idx] = rec;
          return next;
        });
        if (rec.status === 'running') {
          fireMascot('running', { step: rec.current_step });
        } else if (rec.status === 'done') {
          const isLong = rec.source === 'routine' || rec.tool_count >= 3;
          fireMascot(isLong ? 'done_long' : 'done');
        } else if (rec.status === 'failed') {
          fireMascot('failed');
        } else if (rec.status === 'cancelled') {
          fireMascot('cancelled');
        }
        getMiniApi()?.get_stats().then(setStats);
      } else if (ev.type === 'approval_requested') {
        const req = ev.payload as unknown as ApprovalRequest;
        setApprovals((prev) => [req, ...prev.filter((a) => a.approval_id !== req.approval_id)]);
        setExpanded(true);
        fireMascot('approval');
      } else if (ev.type === 'panic_stop') {
        setApprovals([]);
        fireMascot('panic');
      } else if (ev.type === 'pause_toggled') {
        if (ev.payload.paused) fireMascot('paused');
        else fireMascot('summon');
      }
    });

    return () => {
      unsub();
      if (idleSleepTimerRef.current !== null) window.clearTimeout(idleSleepTimerRef.current);
    };
  }, [applyDocumentThemeAndLite, context?.process_name, fireMascot, refreshAll]);

  // Resize pywebview window when expanded changes
  useEffect(() => {
    getMiniApi()?.resize_bar(expanded);
  }, [expanded]);

  // Hide on blur if enabled (ignore transient blur right after showing)
  useEffect(() => {
    const onBlur = () => {
      if (Date.now() - lastShownAtRef.current < 500) return;
      if (settings?.hide_on_blur && !settingsOpen) {
        getMiniApi()?.hide();
      }
    };
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, [settings?.hide_on_blur, settingsOpen]);

  const slashSuggestions = useMemo(() => {
    if (!input.startsWith('/') || input.includes(' ')) return [];
    const low = input.toLowerCase();
    return SLASH_COMMANDS.filter((s) => s.cmd.startsWith(low));
  }, [input]);

  const handleSubmit = async (keepOpen: boolean) => {
    const text = input.trim();
    if (!text) return;
    const api = getMiniApi();
    if (!api) return;
    if (isPraiseText(text)) {
      fireMascot('praise');
    }
    setInput('');
    if (keepOpen) {
      setExpanded(true);
    }
    await api.submit_errand(text, 'typed', context, keepOpen);
    refreshAll();
  };

  const handleUpdateSettings = async (patch: Record<string, unknown>) => {
    const api = getMiniApi();
    if (!api) return;
    const res = await api.set_settings(patch);
    if (res.settings) {
      setSettings(res.settings);
      applyDocumentThemeAndLite(res.settings);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (settingsOpen) {
        setSettingsOpen(false);
      } else {
        getMiniApi()?.hide();
      }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (slashSuggestions.length === 1 && !input.includes(' ')) {
        setInput(slashSuggestions[0].cmd + ' ');
        return;
      }
      handleSubmit(e.ctrlKey);
      return;
    }
    if (e.key === 'ArrowDown' && expanded && errands.length > 0) {
      e.preventDefault();
      setSelectedIdx((i) => Math.min(errands.length - 1, i + 1));
    } else if (e.key === 'ArrowUp' && expanded && errands.length > 0) {
      e.preventDefault();
      setSelectedIdx((i) => Math.max(0, i - 1));
    }
  };

  const handleInputChange = (val: string) => {
    setInput(val);
    setIsTyping(true);
    fireMascot('typing');
    if (typingTimerRef.current !== null) window.clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => setIsTyping(false), 1200);
  };

  const removeContextChip = (key: keyof MiniContextSnapshot) => {
    setContext((prev) => (prev ? { ...prev, [key]: '' } : prev));
  };

  return (
    <div className="mini-bar-shell">
      {/* Top Command Input Row (also serves as mascot ceiling when expanded) */}
      <div
        data-mascot-ceiling
        className="pywebview-drag-region flex items-center gap-2 px-3"
        style={{ height: 74, borderBottom: expanded ? '1px solid var(--line)' : 'none' }}
      >
        {!expanded && settings && (
          <MiniBarMascot
            settings={settings.mascot}
            liteMode={settings.lite_mode}
            expanded={false}
            eventSignal={mascotSignal}
            isUserTyping={isTyping}
          />
        )}

        <input
          ref={inputRef}
          type="text"
          value={input}
          onChange={(e) => handleInputChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Ask ThistleMini or type /slash... (Enter: run, Ctrl+Enter: keep open)"
          className="flex-1 bg-transparent text-sm outline-none"
          style={{ color: 'var(--text)' }}
          autoFocus
        />

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => handleSubmit(true)}
            className="rounded p-1.5 cursor-pointer"
            style={{ background: 'var(--ember)', color: '#fff' }}
            title="Send errand"
          >
            <Send size={14} />
          </button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="rounded px-2 py-1 text-[11px] cursor-pointer"
            style={{ background: 'var(--surface-2)', border: '1px solid var(--line)' }}
            title="Toggle errands panel"
          >
            {expanded ? 'Collapse' : `Errands (${errands.length})`}
          </button>
          <button
            type="button"
            onClick={() => {
              setExpanded(true);
              setSettingsOpen((v) => !v);
            }}
            className="rounded p-1.5 cursor-pointer"
            style={{ background: settingsOpen ? 'var(--surface-3)' : 'var(--surface-2)' }}
            title="Settings"
          >
            <Settings size={14} />
          </button>
          <button
            type="button"
            onClick={() => getMiniApi()?.hide()}
            className="rounded p-1.5 cursor-pointer"
            style={{ background: 'var(--surface-2)' }}
            title="Hide (Esc)"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Expanded Body */}
      {expanded && (
        <div className="relative flex flex-1 flex-col overflow-hidden">
          {settingsOpen && settings ? (
            <SettingsDrawer
              settings={settings}
              stats={stats}
              onUpdateSettings={handleUpdateSettings}
              onClose={() => setSettingsOpen(false)}
            />
          ) : (
            <>
              {/* Slash suggestions */}
              {slashSuggestions.length > 0 && (
                <div
                  className="flex flex-wrap gap-1.5 border-b px-3 py-1.5 text-[11px]"
                  style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
                >
                  {slashSuggestions.map((s) => (
                    <button
                      key={s.cmd}
                      type="button"
                      onClick={() => {
                        setInput(s.cmd + ' ');
                        inputRef.current?.focus();
                      }}
                      className="rounded px-2 py-0.5 cursor-pointer"
                      style={{ background: 'var(--surface-2)', border: '1px solid var(--line)' }}
                    >
                      <span className="font-mono font-semibold">{s.cmd}</span>{' '}
                      <span style={{ color: 'var(--text-2)' }}>{s.hint}</span>
                    </button>
                  ))}
                </div>
              )}

              {/* Context Chips Row */}
              {context && (context.window_title || context.workspace || context.clipboard || context.selection) && (
                <div
                  className="flex flex-wrap items-center gap-1.5 border-b px-3 py-1.5 text-[11px]"
                  style={{ borderColor: 'var(--line)' }}
                >
                  {context.process_name && (
                    <span className="flex items-center gap-1 rounded-full px-2 py-0.5" style={{ background: 'var(--surface-2)' }}>
                      App: {context.process_name}
                      <button type="button" onClick={() => removeContextChip('process_name')} className="cursor-pointer">
                        <X size={10} />
                      </button>
                    </span>
                  )}
                  {context.workspace && (
                    <span className="flex items-center gap-1 rounded-full px-2 py-0.5" style={{ background: 'var(--surface-2)' }}>
                      Workspace: {context.workspace.split(/[\\/]/).pop()}
                      <button type="button" onClick={() => removeContextChip('workspace')} className="cursor-pointer">
                        <X size={10} />
                      </button>
                    </span>
                  )}
                  {context.clipboard && (
                    <span className="flex items-center gap-1 rounded-full px-2 py-0.5" style={{ background: 'var(--surface-2)' }}>
                      Clipboard ({context.clipboard.length}c)
                      <button type="button" onClick={() => removeContextChip('clipboard')} className="cursor-pointer">
                        <X size={10} />
                      </button>
                    </span>
                  )}
                </div>
              )}

              {/* Approvals + Errands List */}
              <div className="mini-scroll flex-1 space-y-2 p-3">
                {approvals.map((ap) => (
                  <div
                    key={ap.approval_id}
                    className="space-y-1.5 rounded-lg p-2.5 text-xs"
                    style={{ background: 'var(--surface-2)', border: '1px solid var(--warn)' }}
                  >
                    <div className="flex items-center gap-1.5 font-medium" style={{ color: 'var(--warn)' }}>
                      <ShieldAlert size={14} /> {ap.summary}
                    </div>
                    <div className="font-mono text-[11px] truncate" style={{ color: 'var(--text-2)' }}>
                      {ap.args_preview}
                    </div>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          await getMiniApi()?.approve(ap.approval_id, false);
                          setApprovals((p) => p.filter((x) => x.approval_id !== ap.approval_id));
                        }}
                        className="rounded px-2.5 py-1 font-medium cursor-pointer"
                        style={{ background: 'var(--ok)', color: '#000' }}
                      >
                        Allow
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await getMiniApi()?.deny(ap.approval_id);
                          setApprovals((p) => p.filter((x) => x.approval_id !== ap.approval_id));
                        }}
                        className="rounded px-2.5 py-1 font-medium cursor-pointer"
                        style={{ background: 'var(--danger)', color: '#fff' }}
                      >
                        Deny
                      </button>
                      {ap.folder && (
                        <button
                          type="button"
                          onClick={async () => {
                            await getMiniApi()?.approve(ap.approval_id, true);
                            setApprovals((p) => p.filter((x) => x.approval_id !== ap.approval_id));
                          }}
                          className="rounded px-2.5 py-1 cursor-pointer"
                          style={{ background: 'var(--surface-3)', border: '1px solid var(--line)' }}
                        >
                          Always allow folder
                        </button>
                      )}
                    </div>
                  </div>
                ))}

                {errands.length === 0 ? (
                  <div className="py-12 text-center text-xs" style={{ color: 'var(--text-3)' }}>
                    No errands yet. Type a prompt or /command above.
                  </div>
                ) : (
                  errands.map((err, idx) => (
                    <div
                      key={err.id}
                      data-mascot-floor={idx === 0 ? 'true' : undefined}
                      className="space-y-1.5 rounded-lg p-2.5 text-xs"
                      style={{
                        background: 'var(--surface-1)',
                        border:
                          idx === selectedIdx
                            ? '1px solid var(--ember)'
                            : '1px solid var(--line)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium truncate">{err.text}</span>
                        <span
                          className="shrink-0 rounded px-1.5 py-0.5 text-[10px] uppercase"
                          style={{ background: 'var(--surface-2)' }}
                        >
                          {err.status}
                        </span>
                      </div>

                      {err.current_step && err.status !== 'done' && (
                        <div className="text-[11px]" style={{ color: 'var(--text-2)' }}>
                          {err.current_step}
                        </div>
                      )}

                      {err.result && (
                        <div className="whitespace-pre-wrap text-[12px] leading-relaxed" style={{ color: 'var(--text-prose)' }}>
                          {err.result}
                        </div>
                      )}
                      {err.error && (
                        <div className="text-[11px]" style={{ color: 'var(--danger)' }}>
                          {err.error}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        {err.result && (
                          <button
                            type="button"
                            onClick={async () => {
                              await navigator.clipboard.writeText(err.result);
                              setCopiedId(err.id);
                              window.setTimeout(() => setCopiedId(null), 1500);
                            }}
                            className="flex items-center gap-1 rounded px-2 py-0.5 text-[11px] cursor-pointer"
                            style={{ background: 'var(--surface-2)' }}
                          >
                            {copiedId === err.id ? <Check size={11} /> : <Copy size={11} />} Copy
                          </button>
                        )}
                        {err.artifacts?.[0] && (
                          <button
                            type="button"
                            onClick={() => getMiniApi()?.open_file(err.artifacts[0])}
                            className="flex items-center gap-1 rounded px-2 py-0.5 text-[11px] cursor-pointer"
                            style={{ background: 'var(--surface-2)' }}
                          >
                            <FolderOpen size={11} /> Open file
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setInput(`Follow up on "${err.text.slice(0, 60)}": `);
                            inputRef.current?.focus();
                          }}
                          className="rounded px-2 py-0.5 text-[11px] cursor-pointer"
                          style={{ background: 'var(--surface-2)' }}
                        >
                          Follow up
                        </button>
                        <button
                          type="button"
                          onClick={() => getMiniApi()?.open_in_main_app(err.id)}
                          className="flex items-center gap-1 rounded px-2 py-0.5 text-[11px] cursor-pointer"
                          style={{ background: 'var(--surface-2)' }}
                        >
                          <ExternalLink size={11} /> Open in ZenoThistle
                        </button>
                        {(err.status === 'failed' || err.status === 'cancelled' || err.status === 'interrupted') && (
                          <button
                            type="button"
                            onClick={() => getMiniApi()?.retry_errand(err.id)}
                            className="flex items-center gap-1 rounded px-2 py-0.5 text-[11px] cursor-pointer"
                            style={{ background: 'var(--surface-2)' }}
                          >
                            <RotateCcw size={11} /> Retry
                          </button>
                        )}
                        {(err.status === 'queued' || err.status === 'running' || err.status === 'needs_approval') && (
                          <button
                            type="button"
                            onClick={() => getMiniApi()?.cancel_errand(err.id)}
                            className="flex items-center gap-1 rounded px-2 py-0.5 text-[11px] cursor-pointer"
                            style={{ background: 'var(--surface-2)', color: 'var(--danger)' }}
                          >
                            <Square size={10} /> Cancel
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Footer */}
              <div
                data-mascot-floor
                className="flex items-center justify-between border-t px-3 py-1.5 text-[11px]"
                style={{ borderColor: 'var(--line)', color: 'var(--text-3)' }}
              >
                <span>
                  {settings?.autonomy.toUpperCase()} · {settings?.model_mode.toUpperCase()}
                  {stats ? ` · Diet saved ~${stats.total_tokens_saved_est.toLocaleString()} tok` : ''}
                </span>
                <span>Esc to hide</span>
              </div>

              {settings && (
                <MiniBarMascot
                  settings={settings.mascot}
                  liteMode={settings.lite_mode}
                  expanded={true}
                  eventSignal={mascotSignal}
                  isUserTyping={isTyping}
                />
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
