import React, { useEffect, useState } from 'react';
import { Play, Plus, Trash2, X, FolderOpen, AlertTriangle } from 'lucide-react';
import { ActivityLevel, ChatterLevel } from '../mascot/types';
import { THEMES, Theme } from '../ui/theme';
import { getMiniApi } from './bridge';
import { MiniWardrobePicker } from './mascot/MiniWardrobePicker';
import {
  AutonomyLevel,
  MiniRoutine,
  MiniSettings,
  MiniStats,
  ModelMode,
  TrayIconStyle,
} from './types';

interface SettingsDrawerProps {
  settings: MiniSettings;
  stats: MiniStats | null;
  errorMessage?: string;
  onUpdateSettings: (patch: Record<string, unknown>) => Promise<void>;
  onClose: () => void;
}

type SettingsTab = 'general' | 'hotkeys' | 'safety' | 'routines' | 'mascot';

export const SettingsDrawer: React.FC<SettingsDrawerProps> = ({
  settings,
  stats,
  errorMessage,
  onUpdateSettings,
  onClose,
}) => {
  const [tab, setTab] = useState<SettingsTab>('general');
  const [capturing, setCapturing] = useState<string | null>(null);
  const [hotkeyMsg, setHotkeyMsg] = useState<string>('');
  const [routines, setRoutines] = useState<MiniRoutine[]>([]);
  const [newName, setNewName] = useState('');
  const [newTrigger, setNewTrigger] = useState<MiniRoutine['trigger_type']>('schedule');
  const [newTemplate, setNewTemplate] = useState('');
  const [newTime, setNewTime] = useState('09:00');
  const [newProactivity, setNewProactivity] = useState<MiniRoutine['proactivity']>('approve');
  const [routineMsg, setRoutineMsg] = useState('');

  const loadRoutines = async () => {
    const api = getMiniApi();
    if (!api) return;
    const list = await api.list_routines();
    setRoutines(list);
  };

  useEffect(() => {
    if (tab === 'routines') {
      loadRoutines();
    }
  }, [tab]);

  // Key-capture listener for hotkeys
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
      setCapturing(null);

      const api = getMiniApi();
      if (!api) return;
      const res = await api.capture_hotkey(capturing, combo);
      if (res.ok) {
        setHotkeyMsg(`Bound ${capturing} to ${res.combo}`);
        const fresh = await api.get_settings();
        await onUpdateSettings({ hotkeys: fresh.hotkeys });
      } else {
        setHotkeyMsg(res.conflict?.reason || res.error || 'Hotkey conflict');
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [capturing, onUpdateSettings]);

  const handleCreateRoutine = async () => {
    const api = getMiniApi();
    if (!api || !newName.trim() || !newTemplate.trim()) return;
    await api.save_routine({
      name: newName.trim(),
      trigger_type: newTrigger,
      trigger_config:
        newTrigger === 'schedule'
          ? { time: newTime, weekdays: [0, 1, 2, 3, 4], interval_minutes: 0 }
          : newTrigger === 'idle'
            ? { idle_seconds: 300 }
            : {},
      errand_template: newTemplate.trim(),
      proactivity: newProactivity,
      cooldown_seconds: 300,
      enabled: false,
    });
    setNewName('');
    setNewTemplate('');
    setRoutineMsg('Created routine (disabled by default).');
    await loadRoutines();
  };

  return (
    <div
      className="flex h-full flex-col text-xs"
      style={{ background: 'var(--bg)', color: 'var(--text)' }}
    >
      <div
        className="flex items-center justify-between border-b px-3 py-2"
        style={{ borderColor: 'var(--line)' }}
      >
        <div className="flex gap-1">
          {(['general', 'hotkeys', 'safety', 'routines', 'mascot'] as SettingsTab[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className="rounded px-2.5 py-1 capitalize cursor-pointer"
              style={{
                background: tab === t ? 'var(--surface-3)' : 'transparent',
                color: tab === t ? 'var(--text)' : 'var(--text-2)',
              }}
            >
              {t}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-1 hover:opacity-80 cursor-pointer"
          title="Close settings"
        >
          <X size={14} />
        </button>
      </div>

      <div className="mini-scroll flex-1 space-y-3 p-3">
        {errorMessage && (
          <div
            role="alert"
            className="rounded p-2 text-[11px]"
            style={{ color: 'var(--danger)', background: 'var(--surface-1)', border: '1px solid var(--danger)' }}
          >
            {errorMessage}
          </div>
        )}
        {tab === 'general' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span>Theme</span>
              <div className="flex gap-1">
                {THEMES.map((th) => (
                  <button
                    key={th.id}
                    type="button"
                    onClick={() => onUpdateSettings({ theme: th.id as Theme })}
                    className="rounded px-2 py-1 cursor-pointer"
                    style={{
                      background: settings.theme === th.id ? 'var(--surface-3)' : 'var(--surface-1)',
                      border: settings.theme === th.id ? '1px solid var(--ember)' : '1px solid var(--line)',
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
                <div className="max-w-md text-[11px]" style={{ color: 'var(--text-2)' }}>
                  Fast uses Gemini Flash. Smart retries with the stronger model if needed. Local-only uses Ollama on this PC and does not send prompts to Gemini. Without a Gemini key, Fast/Smart fall back to Ollama.
                </div>
              </div>
              <div className="flex gap-1">
                {(['fast', 'smart', 'local'] as ModelMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onUpdateSettings({ model_mode: m })}
                    className="rounded px-2 py-1 capitalize cursor-pointer"
                    style={{
                      background: settings.model_mode === m ? 'var(--surface-3)' : 'var(--surface-1)',
                      border: settings.model_mode === m ? '1px solid var(--ember)' : '1px solid var(--line)',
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
                <span className="block text-[11px]" style={{ color: 'var(--text-2)' }}>
                  Uses less memory by disabling animations and closing the idle command bar.
                </span>
              </span>
              <input
                type="checkbox"
                checked={settings.lite_mode}
                onChange={(e) => onUpdateSettings({ lite_mode: e.target.checked })}
              />
            </label>

            <label className="flex items-center justify-between cursor-pointer">
              <span>
                Hide when clicking outside
                <span className="block text-[11px]" style={{ color: 'var(--text-2)' }}>
                  Automatically hides the bar when another window gets focus.
                </span>
              </span>
              <input
                type="checkbox"
                checked={settings.hide_on_blur}
                onChange={(e) => onUpdateSettings({ hide_on_blur: e.target.checked })}
              />
            </label>

            <div className="space-y-2 rounded-lg p-2" style={{ background: 'var(--surface-1)', border: '1px solid var(--line)' }}>
              <div className="font-medium">Voice</div>
              <label className="flex items-center justify-between cursor-pointer">
                <span>
                  Listen when Mini opens
                  <span className="block text-[11px]" style={{ color: 'var(--text-2)' }}>
                    Typing stops listening. Your browser may ask for microphone access.
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={settings.voice_input_enabled}
                  onChange={(e) => onUpdateSettings({ voice_input_enabled: e.target.checked })}
                />
              </label>
              <label className="flex items-center justify-between cursor-pointer">
                <span>
                  Speak spoken-request replies
                  <span className="block text-[11px]" style={{ color: 'var(--text-2)' }}>
                    Typed requests always receive a text reply.
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={settings.voice_output_enabled}
                  onChange={(e) => onUpdateSettings({ voice_output_enabled: e.target.checked })}
                />
              </label>
            </div>

            <label className="flex items-center justify-between cursor-pointer">
              <span>Start with Windows (HKCU Run)</span>
              <input
                type="checkbox"
                checked={settings.start_with_windows}
                onChange={(e) => onUpdateSettings({ start_with_windows: e.target.checked })}
              />
            </label>

            {stats && (
              <div
                className="flex items-center justify-between rounded p-2"
                style={{ background: 'var(--surface-1)', border: '1px solid var(--line)' }}
              >
                <span>
                  Tool Diet Saved: ~{stats.total_tokens_saved_est.toLocaleString()} tokens ({stats.total_errands_run} errands)
                </span>
                <button
                  type="button"
                  onClick={() => getMiniApi()?.open_logs_folder()}
                  className="flex items-center gap-1 rounded px-2 py-1 cursor-pointer"
                  style={{ background: 'var(--surface-2)', border: '1px solid var(--line)' }}
                >
                  <FolderOpen size={12} /> Logs
                </button>
              </div>
            )}
          </div>
        )}

        {tab === 'hotkeys' && (
          <div className="space-y-2.5">
            {(['summon', 'selection', 'panic'] as const).map((action) => {
              const conflict = settings.hotkey_conflicts?.[action];
              return (
                <div
                  key={action}
                  className="space-y-1 rounded p-2"
                  style={{ background: 'var(--surface-1)', border: '1px solid var(--line)' }}
                >
                  <div className="flex items-center justify-between">
                    <span className="capitalize">{action} hotkey</span>
                    <button
                      type="button"
                      onClick={() => setCapturing(action)}
                      className="rounded px-2.5 py-1 font-mono text-[11px] cursor-pointer"
                      style={{
                        background: capturing === action ? 'var(--ember)' : 'var(--surface-2)',
                        color: capturing === action ? '#fff' : 'var(--text)',
                        border: '1px solid var(--line)',
                      }}
                    >
                      {capturing === action ? 'Press keys...' : settings.hotkeys[action]}
                    </button>
                  </div>
                  {conflict && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]" style={{ color: 'var(--warn)' }}>
                      <AlertTriangle size={12} />
                      <span>{conflict.reason}</span>
                      {conflict.suggestions.map((alt) => (
                        <button
                          key={alt}
                          type="button"
                          onClick={async () => {
                            await getMiniApi()?.capture_hotkey(action, alt);
                            const fresh = await getMiniApi()?.get_settings();
                            if (fresh) onUpdateSettings({ hotkeys: fresh.hotkeys });
                          }}
                          className="rounded px-1.5 py-0.5 underline cursor-pointer"
                        >
                          Use {alt}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
            {hotkeyMsg && <div className="text-[11px]" style={{ color: 'var(--ok)' }}>{hotkeyMsg}</div>}
          </div>
        )}

        {tab === 'safety' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="font-medium">Permission level</div>
                <div className="max-w-md text-[11px]" style={{ color: 'var(--text-2)' }}>
                  Ask confirms every action; Assist allows reads and asks before changes; Auto skips extra confirmation for Orchid-approved actions. Orchid still blocks unsafe actions.
                </div>
              </div>
              <div className="flex gap-1">
                {(['ask', 'assist', 'auto'] as AutonomyLevel[]).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => onUpdateSettings({ autonomy: lvl })}
                    className="rounded px-2.5 py-1 cursor-pointer"
                    style={{
                      background: settings.autonomy === lvl ? 'var(--surface-3)' : 'var(--surface-1)',
                      border: settings.autonomy === lvl ? '1px solid var(--ember)' : '1px solid var(--line)',
                    }}
                  >
                    {lvl === 'ask' ? 'Ask first' : lvl === 'assist' ? 'Assist' : 'Auto'}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5 pt-1">
              <div className="font-medium" style={{ color: 'var(--text-2)' }}>
                Information Mini may use with your request
              </div>
              <div className="text-[11px]" style={{ color: 'var(--text-2)' }}>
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
                    checked={settings.context[key]}
                    onChange={(e) =>
                      onUpdateSettings({ context: { [key]: e.target.checked } })
                    }
                  />
                </label>
              ))}
            </div>
          </div>
        )}

        {tab === 'routines' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between rounded p-2" style={{ background: 'var(--surface-1)', border: '1px solid var(--line)' }}>
              <label className="flex items-center gap-2 cursor-pointer font-medium">
                <input
                  type="checkbox"
                  checked={settings.routines_enabled}
                  onChange={(e) => onUpdateSettings({ routines_enabled: e.target.checked })}
                />
                Enable Autonomous Routines (Kill Switch)
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.quiet_hours_enabled}
                  onChange={(e) => onUpdateSettings({ quiet_hours_enabled: e.target.checked })}
                />
                Quiet ({settings.quiet_hours_start}-{settings.quiet_hours_end})
              </label>
            </div>

            <div className="space-y-1.5">
              {routines.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between rounded p-2"
                  style={{ background: 'var(--surface-1)', border: '1px solid var(--line)' }}
                >
                  <div className="min-w-0 flex-1 pr-2">
                    <div className="flex items-center gap-2 font-medium">
                      <input
                        type="checkbox"
                        checked={r.enabled}
                        onChange={async (e) => {
                          await getMiniApi()?.save_routine({ ...r, enabled: e.target.checked });
                          loadRoutines();
                        }}
                      />
                      <span className="truncate">{r.name}</span>
                      <span className="rounded px-1 text-[10px]" style={{ background: 'var(--surface-2)' }}>
                        {r.trigger_type} · {r.proactivity}
                      </span>
                    </div>
                    <div className="truncate text-[11px]" style={{ color: 'var(--text-2)' }}>
                      {r.last_result ? `Last: ${r.last_result}` : r.description}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={async () => {
                        await getMiniApi()?.test_routine(r.id);
                        setRoutineMsg(`Test-ran "${r.name}"`);
                      }}
                      className="rounded p-1 cursor-pointer"
                      style={{ background: 'var(--surface-2)' }}
                      title="Test run"
                    >
                      <Play size={12} />
                    </button>
                    {!r.is_template && (
                      <button
                        type="button"
                        onClick={async () => {
                          await getMiniApi()?.delete_routine(r.id);
                          loadRoutines();
                        }}
                        className="rounded p-1 cursor-pointer"
                        style={{ background: 'var(--surface-2)', color: 'var(--danger)' }}
                        title="Delete"
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="space-y-1.5 rounded p-2" style={{ background: 'var(--surface-1)', border: '1px solid var(--line)' }}>
              <div className="font-medium">New Routine</div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Routine name"
                  className="flex-1 rounded px-2 py-1 outline-none"
                  style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text)' }}
                />
                <select
                  value={newTrigger}
                  onChange={(e) => setNewTrigger(e.target.value as MiniRoutine['trigger_type'])}
                  className="rounded px-2 py-1"
                  style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text)' }}
                >
                  <option value="schedule">Schedule</option>
                  <option value="file">File</option>
                  <option value="clipboard">Clipboard</option>
                  <option value="app_focus">App focus</option>
                  <option value="idle">Idle</option>
                </select>
                {newTrigger === 'schedule' && (
                  <input
                    type="text"
                    value={newTime}
                    onChange={(e) => setNewTime(e.target.value)}
                    className="w-16 rounded px-1.5 py-1"
                    style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text)' }}
                  />
                )}
                <select
                  value={newProactivity}
                  onChange={(e) => setNewProactivity(e.target.value as MiniRoutine['proactivity'])}
                  className="rounded px-2 py-1"
                  style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text)' }}
                >
                  <option value="notify">Notify</option>
                  <option value="approve">Approve</option>
                  <option value="auto">Auto</option>
                </select>
              </div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={newTemplate}
                  onChange={(e) => setNewTemplate(e.target.value)}
                  placeholder="Errand template (supports {file}, {clipboard}, {app}, {date})"
                  className="flex-1 rounded px-2 py-1 outline-none"
                  style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text)' }}
                />
                <button
                  type="button"
                  onClick={handleCreateRoutine}
                  className="flex items-center gap-1 rounded px-2.5 py-1 font-medium cursor-pointer"
                  style={{ background: 'var(--ember)', color: '#fff' }}
                >
                  <Plus size={12} /> Add
                </button>
              </div>
              {routineMsg && <div className="text-[11px]" style={{ color: 'var(--ok)' }}>{routineMsg}</div>}
            </div>
          </div>
        )}

        {tab === 'mascot' && (
          <div className="space-y-3">
            <label className="flex items-center justify-between cursor-pointer">
              <span>Enable Thistle mascot in Command Bar</span>
              <input
                type="checkbox"
                checked={settings.mascot.enabled}
                onChange={(e) => onUpdateSettings({ mascot: { enabled: e.target.checked } })}
              />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
              <span>Speech bubbles</span>
              <input
                type="checkbox"
                checked={settings.mascot.speech_bubbles}
                onChange={(e) => onUpdateSettings({ mascot: { speech_bubbles: e.target.checked } })}
              />
            </label>
            <div className="flex items-center justify-between">
              <span>Chatter level</span>
              <select
                value={settings.mascot.chatter}
                onChange={(e) => onUpdateSettings({ mascot: { chatter: e.target.value as ChatterLevel } })}
                className="rounded px-2 py-1"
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
                value={settings.mascot.activity}
                onChange={(e) => onUpdateSettings({ mascot: { activity: e.target.value as ActivityLevel } })}
                className="rounded px-2 py-1"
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
                value={settings.mascot.tray_style}
                onChange={(e) => onUpdateSettings({ mascot: { tray_style: e.target.value as TrayIconStyle } })}
                className="rounded px-2 py-1"
                style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text)' }}
              >
                <option value="logo">ZT Logo + status dot</option>
                <option value="thistle">Thistle Face</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="flex items-center justify-between cursor-pointer">
                <span>Desktop buddy window (uses extra RAM)</span>
                <input
                  type="checkbox"
                  checked={settings.mascot.buddy_enabled}
                  disabled={settings.buddy_supported === false}
                  onChange={(e) => onUpdateSettings({ mascot: { buddy_enabled: e.target.checked } })}
                />
              </label>
              {settings.buddy_supported === false && (
                <div className="text-[11px]" style={{ color: 'var(--warn)' }}>
                  {settings.buddy_unsupported_reason || 'Transparent buddy window is unsupported here.'}
                </div>
              )}
            </div>

            <MiniWardrobePicker
              nickname={settings.mascot.nickname}
              outfit={settings.mascot.outfit}
              onChangeNickname={(nick) => onUpdateSettings({ mascot: { nickname: nick } })}
              onChangeOutfit={(outfit) => onUpdateSettings({ mascot: { outfit } })}
            />
          </div>
        )}
      </div>
    </div>
  );
};
