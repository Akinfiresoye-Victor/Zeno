import { useSyncExternalStore } from 'react';

export type Theme = 'dark' | 'light' | 'grey' | 'abyss' | 'forest' | 'violet';

export const THEMES: { id: Theme; label: string }[] = [
  { id: 'dark', label: 'Dark' },
  { id: 'light', label: 'Light' },
  { id: 'grey', label: 'Grey' },
  { id: 'abyss', label: 'Abyss' },
  { id: 'forest', label: 'Forest' },
  { id: 'violet', label: 'Violet' },
];

export const isTheme = (value: unknown): value is Theme =>
  value === 'dark' || value === 'light' || value === 'grey' || value === 'abyss' ||
  value === 'forest' || value === 'violet';

const read = (): Theme => {
  const attr = document.documentElement.getAttribute('data-theme');
  return isTheme(attr) ? attr : 'dark';
};

const subscribe = (onChange: () => void) => {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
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

export const useTheme = () => useSyncExternalStore(subscribe, read);
