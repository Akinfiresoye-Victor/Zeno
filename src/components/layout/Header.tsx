import React from 'react';
import { Columns2, Cpu, ShieldCheck } from 'lucide-react';
import { ConnectionMode, NavigationTab, SystemTelemetry } from '../../types';
import './header.css';

interface HeaderProps {
  activeTab: NavigationTab;
  activeModel: string;
  availableModels: string[];
  onChangeModel: (model: string) => void;
  isModelLocked?: boolean;
  connectionMode?: ConnectionMode;
  onToggleConnectionMode?: () => void;
  telemetry: SystemTelemetry | null;
  isSplitOpen?: boolean;
  onToggleSplit?: () => void;
  onOpenSafety?: () => void;
}

const TITLES: Record<NavigationTab, string> = {
  assistant: 'Chat',
  projects: 'Projects',
  study: 'Study desk',
  ide: 'Thistle IDE',
  files: 'Workspace files',
  tools: 'Tools',
  memory: 'Memory',
  mascot: 'Mascot',
  mini: 'Thistle Mini',
  settings: 'Settings',
  help: 'Help & Shortcuts',
};

const FALLBACK_MODEL = 'gemini-3.5-flash-lite';

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  activeModel,
  availableModels,
  onChangeModel,
  isModelLocked = false,
  connectionMode = 'api',
  onToggleConnectionMode,
  telemetry,
  isSplitOpen = false,
  onToggleSplit,
  onOpenSafety,
}) => {
  // Settings carries its own title and save button.
  if (activeTab === 'settings') return null;

  const models = availableModels.length > 0 ? availableModels : [FALLBACK_MODEL];
  const battery = telemetry?.battery;
  const showBattery =
    !!battery && !battery.toLowerCase().includes('no') && !battery.toLowerCase().includes('unavail');

  return (
    <header className="hdr" data-mascot-floor="true" data-mascot-ceiling="true">
      <h1 className="hdr-title">{TITLES[activeTab] ?? 'ZenoThistle'}</h1>

      <div className="hdr-controls">
        {telemetry && (
          <dl className="hdr-stats">
            <div>
              <dt>CPU</dt>
              <dd>{telemetry.cpu_percent}%</dd>
            </div>
            {typeof telemetry.ram_percent === 'number' && telemetry.ram_percent > 0 && (
              <div>
                <dt>Memory used</dt>
                <dd>{telemetry.ram_percent}%</dd>
              </div>
            )}
            {showBattery && (
              <div>
                <dt>Battery</dt>
                <dd>{battery!.split(' ')[0]}</dd>
              </div>
            )}
          </dl>
        )}

        {onOpenSafety && (
          <button
            type="button"
            className="hdr-split-btn"
            onClick={onOpenSafety}
            title="Orchid Safety Kernel & Gladiolus Verification are active — click to configure or view audit logs"
          >
            <ShieldCheck size={14} className="text-acid-400" />
            <span className="hidden md:inline">Orchid · Gladiolus</span>
          </button>
        )}

        {onToggleSplit && (
          <button
            type="button"
            className="hdr-split-btn"
            aria-pressed={isSplitOpen}
            onClick={onToggleSplit}
            title={isSplitOpen ? 'Close Split View (Ctrl+\\)' : 'Open Split View (Ctrl+\\)'}
          >
            <Columns2 size={14} />
            <span className="hidden sm:inline">Split</span>
          </button>
        )}

        {onToggleConnectionMode && (
          <button
            type="button"
            className="hdr-split-btn"
            disabled={isModelLocked}
            onClick={onToggleConnectionMode}
            title={
              connectionMode === 'ollama'
                ? 'Ollama Local Mode active — click to switch to API Provider Mode'
                : 'API Provider Mode active — click to switch to Ollama Local Mode'
            }
          >
            <Cpu size={13} />
            <span>{connectionMode === 'ollama' ? 'Ollama → API' : 'API → Ollama'}</span>
          </button>
        )}

        <select
          className="hdr-model"
          aria-label="Model"
          value={activeModel}
          disabled={isModelLocked}
          title={isModelLocked ? 'Cannot switch models while generating' : 'Select active model'}
          onChange={(e) => onChangeModel(e.target.value)}
        >
          {models.map((m) => (
            <option key={m} value={m}>
              {m.startsWith('ollama:') ? m.slice(7) : m}
            </option>
          ))}
        </select>
      </div>
    </header>
  );
};