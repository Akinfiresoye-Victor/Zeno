import { mascotBus } from '../../mascot/bus';
import type { MascotEvent, SceneGroundInfo } from '../../mascot/types';

/**
 * Exposes the bottom ground line and [data-mascot-floor] surfaces to both scenes and the mascot.
 */
export class GroundSystem {
  private info: SceneGroundInfo = {
    y: 720,
    ranges: [{ x1: 8, x2: 1200 }],
    floors: [{ x1: 8, x2: 1200, y: 720 }],
  };
  private unsub: (() => void) | null = null;

  init(width: number, height: number): void {
    this.refresh(width, height);
    if (!this.unsub) {
      this.unsub = mascotBus.subscribe((evt: MascotEvent) => {
        if (evt.type === 'scene_ground_query') {
          evt.callback(this.info);
        }
      });
    }
  }

  refresh(width: number, height: number): SceneGroundInfo {
    const groundY = Math.max(40, height);
    const floors: Array<{ x1: number; x2: number; y: number }> = [
      { x1: 8, x2: Math.max(80, width - 8), y: groundY },
    ];
    if (typeof document !== 'undefined') {
      const nodes = document.querySelectorAll('[data-mascot-floor]');
      nodes.forEach((el) => {
        const rect = el.getBoundingClientRect();
        if (rect.width >= 64 && rect.height > 0 && rect.top >= 56 && rect.top <= height - 16) {
          floors.push({
            x1: Math.max(8, rect.left + 8),
            x2: Math.min(width - 8, rect.right - 8),
            y: rect.top,
          });
        }
      });
    }
    this.info = {
      y: groundY,
      ranges: [{ x1: 8, x2: Math.max(80, width - 8) }],
      floors,
    };
    return this.info;
  }

  get current(): SceneGroundInfo {
    return this.info;
  }

  destroy(): void {
    this.unsub?.();
    this.unsub = null;
  }
}
