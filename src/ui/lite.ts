import { useSyncExternalStore } from 'react';

export type PerformanceMode = 'low' | 'medium' | 'high' | 'ultra';

const LITE_STORAGE_KEY = 'zeno-lite';
const PERF_STORAGE_KEY = 'zeno-performance-mode';

export const PERFORMANCE_MODES: { id: PerformanceMode; label: string; description: string }[] = [
  {
    id: 'low',
    label: 'Low',
    description: 'Cuts animations, reduces background polling, and disables Thistle IDE completely to save maximum RAM.',
  },
  {
    id: 'medium',
    label: 'Medium',
    description: 'Cuts animations and reduces polling while keeping Thistle IDE active.',
  },
  {
    id: 'high',
    label: 'High',
    description: 'Full animations, standard polling, and full Thistle IDE experience.',
  },
  {
    id: 'ultra',
    label: 'Ultra',
    description: 'Maximum speed. Pre-reads attachments, caches aggressively and runs tasks in parallel. Uses more memory.',
  },
];

export const getPerformanceMode = (): PerformanceMode => {
  try {
    const attr = document.documentElement.getAttribute('data-perf');
    if (attr === 'low' || attr === 'medium' || attr === 'high' || attr === 'ultra') return attr;
    const saved = localStorage.getItem(PERF_STORAGE_KEY);
    if (saved === 'low' || saved === 'medium' || saved === 'high' || saved === 'ultra') return saved;
    if (localStorage.getItem(LITE_STORAGE_KEY) === 'true') return 'medium';
  } catch {}
  return 'high';
};

export const isLiteEnabled = (): boolean => {
  const mode = getPerformanceMode();
  return mode === 'low' || mode === 'medium';
};

const readLite = (): boolean => {
  const attr = document.documentElement.getAttribute('data-lite');
  return attr === 'true';
};

const readPerf = (): PerformanceMode => getPerformanceMode();

const subscribe = (onChange: () => void) => {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-lite', 'data-perf'],
  });
  return () => observer.disconnect();
};

export const setPerformanceMode = (mode: PerformanceMode) => {
  const lite = mode === 'low' || mode === 'medium';
  document.documentElement.setAttribute('data-perf', mode);
  if (lite) {
    document.documentElement.setAttribute('data-lite', 'true');
  } else {
    document.documentElement.removeAttribute('data-lite');
  }
  try {
    localStorage.setItem(PERF_STORAGE_KEY, mode);
    localStorage.setItem(LITE_STORAGE_KEY, lite ? 'true' : 'false');
  } catch {
    /* storage unavailable */
  }
  try {
    const pyapi = (window as any).pywebview?.api;
    if (pyapi && typeof pyapi.set_lite_mode === 'function') {
      pyapi.set_lite_mode({ enabled: lite }).catch(() => {});
    }
    if (pyapi && typeof pyapi.set_performance_mode === 'function') {
      pyapi.set_performance_mode({ mode }).catch(() => {});
    }
  } catch {}
};

export const setLiteMode = (enabled: boolean) => {
  setPerformanceMode(enabled ? 'medium' : 'high');
};

export const useLiteMode = () => useSyncExternalStore(subscribe, readLite);
export const usePerformanceMode = () => useSyncExternalStore(subscribe, readPerf);
