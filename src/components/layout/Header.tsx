import React from 'react';
import { NavigationTab, SystemTelemetry } from '../../types';
import './header.css';

interface HeaderProps {
  activeTab: NavigationTab;
  activeModel: string;
  availableModels: string[];
  onChangeModel: (model: string) => void;
  isModelLocked?: boolean;
  telemetry: SystemTelemetry | null;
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
};

const FALLBACK_MODEL = 'gemini-3.5-flash-lite';

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  activeModel,
  availableModels,
  onChangeModel,
  isModelLocked = false,
  telemetry,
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
              {m}
            </option>
          ))}
        </select>
      </div>
    </header>
  );
};