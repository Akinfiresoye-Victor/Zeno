import React, { useState, useEffect, useRef } from 'react';
import { ApiKeySlot } from '../types';
import { api } from '../services/api';
import { setTheme as applyGlobalTheme, THEMES, useTheme, Theme } from '../ui/theme';
import { setLiteMode, useLiteMode } from '../ui/lite';
import { mascotBus } from '../mascot/bus';
import './settings.css';

interface SettingsPageProps {
  apiKeySlots: ApiKeySlot[];
  onSaveApiKeySlots: (slots: ApiKeySlot[]) => Promise<void>;
  workspaceDir: string;
  onSaveWorkspaceDir: (dir: string) => Promise<void>;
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

type Toast = { message: string; isError: boolean } | null;

export const SettingsPage: React.FC<SettingsPageProps> = ({
  apiKeySlots,
  onSaveApiKeySlots,
  workspaceDir,
  onSaveWorkspaceDir,
}) => {
  const [slots, setSlots] = useState<ApiKeySlot[]>(apiKeySlots);
  const [workspace, setWorkspace] = useState(workspaceDir);
  const [showKeys, setShowKeys] = useState<Record<string, boolean>>({});
  const [toast, setToast] = useState<Toast>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [permissionsLoaded, setPermissionsLoaded] = useState(false);
  const [pendingPermission, setPendingPermission] = useState<string | null>(null);
  const theme = useTheme();
  const liteMode = useLiteMode();
  const [permissions, setPermissions] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(PERMISSION_DEFINITIONS.map((p) => [p.id, p.defaultAllowed]))
  );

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
      await onSaveApiKeySlots(slots);
      await onSaveWorkspaceDir(workspace);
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

  return (
    <div className="set">
      <div className="set-inner">
        <header className="set-header">
          <div>
            <h1 className="set-title">Settings</h1>
            <p className="set-subtitle">Configure API providers, workspace directory, permissions, and appearance.</p>
          </div>
          <button type="button" className="set-btn set-btn-primary" onClick={handleSave} disabled={isSaving || !!pendingPermission}>
            {isSaving ? 'Saving...' : 'Save changes'}
          </button>
        </header>

        <div className="set-grid">
          <div className="set-col">
            <section className="set-card" aria-labelledby="set-keys">
              <h2 id="set-keys">Providers</h2>
              <p className="set-help">Models become available for each provider that has a key.</p>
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
                        <button type="button" className="set-btn set-btn-ghost" onClick={() => toggleShowKey(slot.id)}>
                          {showKeys[slot.id] ? 'Hide' : 'Show'}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>

            <section className="set-card" aria-labelledby="set-workspace">
              <h2 id="set-workspace">Workspace folder</h2>
              <p className="set-help">Thistle creates and edits project files inside this folder.</p>
              <div className="set-field">
                <input
                  type="text"
                  className="set-input"
                  aria-labelledby="set-workspace"
                  spellCheck={false}
                  value={workspace}
                  onChange={(e) => setWorkspace(e.target.value)}
                />
              </div>
            </section>

            <section data-mascot-floor="true" className="set-card" aria-labelledby="set-look">
              <div className="set-look-row">
                <div>
                  <h2 id="set-look">Appearance</h2>
                  <p className="set-help">Choose between Dark, Light, Grey, and Abyss across the interface.</p>
                </div>
                <div className="set-segmented" role="group" aria-labelledby="set-look">
                  {THEMES.map((t) => (
                    <button key={t.id} type="button" aria-pressed={theme === t.id} onClick={() => chooseTheme(t.id)}>
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>
              <ul className="set-list" style={{ marginTop: 16 }}>
                <li className="set-row">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={liteMode}
                    className="set-perm"
                    onClick={() => {
                      const next = !liteMode;
                      setLiteMode(next);
                      mascotBus.emit({ type: 'lite_toggled', enabled: next });
                    }}
                  >
                    <span>
                      <span className="set-perm-title">Enable ZenoThistle Lite</span>
                      <span className="set-help">
                        Cuts animations and transitions, reduces background polling, and frees memory so ZenoThistle runs lighter with less RAM.
                      </span>
                    </span>
                    <span className="set-perm-state">
                      {liteMode ? 'On' : 'Off'}
                      <span className={`set-switch${liteMode ? ' is-on' : ''}`} aria-hidden="true">
                        <span />
                      </span>
                    </span>
                  </button>
                </li>
              </ul>
              <div className="set-safety-note" aria-labelledby="set-safety">
                <h3 id="set-safety">Orchid safety checks</h3>
                <p className="set-help">
                  Destructive commands such as <code>rm -rf</code> and <code>format</code>, and writes to system folders such
                  as <code>C:\Windows</code>, are blocked automatically.
                </p>
              </div>
            </section>
          </div>

          <div className="set-col">
            <section className="set-card" aria-labelledby="set-perms">
              <h2 id="set-perms">Permissions</h2>
              <p className="set-help">What Thistle tools are allowed to do. Changes apply immediately.</p>
              <ul className="set-list">
                {PERMISSION_DEFINITIONS.map((perm) => {
                  const on = permissions[perm.id] ?? perm.defaultAllowed;
                  return (
                    <li key={perm.id} className="set-row">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={on}
                        className="set-perm"
                        disabled={!permissionsLoaded || !!pendingPermission || isSaving}
                        onClick={() => handleTogglePermission(perm.id)}
                      >
                        <span>
                          <span className="set-perm-title">{perm.title}</span>
                          <span className="set-help">{perm.description}</span>
                        </span>
                        <span className="set-perm-state">
                          {!permissionsLoaded ? 'Unknown' : on ? 'Allowed' : 'Off'}
                          <span className={`set-switch${permissionsLoaded && on ? ' is-on' : ''}`} aria-hidden="true">
                            <span />
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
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