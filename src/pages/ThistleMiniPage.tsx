import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock3,
  Download,
  Keyboard,
  Loader2,
  Pencil,
  Play,
  Power,
  RefreshCw,
  Save,
  Shield,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { MiniWardrobePicker } from '../mini/mascot/MiniWardrobePicker';
import {
  AutonomyLevel,
  MiniErrand,
  MiniRoutine,
  MiniSettings,
  MiniStats,
  ModelMode,
  TrayIconStyle,
} from '../mini/types';
import { ActivityLevel, ChatterLevel } from '../mascot/types';
import { THEMES, Theme } from '../ui/theme';

interface MiniStatusPayload {
  installed: boolean;
  running: boolean;
  exe_path: string;
  settings: MiniSettings;
  stats: MiniStats;
  routines: MiniRoutine[];
}

interface HostPyWebViewApi {
  thistle_mini_status?: () => Promise<MiniStatusPayload>;
  thistle_mini_errands?: (payload: { limit: number }) => Promise<MiniErrand[]>;
  thistle_mini_install?: () => Promise<{
    ok: boolean;
    installed: boolean;
    message: string;
    status: MiniStatusPayload;
  }>;
  thistle_mini_launch?: (payload: { summon: boolean }) => Promise<{
    ok: boolean;
    running: boolean;
    message: string;
  }>;
  thistle_mini_restart?: () => Promise<{
    ok: boolean;
    running: boolean;
    message: string;
  }>;
  thistle_mini_set_settings?: (patch: Record<string, unknown>) => Promise<{
    ok: boolean;
    settings?: MiniSettings;
    error?: string;
  }>;
  thistle_mini_save_routine?: (routine: Partial<MiniRoutine>) => Promise<{
    ok: boolean;
    routine?: MiniRoutine;
  }>;
  thistle_mini_delete_routine?: (payload: { routine_id: string }) => Promise<{ ok: boolean }>;
}

function getHostApi(): HostPyWebViewApi | null {
  const win = window as unknown as { pywebview?: { api?: HostPyWebViewApi } };
  return win.pywebview?.api ?? null;
}

type MiniTab = 'general' | 'hotkeys' | 'safety' | 'routines' | 'errands' | 'mascot';

