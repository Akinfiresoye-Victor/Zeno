import React, { useState, useEffect, useRef, useCallback } from 'react';
import { ChevronDown, ChevronRight, Cpu, FolderOpen, HelpCircle, RefreshCw, Shield, ShieldCheck, Sliders, Trash2, Zap } from 'lucide-react';
import { ApiKeySlot, ConnectionMode, OllamaScanResult, SystemTelemetry } from '../types';
import { api } from '../services/api';
import {
  setLedgeDecorations,
  setMascotJoinsIn,
  setTheme as applyGlobalTheme,
  setThemeAnimationsEnabled,
  setThemeFxLevel,
  setThemeIntensity,
  THEME_FX_LEVELS,
  THEME_INTENSITIES,
  THEMES,
  useLedgeDecorations,
  useMascotJoinsIn,
  useTheme,
  useThemeAnimationsEnabled,
  useThemeFxLevel,
  useThemeIntensity,
  Theme,
} from '../ui/theme';
import { PERFORMANCE_MODES, PerformanceMode, setPerformanceMode, usePerformanceMode } from '../ui/lite';
import { mascotBus } from '../mascot/bus';
import { OllamaSetupPanel } from '../components/settings/OllamaSetupPanel';
import './settings.css';

interface SettingsPageProps {
  apiKeySlots: ApiKeySlot[];
  onSaveApiKeySlots: (slots: ApiKeySlot[]) => Promise<void>;
  workspaceDir: string;
  onSaveWorkspaceDir: (dir: string) => Promise<void>;
  activeModel?: string;
  onSelectModel?: (model: string) => Promise<void>;
  connectionMode: ConnectionMode;
  onChangeConnectionMode: (mode: ConnectionMode) => Promise<void>;
  ollamaHost: string;
  onChangeOllamaHost: (host: string) => void;
  ollamaAutoOptimize: boolean;
  onToggleOllamaAutoOptimize: (enabled: boolean) => void;
  ollamaScan: OllamaScanResult | null;
  onOllamaScanComplete: (result: OllamaScanResult) => void;
  isModelLocked?: boolean;
  onAskZenoHelp?: (prompt: string) => void;
  onOpenHelp?: () => void;
}

interface PermissionItem {
  id: string;
  title: string;
  description: string;
  defaultAllowed: boolean;
}

const PERMISSION_DEFINITIONS: PermissionItem[] = [
  { id: 'file_read', title: 'Read project files', description: 'Inspect source code, configs and assets inside project folders only.', defaultAllowed: true },
  { id: 'file_write', title: 'Write and edit project files', description: 'Create, edit and delete files inside active project folders. The sandbox blocks writes to the system root.', defaultAllowed: true },
  { id: 'python_exec', title: 'Run Python in isolation', description: "Run scripts and pytest suites inside each project's .venv.", defaultAllowed: true },
  { id: 'web_search', title: 'Search the web and APIs', description: 'Look up package docs, API references and stack traces through DuckDuckGo.', defaultAllowed: true },
  { id: 'dev_tools', title: 'Process diagnostics', description: 'Inspect exit codes, process status and system load while debugging.', defaultAllowed: true },
  { id: 'screen_capture', title: 'Capture the screen', description: 'Take screenshots of running web apps or windows to check them visually.', defaultAllowed: false },
  { id: 'clipboard', title: 'Use the clipboard', description: 'Read copied snippets or write generated code to the clipboard.', defaultAllowed: false },
  { id: 'app_launch', title: 'Open other applications', description: 'Open tools such as VS Code, a browser preview or File Explorer.', defaultAllowed: false },
];

const PROVIDERS = ['Gemini', 'Anthropic Claude', 'OpenRouter', 'OpenAI', 'Groq'] as const;

const RECOMMENDED_ENGINE_DEFAULTS = {
  maxSteps: 30,
  maxOutputTokens: 4096,
  pythonTimeout: 30,
  maxFileReadChars: 20000,
  useV2Orchestrator: true,
  autoApproveSafe: true,
  autoSwitch: true,
};

// Valid ranges for the numeric engine fields (also used to clamp on save)
const ENGINE_LIMITS = {
  maxSteps: { min: 1, max: 100 },
  maxOutputTokens: { min: 256, max: 65536 },
  pythonTimeout: { min: 5, max: 300 },
  maxFileReadChars: { min: 2000, max: 200000 },
} as const;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)));

const MONO = 'JetBrains Mono, monospace';

type Toast = { message: string; isError: boolean } | null;

/* ──────────────────────────────────────────────────────────────
   Small reusable pieces (local to this page)
   ────────────────────────────────────────────────────────────── */

