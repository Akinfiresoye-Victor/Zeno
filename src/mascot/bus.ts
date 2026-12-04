import { MascotEvent, MascotState } from './types';

type MascotListener = (event: MascotEvent) => void;

const listeners = new Set<MascotListener>();

export const mascotBus = {
  emit(event: MascotEvent): void {
    for (const fn of listeners) {
      try {
        fn(event);
      } catch (err) {
        console.error('[MascotBus] listener error:', err);
      }
    }
  },

  subscribe(fn: MascotListener): () => void {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
};

export interface WindowMascotBridge {
  setState: (name: MascotState) => void;
  say: (text: string) => void;
  emit: (event: MascotEvent | string) => void;
}

declare global {
  interface Window {
    mascot?: WindowMascotBridge;
  }
}

export function installWindowMascotBridge(): void {
  if (typeof window === 'undefined') return;
  window.mascot = {
    setState: (name: MascotState) => {
      mascotBus.emit({ type: 'custom_state', state: name });
    },
    say: (text: string) => {
      if (typeof text === 'string' && text.trim()) {
        mascotBus.emit({ type: 'custom_say', text: text.trim() });
      }
    },
    emit: (event: MascotEvent | string) => {
      if (typeof event === 'string') {
        mascotBus.emit({ type: event } as MascotEvent);
      } else if (event && typeof event === 'object' && 'type' in event) {
        mascotBus.emit(event);
      }
    },
  };
}
