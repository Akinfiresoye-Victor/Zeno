import type { LedgeRect } from '../types';

const MAX_LEDGES = 12;
const THROTTLE_MS = 180;

/**
 * Finds up to ~12 wide visible UI surfaces ([data-scene-ledge], .set-card, headers)
 * for front-layer ledge decorations (snow caps, moss, cobwebs, stardust, drips).
 */
export class LedgeSystem {
  private ledges: LedgeRect[] = [];
  private resizeObs: ResizeObserver | null = null;
  private mutationObs: MutationObserver | null = null;
  private timer: number | null = null;
  private width = 1280;
  private height = 720;
  private dirty = true;

  private readonly scheduleScan = () => {
    this.dirty = true;
    if (this.timer !== null) return;
    this.timer = window.setTimeout(() => {
      this.timer = null;
      if (this.dirty) {
        this.scan();
      }
    }, THROTTLE_MS);
  };

  init(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.scan();

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObs = new ResizeObserver(this.scheduleScan);
      if (document.body) this.resizeObs.observe(document.body);
    }
    if (typeof MutationObserver !== 'undefined') {
      this.mutationObs = new MutationObserver(this.scheduleScan);
      if (document.body) {
        this.mutationObs.observe(document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['class', 'style', 'hidden', 'data-scene-ledge'],
        });
      }
    }
    window.addEventListener('scroll', this.scheduleScan, { passive: true, capture: true });
    window.addEventListener('resize', this.scheduleScan, { passive: true });
  }

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.scheduleScan();
  }

  scan(): void {
    this.dirty = false;
    if (typeof document === 'undefined') {
      this.ledges = [];
      return;
    }

    const candidates: LedgeRect[] = [];
    const seenTops = new Set<string>();
    const elements = document.querySelectorAll('[data-scene-ledge], .set-card, header');

    for (let i = 0; i < elements.length && candidates.length < MAX_LEDGES; i++) {
      const el = elements[i] as HTMLElement;
      if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') continue;
      const r = el.getBoundingClientRect();
      if (r.width < 110 || r.height < 24) continue;
      if (r.top < 28 || r.top > this.height - 44) continue;
      if (r.right <= 12 || r.left >= this.width - 12) continue;

      const x1 = Math.max(8, Math.round(r.left + 4));
      const x2 = Math.min(this.width - 8, Math.round(r.right - 4));
      const w = x2 - x1;
      if (w < 96) continue;

      const key = `${Math.round(r.top / 4)}:${Math.round(x1 / 16)}`;
      if (seenTops.has(key)) continue;
      seenTops.add(key);

      candidates.push({ x1, x2, y: Math.round(r.top), width: w });
    }

    this.ledges = candidates;
  }

  get current(): readonly LedgeRect[] {
    return this.ledges;
  }

  destroy(): void {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    this.resizeObs?.disconnect();
    this.resizeObs = null;
    this.mutationObs?.disconnect();
    this.mutationObs = null;
    window.removeEventListener('scroll', this.scheduleScan, true);
    window.removeEventListener('resize', this.scheduleScan);
    this.ledges = [];
  }
}