export const ThistleMiniPage: React.FC<{ isActive: boolean }> = ({ isActive }) => {
  const [status, setStatus] = useState<MiniStatusPayload | null>(null);
  const [checking, setChecking] = useState(true);
  const [installing, setInstalling] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [installMsg, setInstallMsg] = useState('');
  const [actionMsg, setActionMsg] = useState('');
  const [actionError, setActionError] = useState(false);
  const [tab, setTab] = useState<MiniTab>('general');
  const [capturing, setCapturing] = useState<'summon' | 'selection' | 'panic' | null>(null);
  const [routineEditId, setRoutineEditId] = useState<string | null>(null);
  const [routineDraft, setRoutineDraft] = useState('');
  const [routineProactivity, setRoutineProactivity] = useState<MiniRoutine['proactivity']>('approve');
  const [newRoutineName, setNewRoutineName] = useState('');
  const [newRoutinePrompt, setNewRoutinePrompt] = useState('');
  const [newRoutineTime, setNewRoutineTime] = useState('09:00');
  const [errands, setErrands] = useState<MiniErrand[]>([]);
  const [errandsLoading, setErrandsLoading] = useState(false);
  const [errandsError, setErrandsError] = useState('');

  const runInstall = useCallback(async () => {
    const api = getHostApi();
    if (!api?.thistle_mini_install) return;
    setInstalling(true);
    setInstallMsg('Installing ThistleMini add-on and verifying dependencies...');
    try {
      const res = await api.thistle_mini_install();
      setStatus(res.status);
      setInstallMsg(res.message);
    } catch (err) {
      setInstallMsg(`Installation failed: ${String(err)}`);
    } finally {
      setInstalling(false);
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    const api = getHostApi();
    if (!api?.thistle_mini_status) {
      setChecking(false);
      return;
    }
    setChecking(true);
    try {
      const st = await api.thistle_mini_status();
      setStatus(st);
      if (!st.installed) {
        await runInstall();
      }
    } finally {
      setChecking(false);
    }
  }, [runInstall]);

  useEffect(() => {
    if (isActive) {
      refreshStatus();
    }
  }, [isActive, refreshStatus]);

  const refreshErrands = useCallback(async () => {
    const api = getHostApi();
    if (!api?.thistle_mini_errands) return;
    setErrandsLoading(true);
    setErrandsError('');
    try {
      setErrands(await api.thistle_mini_errands({ limit: 100 }));
    } catch (err) {
      setErrandsError(`Could not load errand history: ${String(err)}`);
    } finally {
      setErrandsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isActive && tab === 'errands') void refreshErrands();
  }, [isActive, refreshErrands, tab]);

  const updateSettings = useCallback(async (patch: Record<string, unknown>) => {
    const api = getHostApi();
    if (!api?.thistle_mini_set_settings) return;
    const res = await api.thistle_mini_set_settings(patch);
    if (res.ok && res.settings) {
      setStatus((prev) => (prev ? { ...prev, settings: res.settings! } : prev));
      setActionError(false);
      setActionMsg('Saved.');
      window.setTimeout(() => setActionMsg(''), 1800);
    } else if (res.error) {
      setActionError(true);
      setActionMsg(res.error);
    }
  }, []);

  // Key capture listener for hotkeys
  useEffect(() => {
    if (!capturing) return;
    const onKeyDown = async (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return;
      const parts: string[] = [];
      if (e.ctrlKey) parts.push('Ctrl');
      if (e.altKey) parts.push('Alt');
      if (e.shiftKey) parts.push('Shift');
      const keyName = e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key;
      parts.push(keyName);
      const combo = parts.join('+');
      const target = capturing;
      setCapturing(null);
      await updateSettings({ hotkeys: { [target]: combo } });
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [capturing, updateSettings]);

  const handleLaunch = async (summon: boolean) => {
    const api = getHostApi();
    if (!api?.thistle_mini_launch) return;
    setLaunching(true);
    setActionError(false);
    try {
      const res = await api.thistle_mini_launch({ summon });
      setActionError(!res.ok);
      setActionMsg(res.message);
    } catch (err) {
      setActionError(true);
      setActionMsg(`Could not start ThistleMini: ${String(err)}`);
    } finally {
      try {
        await refreshStatus();
      } finally {
        setLaunching(false);
      }
    }
  };

  const handleRestart = async () => {
    const api = getHostApi();
    if (!api?.thistle_mini_restart) return;
    setLaunching(true);
    setActionError(false);
    try {
      const res = await api.thistle_mini_restart();
      setActionError(!res.ok);
      setActionMsg(res.message);
    } catch (err) {
      setActionError(true);
      setActionMsg(`Could not restart ThistleMini: ${String(err)}`);
    } finally {
      try {
        await refreshStatus();
      } finally {
        setLaunching(false);
      }
    }
  };

  const persistRoutine = async (routine: Partial<MiniRoutine>): Promise<boolean> => {
    const api = getHostApi();
    if (!api?.thistle_mini_save_routine) {
      setActionError(true);
      setActionMsg('Routine controls are unavailable in this app window.');
      return false;
    }
    try {
      const result = await api.thistle_mini_save_routine(routine);
      if (!result.ok) throw new Error('The routine could not be saved.');
      await refreshStatus();
      setActionError(false);
      setActionMsg('Routine saved.');
      return true;
    } catch (err) {
      setActionError(true);
      setActionMsg(`Could not save routine: ${String(err)}`);
      return false;
    }
  };

  const createRoutine = async () => {
    if (!newRoutineName.trim() || !newRoutinePrompt.trim()) return;
    const saved = await persistRoutine({
      name: newRoutineName.trim(),
      description: 'Custom scheduled delivery',
      trigger_type: 'schedule',
      trigger_config: { time: newRoutineTime, weekdays: [0, 1, 2, 3, 4, 5, 6], interval_minutes: 0 },
      errand_template: newRoutinePrompt.trim(),
      proactivity: 'approve',
      cooldown_seconds: 300,
      enabled: false,
    });
    if (saved) {
      setNewRoutineName('');
      setNewRoutinePrompt('');
    }
  };

  if (checking || installing) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <Loader2 className="h-7 w-7 animate-spin" style={{ color: 'var(--ember)' }} />
        <div className="text-base font-medium">
          {installing ? 'Installing ThistleMini...' : 'Checking ThistleMini status...'}
        </div>
        {installMsg && (
          <div className="max-w-md text-xs" style={{ color: 'var(--text-2)' }}>
            {installMsg}
          </div>
        )}
      </div>
    );
  }

  if (!status?.installed) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
        <Download className="h-8 w-8" style={{ color: 'var(--ember)' }} />
        <div className="text-lg font-semibold">ThistleMini Add-on Not Installed</div>
        <p className="max-w-md text-sm" style={{ color: 'var(--text-2)' }}>
          {installMsg || 'ThistleMini could not be detected on this system.'}
        </p>
        <button
          type="button"
          onClick={runInstall}
          className="rounded-control px-4 py-2 text-sm font-medium text-white cursor-pointer"
          style={{ background: 'var(--ember)' }}
        >
          Install ThistleMini Now
        </button>
      </div>
    );
  }

  const s = status.settings;

  return (
    <div className="flex flex-1 flex-col overflow-hidden p-6">
      {/* Header & Runtime Controls */}
      <div
        className="mb-5 flex flex-wrap items-center justify-between gap-4 rounded-xl p-4"
        style={{ background: 'var(--surface-1)', border: '1px solid var(--line)' }}
      >
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <h1 className="text-lg font-semibold">ThistleMini Sidekick</h1>
            <span
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium"
              style={{
                background: status.running ? 'rgba(200,255,61,0.14)' : 'var(--surface-2)',
                color: status.running ? 'var(--ok)' : 'var(--text-2)',
              }}
            >
              <CheckCircle2 size={12} />
              {status.running ? 'Running in Tray' : launching ? 'Starting...' : 'Stopped'}
            </span>
          </div>
          <p className="text-xs" style={{ color: 'var(--text-2)' }}>
            Always-ready tray sidekick · Tool Diet saved ~{status.stats.total_tokens_saved_est.toLocaleString()} tokens
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label
            className="flex items-center gap-2 rounded-control px-3 py-1.5 text-xs cursor-pointer"
            style={{ background: 'var(--surface-2)', border: '1px solid var(--line)' }}
          >
            <Power size={13} style={{ color: s.start_with_windows ? 'var(--ok)' : 'var(--text-2)' }} />
            <span>Start on Power Up</span>
            <input
              type="checkbox"
              checked={s.start_with_windows}
              onChange={(e) => updateSettings({ start_with_windows: e.target.checked })}
            />
          </label>

          <button
            type="button"
            onClick={() => handleLaunch(true)}
            disabled={launching}
            className="flex items-center gap-1.5 rounded-control px-3.5 py-1.5 text-xs font-medium text-white cursor-pointer"
            style={{ background: 'var(--ember)', opacity: launching ? 0.7 : 1 }}
          >
            {launching ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
            {launching ? 'Starting...' : status.running ? 'Summon Bar' : 'Start ThistleMini'}
          </button>

          {status.running && (
            <button
              type="button"
              onClick={handleRestart}
              disabled={launching}
              className="flex items-center gap-1.5 rounded-control px-3 py-1.5 text-xs cursor-pointer"
              style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', opacity: launching ? 0.6 : 1 }}
              title="Close and reopen Mini to apply updates"
            >
              {launching ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
              Restart Mini
            </button>
          )}

          <button
            type="button"
            onClick={refreshStatus}
            className="rounded-control p-1.5 cursor-pointer"
            style={{ background: 'var(--surface-2)', border: '1px solid var(--line)' }}
            title="Refresh status"
          >
            <RefreshCw size={14} />
          </button>
        </div>
      </div>

      {actionMsg && (
        <div className="mb-3 text-xs" style={{ color: actionError ? 'var(--danger)' : 'var(--ok)' }}>
          {actionMsg}
        </div>
      )}

      {/* Settings Tabs */}
      <div className="mb-4 flex gap-1 border-b pb-2" style={{ borderColor: 'var(--line)' }}>
        {(
          [
            ['general', 'General'],
            ['hotkeys', 'Key Mappings'],
            ['safety', 'Safety & Context'],
            ['routines', 'Routines'],
            ['errands', 'Errand History'],
            ['mascot', 'Mascot & Wardrobe'],
          ] as [MiniTab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className="rounded-control px-3 py-1.5 text-xs font-medium cursor-pointer"
            style={{
              background: tab === id ? 'var(--surface-3)' : 'transparent',
              color: tab === id ? 'var(--text)' : 'var(--text-2)',
            }}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto pr-1 space-y-4">
        {tab === 'general' && (
          <div className="max-w-2xl space-y-4 text-sm">
            <div className="flex items-center justify-between">
              <span>Command Bar Theme</span>
              <div className="flex gap-1.5">
                {THEMES.map((th) => (
                  <button
                    key={th.id}
                    type="button"
                    onClick={() => updateSettings({ theme: th.id as Theme })}
                    className="rounded-control px-3 py-1 text-xs cursor-pointer"
                    style={{
                      background: s.theme === th.id ? 'var(--surface-3)' : 'var(--surface-1)',
                      border: s.theme === th.id ? '1px solid var(--ember)' : '1px solid var(--line)',
                    }}
                  >
                    {th.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between">
              <div>
                <div className="font-medium">Choose a model route</div>
                <div className="max-w-md text-xs" style={{ color: 'var(--text-2)' }}>
                  Fast uses Gemini Flash; Smart retries with the stronger model if needed. Local-only keeps requests on this PC and requires Ollama. Without a Gemini key, Fast/Smart fall back to Ollama.
                </div>
              </div>
              <div className="flex gap-1.5">
                {(['fast', 'smart', 'local'] as ModelMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => updateSettings({ model_mode: m })}
                    className="rounded-control px-3 py-1 text-xs capitalize cursor-pointer"
                    style={{
                      background: s.model_mode === m ? 'var(--surface-3)' : 'var(--surface-1)',
                      border: s.model_mode === m ? '1px solid var(--ember)' : '1px solid var(--line)',
                    }}
                  >
                    {m === 'fast' ? 'Fast' : m === 'smart' ? 'Smart' : 'Local-only'}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex items-center justify-between cursor-pointer">
              <span>
                Lite mode
                <span className="block text-xs" style={{ color: 'var(--text-2)' }}>
                  Reduces memory use by disabling animations and closing the idle command bar.
                </span>
              </span>
              <input
                type="checkbox"
                checked={s.lite_mode}
                onChange={(e) => updateSettings({ lite_mode: e.target.checked })}
              />
            </label>

            <label className="flex items-center justify-between cursor-pointer">
              <span>
                Hide when clicking outside
                <span className="block text-xs" style={{ color: 'var(--text-2)' }}>
                  Automatically hides the command bar when another window gets focus.
                </span>
              </span>
              <input
                type="checkbox"
                checked={s.hide_on_blur}
                onChange={(e) => updateSettings({ hide_on_blur: e.target.checked })}
              />
            </label>
          </div>
        )}

        {tab === 'hotkeys' && (
          <div className="max-w-2xl space-y-3 text-sm">
            <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-2)' }}>
              <Keyboard size={14} /> Click a shortcut button and press your desired key combination.
            </div>
            {(
              [
                ['summon', 'Summon / Focus Command Bar'],
                ['selection', 'Run Errand on Selected Text'],
                ['panic', 'Panic Stop (Cancel All & Pause)'],
              ] as const
            ).map(([action, label]) => (
              <div
                key={action}
                className="flex items-center justify-between rounded-lg p-3"
                style={{ background: 'var(--surface-1)', border: '1px solid var(--line)' }}
              >
                <span>{label}</span>
                <button
                  type="button"
                  onClick={() => setCapturing(action)}
                  className="rounded-control px-3 py-1.5 font-mono text-xs cursor-pointer"
                  style={{
                    background: capturing === action ? 'var(--ember)' : 'var(--surface-2)',
                    color: capturing === action ? '#fff' : 'var(--text)',
                    border: '1px solid var(--line)',
                  }}
                >
                  {capturing === action ? 'Press keys now...' : s.hotkeys[action]}
                </button>
              </div>
            ))}
          </div>
        )}

        {tab === 'safety' && (
          <div className="max-w-2xl space-y-4 text-sm">
            <div className="flex items-center justify-between">
              <div>
                <span className="flex items-center gap-2 font-medium">
                  <Shield size={15} /> Permission level
                </span>
                <span className="block max-w-md text-xs" style={{ color: 'var(--text-2)' }}>
                  Ask confirms every action; Assist allows reads and asks before changes; Auto skips extra confirmation for Orchid-approved actions. Orchid still blocks unsafe actions.
                </span>
              </div>
              <div className="flex gap-1.5">
                {(['ask', 'assist', 'auto'] as AutonomyLevel[]).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => updateSettings({ autonomy: lvl })}
                    className="rounded-control px-3 py-1 text-xs cursor-pointer"
                    style={{
                      background: s.autonomy === lvl ? 'var(--surface-3)' : 'var(--surface-1)',
                      border: s.autonomy === lvl ? '1px solid var(--ember)' : '1px solid var(--line)',
                    }}
                  >
                    {lvl === 'ask' ? 'Ask first' : lvl === 'assist' ? 'Assist' : 'Auto'}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2 pt-2">
              <div className="text-xs font-medium" style={{ color: 'var(--text-2)' }}>
                Information Mini may use with your request
              </div>
              <div className="text-xs" style={{ color: 'var(--text-2)' }}>
                Turn off anything you do not want included. Captured context is sent with the request to the selected model provider.
              </div>
              {(
                [
                  ['capture_selection', 'Selected text (safe Ctrl+C)'],
                  ['capture_clipboard', 'Clipboard text'],
                  ['capture_window', 'Active window title & process'],
                  ['capture_workspace', 'Detected workspace folder'],
                  ['capture_screenshot', 'Screen image (only sent if supported by the model)'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex items-center justify-between cursor-pointer">
                  <span>{label}</span>
                  <input
                    type="checkbox"
                    checked={s.context[key]}
                    onChange={(e) => updateSettings({ context: { [key]: e.target.checked } })}
                  />
                </label>
              ))}
            </div>
          </div>
        )}

        {tab === 'routines' && (
          <div className="max-w-2xl space-y-3 text-sm">
            <div
              className="space-y-2 rounded-lg p-3"
              style={{ background: 'var(--surface-1)', border: '1px solid var(--line)' }}
            >
              <label className="flex items-center gap-2 cursor-pointer font-medium">
                <input
                  type="checkbox"
                  checked={s.routines_enabled}
                  onChange={(e) => updateSettings({ routines_enabled: e.target.checked })}
                />
                Allow routines to run
              </label>
              <p className="text-xs" style={{ color: 'var(--text-2)' }}>
                Each routine can either notify you or run its delivery instructions. New routines start paused until you enable them.
              </p>
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={s.quiet_hours_enabled}
                  onChange={(e) => updateSettings({ quiet_hours_enabled: e.target.checked })}
                />
                Quiet Hours ({s.quiet_hours_start} - {s.quiet_hours_end})
              </label>
            </div>

            <div className="space-y-3 rounded-lg p-3" style={{ background: 'var(--surface-1)', border: '1px solid var(--line)' }}>
              <div>
                <div className="font-medium">Create a scheduled delivery</div>
                <p className="text-xs" style={{ color: 'var(--text-2)' }}>
                  Describe exactly what Thistle should prepare. It will run at the time you choose, and is off until you enable it.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1 text-xs">
                  <span>Name</span>
                  <input
                    value={newRoutineName}
                    onChange={(e) => setNewRoutineName(e.target.value)}
                    placeholder="Morning developer brief"
                    className="w-full rounded px-2 py-1.5"
                    style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text)' }}
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span>Deliver at</span>
                  <input
                    type="time"
                    value={newRoutineTime}
                    onChange={(e) => setNewRoutineTime(e.target.value)}
                    className="w-full rounded px-2 py-1.5"
                    style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text)' }}
                  />
                </label>
              </div>
              <label className="block space-y-1 text-xs">
                <span>What should Thistle deliver?</span>
                <textarea
                  value={newRoutinePrompt}
                  onChange={(e) => setNewRoutinePrompt(e.target.value)}
                  rows={3}
                  placeholder="For example: Find three useful AI developer updates and summarize them with links."
                  className="w-full resize-y rounded px-2 py-1.5"
                  style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text)' }}
                />
              </label>
              <button
                type="button"
                onClick={createRoutine}
                disabled={!newRoutineName.trim() || !newRoutinePrompt.trim()}
                className="rounded-control px-3 py-1.5 text-xs font-medium cursor-pointer"
                style={{ background: 'var(--ember)', color: '#fff', opacity: !newRoutineName.trim() || !newRoutinePrompt.trim() ? 0.5 : 1 }}
              >
                Create routine
              </button>
            </div>

            <div className="space-y-2">
              {status.routines.map((r) => (
                <div
                  key={r.id}
                  className="space-y-2 rounded-lg p-3"
                  style={{ background: 'var(--surface-1)', border: '1px solid var(--line)' }}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2 font-medium">
                      <input
                        type="checkbox"
                        checked={r.enabled}
                        onChange={async (e) => {
                          await persistRoutine({ ...r, enabled: e.target.checked });
                        }}
                      />
                      <span className="truncate">{r.name}</span>
                      <span className="rounded px-1.5 py-0.5 text-[10px]" style={{ background: 'var(--surface-2)' }}>
                        {r.trigger_type} · {r.proactivity}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setRoutineEditId(routineEditId === r.id ? null : r.id);
                          setRoutineDraft(r.errand_template);
                          setRoutineProactivity(r.proactivity);
                        }}
                        className="flex items-center gap-1 rounded px-2 py-1 text-xs cursor-pointer"
                        style={{ background: 'var(--surface-2)' }}
                      >
                        <Pencil size={12} /> Edit delivery
                      </button>
                      {!r.is_template && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              const result = await getHostApi()?.thistle_mini_delete_routine?.({ routine_id: r.id });
                              if (!result?.ok) throw new Error('Routine could not be deleted.');
                              await refreshStatus();
                            } catch (err) {
                              setActionError(true);
                              setActionMsg(`Could not delete routine: ${String(err)}`);
                            }
                          }}
                          className="rounded p-1.5 cursor-pointer"
                          style={{ color: 'var(--danger)' }}
                          title="Delete routine"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="text-xs" style={{ color: 'var(--text-2)' }}>{r.description}</p>
                  {routineEditId === r.id ? (
                    <div className="space-y-2">
                      <textarea
                        value={routineDraft}
                        onChange={(e) => setRoutineDraft(e.target.value)}
                        rows={3}
                        className="w-full resize-y rounded px-2 py-1.5 text-xs"
                        style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text)' }}
                        aria-label={`Delivery instructions for ${r.name}`}
                      />
                      <div className="flex items-center gap-2">
                        <label className="flex items-center gap-2 text-xs">
                          Run behavior
                          <select
                            value={routineProactivity}
                            onChange={(e) => setRoutineProactivity(e.target.value as MiniRoutine['proactivity'])}
                            className="rounded px-2 py-1"
                            style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text)' }}
                          >
                            <option value="notify">Notify only</option>
                            <option value="approve">Run and deliver</option>
                            <option value="auto">Run automatically</option>
                          </select>
                        </label>
                        <button
                          type="button"
                          onClick={async () => {
                            const saved = await persistRoutine({
                              ...r,
                              errand_template: routineDraft,
                              proactivity: routineProactivity,
                            });
                            if (saved) setRoutineEditId(null);
                          }}
                          disabled={!routineDraft.trim()}
                          className="flex items-center gap-1 rounded px-2 py-1 text-xs cursor-pointer"
                          style={{ background: 'var(--ember)', color: '#fff', opacity: routineDraft.trim() ? 1 : 0.5 }}
                        >
                          <Save size={12} /> Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setRoutineEditId(null)}
                          className="rounded px-2 py-1 text-xs cursor-pointer"
                          style={{ background: 'var(--surface-2)' }}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="line-clamp-2 whitespace-pre-wrap rounded p-2 text-xs" style={{ background: 'var(--surface-2)', color: 'var(--text-2)' }}>
                      {r.errand_template}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'errands' && (
          <div className="max-w-3xl space-y-3 text-sm">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-2)' }}>
                <Clock3 size={14} />
                Completed and active errands stay here. The Mini bar only shows the current short-lived conversation.
              </div>
              <button
                type="button"
                onClick={() => void refreshErrands()}
                disabled={errandsLoading}
                className="flex items-center gap-1 rounded px-2 py-1 text-xs cursor-pointer"
                style={{ background: 'var(--surface-2)', border: '1px solid var(--line)' }}
              >
                <RefreshCw size={12} className={errandsLoading ? 'animate-spin' : ''} /> Refresh
              </button>
            </div>
            {errandsError && <p role="alert" className="text-xs" style={{ color: 'var(--danger)' }}>{errandsError}</p>}
            {errandsLoading && errands.length === 0 ? (
              <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-2)' }}>
                <Loader2 size={14} className="animate-spin" /> Loading history...
              </div>
            ) : errands.length === 0 ? (
              <div className="rounded-lg p-5 text-center text-xs" style={{ background: 'var(--surface-1)', color: 'var(--text-2)' }}>
                No errands yet.
              </div>
            ) : errands.map((errand) => (
              <article
                key={errand.id}
                className="space-y-2 rounded-lg p-3"
                style={{ background: 'var(--surface-1)', border: '1px solid var(--line)' }}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="font-medium">{errand.text}</div>
                  <span className="shrink-0 rounded px-2 py-0.5 text-[10px] uppercase" style={{ background: 'var(--surface-2)' }}>
                    {errand.status.replace('_', ' ')}
                  </span>
                </div>
                <div className="text-xs" style={{ color: 'var(--text-2)' }}>
                  {errand.created_at ? new Date(errand.created_at).toLocaleString() : 'Date unavailable'} · {errand.source}
                </div>
                {errand.current_step && !['done', 'failed', 'cancelled'].includes(errand.status) && (
                  <div className="text-xs" style={{ color: 'var(--text-2)' }}>{errand.current_step}</div>
                )}
                {(errand.result || errand.error) && (
                  <div className="max-h-48 overflow-auto whitespace-pre-wrap rounded p-2 text-xs" style={{ background: 'var(--surface-2)' }}>
                    {errand.result || errand.error}
                  </div>
                )}
              </article>
            ))}
          </div>
        )}

        {tab === 'mascot' && (
          <div className="max-w-2xl space-y-4 text-sm">
            <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-2)' }}>
              <Sparkles size={14} /> Customize Thistle in the Command Bar and System Tray.
            </div>
            <label className="flex items-center justify-between cursor-pointer">
              <span>Enable Thistle mascot in Command Bar</span>
              <input
                type="checkbox"
                checked={s.mascot.enabled}
                onChange={(e) => updateSettings({ mascot: { enabled: e.target.checked } })}
              />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
              <span>Speech bubbles</span>
              <input
                type="checkbox"
                checked={s.mascot.speech_bubbles}
                onChange={(e) => updateSettings({ mascot: { speech_bubbles: e.target.checked } })}
              />
            </label>
            <div className="flex items-center justify-between">
              <span>Chatter level</span>
              <select
                value={s.mascot.chatter}
                onChange={(e) => updateSettings({ mascot: { chatter: e.target.value as ChatterLevel } })}
                className="rounded px-2.5 py-1 text-xs"
                style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text)' }}
              >
                <option value="silent">Silent</option>
                <option value="occasional">Occasional</option>
                <option value="chatty">Chatty</option>
              </select>
            </div>
            <div className="flex items-center justify-between">
              <span>Activity level</span>
              <select
                value={s.mascot.activity}
                onChange={(e) => updateSettings({ mascot: { activity: e.target.value as ActivityLevel } })}
                className="rounded px-2.5 py-1 text-xs"
                style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text)' }}
              >
                <option value="calm">Calm</option>
                <option value="normal">Normal</option>
                <option value="playful">Playful</option>
              </select>
            </div>
            <div className="flex items-center justify-between">
              <span>Tray icon style</span>
              <select
                value={s.mascot.tray_style}
                onChange={(e) => updateSettings({ mascot: { tray_style: e.target.value as TrayIconStyle } })}
                className="rounded px-2.5 py-1 text-xs"
                style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text)' }}
              >
                <option value="logo">ZT Logo + status dot</option>
                <option value="thistle">Thistle Face</option>
              </select>
            </div>
            <label className="flex items-center justify-between cursor-pointer">
              <span>Desktop buddy window (uses extra RAM)</span>
              <input
                type="checkbox"
                checked={s.mascot.buddy_enabled}
                onChange={(e) => updateSettings({ mascot: { buddy_enabled: e.target.checked } })}
              />
            </label>

            <MiniWardrobePicker
              nickname={s.mascot.nickname}
              outfit={s.mascot.outfit}
              onChangeNickname={(nick) => updateSettings({ mascot: { nickname: nick } })}
              onChangeOutfit={(outfit) => updateSettings({ mascot: { outfit } })}
            />
          </div>
        )}
      </div>
    </div>
  );
};