/** Card heading: optional icon, title and a right-aligned action. */
const CardHeader: React.FC<{
  id: string;
  title: string;
  icon?: React.ReactNode;
  description?: React.ReactNode;
  aside?: React.ReactNode;
}> = ({ id, title, icon, description, aside }) => (
  <div style={{ marginBottom: 4 }}>
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
        {icon}
        <h2 id={id} style={{ margin: 0 }}>{title}</h2>
      </div>
      {aside}
    </div>
    {description && <p className="set-help" style={{ marginTop: 4 }}>{description}</p>}
  </div>
);

/** One on/off row. Uses the existing set-perm / set-switch styles. */
const SwitchRow: React.FC<{
  title: string;
  description: string;
  checked: boolean;
  onToggle: () => void;
  disabled?: boolean;
  stateLabel?: string;
}> = ({ title, description, checked, onToggle, disabled, stateLabel }) => (
  <li className="set-row">
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className="set-perm"
      disabled={disabled}
      onClick={onToggle}
    >
      <span>
        <span className="set-perm-title">{title}</span>
        <span className="set-help">{description}</span>
      </span>
      <span className="set-perm-state">
        {stateLabel ?? (checked ? 'On' : 'Off')}
        <span className={`set-switch${checked ? ' is-on' : ''}`} aria-hidden="true">
          <span />
        </span>
      </span>
    </button>
  </li>
);

/** Numeric input that lets you clear/retype freely and falls back to a default on blur. */
const NumberField: React.FC<{
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  fallback: number;
  onChange: (n: number) => void;
}> = ({ label, hint, value, min, max, step, fallback, onChange }) => {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft((prev) => (Number(prev) === value ? prev : String(value)));
  }, [value]);

  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
      <span className="set-label">{label}</span>
      <div className="set-field" style={{ marginTop: 0 }}>
        <input
          type="number"
          className="set-input"
          min={min}
          max={max}
          step={step}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            const n = Number(e.target.value);
            if (e.target.value !== '' && Number.isFinite(n)) onChange(n);
          }}
          onBlur={() => {
            const n = Number(draft);
            const next = draft === '' || !Number.isFinite(n) || n <= 0 ? fallback : clamp(n, min, max);
            setDraft(String(next));
            onChange(next);
          }}
        />
      </div>
      <span className="set-help" style={{ fontSize: 11 }}>
        {hint ? `${hint} ` : ''}Range {min.toLocaleString()}–{max.toLocaleString()}.
      </span>
    </label>
  );
};

const StatTile: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
  <div style={{ padding: '10px 12px', borderRadius: 10, border: '1px solid var(--line)', background: 'var(--bg)', minWidth: 0 }}>
    <div style={{ fontSize: 11, color: 'var(--text-3)' }}>{label}</div>
    <div
      style={{
        fontFamily: MONO,
        fontSize: 12,
        marginTop: 3,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      }}
      title={typeof value === 'string' ? value : undefined}
    >
      {value}
    </div>
  </div>
);

const btnInner: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6 };

/* ──────────────────────────────────────────────────────────────
   Page
   ────────────────────────────────────────────────────────────── */
