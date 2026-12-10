/**
 * Pre-allocated fixed-capacity object pool so scenes never allocate
 * particle objects per frame during steady-state rendering.
 */
export class ParticlePool<T extends { active: boolean }> {
  private readonly items: T[];
  private count = 0;

  constructor(capacity: number, factory: () => T) {
    this.items = new Array<T>(capacity);
    for (let i = 0; i < capacity; i++) {
      this.items[i] = factory();
      this.items[i].active = false;
    }
  }

  get capacity(): number {
    return this.items.length;
  }

  get activeCount(): number {
    return this.count;
  }

  acquire(): T | null {
    for (let i = 0; i < this.items.length; i++) {
      if (!this.items[i].active) {
        this.items[i].active = true;
        this.count++;
        return this.items[i];
      }
    }
    return null;
  }

  release(item: T): void {
    if (item.active) {
      item.active = false;
      this.count = Math.max(0, this.count - 1);
    }
  }

  forEachActive(fn: (item: T, index: number) => void): void {
    for (let i = 0; i < this.items.length; i++) {
      const item = this.items[i];
      if (item.active) fn(item, i);
    }
  }

  clear(): void {
    for (let i = 0; i < this.items.length; i++) {
      this.items[i].active = false;
    }
    this.count = 0;
  }
}
