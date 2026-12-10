/**
 * Smooth global wind with gentle gusts + cursor "breath" force.
 * Zero allocations per frame.
 */
export class WindField {
  private t = 0;
  private baseWind = 0;
  private gust = 0;
  private cursorX = -9999;
  private cursorY = -9999;
  private cursorActive = false;

  update(dt: number, cursorX: number, cursorY: number, cursorActive: boolean): void {
    this.t += dt;
    // Multi-octave smooth sine noise for organic gusts
    const slow = Math.sin(this.t * 0.27) * 0.6 + Math.sin(this.t * 0.61 + 1.3) * 0.4;
    const med = Math.sin(this.t * 1.13 + 0.7) * 0.35 + Math.cos(this.t * 0.43) * 0.25;
    this.baseWind = slow * 18;
    this.gust = med * 22;
    this.cursorX = cursorX;
    this.cursorY = cursorY;
    this.cursorActive = cursorActive;
  }

  get globalX(): number {
    return this.baseWind + this.gust;
  }

  /**
   * Computes wind + cursor breath force at (x, y).
   * cursorMode: 'repel' pushes particles away, 'attract' pulls gently, 'none' ignores cursor.
   */
  sample(
    x: number,
    y: number,
    out: { fx: number; fy: number },
    cursorMode: 'repel' | 'attract' | 'none' = 'repel',
    radius = 110,
    strength = 65,
  ): void {
    const localWave = Math.sin(this.t * 0.9 + y * 0.012 + x * 0.004) * 8;
    out.fx = this.baseWind + this.gust + localWave;
    out.fy = 0;

    if (!this.cursorActive || cursorMode === 'none') return;
    const dx = x - this.cursorX;
    const dy = y - this.cursorY;
    const distSq = dx * dx + dy * dy;
    if (distSq > 1 && distSq < radius * radius) {
      const dist = Math.sqrt(distSq);
      const falloff = 1 - dist / radius;
      const sign = cursorMode === 'repel' ? 1 : -1;
      const mag = falloff * falloff * strength * sign;
      out.fx += (dx / dist) * mag;
      out.fy += (dy / dist) * mag;
    }
  }
}
