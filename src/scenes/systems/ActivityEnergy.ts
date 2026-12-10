import { mascotBus } from '../../mascot/bus';
import type { MascotEvent } from '../../mascot/types';

/**
 * Tracks AI generation activity (0..1) via mascotBus without coupling to chat internals.
 */
export class ActivityEnergy {
  private target = 0;
  private current = 0;
  private unsub: (() => void) | null = null;

  init(): void {
    if (this.unsub) return;
    this.unsub = mascotBus.subscribe((evt: MascotEvent) => {
      switch (evt.type) {
        case 'chat_sent':
        case 'chat_streaming':
          this.target = 1;
          break;
        case 'chat_finished':
        case 'chat_error':
        case 'zenobud_completed':
          this.target = 0;
          break;
        default:
          break;
      }
    });
  }

  update(dt: number): number {
    const rate = this.target > this.current ? 3.2 : 1.4;
    this.current += (this.target - this.current) * Math.min(1, dt * rate);
    if (Math.abs(this.current - this.target) < 0.002) {
      this.current = this.target;
    }
    return this.current;
  }

  get value(): number {
    return this.current;
  }

  destroy(): void {
    this.unsub?.();
    this.unsub = null;
  }
}
