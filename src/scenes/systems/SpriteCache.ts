/**
 * Offscreen canvas cache for pre-rendered sprites (trees, bats, fish, jellyfish bells, etc.)
 */
export function createOffscreenCanvas(width: number, height: number): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(width));
  cv.height = Math.max(1, Math.round(height));
  return cv;
}

export class SpriteCache {
  private readonly cache = new Map<string, HTMLCanvasElement>();

  getOrCreate(
    key: string,
    width: number,
    height: number,
    draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  ): HTMLCanvasElement {
    const existing = this.cache.get(key);
    if (existing) return existing;
    const cv = createOffscreenCanvas(width, height);
    const ctx = cv.getContext('2d');
    if (ctx) draw(ctx, cv.width, cv.height);
    this.cache.set(key, cv);
    return cv;
  }

  clear(): void {
    for (const cv of this.cache.values()) {
      cv.width = 0;
      cv.height = 0;
    }
    this.cache.clear();
  }
}
