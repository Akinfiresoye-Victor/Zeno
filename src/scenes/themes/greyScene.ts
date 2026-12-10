import { mascotBus } from '../../mascot/bus';
import type { MascotEvent } from '../../mascot/types';
import { ParticlePool } from '../systems/ParticlePool';
import type { Scene, SceneEnv, SceneInitContext } from '../types';
import { tierParticleScale } from './baseScene';

const GREY_CONFIG = {
  maxDrops: 90,
  maxRipples: 16,
  maxSplashes: 24,
};

interface Drop {
  active: boolean;
  x: number;
  y: number;
  vy: number;
  len: number;
  layer: 0 | 1;
}

interface Ripple {
  active: boolean;
  x: number;
  y: number;
  r: number;
  life: number;
  maxLife: number;
}

interface Splash {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
}

export class GreyScene implements Scene {
  readonly id = 'grey' as const;
  private backCtx!: CanvasRenderingContext2D;
  private frontCtx!: CanvasRenderingContext2D;
  private w = 1280;
  private h = 720;
  private intensity = 1;
  private time = 0;

  private drops!: ParticlePool<Drop>;
  private ripples!: ParticlePool<Ripple>;
  private splashes!: ParticlePool<Splash>;
  private thunderAlpha = 0;
  private nextThunderAt = 38;
  private nextChoreoAt = 32;
  private activeReqId: string | null = null;
  private lastEnv: SceneEnv | null = null;

