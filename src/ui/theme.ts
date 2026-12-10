import { useSyncExternalStore } from 'react';

export type Theme = 'dark' | 'light' | 'grey' | 'abyss' | 'forest' | 'violet';
export type ThemeFxLevel = 'low' | 'medium' | 'high';
export type ThemeIntensity = 'subtle' | 'normal' | 'lively';

export const THEMES: { id: Theme; label: string; subtitle: string; badge: string }[] = [
  { id: 'dark', label: 'Dark', subtitle: 'Nightfall moon, mist & bats', badge: '🦇' },
  { id: 'light', label: 'Snow', subtitle: 'Crisp winter snow & festive glow', badge: '🎄' },
  { id: 'grey', label: 'Grey', subtitle: 'Calm balanced slate & soft rain', badge: '🌧️' },
  { id: 'abyss', label: 'Abyss', subtitle: 'Deep ocean bioluminescence', badge: '🪼' },
  { id: 'forest', label: 'Forest', subtitle: 'Woodland canopy & gentle breeze', badge: '🍃' },
  { id: 'violet', label: 'Violet', subtitle: 'Twilight stardust & constellations', badge: '✨' },
];

export const THEME_INTENSITIES: { id: ThemeIntensity; label: string; multiplier: number }[] = [
  { id: 'subtle', label: 'Subtle', multiplier: 0.55 },
  { id: 'normal', label: 'Normal', multiplier: 1.0 },
  { id: 'lively', label: 'Lively', multiplier: 1.35 },
];

const THEME_ANIMS_KEY = 'zeno-theme-anims';
const THEME_INTENSITY_KEY = 'zeno-theme-intensity';
const MASCOT_JOINS_KEY = 'zeno-theme-mascot-join';
const LEDGE_DECOR_KEY = 'zeno-theme-ledges';

export const THEME_FX_LEVELS: { id: ThemeFxLevel; label: string; description: string }[] = [
  { id: 'low', label: 'Low', description: 'No ambient theme animations. Clean, still workspace.' },
  { id: 'medium', label: 'Medium', description: 'Gentle, light ambient effects (soft snow, light breeze).' },
  { id: 'high', label: 'High', description: 'Full ambient theme animations and lively mascot reactions.' },
];

const THEME_FX_STORAGE_KEY = 'zeno-theme-fx';

export const isTheme = (value: unknown): value is Theme =>
  value === 'dark' || value === 'light' || value === 'grey' || value === 'abyss' ||
  value === 'forest' || value === 'violet';

export const isThemeFxLevel = (value: unknown): value is ThemeFxLevel =>
  value === 'low' || value === 'medium' || value === 'high';

const read = (): Theme => {
  const attr = document.documentElement.getAttribute('data-theme');
  return isTheme(attr) ? attr : 'dark';
};

const readFx = (): ThemeFxLevel => {
  const attr = document.documentElement.getAttribute('data-theme-fx');
  if (isThemeFxLevel(attr)) return attr;
  try {
    const saved = localStorage.getItem(THEME_FX_STORAGE_KEY);
    if (isThemeFxLevel(saved)) return saved;
  } catch {}
  return 'medium';
};

const subscribe = (onChange: () => void) => {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
};

const subscribeFx = (onChange: () => void) => {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme-fx'] });
  return () => observer.disconnect();
};

export const previewTheme = (next: Theme) => {
  document.documentElement.setAttribute('data-theme', next);
};

export const setTheme = (next: Theme) => {
  document.documentElement.setAttribute('data-theme', next);
  try {
    localStorage.setItem('zeno-theme', next);
  } catch {
    /* storage unavailable: the theme still applies for this session */
  }
  try {
    const pyapi = (window as any).pywebview?.api;
    if (pyapi && typeof pyapi.set_window_theme === 'function') {
      pyapi.set_window_theme({ theme: next }).catch(() => {});
    }
  } catch {}
};

export const setThemeFxLevel = (level: ThemeFxLevel) => {
  document.documentElement.setAttribute('data-theme-fx', level);
  try {
    localStorage.setItem(THEME_FX_STORAGE_KEY, level);
  } catch {}
};

export const useTheme = () => useSyncExternalStore(subscribe, read);
export const useThemeFxLevel = () => useSyncExternalStore(subscribeFx, readFx);

function makeBoolSetting(attrName: string, storageKey: string, defaultVal: boolean) {
  const readVal = (): boolean => {
    const attr = document.documentElement.getAttribute(attrName);
    if (attr === 'true') return true;
    if (attr === 'false') return false;
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved === 'true') return true;
      if (saved === 'false') return false;
    } catch {}
    return defaultVal;
  };
  const sub = (onChange: () => void) => {
    const observer = new MutationObserver(onChange);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: [attrName] });
    return () => observer.disconnect();
  };
  const setVal = (enabled: boolean) => {
    document.documentElement.setAttribute(attrName, enabled ? 'true' : 'false');
    try {
      localStorage.setItem(storageKey, enabled ? 'true' : 'false');
    } catch {}
  };
  return { readVal, sub, setVal };
}

const animsSetting = makeBoolSetting('data-theme-anims', THEME_ANIMS_KEY, true);
const mascotJoinsSetting = makeBoolSetting('data-theme-mascot-join', MASCOT_JOINS_KEY, true);
const ledgeDecorSetting = makeBoolSetting('data-theme-ledges', LEDGE_DECOR_KEY, true);

export const getThemeAnimationsEnabled = animsSetting.readVal;
export const setThemeAnimationsEnabled = animsSetting.setVal;
export const useThemeAnimationsEnabled = () => useSyncExternalStore(animsSetting.sub, animsSetting.readVal);

export const getMascotJoinsIn = mascotJoinsSetting.readVal;
export const setMascotJoinsIn = mascotJoinsSetting.setVal;
export const useMascotJoinsIn = () => useSyncExternalStore(mascotJoinsSetting.sub, mascotJoinsSetting.readVal);

export const getLedgeDecorations = ledgeDecorSetting.readVal;
export const setLedgeDecorations = ledgeDecorSetting.setVal;
export const useLedgeDecorations = () => useSyncExternalStore(ledgeDecorSetting.sub, ledgeDecorSetting.readVal);

export const isThemeIntensity = (value: unknown): value is ThemeIntensity =>
  value === 'subtle' || value === 'normal' || value === 'lively';

export const getThemeIntensity = (): ThemeIntensity => {
  const attr = document.documentElement.getAttribute('data-theme-intensity');
  if (isThemeIntensity(attr)) return attr;
  try {
    const saved = localStorage.getItem(THEME_INTENSITY_KEY);
    if (isThemeIntensity(saved)) return saved;
  } catch {}
  return 'normal';
};

export const setThemeIntensity = (intensity: ThemeIntensity) => {
  document.documentElement.setAttribute('data-theme-intensity', intensity);
  try {
    localStorage.setItem(THEME_INTENSITY_KEY, intensity);
  } catch {}
};

const subscribeIntensity = (onChange: () => void) => {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme-intensity'] });
  return () => observer.disconnect();
};

export const useThemeIntensity = () => useSyncExternalStore(subscribeIntensity, getThemeIntensity);
