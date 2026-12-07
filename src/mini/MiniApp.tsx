import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Mic,
  MicOff,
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

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0?: { transcript: string };
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;
type WindowWithSpeechRecognition = Window & {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
};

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
  const turnExpiryTimerRef = useRef<number | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const voiceErrandIdsRef = useRef(new Set<string>());
  const settingsRef = useRef<MiniSettings | null>(null);
  const contextRef = useRef<MiniContextSnapshot | null>(null);
  const settingsOpenRef = useRef(false);
  const typedSinceSummonRef = useRef(false);
  const lastShownAtRef = useRef<number>(Date.now());

  const [input, setInput] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<MiniSettings | null>(null);
  const [settingsError, setSettingsError] = useState('');
  const [currentErrand, setCurrentErrand] = useState<MiniErrand | null>(null);
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [stats, setStats] = useState<MiniStats | null>(null);
  const [isTyping, setIsTyping] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceMessage, setVoiceMessage] = useState('');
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

  const refreshAll = useCallback(async (): Promise<MiniSettings | null> => {
    const api = getMiniApi();
    if (!api) return null;
    const [s, ctx, st] = await Promise.all([
      api.get_settings(),
      api.get_context(false),
      api.get_stats(),
    ]);
    settingsRef.current = s;
    contextRef.current = ctx;
    setSettings(s);
    applyDocumentThemeAndLite(s);
    setStats(st);
    setApprovals(st.pending_approvals || []);
    return s;
  }, [applyDocumentThemeAndLite]);

  const handleSubmit = useCallback(async (
    keepOpen: boolean,
    source: 'typed' | 'voice' = 'typed',
    submittedText?: string,
  ) => {
    const text = (submittedText ?? inputRef.current?.value ?? '').trim();
    if (!text) return;
    const api = getMiniApi();
    if (!api) return;
    voiceErrandIdsRef.current.clear();
    if (source === 'typed') setVoiceMessage('');
    if (isPraiseText(text)) fireMascot('praise');
    setInput('');
    setCurrentErrand(null);
    if (turnExpiryTimerRef.current !== null) {
      window.clearTimeout(turnExpiryTimerRef.current);
      turnExpiryTimerRef.current = null;
    }
    if (keepOpen) setExpanded(true);
    const response = await api.submit_errand(text, source, contextRef.current, keepOpen);
    if (response.ok && response.errand && source === 'voice') {
      voiceErrandIdsRef.current.add(response.errand.id);
    } else if (!response.ok) {
      setVoiceMessage(response.error || 'Could not start that request.');
    }
    refreshAll();
  }, [fireMascot, refreshAll]);

  const stopListening = useCallback((message?: string) => {
    const recognition = recognitionRef.current;
    const wasListening = recognition !== null;
    recognitionRef.current = null;
    if (recognition) {
      try {
        recognition.abort();
      } catch {
        // The recognition session may already have stopped.
      }
    }
    setVoiceListening(false);
    if (message && wasListening) setVoiceMessage(message);
  }, []);

  const startListening = useCallback(() => {
    if (!settingsRef.current?.voice_input_enabled) return;
    const speechWindow = window as WindowWithSpeechRecognition;
    const SpeechRecognition = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setVoiceMessage('Voice input is not available in this WebView.');
      return;
    }
    stopListening();
    const recognition = new SpeechRecognition();
    recognition.lang = navigator.language || 'en-US';
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.onresult = (event) => {
      let transcript = '';
      for (let index = 0; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (result?.isFinal) transcript += result[0]?.transcript || '';
      }
      if (transcript.trim()) {
        setVoiceMessage('');
        void handleSubmit(true, 'voice', transcript.trim());
      }
    };
    recognition.onerror = (event) => {
      if (recognitionRef.current !== recognition) return;
      recognitionRef.current = null;
      setVoiceListening(false);
      setVoiceMessage(
        event.error === 'not-allowed'
          ? 'Microphone access is blocked. Enable it in Windows app permissions.'
          : `Voice input stopped (${event.error}).`,
      );
    };
    recognition.onend = () => {
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
        setVoiceListening(false);
      }
    };
    recognitionRef.current = recognition;
    setVoiceMessage('Listening…');
    setVoiceListening(true);
    try {
      recognition.start();
    } catch (error) {
      recognitionRef.current = null;
      setVoiceListening(false);
      setVoiceMessage(`Could not start voice input: ${String(error)}`);
    }
  }, [handleSubmit, stopListening]);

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
        typedSinceSummonRef.current = false;
        if (openSet) stopListening();
        setSettingsOpen(openSet);
        if (openSet) setExpanded(true);
        fireMascot('summon', { app: contextRef.current?.process_name });
        window.setTimeout(() => inputRef.current?.focus(), 30);
        refreshAll().then((s) => {
          if (s?.voice_input_enabled && !openSet && !typedSinceSummonRef.current) startListening();
        });
      } else if (ev.type === 'open_settings') {
        stopListening();
        setSettingsOpen(true);
        setExpanded(true);
      } else if (ev.type === 'context_updated') {
        const ctx = ev.payload as unknown as MiniContextSnapshot;
        contextRef.current = ctx;
      } else if (ev.type === 'settings_updated') {
        const s = ev.payload as unknown as MiniSettings;
        settingsRef.current = s;
        setSettings(s);
        applyDocumentThemeAndLite(s);
      } else if (ev.type === 'errand_created') {
        const rec = ev.payload as unknown as MiniErrand;
        if (turnExpiryTimerRef.current !== null) {
          window.clearTimeout(turnExpiryTimerRef.current);
          turnExpiryTimerRef.current = null;
        }
        setCurrentErrand(rec);
        if (rec.source === 'voice') voiceErrandIdsRef.current.add(rec.id);
        setExpanded(true);
        fireMascot('queued', {
          slash: rec.text.startsWith('/') ? rec.text.split(' ')[0] : undefined,
        });
      } else if (ev.type === 'errand_updated') {
        const rec = ev.payload as unknown as MiniErrand;
        setCurrentErrand((previous) => previous?.id === rec.id ? rec : previous);
        if (rec.status === 'running') {
          fireMascot('running', { step: rec.current_step });
        } else if (rec.status === 'done') {
          const isLong = rec.source === 'routine' || rec.tool_count >= 3;
          fireMascot(isLong ? 'done_long' : 'done');
          if (voiceErrandIdsRef.current.delete(rec.id) && settingsRef.current?.voice_output_enabled) {
            const spokenResult = rec.result || rec.error;
            if (spokenResult) {
              if ('speechSynthesis' in window) {
                window.speechSynthesis.cancel();
                window.speechSynthesis.speak(new SpeechSynthesisUtterance(spokenResult));
              } else {
                setVoiceMessage('Voice output is unavailable; the reply is shown as text.');
              }
            }
          }
        } else if (rec.status === 'failed') {
          fireMascot('failed');
        } else if (rec.status === 'cancelled') {
          fireMascot('cancelled');
        }
        if (['done', 'failed', 'cancelled', 'interrupted'].includes(rec.status)) {
          if (turnExpiryTimerRef.current !== null) window.clearTimeout(turnExpiryTimerRef.current);
          turnExpiryTimerRef.current = window.setTimeout(() => {
            setCurrentErrand((previous) => previous?.id === rec.id ? null : previous);
            if (!settingsOpenRef.current) setExpanded(false);
            turnExpiryTimerRef.current = null;
          }, 120_000);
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
      if (turnExpiryTimerRef.current !== null) window.clearTimeout(turnExpiryTimerRef.current);
      stopListening();
    };
  }, [
    applyDocumentThemeAndLite,
    fireMascot,
    refreshAll,
    startListening,
    stopListening,
  ]);

  // Resize pywebview window when expanded changes
  useEffect(() => {
    getMiniApi()?.resize_bar(expanded);
  }, [expanded]);

  // Hide on blur if enabled (ignore transient blur right after showing)
  useEffect(() => {
    const onBlur = () => {
      if (Date.now() - lastShownAtRef.current < 500) return;
      if (settings?.hide_on_blur && !settingsOpen && !voiceListening) {
        getMiniApi()?.hide();
      }
    };
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, [settings?.hide_on_blur, settingsOpen, voiceListening]);

  useEffect(() => {
    if (settings?.voice_input_enabled === false) stopListening();
  }, [settings?.voice_input_enabled, stopListening]);

  useEffect(() => {
    settingsOpenRef.current = settingsOpen;
  }, [settingsOpen]);

  const slashSuggestions = useMemo(() => {
    if (!input.startsWith('/') || input.includes(' ')) return [];
    const low = input.toLowerCase();
    return SLASH_COMMANDS.filter((s) => s.cmd.startsWith(low));
  }, [input]);

  const handleUpdateSettings = async (patch: Record<string, unknown>) => {
    const api = getMiniApi();
    if (!api) return;
    const res = await api.set_settings(patch);
    if (!res.ok || !res.settings) {
      setSettingsError(res.error || 'Could not save the setting.');
      return;
    }
    setSettingsError('');
    settingsRef.current = res.settings;
    setSettings(res.settings);
    applyDocumentThemeAndLite(res.settings);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      stopListening();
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
      void handleSubmit(true);
    }
  };

  const handleInputChange = (val: string) => {
    typedSinceSummonRef.current = true;
    stopListening('Listening stopped because you started typing.');
    voiceErrandIdsRef.current.clear();
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    setInput(val);
    setIsTyping(true);
    fireMascot('typing');
    if (typingTimerRef.current !== null) window.clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => setIsTyping(false), 1200);
  };

  return (
    <div className="mini-bar-shell">
      {/* Top Command Input Row (also serves as mascot ceiling when expanded) */}
      <div
        data-mascot-ceiling
        className="pywebview-drag-region flex items-center gap-2 px-3"
        style={{ height: 64, borderBottom: expanded ? '1px solid var(--line)' : 'none' }}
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
          placeholder={voiceMessage || (voiceListening ? 'Listening…' : 'Ask ThistleMini...')}
          className="flex-1 bg-transparent text-sm outline-none"
          style={{ color: 'var(--text)' }}
          autoFocus
        />

        <div className="flex items-center gap-1">
          {settings?.voice_input_enabled && (
            <button
              type="button"
              onClick={() => voiceListening ? stopListening('Voice input stopped.') : startListening()}
              className="rounded p-1.5 cursor-pointer"
              style={{
                background: voiceListening ? 'var(--ember)' : 'var(--surface-2)',
                color: voiceListening ? '#fff' : 'var(--text)',
              }}
              title={voiceListening ? 'Stop listening' : 'Start voice input'}
            >
              {voiceListening ? <MicOff size={14} /> : <Mic size={14} />}
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleSubmit(true)}
            className="rounded p-1.5 cursor-pointer"
            style={{ background: 'var(--ember)', color: '#fff' }}
            title="Send message"
          >
            <Send size={14} />
          </button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="rounded px-2 py-1 text-[11px] cursor-pointer"
            style={{ background: 'var(--surface-2)', border: '1px solid var(--line)' }}
            title={expanded ? 'Hide reply' : 'Show reply'}
          >
            {expanded ? 'Hide' : 'Reply'}
          </button>
          <button
            type="button"
            onClick={() => {
              stopListening();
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
            onClick={() => {
              stopListening();
              getMiniApi()?.hide();
            }}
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
              errorMessage={settingsError}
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

              {/* Current reply and any approvals */}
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

                {currentErrand ? (
                  <div
                    className="space-y-2 rounded-lg p-3 text-xs"
                    style={{ background: 'var(--surface-1)', border: '1px solid var(--line)' }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium truncate">{currentErrand.text}</span>
                      <span
                        className="shrink-0 rounded px-1.5 py-0.5 text-[10px] uppercase"
                        style={{ background: 'var(--surface-2)' }}
                      >
                        {currentErrand.status.replace('_', ' ')}
                      </span>
                    </div>
                    {currentErrand.current_step && currentErrand.status !== 'done' && (
                      <div style={{ color: 'var(--text-2)' }}>{currentErrand.current_step}</div>
                    )}
                    {(currentErrand.result || currentErrand.error) && (
                      <div
                        className="mini-scroll max-h-40 overflow-auto whitespace-pre-wrap leading-relaxed"
                        style={{ color: currentErrand.error ? 'var(--danger)' : 'var(--text-prose)' }}
                      >
                        {currentErrand.result || currentErrand.error}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      {currentErrand.result && (
                        <button
                          type="button"
                          onClick={async () => {
                            await navigator.clipboard.writeText(currentErrand.result);
                            setCopiedId(currentErrand.id);
                            window.setTimeout(() => setCopiedId(null), 1500);
                          }}
                          className="flex items-center gap-1 rounded px-2 py-1 cursor-pointer"
                          style={{ background: 'var(--surface-2)' }}
                        >
                          {copiedId === currentErrand.id ? <Check size={11} /> : <Copy size={11} />} Copy
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => getMiniApi()?.open_in_main_app(currentErrand.id)}
                        className="flex items-center gap-1 rounded px-2 py-1 cursor-pointer"
                        style={{ background: 'var(--surface-2)' }}
                      >
                        <ExternalLink size={11} /> View history
                      </button>
                      {['queued', 'running', 'needs_approval'].includes(currentErrand.status) && (
                        <button
                          type="button"
                          onClick={() => getMiniApi()?.cancel_errand(currentErrand.id)}
                          className="flex items-center gap-1 rounded px-2 py-1 cursor-pointer"
                          style={{ background: 'var(--surface-2)', color: 'var(--danger)' }}
                        >
                          <Square size={10} /> Cancel
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="py-8 text-center text-xs" style={{ color: 'var(--text-3)' }}>
                    Your latest reply appears here. Mini keeps only the last 2 minutes of chat; errand history is in ZenoThistle.
                  </div>
                )}
              </div>

              {/* Footer */}
              <div
                data-mascot-floor
                className="flex items-center justify-between border-t px-3 py-1.5 text-[11px]"
                style={{ borderColor: 'var(--line)', color: 'var(--text-3)' }}
              >
                <span>
                  {voiceMessage || `${settings?.autonomy.toUpperCase()} · ${settings?.model_mode.toUpperCase()}`}
                </span>
                <span>
                  {currentErrand && ['done', 'failed', 'cancelled', 'interrupted'].includes(currentErrand.status)
                    ? 'Clears in 2 min'
                    : 'Esc to hide'}
                </span>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
