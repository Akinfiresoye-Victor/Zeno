import {
  MiniBusEvent,
  MiniContextSnapshot,
  MiniErrand,
  MiniMascotSettings,
  MiniRoutine,
  MiniSettings,
  MiniStats,
} from './types';

export interface MiniPyWebViewApi {
  submit_errand: (
    text: string,
    source?: string,
    context?: Partial<MiniContextSnapshot> | null,
    keep_open?: boolean,
  ) => Promise<{ ok: boolean; errand?: MiniErrand; error?: string }>;
  list_errands: (limit?: number) => Promise<MiniErrand[]>;
  cancel_errand: (errand_id: string) => Promise<{ ok: boolean }>;
  retry_errand: (errand_id: string) => Promise<{ ok: boolean; errand?: MiniErrand }>;
  approve: (approval_id: string, always_allow_folder?: boolean) => Promise<{ ok: boolean }>;
  deny: (approval_id: string) => Promise<{ ok: boolean }>;
  get_context: (refresh?: boolean) => Promise<MiniContextSnapshot>;
  get_settings: () => Promise<MiniSettings>;
  set_settings: (patch: Record<string, unknown>) => Promise<{ ok: boolean; settings?: MiniSettings; error?: string }>;
  hide: () => Promise<{ ok: boolean }>;
  toggle_bar: () => Promise<{ ok: boolean }>;
  resize_bar: (expanded: boolean) => Promise<{ ok: boolean }>;
  open_in_main_app: (errand_id?: string | null) => Promise<{ ok: boolean; handoff_path?: string }>;
  open_file: (file_path: string) => Promise<{ ok: boolean; error?: string }>;
  capture_hotkey: (action: string, combo: string) => Promise<{
    ok: boolean;
    combo?: string;
    error?: string;
    conflict?: { combo: string; reason: string; suggestions: string[] };
  }>;
  list_routines: () => Promise<MiniRoutine[]>;
  save_routine: (routine: Partial<MiniRoutine>) => Promise<{ ok: boolean; routine?: MiniRoutine }>;
  delete_routine: (routine_id: string) => Promise<{ ok: boolean }>;
  test_routine: (routine_id: string) => Promise<{ ok: boolean; errand?: MiniErrand; error?: string }>;
  get_stats: () => Promise<MiniStats>;
  get_mascot_config: () => Promise<MiniMascotSettings>;
  set_mascot_config: (patch: Partial<MiniMascotSettings>) => Promise<{ ok: boolean; mascot?: MiniMascotSettings }>;
  toggle_pause: () => Promise<{ ok: boolean; paused: boolean }>;
  open_logs_folder: () => Promise<{ ok: boolean; path?: string }>;
  hide_buddy: () => Promise<{ ok: boolean }>;
}

type MiniWindow = Omit<Window, 'pywebview'> & {
  pywebview?: { api?: MiniPyWebViewApi };
  __miniEmit?: (event: MiniBusEvent) => void;
};

type MiniListener = (event: MiniBusEvent) => void;
const listeners = new Set<MiniListener>();

export function installMiniEventReceiver(): void {
  const win = window as unknown as MiniWindow;
  win.__miniEmit = (event: MiniBusEvent) => {
    for (const fn of listeners) {
      try {
        fn(event);
      } catch (err) {
        console.error('[MiniBridge] listener error:', err);
      }
    }
  };
}

export function subscribeMiniEvents(fn: MiniListener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function getMiniApi(): MiniPyWebViewApi | null {
  const win = window as unknown as MiniWindow;
  return win.pywebview?.api ?? null;
}

export function waitForMiniApi(timeoutMs = 5000): Promise<MiniPyWebViewApi | null> {
  const immediate = getMiniApi();
  if (immediate) return Promise.resolve(immediate);
  return new Promise((resolve) => {
    let settled = false;
    const done = (api: MiniPyWebViewApi | null) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('pywebviewready', onReady);
      resolve(api);
    };
    const onReady = () => {
      const api = getMiniApi();
      if (api) done(api);
    };
    window.addEventListener('pywebviewready', onReady);

    const start = Date.now();
    const check = () => {
      if (settled) return;
      const api = getMiniApi();
      if (api) {
        done(api);
        return;
      }
      if (Date.now() - start >= timeoutMs) {
        done(null);
        return;
      }
      window.setTimeout(check, 40);
    };
    check();
  });
}
