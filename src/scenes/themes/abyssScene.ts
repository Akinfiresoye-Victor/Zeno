import { mascotBus } from '../../mascot/bus';
import type { MascotEvent } from '../../mascot/types';
import { ParticlePool } from '../systems/ParticlePool';
import type { Scene, SceneEnv, SceneInitContext } from '../types';
import { tierParticleScale } from './baseScene';

const ABYSS_CONFIG = {
  maxBubbles: 48,
  maxPlankton: 50,
  maxFish: 20,
  jellyCount: 3,
};

interface Bubble {
  active: boolean;
  x: number;
  y: number;
  r: number;
  vy: number;
  phase: number;
}

interface Plankton {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  phase: number;
  color: string;
}

interface Fish {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

interface Jellyfish {
  x: number;
  y: number;
  vy: number;
  phase: number;
  scale: number;
  hue: string;
}

export class AbyssScene implements Scene {
  readonly id = 'abyss' as const;
  private backCtx!: CanvasRenderingContext2D;
  private frontCtx!: CanvasRenderingContext2D;
  private w = 1280;
  private h = 720;
  private intensity = 1;
  private time = 0;

  private bubbles!: ParticlePool<Bubble>;
  private plankton!: ParticlePool<Plankton>;
  private fish: Fish[] = [];
  private jellies: Jellyfish[] = [];
  private whale = { active: false, x: -240, y: 220, speed: 32 };
  private nextWhaleAt = 24;

  private nextChoreoAt = 34;
  private activeReqId: string | null = null;
  private lastEnv: SceneEnv | null = null;

  init(ctx: SceneInitContext): void {
    this.backCtx = ctx.backCtx;
    this.frontCtx = ctx.frontCtx;
    this.w = ctx.width;
    this.h = ctx.height;

    this.bubbles = new ParticlePool<Bubble>(ABYSS_CONFIG.maxBubbles, () => ({
      active: false,
      x: 0,
      y: 0,
      r: 3,
      vy: 30,
      phase: 0,
    }));
    this.plankton = new ParticlePool<Plankton>(ABYSS_CONFIG.maxPlankton, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      phase: 0,
      color: '#38BDF8',
    }));

    this.fish = Array.from({ length: ABYSS_CONFIG.maxFish }, (_, i) => ({
      x: (0.2 + (i % 5) * 0.14) * this.w,
      y: this.h * (0.3 + ((i * 19) % 40) * 0.01),
      vx: 42 + (i % 4) * 8,
      vy: ((i % 3) - 1) * 8,
    }));

