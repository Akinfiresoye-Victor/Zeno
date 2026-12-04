import { useSyncExternalStore } from 'react';

const LITE_STORAGE_KEY = 'zeno-lite';

export const isLiteEnabled = (): boolean => {
  try {
    if (document.documentElement.getAttribute('data-lite') === 'true') return true;
    return localStorage.getItem(LITE_STORAGE_KEY) === 'true';
  } catch {
    return document.documentElement.getAttribute('data-lite') === 'true';
  }
};

const read = (): boolean => document.documentElement.getAttribute('data-lite') === 'true';

const subscribe = (onChange: () => void) => {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-lite'] });
  return () => observer.disconnect();
};

export const setLiteMode = (enabled: boolean) => {
  if (enabled) {
    document.documentElement.setAttribute('data-lite', 'true');
  } else {
    document.documentElement.removeAttribute('data-lite');
  }
  try {
    localStorage.setItem(LITE_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    /* storage unavailable: lite mode still applies for this session */
  }
  try {
    const pyapi = (window as any).pywebview?.api;
    if (pyapi && typeof pyapi.set_lite_mode === 'function') {
      pyapi.set_lite_mode({ enabled }).catch(() => {});
    }
  } catch {}
};

export const useLiteMode = () => useSyncExternalStore(subscribe, read);