export const SettingsPage: React.FC<SettingsPageProps> = ({
  apiKeySlots,
  onSaveApiKeySlots,
  workspaceDir,
  onSaveWorkspaceDir,
  activeModel,
  onSelectModel,
  connectionMode,
  onChangeConnectionMode,
  ollamaHost,
  onChangeOllamaHost,
  ollamaAutoOptimize,
  onToggleOllamaAutoOptimize,
  ollamaScan,
  onOllamaScanComplete,
  isModelLocked = false,
  onAskZenoHelp,
  onOpenHelp,
}) => {
  const [slots, setSlots] = useState<ApiKeySlot[]>(apiKeySlots);
  const [workspace, setWorkspace] = useState(workspaceDir);
  const [showKeys, setShowKeys] = useState<Record<string, boolean>>({});
  const [toast, setToast] = useState<Toast>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [permissionsLoaded, setPermissionsLoaded] = useState(false);
  const [pendingPermission, setPendingPermission] = useState<string | null>(null);

  // Advanced engine & execution settings (collapsed by default)
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [autoApproveSafe, setAutoApproveSafe] = useState(RECOMMENDED_ENGINE_DEFAULTS.autoApproveSafe);
  const [autoSwitch, setAutoSwitch] = useState(RECOMMENDED_ENGINE_DEFAULTS.autoSwitch);
  const [useV2Orchestrator, setUseV2Orchestrator] = useState(RECOMMENDED_ENGINE_DEFAULTS.useV2Orchestrator);
  const [maxSteps, setMaxSteps] = useState(RECOMMENDED_ENGINE_DEFAULTS.maxSteps);
  const [maxOutputTokens, setMaxOutputTokens] = useState(RECOMMENDED_ENGINE_DEFAULTS.maxOutputTokens);
  const [pythonTimeout, setPythonTimeout] = useState(RECOMMENDED_ENGINE_DEFAULTS.pythonTimeout);
  const [maxFileReadChars, setMaxFileReadChars] = useState(RECOMMENDED_ENGINE_DEFAULTS.maxFileReadChars);
  const [orchidStrictMode, setOrchidStrictMode] = useState(true);
  const [gladiolusAutoVerify, setGladiolusAutoVerify] = useState(true);
  const [orchidLogs, setOrchidLogs] = useState<Array<{ id: number; timestamp: string; tool_name: string; exit_code?: number | null; duration_ms?: number | null }>>([]);
  const [telemetry, setTelemetry] = useState<SystemTelemetry | null>(null);
  const [loadingTelemetry, setLoadingTelemetry] = useState(false);

  const theme = useTheme();
  const themeFx = useThemeFxLevel();
  const themeAnims = useThemeAnimationsEnabled();
  const themeIntensity = useThemeIntensity();
  const mascotJoins = useMascotJoinsIn();
  const ledgeDecor = useLedgeDecorations();
  const perfMode = usePerformanceMode();
  const [permissions, setPermissions] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(PERMISSION_DEFINITIONS.map((p) => [p.id, p.defaultAllowed]))
  );

  const refreshTelemetry = useCallback(async () => {
    setLoadingTelemetry(true);
    try {
      const [t, logs] = await Promise.all([
        api.settings.getSystemStatus().catch(() => null),
        api.delete.getOrchidLogs(10).catch(() => []),
      ]);
      if (t) setTelemetry(t);
      if (Array.isArray(logs)) setOrchidLogs(logs);
    } finally {
      setLoadingTelemetry(false);
    }
  }, []);

  useEffect(() => {
    void refreshTelemetry();
    api.settings
      .loadAllSettings()
      .then((s) => {
        if (!s) return;
        if (typeof s.autoApproveSafe === 'boolean') setAutoApproveSafe(s.autoApproveSafe);
        if (typeof s.autoSwitch === 'boolean') setAutoSwitch(s.autoSwitch);
        if (typeof s.useV2Orchestrator === 'boolean') setUseV2Orchestrator(s.useV2Orchestrator);
        if (typeof s.maxSteps === 'number') setMaxSteps(s.maxSteps);
        if (typeof s.maxOutputTokens === 'number') setMaxOutputTokens(s.maxOutputTokens);
        if (typeof s.pythonTimeout === 'number') setPythonTimeout(s.pythonTimeout);
        if (typeof s.maxFileReadChars === 'number') setMaxFileReadChars(s.maxFileReadChars);
        if (typeof s.orchidStrictMode === 'boolean') setOrchidStrictMode(s.orchidStrictMode);
        if (typeof s.gladiolusAutoVerify === 'boolean') setGladiolusAutoVerify(s.gladiolusAutoVerify);
      })
      .catch(() => {});
  }, [refreshTelemetry]);

  useEffect(() => {
    setSlots(apiKeySlots);
  }, [apiKeySlots]);

  useEffect(() => {
    setWorkspace(workspaceDir);
  }, [workspaceDir]);

  useEffect(() => {
    let mounted = true;
    api.settings
      .getPermissions()
      .then((perms) => {
        if (!mounted) return;
        if (perms) setPermissions((prev) => ({ ...prev, ...perms }));
        setPermissionsLoaded(true);
      })
      .catch((err) => {
        if (mounted) setToast({ message: `Could not load saved permissions: ${err.message}. Reopen Settings to try again.`, isError: true });
      });
    return () => {
      mounted = false;
    };
  }, []);

  // Keep engine limits in sync when switching between API and Ollama models/modes
  useEffect(() => {
    api.settings
      .loadAllSettings()
      .then((s) => {
        if (!s) return;
        if (typeof s.maxOutputTokens === 'number') setMaxOutputTokens(s.maxOutputTokens);
        if (typeof s.maxFileReadChars === 'number') setMaxFileReadChars(s.maxFileReadChars);
      })
      .catch(() => {});
  }, [connectionMode, activeModel]);

  // Success messages clear themselves. Errors stay until dismissed.
  useEffect(() => {
    if (!toast || toast.isError) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const updateSlot = (id: string, patch: Partial<ApiKeySlot>) => {
    setSlots((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const toggleShowKey = (id: string) => {
    setShowKeys((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleTogglePermission = async (id: string) => {
    const previous = permissions;
    const updated = { ...permissions, [id]: !permissions[id] };
    setPermissions(updated);
    setPendingPermission(id);
    try {
      await api.settings.savePermissions(updated);
      setToast(null);
    } catch (err: any) {
      setPermissions(previous);
      setToast({ message: `Could not save that permission: ${err.message}`, isError: true });
    } finally {
      setPendingPermission(null);
    }
  };

  const handleSave = async () => {
    if (isSaving || pendingPermission) return;
    setIsSaving(true);
    try {
      // Keep numeric limits inside their valid ranges, even if a field was still being edited
      const safeSteps = clamp(maxSteps, ENGINE_LIMITS.maxSteps.min, ENGINE_LIMITS.maxSteps.max);
      const safeTokens = clamp(maxOutputTokens, ENGINE_LIMITS.maxOutputTokens.min, ENGINE_LIMITS.maxOutputTokens.max);
      const safeTimeout = clamp(pythonTimeout, ENGINE_LIMITS.pythonTimeout.min, ENGINE_LIMITS.pythonTimeout.max);
      const safeChars = clamp(maxFileReadChars, ENGINE_LIMITS.maxFileReadChars.min, ENGINE_LIMITS.maxFileReadChars.max);
      setMaxSteps(safeSteps);
      setMaxOutputTokens(safeTokens);
      setPythonTimeout(safeTimeout);
      setMaxFileReadChars(safeChars);

      await onSaveApiKeySlots(slots);
      await onSaveWorkspaceDir(workspace);
      await api.settings.saveSettings({
        autoApproveSafe,
        autoSwitch,
        useV2Orchestrator,
        maxSteps: safeSteps,
        maxOutputTokens: safeTokens,
        pythonTimeout: safeTimeout,
        maxFileReadChars: safeChars,
        orchidStrictMode,
        gladiolusAutoVerify,
        connectionMode,
        ollamaHost,
        ollamaAutoOptimize,
      });
      // Never overwrite saved permissions with defaults if they failed to load.
      if (permissionsLoaded) await api.settings.savePermissions(permissions);
      setToast({ message: 'Settings saved.', isError: false });
    } catch (err: any) {
      setToast({ message: `Could not save settings: ${err.message}`, isError: true });
    } finally {
      setIsSaving(false);
    }
  };

  // Ctrl+S / Cmd+S. The ref keeps the listener on the latest state and props.
  const saveRef = useRef(handleSave);
  saveRef.current = handleSave;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const chooseTheme = (next: Theme) => {
    applyGlobalTheme(next);
    mascotBus.emit({ type: 'theme_changed', theme: next });
  };

  const keysAdded = slots.filter((s) => s.key.trim().length > 0).length;

  return (
    <div className="set">
      <div className="set-inner">
        <header className="set-header">
          <div>
            <h1 className="set-title">Settings</h1>
            <p className="set-subtitle">Configure API providers, engine limits, sandbox permissions, workspace paths, and diagnostics.</p>
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            {onOpenHelp && (
              <button type="button" className="set-btn set-btn-ghost" style={btnInner} onClick={onOpenHelp}>
                <HelpCircle size={14} />
                Help &amp; Shortcuts
              </button>
            )}
            <button
              type="button"
              className="set-btn set-btn-primary"
              onClick={handleSave}
              disabled={isSaving || !!pendingPermission}
              title="Ctrl+S / Cmd+S"
            >
              {isSaving ? 'Saving...' : 'Save changes'}
            </button>
          </div>
        </header>

        <div className="set-grid">
          {/* ═════════ Left column ═════════ */}
          <div className="set-col">
            <section className="set-card" aria-labelledby="set-keys">
              <CardHeader
                id="set-keys"
                title="AI Connection Mode"
                description={
                  connectionMode === 'api'
                    ? `API mode: each cloud provider with a key unlocks its models. ${keysAdded} of ${slots.length} keys added.`
                    : 'Ollama mode: run local models privately with hardware-calibrated optimization.'
                }
              />

              {/* Mode switcher */}
              <div
                className="set-segmented"
                role="tablist"
                aria-label="AI Connection Mode"
                style={{ marginTop: 12, display: 'grid', gridTemplateColumns: '1fr 1fr', width: '100%', boxSizing: 'border-box' }}
              >
                <button
                  type="button"
                  role="tab"
                  disabled={isModelLocked}
                  aria-selected={connectionMode === 'api'}
                  onClick={() => void onChangeConnectionMode('api')}
                >
                  Connect a Provider (API)
                </button>
                <button
                  type="button"
                  role="tab"
                  disabled={isModelLocked}
                  aria-selected={connectionMode === 'ollama'}
                  onClick={() => void onChangeConnectionMode('ollama')}
                >
                  Connect to Ollama (Local)
                </button>
              </div>
              {isModelLocked && (
                <p className="set-help" style={{ fontSize: 12, marginTop: 8 }}>
                  The connection mode is locked while a response is running.
                </p>
              )}

              {connectionMode === 'api' ? (
                <ul className="set-list">
                  {slots.map((slot, idx) => {
                    const hasKey = slot.key.trim().length > 0;
                    return (
                      <li key={slot.id} className="set-row set-provider">
                        <div className="set-provider-head">
                          <select
                            className="set-select"
                            aria-label={`Provider for key ${idx + 1}`}
                            value={slot.provider}
                            onChange={(e) => updateSlot(slot.id, { provider: e.target.value as ApiKeySlot['provider'] })}
                          >
                            {PROVIDERS.map((p) => (
                              <option key={p} value={p}>{p}</option>
                            ))}
                          </select>
                          <span className="set-status">
                            <span className={`set-dot${hasKey ? ' is-set' : ''}`} />
                            {hasKey ? 'Key added' : 'Needs a key'}
                          </span>
                        </div>
                        <div className="set-field">
                          <input
                            type={showKeys[slot.id] ? 'text' : 'password'}
                            className="set-input"
                            aria-label={`${slot.provider} API key`}
                            placeholder={`Paste your ${slot.provider} key`}
                            autoComplete="off"
                            spellCheck={false}
                            value={slot.key}
                            onChange={(e) => updateSlot(slot.id, { key: e.target.value })}
                          />
                          <button
                            type="button"
                            className="set-btn set-btn-ghost"
                            aria-pressed={!!showKeys[slot.id]}
                            onClick={() => toggleShowKey(slot.id)}
                          >
                            {showKeys[slot.id] ? 'Hide' : 'Show'}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <OllamaSetupPanel
                  activeModel={activeModel || ''}
                  ollamaHost={ollamaHost}
                  autoOptimize={ollamaAutoOptimize}
                  scanResult={ollamaScan}
                  onScanComplete={onOllamaScanComplete}
                  onSelectModel={async (m) => {
                    if (onSelectModel) await onSelectModel(m);
                  }}
                  onChangeHost={onChangeOllamaHost}
                  onToggleAutoOptimize={onToggleOllamaAutoOptimize}
                  isModelLocked={isModelLocked}
                  onAskZenoHelp={onAskZenoHelp}
                />
              )}
            </section>

            <section className="set-card" aria-labelledby="set-workspace">
              <CardHeader
                id="set-workspace"
                title="Workspace & Scratchpad Paths"
                icon={<FolderOpen size={15} />}
                description={
                  <>
                    Thistle creates project files inside this folder and auto-saves Scratchpad notes in <code>scratchfiles/</code>.
                  </>
                }
              />
              <div className="set-field" style={{ marginTop: 8 }}>
                <input
                  type="text"
                  className="set-input"
                  aria-labelledby="set-workspace"
                  spellCheck={false}
                  value={workspace}
                  onChange={(e) => setWorkspace(e.target.value)}
                />
                <button
                  type="button"
                  className="set-btn set-btn-ghost"
                  style={btnInner}
                  onClick={() => void api.files.revealInExplorer(workspace)}
                  title="Open workspace folder in File Explorer"
                >
                  <FolderOpen size={14} />
                  Open
                </button>
              </div>
              <p className="set-help" style={{ marginTop: 8, fontSize: 12, wordBreak: 'break-all' }}>
                Scratchpad folder: <code>{workspace.replace(/[\\/]+$/, '')}/scratchfiles</code>
              </p>
            </section>

            <section className="set-card" aria-labelledby="set-engine">
              <button
                type="button"
                aria-expanded={showAdvanced}
                aria-controls="set-engine-body"
                onClick={() => setShowAdvanced((v) => !v)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  width: '100%',
                  background: 'transparent',
                  border: 0,
                  padding: 0,
                  color: 'var(--text)',
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Sliders size={15} />
                  <h2 id="set-engine" style={{ margin: 0 }}>Advanced: Engine &amp; Execution Tuning</h2>
                </span>
                {showAdvanced ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              </button>
              <p className="set-help" style={{ marginTop: 4 }}>
                {showAdvanced
                  ? 'Fine-tune orchestrator routing, step caps, output token limits, and Python sandbox timeouts.'
                  : `Currently ${maxSteps} steps, ${maxOutputTokens.toLocaleString()} output tokens, ${pythonTimeout}s sandbox, V2 Orchestrator ${useV2Orchestrator ? 'on' : 'off'}. Click to expand.`}
              </p>

              {showAdvanced && (
                <div id="set-engine-body" style={{ marginTop: 14 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14 }}>
                    <NumberField
                      label="Max agent steps / turn"
                      hint="How many tool steps the agent may take in one reply."
                      value={maxSteps}
                      {...ENGINE_LIMITS.maxSteps}
                      fallback={RECOMMENDED_ENGINE_DEFAULTS.maxSteps}
                      onChange={setMaxSteps}
                    />
                    <NumberField
                      label="Max output tokens"
                      hint="Upper limit on the length of a single model reply."
                      value={maxOutputTokens}
                      {...ENGINE_LIMITS.maxOutputTokens}
                      step={256}
                      fallback={RECOMMENDED_ENGINE_DEFAULTS.maxOutputTokens}
                      onChange={setMaxOutputTokens}
                    />
                    <NumberField
                      label="Python sandbox timeout (sec)"
                      hint="Scripts running longer than this are stopped."
                      value={pythonTimeout}
                      {...ENGINE_LIMITS.pythonTimeout}
                      fallback={RECOMMENDED_ENGINE_DEFAULTS.pythonTimeout}
                      onChange={setPythonTimeout}
                    />
                    <NumberField
                      label="Max file read chars"
                      hint="Longer files are truncated when read."
                      value={maxFileReadChars}
                      {...ENGINE_LIMITS.maxFileReadChars}
                      step={1000}
                      fallback={RECOMMENDED_ENGINE_DEFAULTS.maxFileReadChars}
                      onChange={setMaxFileReadChars}
                    />
                  </div>

                  <ul className="set-list" style={{ marginTop: 14 }}>
                    <SwitchRow
                      title="V2 Multi-Step Orchestrator"
                      description="Use planner + verifier pipeline for complex coding and research tasks."
                      checked={useV2Orchestrator}
                      onToggle={() => setUseV2Orchestrator((v) => !v)}
                    />
                    <SwitchRow
                      title="Auto-approve safe read & Python checks"
                      description="Skip confirmation prompts for non-destructive workspace reads and isolated scripts."
                      checked={autoApproveSafe}
                      onToggle={() => setAutoApproveSafe((v) => !v)}
                    />
                    <SwitchRow
                      title="Auto-switch fallback model"
                      description="Automatically fall back to a faster model if rate limits or quota errors occur."
                      checked={autoSwitch}
                      onToggle={() => setAutoSwitch((v) => !v)}
                    />
                  </ul>

                  <div style={{ marginTop: 12, display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="set-btn set-btn-ghost"
                      onClick={() => {
                        setMaxSteps(RECOMMENDED_ENGINE_DEFAULTS.maxSteps);
                        setMaxOutputTokens(RECOMMENDED_ENGINE_DEFAULTS.maxOutputTokens);
                        setPythonTimeout(RECOMMENDED_ENGINE_DEFAULTS.pythonTimeout);
                        setMaxFileReadChars(RECOMMENDED_ENGINE_DEFAULTS.maxFileReadChars);
                        setUseV2Orchestrator(RECOMMENDED_ENGINE_DEFAULTS.useV2Orchestrator);
                        setAutoApproveSafe(RECOMMENDED_ENGINE_DEFAULTS.autoApproveSafe);
                        setAutoSwitch(RECOMMENDED_ENGINE_DEFAULTS.autoSwitch);
                      }}
                    >
                      Reset to recommended defaults
                    </button>
                  </div>
                </div>
              )}
            </section>

            <section data-mascot-floor="true" className="set-card" aria-labelledby="set-look">
              <div className="set-look-row">
                <div>
                  <h2 id="set-look">Appearance</h2>
                  <p className="set-help">Choose between Dark, Snow, Grey, Abyss, Forest, and Violet across the interface.</p>
                </div>
                <div className="set-segmented" role="group" aria-labelledby="set-look">
                  {THEMES.map((t) => (
                    <button key={t.id} type="button" aria-pressed={theme === t.id} onClick={() => chooseTheme(t.id)}>
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>
              <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <span className="set-label" id="set-theme-anims">Theme animations</span>
                  <div className="set-segmented" role="group" aria-labelledby="set-theme-anims">
                    <button type="button" aria-pressed={themeAnims} onClick={() => setThemeAnimationsEnabled(true)}>On</button>
                    <button type="button" aria-pressed={!themeAnims} onClick={() => setThemeAnimationsEnabled(false)}>Off</button>
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span className="set-label" id="set-theme-intensity">Intensity</span>
                  <div className="set-segmented set-perf-segmented" role="group" aria-labelledby="set-theme-intensity">
                    {THEME_INTENSITIES.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        aria-pressed={themeIntensity === item.id}
                        onClick={() => {
                          setThemeIntensity(item.id);
                          setThemeFxLevel(item.id === 'subtle' ? 'low' : item.id === 'normal' ? 'medium' : 'high');
                        }}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <span className="set-label" id="set-mascot-joins">Mascot joins in</span>
                  <div className="set-segmented" role="group" aria-labelledby="set-mascot-joins">
                    <button type="button" aria-pressed={mascotJoins} onClick={() => setMascotJoinsIn(true)}>On</button>
                    <button type="button" aria-pressed={!mascotJoins} onClick={() => setMascotJoinsIn(false)}>Off</button>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <span className="set-label" id="set-ledge-decor">Ledge decorations</span>
                  <div className="set-segmented" role="group" aria-labelledby="set-ledge-decor">
                    <button type="button" aria-pressed={ledgeDecor} onClick={() => setLedgeDecorations(true)}>On</button>
                    <button type="button" aria-pressed={!ledgeDecor} onClick={() => setLedgeDecorations(false)}>Off</button>
                  </div>
                </div>

                <span className="set-label" id="set-theme-fx">Ambient detail</span>
                <div className="set-segmented set-perf-segmented" role="group" aria-labelledby="set-theme-fx">
                  {THEME_FX_LEVELS.map((fx) => (
                    <button
                      key={fx.id}
                      type="button"
                      aria-pressed={themeFx === fx.id}
                      onClick={() => setThemeFxLevel(fx.id)}
                    >
                      {fx.label}
                    </button>
                  ))}
                </div>
                <p className="set-help" style={{ marginTop: 4 }}>
                  {THEME_FX_LEVELS.find((fx) => fx.id === themeFx)?.description}
                </p>
              </div>
              <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span className="set-label" id="set-perf">Performance mode</span>
                <div className="set-segmented set-perf-segmented" role="group" aria-labelledby="set-perf">
                  {PERFORMANCE_MODES.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      aria-pressed={perfMode === m.id}
                      onClick={() => {
                        setPerformanceMode(m.id);
                        mascotBus.emit({ type: 'lite_toggled', enabled: m.id === 'low' || m.id === 'medium' });
                        if (connectionMode === 'ollama') {
                          void api.ollama.applyOptimization(m.id).catch(() => {});
                        }
                      }}
                    >
                      {m.id === 'ultra' && <Zap size={13} aria-hidden="true" />}
                      {m.label}
                    </button>
                  ))}
                </div>
                <p className="set-help" style={{ marginTop: 8 }}>
                  {PERFORMANCE_MODES.find((m) => m.id === perfMode)?.description}
                  {connectionMode === 'ollama' && ' Also tunes local Ollama context size, warm-up, compaction, and continuations.'}
                </p>
              </div>
              <div className="set-safety-note" aria-labelledby="set-safety">
                <h3 id="set-safety">Orchid safety checks</h3>
                <p className="set-help">
                  Destructive commands such as <code>rm -rf</code> and <code>format</code>, and writes to system folders such
                  as <code>C:\Windows</code>, are blocked automatically.
                </p>
              </div>
            </section>
          </div>

          {/* ═════════ Right column ═════════ */}
          <div className="set-col">
            <section className="set-card" aria-labelledby="set-perms">
              <CardHeader
                id="set-perms"
                title="Permissions"
                icon={<Shield size={15} />}
                description="What Thistle tools are allowed to do. Changes apply immediately."
              />
              <ul className="set-list">
                {PERMISSION_DEFINITIONS.map((perm) => {
                  const on = permissions[perm.id] ?? perm.defaultAllowed;
                  return (
                    <SwitchRow
                      key={perm.id}
                      title={perm.title}
                      description={perm.description}
                      checked={permissionsLoaded && on}
                      stateLabel={!permissionsLoaded ? 'Unknown' : on ? 'Allowed' : 'Off'}
                      disabled={!permissionsLoaded || !!pendingPermission || isSaving}
                      onToggle={() => void handleTogglePermission(perm.id)}
                    />
                  );
                })}
              </ul>
            </section>

            <section className="set-card" aria-labelledby="set-orchid-gladiolus">
              <CardHeader
                id="set-orchid-gladiolus"
                title="Orchid & Gladiolus Protection"
                icon={<ShieldCheck size={15} className="text-acid-400" />}
                description="Orchid audits every tool call and file write; Gladiolus verifies code quality and runs automated tests."
                aside={
                  orchidLogs.length > 0 ? (
                    <button
                      type="button"
                      className="set-btn set-btn-ghost"
                      style={btnInner}
                      onClick={async () => {
                        try {
                          await api.delete.orchidLogs();
                          setOrchidLogs([]);
                        } catch (err: any) {
                          setToast({ message: `Could not clear audit logs: ${err?.message || 'unknown error'}`, isError: true });
                        }
                      }}
                      title="Clear Orchid audit logs"
                    >
                      <Trash2 size={12} />
                      Clear logs
                    </button>
                  ) : undefined
                }
              />
              <ul className="set-list">
                <SwitchRow
                  title="Orchid Strict Guardrails"
                  description="Enforce path sandboxing, destructive command blocking, and safety kernel checks across Chat, IDE, and Mini."
                  checked={orchidStrictMode}
                  onToggle={() => setOrchidStrictMode((v) => !v)}
                />
                <SwitchRow
                  title="Gladiolus Auto-Verification"
                  description="Automatically run syntax, stub, and test verification on AI-generated code and file edits."
                  checked={gladiolusAutoVerify}
                  onToggle={() => setGladiolusAutoVerify((v) => !v)}
                />
              </ul>
              <div style={{ marginTop: 12 }}>
                <div style={{ fontSize: 12, color: 'var(--text-3)', marginBottom: 6 }}>
                  Recent audit log ({orchidLogs.length})
                </div>
                {orchidLogs.length === 0 ? (
                  <div style={{ fontSize: 12, color: 'var(--text-3)', padding: '10px 12px', borderRadius: 10, border: '1px dashed var(--line)', background: 'var(--bg)' }}>
                    No audited tool actions yet. They appear here as Thistle uses tools.
                  </div>
                ) : (
                  <div style={{ maxHeight: 170, overflowY: 'auto', borderRadius: 10, border: '1px solid var(--line)', background: 'var(--bg)' }}>
                    {orchidLogs.map((log, i) => (
                      <div
                        key={log.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          padding: '7px 12px',
                          borderBottom: i === orchidLogs.length - 1 ? 'none' : '1px solid var(--line)',
                          fontSize: 11,
                          fontFamily: MONO,
                        }}
                      >
                        <span style={{ color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {log.tool_name}
                        </span>
                        <span style={{ color: 'var(--text-3)', whiteSpace: 'nowrap' }}>
                          {typeof log.duration_ms === 'number' ? `${log.duration_ms}ms` : ''}
                          {typeof log.exit_code === 'number' ? ` · exit ${log.exit_code}` : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            <section className="set-card" aria-labelledby="set-diag">
              <CardHeader
                id="set-diag"
                title="Runtime Diagnostics & Telemetry"
                icon={<Cpu size={15} />}
                description="Live environment metrics reported by the local Zeno runtime."
                aside={
                  <button
                    type="button"
                    className="set-btn set-btn-ghost"
                    style={btnInner}
                    disabled={loadingTelemetry}
                    onClick={() => void refreshTelemetry()}
                  >
                    <RefreshCw size={13} className={loadingTelemetry ? 'animate-spin' : undefined} />
                    {loadingTelemetry ? 'Checking...' : 'Refresh'}
                  </button>
                }
              />
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, marginTop: 10 }}>
                <StatTile label="Active model" value={activeModel || '—'} />
                <StatTile label="Operating system" value={telemetry?.os_name || 'Unknown'} />
                <StatTile
                  label="CPU / Memory"
                  value={
                    telemetry
                      ? `${telemetry.cpu_percent?.toFixed(0) ?? 0}% CPU · ${telemetry.ram_used_gb?.toFixed(1) ?? '?'} / ${telemetry.ram_total_gb?.toFixed(1) ?? '?'} GB`
                      : 'Loading...'
                  }
                />
                <StatTile
                  label="API bridge"
                  value={(window as any).pywebview?.api ? 'PyWebView Native' : 'HTTP / Vite Server'}
                />
              </div>
            </section>
          </div>
        </div>
      </div>

      {toast && (
        <div className={`set-toast${toast.isError ? ' is-error' : ''}`} role={toast.isError ? 'alert' : 'status'}>
          <span>{toast.message}</span>
          <button type="button" className="set-btn set-btn-ghost" onClick={() => setToast(null)}>Dismiss</button>
        </div>
      )}
    </div>
  );
};