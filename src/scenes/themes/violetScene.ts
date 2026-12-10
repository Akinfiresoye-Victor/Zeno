import { mascotBus } from '../../mascot/bus';
import type { MascotEvent } from '../../mascot/types';
import { ParticlePool } from '../systems/ParticlePool';
import type { Scene, SceneEnv, SceneInitContext } from '../types';
import { tierParticleScale } from './baseScene';

const VIOLET_CONFIG = {
  maxStars: 110,
  maxSparkles: 36,
};

interface Star {
  active: boolean;
  x: number;
  y: number;
  r: number;
  layer: 0 | 1 | 2;
  phase: number;
}

interface Sparkle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
}

export class VioletScene implements Scene {
  readonly id = 'violet' as const;
  private backCtx!: CanvasRenderingContext2D;
  private frontCtx!: CanvasRenderingContext2D;
  private w = 1280;
  private h = 720;
  private intensity = 1;
  private time = 0;

  private stars!: ParticlePool<Star>;
  private sparkles!: ParticlePool<Sparkle>;
  private shootingStar = { active: false, x: 0, y: 0, vx: 0, vy: 0, life: 0 };
  private nextShootingAt = 9;
  private constellationAlpha = 0;
  private nextChoreoAt = 38;
  private activeReqId: string | null = null;
  private lastEnv: SceneEnv | null = null;

