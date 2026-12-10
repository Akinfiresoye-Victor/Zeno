import React, { useEffect, useRef, useState } from 'react';
import { mascotBus } from '../../mascot/bus';
import { NavigationTab } from '../../types';
import { usePerformanceMode } from '../../ui/lite';
import { previewTheme, setTheme, Theme, THEMES, useTheme } from '../../ui/theme';

const css = `
.rail { position: relative; display: flex; flex-direction: column; flex-shrink: 0; width: 64px; box-sizing: border-box; padding-bottom: 8px; border-right: 1px solid var(--line); user-select: none; }
.rail-mark { display: flex; align-items: center; justify-content: center; height: 56px; flex-shrink: 0; }
.rail-nav { display: flex; flex: 1; flex-direction: column; gap: 4px; padding-top: 8px; overflow-y: auto; }
.rail-item { position: relative; display: flex; flex-shrink: 0; flex-direction: column; align-items: center; gap: 4px; width: 100%; padding: 8px 0; border: 0; background: transparent; color: var(--text-2); font: 500 12px/16px 'Hanken Grotesk Variable', 'Hanken Grotesk', 'Segoe UI', sans-serif; cursor: pointer; }
.rail-item:hover { background: var(--surface-1); color: var(--text); }
.rail-item[aria-current='page'] { color: var(--text); }
.rail-item[aria-current='page']::before { content: ''; position: absolute; left: 0; top: 8px; bottom: 8px; width: 2px; background: var(--text); }
.rail-item:focus-visible { outline: 2px solid var(--text); outline-offset: -2px; }
.rail-theme-wrap { position: relative; width: 100%; }
.rail-theme-arrow { position: absolute; right: 4px; top: 50%; transform: translateY(-50%) translateX(-2px); opacity: 0; transition: opacity 150ms ease, transform 150ms ease; pointer-events: none; color: var(--text-2); }
.rail-theme-wrap:hover .rail-theme-arrow,
.rail-theme-wrap[data-open='true'] .rail-theme-arrow { opacity: 1; transform: translateY(-50%) translateX(0); }
.rail-theme-menu { position: fixed; left: 72px; bottom: 10px; z-index: 90; width: 210px; padding: 6px; border-radius: 12px; border: 1px solid var(--line-strong); background: var(--bg); box-shadow: 0 14px 36px rgba(0,0,0,0.35); display: flex; flex-direction: column; gap: 2px; }
.rail-theme-opt { display: flex; align-items: center; gap: 10px; width: 100%; padding: 7px 9px; border: 0; border-radius: 8px; background: transparent; color: var(--text-2); text-align: left; cursor: pointer; font: 500 12px/16px inherit; transition: background 120ms ease, color 120ms ease; }
.rail-theme-opt:hover { background: var(--surface-2); color: var(--text); }
.rail-theme-opt[aria-selected='true'] { background: var(--surface-2); color: var(--text); font-weight: 600; }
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

const ThemeGlyph: React.FC<{ theme: Theme; size?: number }> = ({ theme, size = 20 }) => {
  if (theme === 'light') {
    // Cute Snow & Christmas design: snowflake + mini festive star/pine accent
    return (
      <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M10 2.5v15M3.5 6.25l13 7.5M16.5 6.25l-13 7.5" />
        <path d="M8.5 4.2L10 2.5l1.5 1.7M8.5 15.8L10 17.5l1.5-1.7M4.5 8.5L3.5 6.25l2.3-.4M15.5 11.5l1 2.25-2.3.4" />
        <circle cx="10" cy="10" r="1.4" fill="currentColor" />
      </svg>
    );
  }
  return <Icon d={THEME_ICONS[theme]} />;
};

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
  { id: 'help', label: 'Help', d: 'M10 14v-.5M10 11c0-1.6 2-2 2-3.5a2 2 0 1 0-4 0M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14z' },
];

const THEME_ICONS: Record<Theme, string> = {
  light: 'M10 2v16M3 6l14 8M17 6L3 14',
  dark: 'M9 3H5L3 5v10l2 2h10l2-2v-4h-6L9 9z',
  grey: 'M3 5h14v10H3zM3 9h14M8 9v6',
  abyss: 'M3 12c2-2 4-2 6 0s4 2 6 0 2-1 2-1M3 8c2-2 4-2 6 0s4 2 6 0',
  forest: 'M10 2l5 6h-3l4 5h-4v5H8v-5H4l4-5H5z',
  violet: 'M10 2l2.2 5.2L18 10l-5.8 2.8L10 18l-2.2-5.2L2 10l5.8-2.8zM16 13l1.2 2.8L20 17l-2.8 1.2L16 21l-1.2-2.8L12 17l2.8-1.2z',
};

const THEME_SWATCH: Record<Theme, string> = {
  dark: '#141414',
  light: '#eef6ff',
  grey: '#2b2d31',
  abyss: '#061830',
  forest: '#0a2217',
  violet: '#1b112c',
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
  const [menuOpen, setMenuOpen] = useState(false);
  const committedThemeRef = useRef<Theme>(theme);
  const wrapRef = useRef<HTMLDivElement>(null);

  // Keep committed theme synced whenever menu is closed
  useEffect(() => {
    if (!menuOpen) committedThemeRef.current = theme;
  }, [theme, menuOpen]);

  // Close menu on outside click or Escape, restoring committed theme if only previewed
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        previewTheme(committedThemeRef.current);
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        previewTheme(committedThemeRef.current);
        setMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const currentThemeMeta = THEMES.find((t) => t.id === theme) || THEMES[0];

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
      <div className="rail-theme-wrap" data-open={menuOpen} ref={wrapRef}>
        <button
          type="button"
          className="rail-item"
          aria-haspopup="listbox"
          aria-expanded={menuOpen}
          aria-label={`Current theme: ${currentThemeMeta.label}. Click to choose theme`}
          title={`Theme: ${currentThemeMeta.label} (click to preview & switch)`}
          onClick={() => {
            if (menuOpen) {
              previewTheme(committedThemeRef.current);
              setMenuOpen(false);
            } else {
              committedThemeRef.current = theme;
              setMenuOpen(true);
            }
          }}
        >
          <ThemeGlyph theme={currentThemeMeta.id} />
          <span>{currentThemeMeta.id === 'light' ? '❄ Snow' : currentThemeMeta.label}</span>
          <svg
            className="rail-theme-arrow"
            width="10"
            height="10"
            viewBox="0 0 10 10"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M3.5 2L6.5 5L3.5 8" />
          </svg>
        </button>

        {menuOpen && (
          <div
            className="rail-theme-menu"
            role="listbox"
            aria-label="Choose theme"
            onMouseLeave={() => previewTheme(committedThemeRef.current)}
          >
            <div style={{ padding: '4px 8px 6px', fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-3)' }}>
              Hover to preview · Click to apply
            </div>
            {THEMES.map((t) => {
              const selected = committedThemeRef.current === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className="rail-theme-opt"
                  onMouseEnter={() => previewTheme(t.id)}
                  onFocus={() => previewTheme(t.id)}
                  onClick={() => {
                    committedThemeRef.current = t.id;
                    setTheme(t.id);
                    mascotBus.emit({ type: 'theme_changed', theme: t.id });
                    setMenuOpen(false);
                  }}
                >
                  <span
                    aria-hidden="true"
                    style={{
                      width: 14,
                      height: 14,
                      borderRadius: 4,
                      background: THEME_SWATCH[t.id],
                      border: '1px solid var(--line-strong)',
                      flexShrink: 0,
                    }}
                  />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                      <span>{t.id === 'light' ? '❄ Snow' : t.label}</span>
                      <span style={{ fontSize: 10 }}>{t.badge}</span>
                    </div>
                    <div style={{ fontSize: 10, color: 'var(--text-3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {t.subtitle}
                    </div>
                  </span>
                  {selected && <span style={{ fontSize: 11, color: 'var(--text)' }}>✓</span>}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
};
