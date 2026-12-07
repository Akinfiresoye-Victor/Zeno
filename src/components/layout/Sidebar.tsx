import React from 'react';
import { mascotBus } from '../../mascot/bus';
import { NavigationTab } from '../../types';
import { usePerformanceMode } from '../../ui/lite';
import { setTheme, Theme, THEMES, useTheme } from '../../ui/theme';

const css = `
.rail { display: flex; flex-direction: column; flex-shrink: 0; width: 64px; box-sizing: border-box; padding-bottom: 8px; border-right: 1px solid var(--line); user-select: none; }
.rail-mark { display: flex; align-items: center; justify-content: center; height: 56px; flex-shrink: 0; }
.rail-nav { display: flex; flex: 1; flex-direction: column; gap: 4px; padding-top: 8px; overflow-y: auto; }
.rail-item { position: relative; display: flex; flex-shrink: 0; flex-direction: column; align-items: center; gap: 4px; width: 100%; padding: 8px 0; border: 0; background: transparent; color: var(--text-2); font: 500 12px/16px 'Hanken Grotesk Variable', 'Hanken Grotesk', 'Segoe UI', sans-serif; cursor: pointer; }
.rail-item:hover { background: var(--surface-1); color: var(--text); }
.rail-item[aria-current='page'] { color: var(--text); }
.rail-item[aria-current='page']::before { content: ''; position: absolute; left: 0; top: 8px; bottom: 8px; width: 2px; background: var(--text); }
.rail-item:focus-visible { outline: 2px solid var(--text); outline-offset: -2px; }
`;

interface SidebarProps {
  activeTab: NavigationTab;
  onSelectTab: (tab: NavigationTab) => void;
}

const Icon: React.FC<{ d: string }> = ({ d }) => (
  <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true">
    <path d={d} />
  </svg>
);

const NAV: { id: NavigationTab; label: string; d: string }[] = [
  { id: 'assistant', label: 'Chat', d: 'M3 4h14v10H9l-4 3v-3H3z' },
  // Projects: three stacked layers, so it no longer looks like the Files folder
  { id: 'projects', label: 'Projects', d: 'M10 3l7 4-7 4-7-4zM3 10l7 4 7-4M3 13l7 4 7-4' },
  { id: 'study', label: 'Study', d: 'M3 4.5c2.4-.8 4.8-.5 7 1v11c-2.2-1.5-4.6-1.8-7-1zM17 4.5c-2.4-.8-4.8-.5-7 1v11c2.2-1.5 4.6-1.8 7-1z' },
  { id: 'ide', label: 'IDE', d: 'M7 6L3 10l4 4M13 6l4 4-4 4M11 4l-2 12' },
  { id: 'files', label: 'Files', d: 'M3 4h5l2 2h7v10H3z' },
  { id: 'tools', label: 'Tools', d: 'M14.5 3.5a3.5 3.5 0 0 0-4.4 4.4L4.2 13.8a1.5 1.5 0 0 0 2.1 2.1l5.9-5.9a3.5 3.5 0 0 0 4.4-4.4l-2 2-2.1-2.1 2-2z' },
  { id: 'memory', label: 'Memory', d: 'M5 3h10v14l-5-4-5 4z' },
  { id: 'mascot', label: 'Mascot', d: 'M10 3l2 3h3l-1 3v4l-2 1v3H8v-3l-2-1V9L5 6h3z' },
  { id: 'mini', label: 'Mini', d: 'M11 2L5 11h5l-1 7 6-9h-5z' },
  { id: 'settings', label: 'Settings', d: 'M3 6h8M15 6h2M11 4h4v4h-4zM3 14h2M9 14h8M5 12h4v4H5z' },
];

const THEME_ICONS: Record<Theme, string> = {
  light: 'M7 7h6v6H7zM10 2v2M10 16v2M2 10h2M16 10h2M4.5 4.5l1 1M14.5 14.5l1 1M15.5 4.5l-1 1M5.5 14.5l-1 1',
  dark: 'M9 3H5L3 5v10l2 2h10l2-2v-4h-6L9 9z',
  grey: 'M3 5h14v10H3zM3 9h14M8 9v6',
  abyss: 'M3 12c2-2 4-2 6 0s4 2 6 0 2-1 2-1M3 8c2-2 4-2 6 0s4 2 6 0',
  forest: 'M10 2l5 6h-3l4 5h-4v5H8v-5H4l4-5H5z',
  violet: 'M10 2l2.2 5.2L18 10l-5.8 2.8L10 18l-2.2-5.2L2 10l5.8-2.8zM16 13l1.2 2.8L20 17l-2.8 1.2L16 21l-1.2-2.8L12 17l2.8-1.2z',
};

const Mark: React.FC = () => (
  <img
    src="./zeno_icon.png"
    alt="ZenoThistle"
    width={36}
    height={36}
    className="h-9 w-9 rounded-lg object-contain"
  />
);

export const Sidebar: React.FC<SidebarProps> = ({ activeTab, onSelectTab }) => {
  const theme = useTheme();
  const perfMode = usePerformanceMode();
  const isIdeDisabled = perfMode === 'low';
  const currentIdx = THEMES.findIndex((t) => t.id === theme);
  const nextTheme = THEMES[(currentIdx + 1) % THEMES.length];

  return (
    <aside className="rail">
      <style>{css}</style>
      <div className="rail-mark">
        <Mark />
      </div>
      <nav className="rail-nav" aria-label="Main">
        {NAV.map((item) => {
          const disabled = item.id === 'ide' && isIdeDisabled;
          return (
            <button
              key={item.id}
              type="button"
              disabled={disabled}
              title={disabled ? 'Thistle IDE is disabled in Low performance mode (Settings)' : item.label}
              className={`rail-item ${disabled ? 'opacity-35 cursor-not-allowed' : ''}`}
              aria-current={activeTab === item.id ? 'page' : undefined}
              onClick={() => {
                if (!disabled) onSelectTab(item.id);
              }}
            >
              <Icon d={item.d} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
      <button
        type="button"
        className="rail-item"
        aria-label={`Switch theme to ${nextTheme.label}`}
        title={`Theme: ${THEMES[currentIdx >= 0 ? currentIdx : 0].label} (click for ${nextTheme.label})`}
        onClick={() => {
          setTheme(nextTheme.id);
          mascotBus.emit({ type: 'theme_changed', theme: nextTheme.id });
        }}
      >
        <Icon d={THEME_ICONS[nextTheme.id]} />
        <span>{nextTheme.label}</span>
      </button>
    </aside>
  );
};