  init(ctx: SceneInitContext): void {
    this.backCtx = ctx.backCtx;
    this.frontCtx = ctx.frontCtx;
    this.w = ctx.width;
    this.h = ctx.height;

    this.stars = new ParticlePool<Star>(VIOLET_CONFIG.maxStars, () => ({
      active: false,
      x: 0,
      y: 0,
      r: 1.2,
      layer: 0,
      phase: 0,
    }));
    this.sparkles = new ParticlePool<Sparkle>(VIOLET_CONFIG.maxSparkles, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      life: 0,
      maxLife: 1.2,
    }));

    for (let i = 0; i < 85; i++) {
      const s = this.stars.acquire();
      if (!s) break;
      s.x = Math.random() * this.w;
      s.y = Math.random() * this.h * 0.85;
      s.layer = (i % 3) as 0 | 1 | 2;
      s.r = s.layer === 0 ? 0.9 : s.layer === 1 ? 1.4 : 2.0;
      s.phase = Math.random() * Math.PI * 2;
    }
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
      if (evt.completed && evt.action === 'catch_star') {
        this.spawnWishBurst(this.w * 0.5, this.h - 40);
      }
    }
  }

  private spawnWishBurst(x: number, y: number): void {
    for (let i = 0; i < 16; i++) {
      const sp = this.sparkles.acquire();
      if (!sp) break;
      const ang = (i / 16) * Math.PI * 2;
      const spd = 45 + Math.random() * 80;
      sp.x = x;
      sp.y = y;
      sp.vx = Math.cos(ang) * spd;
      sp.vy = Math.sin(ang) * spd - 30;
      sp.life = 0;
      sp.maxLife = 0.9 + Math.random() * 0.4;
    }
  }

  update(dt: number, env: SceneEnv): void {
    this.lastEnv = env;
    this.time = env.time;
    if (env.reducedMotion || env.tier === 'low') return;

    const scale = tierParticleScale(env.tier) * this.intensity * (1 + env.activityEnergy * 0.35);

    // Shooting star every ~8-20s
    if (!this.shootingStar.active) {
      this.nextShootingAt -= dt;
      if (this.nextShootingAt <= 0) {
        this.shootingStar = {
          active: true,
          x: this.w * (0.15 + Math.random() * 0.5),
          y: this.h * (0.06 + Math.random() * 0.2),
          vx: 380 + Math.random() * 140,
          vy: 150 + Math.random() * 80,
          life: 0.9,
        };
        this.nextShootingAt = 8 + Math.random() * 12;
      }
    } else {
      this.shootingStar.x += this.shootingStar.vx * dt;
      this.shootingStar.y += this.shootingStar.vy * dt;
      this.shootingStar.life -= dt;
      if (this.shootingStar.life <= 0) this.shootingStar.active = false;
    }

    // Constellation fade around cursor
    if (env.cursorActive) {
      this.constellationAlpha = Math.min(1, this.constellationAlpha + dt * 3);
    } else {
      this.constellationAlpha = Math.max(0, this.constellationAlpha - dt * 1.4);
    }

    // Ambient floating stardust
    const targetSparkles = Math.min(VIOLET_CONFIG.maxSparkles, Math.round(14 * scale));
    if (this.sparkles.activeCount < targetSparkles && Math.random() < dt * 4) {
      const sp = this.sparkles.acquire();
      if (sp) {
        sp.x = Math.random() * this.w;
        sp.y = Math.random() * this.h;
        sp.vx = (Math.random() - 0.5) * 14;
        sp.vy = -12 - Math.random() * 16;
        sp.life = 0;
        sp.maxLife = 1.6 + Math.random() * 1.2;
      }
    }
    this.sparkles.forEachActive((sp) => {
      sp.life += dt;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      if (sp.life >= sp.maxLife) this.sparkles.release(sp);
    });

    // Mascot choreography
    if (env.mascotJoinsIn && !this.activeReqId) {
      this.nextChoreoAt -= dt;
      if (this.nextChoreoAt <= 0) {
        this.nextChoreoAt = 48 + Math.random() * 52;
        const action = Math.random() < 0.5 ? 'catch_star' : 'stargaze';
        const reqId = `violet-${action}-${Math.round(env.time * 1000)}`;
        this.activeReqId = reqId;
        mascotBus.emit({
          type: 'scene_action_request',
          requestId: reqId,
          theme: 'violet',
          action,
          targetX: this.w * 0.5,
          targetY: this.h,
          durationMs: 3200,
          say: action === 'catch_star' ? 'Make a wish!' : undefined,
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
    const px = env?.cursorActive ? (env.cursorX - w * 0.5) * -0.015 : 0;

    // Drifting nebula gradient
    const nebX = w * 0.35 + Math.sin(this.time * 0.12) * 35 + px;
    const nebY = h * 0.28;
    const neb = ctx.createRadialGradient(nebX, nebY, 20, nebX, nebY, 260);
    neb.addColorStop(0, 'rgba(192, 132, 252, 0.10)');
    neb.addColorStop(0.5, 'rgba(129, 140, 248, 0.05)');
    neb.addColorStop(1, 'rgba(16, 11, 24, 0)');
    ctx.fillStyle = neb;
    ctx.beginPath();
    ctx.arc(nebX, nebY, 260, 0, Math.PI * 2);
    ctx.fill();

    // Distant ringed planet
    const plX = w * 0.8 + px * 1.4;
    const plY = h * 0.18;
    ctx.fillStyle = 'rgba(216, 180, 254, 0.22)';
    ctx.beginPath();
    ctx.arc(plX, plY, 20, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(240, 171, 252, 0.28)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(plX, plY, 36, 9, -0.25, 0, Math.PI * 2);
    ctx.stroke();

    // 3-layer twinkling starfield
    const starLimit = tier === 'low' ? 30 : tier === 'medium' ? 40 : 85;
    let count = 0;
    const twinkleSpeed = 2.0 + (env?.activityEnergy ?? 0) * 2.5;
    this.stars.forEachActive((s) => {
      if (count >= starLimit) return;
      count++;
      const sx = s.x + px * (0.4 + s.layer * 0.5);
      const tw = tier === 'low' ? 0.55 : 0.25 + 0.65 * Math.abs(Math.sin(this.time * twinkleSpeed + s.phase));
      ctx.fillStyle = `rgba(240, 233, 250, ${tw.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(sx, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    });

    // Constellation lines around cursor
    if (this.constellationAlpha > 0.02 && env?.cursorActive) {
      ctx.strokeStyle = `rgba(216, 180, 254, ${(this.constellationAlpha * 0.28).toFixed(2)})`;
      ctx.lineWidth = 1;
      const nearby: Array<{ x: number; y: number }> = [];
      this.stars.forEachActive((s) => {
        if (nearby.length >= 7) return;
        const sx = s.x + px * (0.4 + s.layer * 0.5);
        if (Math.hypot(sx - env.cursorX, s.y - env.cursorY) < 130) {
          nearby.push({ x: sx, y: s.y });
        }
      });
      for (let i = 0; i < nearby.length - 1; i++) {
        ctx.beginPath();
        ctx.moveTo(nearby[i].x, nearby[i].y);
        ctx.lineTo(nearby[i + 1].x, nearby[i + 1].y);
        ctx.stroke();
      }
    }

    // Shooting star
    if (this.shootingStar.active) {
      const a = Math.min(1, this.shootingStar.life * 1.4);
      ctx.strokeStyle = `rgba(240, 171, 252, ${a.toFixed(2)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(this.shootingStar.x, this.shootingStar.y);
      ctx.lineTo(this.shootingStar.x - this.shootingStar.vx * 0.12, this.shootingStar.y - this.shootingStar.vy * 0.12);
      ctx.stroke();
    }

    // Stardust sparkles
    this.sparkles.forEachActive((sp) => {
      const a = Math.sin((sp.life / sp.maxLife) * Math.PI) * 0.75;
      ctx.fillStyle = `rgba(240, 171, 252, ${a.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 1.8, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  drawFront(): void {
    const ctx = this.frontCtx;
    const env = this.lastEnv;
    if (!env?.ledgeDecorations || env.ledges.length === 0) return;

    // Twinkling stardust on ledges
    for (const ledge of env.ledges) {
      for (let sx = ledge.x1 + 16; sx < ledge.x2 - 16; sx += 44) {
        const tw = 0.25 + 0.65 * Math.abs(Math.sin(this.time * 2.5 + sx * 0.04));
        ctx.fillStyle = `rgba(240, 171, 252, ${tw.toFixed(2)})`;
        ctx.fillRect(sx, ledge.y - 2, 2.2, 2.2);
      }
    }
  }

  getParticleCount(): number {
    return this.stars.activeCount + this.sparkles.activeCount;
  }

  destroy(): void {
    this.activeReqId = null;
    this.stars.clear();
    this.sparkles.clear();
  }
}