    const jellyColors = ['#38BDF8', '#A78BFA', '#2DD4BF'];
    this.jellies = Array.from({ length: ABYSS_CONFIG.jellyCount }, (_, i) => ({
      x: this.w * (0.22 + i * 0.28),
      y: this.h * (0.3 + i * 0.18),
      vy: -14 - i * 3,
      phase: i * 2.1,
      scale: 0.85 + i * 0.14,
      hue: jellyColors[i % jellyColors.length],
    }));
  }

  resize(w: number, h: number): void {
    this.w = w;
    this.h = h;
  }

  setIntensity(n: number): void {
    this.intensity = n;
  }

  onMascot(evt: MascotEvent): void {
    if (evt.type === 'scene_action_done' && evt.requestId === this.activeReqId) {
      this.activeReqId = null;
    }
  }

  update(dt: number, env: SceneEnv): void {
    this.lastEnv = env;
    this.time = env.time;
    if (env.reducedMotion || env.tier === 'low') return;

    const scale = tierParticleScale(env.tier) * this.intensity * (1 + env.activityEnergy * 0.35);

    // Bubbles
    const targetBubbles = Math.min(ABYSS_CONFIG.maxBubbles, Math.round(24 * scale));
    while (this.bubbles.activeCount < targetBubbles) {
      const b = this.bubbles.acquire();
      if (!b) break;
      b.x = Math.random() * this.w;
      b.y = this.h + Math.random() * 40;
      b.r = 1.8 + Math.random() * 3.4;
      b.vy = 26 + Math.random() * 28;
      b.phase = Math.random() * Math.PI * 2;
    }
    this.bubbles.forEachActive((b) => {
      if (this.bubbles.activeCount > targetBubbles) {
        this.bubbles.release(b);
        return;
      }
      b.x += (Math.sin(env.time * 2 + b.phase) * 12 + env.wind.globalX * 0.2) * dt;
      b.y -= b.vy * (1 + env.activityEnergy * 0.3) * dt;
      if (b.y < -10) {
        b.y = this.h + 10;
        b.x = Math.random() * this.w;
      }
    });

    // Plankton
    const targetPlankton = Math.min(ABYSS_CONFIG.maxPlankton, Math.round(30 * scale));
    while (this.plankton.activeCount < targetPlankton) {
      const p = this.plankton.acquire();
      if (!p) break;
      p.x = Math.random() * this.w;
      p.y = Math.random() * this.h;
      p.vx = (Math.random() - 0.5) * 10;
      p.vy = (Math.random() - 0.5) * 10;
      p.phase = Math.random() * Math.PI * 2;
      p.color = Math.random() < 0.6 ? '#38BDF8' : Math.random() < 0.5 ? '#2DD4BF' : '#C084FC';
    }
    this.plankton.forEachActive((p) => {
      if (this.plankton.activeCount > targetPlankton) {
        this.plankton.release(p);
        return;
      }
      p.x += (p.vx + Math.sin(env.time + p.phase) * 6) * dt;
      p.y += (p.vy + Math.cos(env.time * 0.8 + p.phase) * 6) * dt;
      if (p.x < 0) p.x = this.w;
      if (p.x > this.w) p.x = 0;
      if (p.y < 0) p.y = this.h;
      if (p.y > this.h) p.y = 0;
    });

    // Jellyfish
    const activeJellies = env.tier === 'medium' ? 1 : env.tier === 'high' ? 2 : 3;
    for (let i = 0; i < activeJellies; i++) {
      const j = this.jellies[i];
      const pulse = Math.max(0, Math.sin(env.time * 2.2 + j.phase));
      j.y += (j.vy * (0.4 + pulse * 0.9)) * dt;
      j.x += Math.sin(env.time * 0.7 + j.phase) * 12 * dt;
      if (j.y < -60) {
        j.y = this.h + 50;
        j.x = this.w * (0.15 + Math.random() * 0.7);
      }
    }

    // Fish boids (high/ultra)
    if (env.tier === 'high' || env.tier === 'ultra') {
      const count = env.tier === 'ultra' ? 20 : 12;
      for (let i = 0; i < count; i++) {
        const f = this.fish[i];
        if (env.cursorActive) {
          const dx = f.x - env.cursorX;
          const dy = f.y - env.cursorY;
          const d = Math.hypot(dx, dy);
          if (d < 120 && d > 1) {
            f.vx += (dx / d) * 260 * dt;
            f.vy += (dy / d) * 260 * dt;
          }
        }
        // Gentle school drift + speed clamp
        const spd = Math.hypot(f.vx, f.vy);
        if (spd > 95) {
          f.vx = (f.vx / spd) * 95;
          f.vy = (f.vy / spd) * 95;
        } else if (spd < 34) {
          f.vx += (f.vx >= 0 ? 1 : -1) * 18 * dt;
        }
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        if (f.x < -20) f.x = this.w + 18;
        if (f.x > this.w + 20) f.x = -18;
        if (f.y < 50) f.vy += 45 * dt;
        if (f.y > this.h - 60) f.vy -= 45 * dt;
      }
    }

    // Rare whale silhouette
    if (!this.whale.active) {
      this.nextWhaleAt -= dt;
      if (this.nextWhaleAt <= 0 && (env.tier === 'high' || env.tier === 'ultra')) {
        this.whale.active = true;
        this.whale.x = -240;
        this.whale.y = this.h * (0.25 + Math.random() * 0.3);
        this.nextWhaleAt = 48 + Math.random() * 40;
      }
    } else {
      this.whale.x += this.whale.speed * dt;
      if (this.whale.x > this.w + 260) this.whale.active = false;
    }

    // Mascot choreography
    if (env.mascotJoinsIn && !this.activeReqId) {
      this.nextChoreoAt -= dt;
      if (this.nextChoreoAt <= 0) {
        this.nextChoreoAt = 48 + Math.random() * 54;
        const action = Math.random() < 0.5 ? 'curious_jellyfish' : 'swim_plankton';
        const reqId = `abyss-${action}-${Math.round(env.time * 1000)}`;
        this.activeReqId = reqId;
        mascotBus.emit({
          type: 'scene_action_request',
          requestId: reqId,
          theme: 'abyss',
          action,
          targetX: this.jellies[0]?.x ?? this.w * 0.35,
          targetY: this.h,
          durationMs: 3600,
          say: action === 'curious_jellyfish' ? 'Ooh, glowing jellyfish!' : undefined,
        });
      }
    }
  }

  drawBack(): void {
    const ctx = this.backCtx;
    const w = this.w;
    const h = this.h;
    const env = this.lastEnv;
    const tier = env?.tier ?? 'high';

    // Caustic light rays from above
    if (tier === 'high' || tier === 'ultra') {
      for (let i = 0; i < 3; i++) {
        const rx = w * (0.18 + i * 0.3) + Math.sin(this.time * 0.25 + i * 1.4) * 40;
        const grad = ctx.createLinearGradient(rx, 0, rx + 50, h * 0.72);
        grad.addColorStop(0, 'rgba(56, 189, 248, 0.08)');
        grad.addColorStop(1, 'rgba(56, 189, 248, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(rx - 22, 0);
        ctx.lineTo(rx + 36, 0);
        ctx.lineTo(rx + 120, h * 0.75);
        ctx.lineTo(rx + 10, h * 0.75);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Giant whale silhouette in the deep
    if (this.whale.active) {
      ctx.save();
      ctx.translate(this.whale.x, this.whale.y);
      ctx.fillStyle = 'rgba(14, 116, 144, 0.14)';
      ctx.beginPath();
      ctx.ellipse(0, 0, 110, 28, 0, 0, Math.PI * 2);
      ctx.moveTo(-100, 0);
      ctx.lineTo(-142, -22);
      ctx.lineTo(-132, 0);
      ctx.lineTo(-142, 20);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Jellyfish
    const activeJellies = tier === 'low' ? 1 : tier === 'medium' ? 1 : tier === 'high' ? 2 : 3;
    for (let i = 0; i < activeJellies; i++) {
      const j = this.jellies[i];
      const pulse = Math.sin(this.time * 2.2 + j.phase) * 0.12;
      ctx.save();
      ctx.translate(j.x, j.y);
      ctx.scale(j.scale * (1 + pulse), j.scale * (1 - pulse * 0.6));

      ctx.fillStyle = j.hue;
      ctx.globalAlpha = 0.26;
      ctx.beginPath();
      ctx.arc(0, 0, 22, Math.PI, 0);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = j.hue;
      ctx.globalAlpha = 0.32;
      ctx.lineWidth = 1.5;
      for (let t = -2; t <= 2; t++) {
        ctx.beginPath();
        ctx.moveTo(t * 6, 0);
        const sway = Math.sin(this.time * 3 + t + j.phase) * 8;
        ctx.quadraticCurveTo(t * 6 + sway, 18, t * 6 - sway * 0.5, 36);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Fish school
    if (tier === 'high' || tier === 'ultra') {
      const count = tier === 'ultra' ? 20 : 12;
      ctx.fillStyle = 'rgba(125, 211, 252, 0.36)';
      for (let i = 0; i < count; i++) {
        const f = this.fish[i];
        const dir = f.vx >= 0 ? 1 : -1;
        ctx.beginPath();
        ctx.ellipse(f.x, f.y, 5, 2.2, 0, 0, Math.PI * 2);
        ctx.moveTo(f.x - dir * 5, f.y);
        ctx.lineTo(f.x - dir * 9, f.y - 3);
        ctx.lineTo(f.x - dir * 9, f.y + 3);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Plankton & bubbles
    this.plankton.forEachActive((p) => {
      const glow = 0.3 + 0.6 * Math.abs(Math.sin(this.time * 2.4 + p.phase));
      ctx.fillStyle = p.color;
      ctx.globalAlpha = glow * 0.7;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 1.8, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;

    this.bubbles.forEachActive((b) => {
      ctx.strokeStyle = 'rgba(186, 230, 253, 0.42)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.stroke();
    });
  }

  drawFront(): void {
    const ctx = this.frontCtx;
    const w = this.w;
    const h = this.h;
    const env = this.lastEnv;

    // Glowing coral / anemones swaying on seabed
    for (let i = 0; i < 6; i++) {
      const cx = (i + 0.5) * (w / 6);
      const sway = Math.sin(this.time * 1.4 + i) * 4;
      ctx.strokeStyle = i % 2 === 0 ? 'rgba(45, 212, 191, 0.45)' : 'rgba(192, 132, 252, 0.42)';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(cx, h);
      ctx.quadraticCurveTo(cx + sway, h - 12, cx + sway * 1.3, h - 20);
      ctx.stroke();
    }

    // Ledge bubbles / bioluminescent plankton
    if (env?.ledgeDecorations && env.ledges.length > 0) {
      for (const ledge of env.ledges) {
        for (let bx = ledge.x1 + 14; bx < ledge.x2 - 14; bx += 46) {
          const pulse = 0.35 + 0.55 * Math.abs(Math.sin(this.time * 2.2 + bx * 0.05));
          ctx.fillStyle = `rgba(56, 189, 248, ${pulse.toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(bx, ledge.y - 2, 2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  getParticleCount(): number {
    return this.bubbles.activeCount + this.plankton.activeCount + this.fish.length;
  }

  destroy(): void {
    this.activeReqId = null;
    this.bubbles.clear();
    this.plankton.clear();
  }
}