  init(ctx: SceneInitContext): void {
    this.backCtx = ctx.backCtx;
    this.frontCtx = ctx.frontCtx;
    this.w = ctx.width;
    this.h = ctx.height;

    this.drops = new ParticlePool<Drop>(GREY_CONFIG.maxDrops, () => ({
      active: false,
      x: 0,
      y: 0,
      vy: 280,
      len: 10,
      layer: 0,
    }));
    this.ripples = new ParticlePool<Ripple>(GREY_CONFIG.maxRipples, () => ({
      active: false,
      x: 0,
      y: 0,
      r: 2,
      life: 0,
      maxLife: 0.9,
    }));
    this.splashes = new ParticlePool<Splash>(GREY_CONFIG.maxSplashes, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      life: 0,
      maxLife: 0.5,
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
    if (evt.type === 'scene_action_progress' && evt.requestId === this.activeReqId && evt.action === 'puddle_hop') {
      for (let i = 0; i < 6; i++) {
        const sp = this.splashes.acquire();
        if (!sp) break;
        sp.x = evt.x + 24;
        sp.y = this.h - 4;
        sp.vx = (Math.random() - 0.5) * 90;
        sp.vy = -50 - Math.random() * 65;
        sp.life = 0;
        sp.maxLife = 0.45;
      }
    } else if (evt.type === 'scene_action_done' && evt.requestId === this.activeReqId) {
      this.activeReqId = null;
    }
  }

  update(dt: number, env: SceneEnv): void {
    this.lastEnv = env;
    this.time = env.time;
    if (env.reducedMotion || env.tier === 'low') return;

    const scale = tierParticleScale(env.tier) * this.intensity * (1 + env.activityEnergy * 0.25);
    const targetDrops = Math.min(GREY_CONFIG.maxDrops, Math.round(42 * scale));

    while (this.drops.activeCount < targetDrops) {
      const d = this.drops.acquire();
      if (!d) break;
      d.x = Math.random() * this.w;
      d.y = Math.random() * this.h;
      d.layer = Math.random() < 0.5 ? 0 : 1;
      d.vy = d.layer === 0 ? 250 : 340;
      d.len = d.layer === 0 ? 8 : 13;
    }

    this.drops.forEachActive((d) => {
      if (this.drops.activeCount > targetDrops) {
        this.drops.release(d);
        return;
      }
      d.x += env.wind.globalX * 0.35 * dt;
      d.y += d.vy * dt;
      if (d.y > this.h - 4) {
        if (Math.random() < 0.28) {
          const rp = this.ripples.acquire();
          if (rp) {
            rp.x = d.x;
            rp.y = this.h - 3;
            rp.r = 2;
            rp.life = 0;
            rp.maxLife = 0.85;
          }
        }
        d.y = -14;
        d.x = Math.random() * this.w;
      }
    });

    this.ripples.forEachActive((rp) => {
      rp.life += dt;
      rp.r += dt * 22;
      if (rp.life >= rp.maxLife) this.ripples.release(rp);
    });

    this.splashes.forEachActive((sp) => {
      sp.life += dt;
      sp.vy += 240 * dt;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      if (sp.life >= sp.maxLife) this.splashes.release(sp);
    });

    // Optional distant thunder flash only at Lively intensity (>= 1.25)
    this.thunderAlpha = Math.max(0, this.thunderAlpha - dt * 1.4);
    if (this.intensity >= 1.25) {
      this.nextThunderAt -= dt;
      if (this.nextThunderAt <= 0) {
        this.thunderAlpha = 0.1;
        this.nextThunderAt = 28 + Math.random() * 32;
      }
    }

    if (env.mascotJoinsIn && !this.activeReqId) {
      this.nextChoreoAt -= dt;
      if (this.nextChoreoAt <= 0) {
        this.nextChoreoAt = 48 + Math.random() * 52;
        const action = Math.random() < 0.65 ? 'puddle_hop' : 'shake_water';
        const reqId = `grey-${action}-${Math.round(env.time * 1000)}`;
        this.activeReqId = reqId;
        mascotBus.emit({
          type: 'scene_action_request',
          requestId: reqId,
          theme: 'grey',
          action,
          targetX: Math.max(100, this.w * 0.42),
          targetY: this.h,
          durationMs: 2600,
        });
      }
    }
  }

  drawBack(): void {
    const ctx = this.backCtx;
    const w = this.w;
    const h = this.h;

    if (this.thunderAlpha > 0.005) {
      ctx.fillStyle = `rgba(226, 232, 240, ${this.thunderAlpha.toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
    }

    // Slow drifting cloud bands
    ctx.fillStyle = 'rgba(148, 163, 184, 0.08)';
    for (let i = 0; i < 3; i++) {
      const cx = ((this.time * (8 + i * 3) + i * 320) % (w + 300)) - 150;
      const cy = h * (0.1 + i * 0.08);
      ctx.beginPath();
      ctx.ellipse(cx, cy, 180, 28, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Soft layered rain
    ctx.lineWidth = 1;
    this.drops.forEachActive((d) => {
      ctx.strokeStyle = d.layer === 0 ? 'rgba(148, 163, 184, 0.22)' : 'rgba(203, 213, 225, 0.34)';
      ctx.beginPath();
      ctx.moveTo(d.x, d.y);
      ctx.lineTo(d.x - 2, d.y + d.len);
      ctx.stroke();
    });
  }

  drawFront(): void {
    const ctx = this.frontCtx;
    const w = this.w;
    const h = this.h;
    const env = this.lastEnv;

    // Thin ground puddle line + mist
    ctx.fillStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.fillRect(0, h - 4, w, 4);

    this.ripples.forEachActive((rp) => {
      const a = 0.4 * (1 - rp.life / rp.maxLife);
      ctx.strokeStyle = `rgba(203, 213, 225, ${a.toFixed(2)})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(rp.x, rp.y, rp.r, rp.r * 0.3, 0, 0, Math.PI * 2);
      ctx.stroke();
    });

    this.splashes.forEachActive((sp) => {
      const a = 1 - sp.life / sp.maxLife;
      ctx.fillStyle = `rgba(203, 213, 225, ${a.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 1.8, 0, Math.PI * 2);
      ctx.fill();
    });

    // Ledge puddles & drips
    if (env?.ledgeDecorations && env.ledges.length > 0) {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.35)';
      for (const ledge of env.ledges) {
        ctx.fillRect(ledge.x1 + 10, ledge.y - 1.5, Math.min(48, ledge.width * 0.35), 2);
      }
    }
  }

  getParticleCount(): number {
    return this.drops.activeCount + this.ripples.activeCount + this.splashes.activeCount;
  }

  destroy(): void {
    this.activeReqId = null;
    this.drops.clear();
    this.ripples.clear();
    this.splashes.clear();
  }
}
