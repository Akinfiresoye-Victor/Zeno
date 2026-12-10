import { mascotBus } from '../../mascot/bus';
import type { MascotEvent } from '../../mascot/types';
import { ParticlePool } from '../systems/ParticlePool';
import type { Scene, SceneEnv, SceneInitContext } from '../types';
import { tierParticleScale } from './baseScene';

const DARK_CONFIG = {
  maxStars: 60,
  maxBats: 8,
  flockCooldownMin: 30,
  flockCooldownMax: 85,
};

interface Star {
  active: boolean;
  x: number;
  y: number;
  r: number;
  phase: number;
}

interface Bat {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  phase: number;
}

export class DarkScene implements Scene {
  readonly id = 'dark' as const;
  private backCtx!: CanvasRenderingContext2D;
  private frontCtx!: CanvasRenderingContext2D;
  private w = 1280;
  private h = 720;
  private intensity = 1;
  private time = 0;

  private stars!: ParticlePool<Star>;
  private bats!: ParticlePool<Bat>;
  private nextFlockAt = 16;
  private lightningAlpha = 0;
  private nextLightningAt = 48;
  private eyeBlinkTimer = 0;
  private activeReqId: string | null = null;
  private nextChoreoAt = 42;
  private companionPos = { active: false, x: 0, y: 0 };
  private lastEnv: SceneEnv | null = null;

  init(ctx: SceneInitContext): void {
    this.backCtx = ctx.backCtx;
    this.frontCtx = ctx.frontCtx;
    this.w = ctx.width;
    this.h = ctx.height;

    this.stars = new ParticlePool<Star>(DARK_CONFIG.maxStars, () => ({
      active: false,
      x: 0,
      y: 0,
      r: 1.2,
      phase: 0,
    }));
    this.bats = new ParticlePool<Bat>(DARK_CONFIG.maxBats, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      phase: 0,
    }));

    for (let i = 0; i < 36; i++) {
      const s = this.stars.acquire();
      if (!s) break;
      s.x = Math.random() * this.w;
      s.y = Math.random() * this.h * 0.58;
      s.r = 0.8 + Math.random() * 1.2;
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
    if (evt.type === 'scene_action_progress' && evt.requestId === this.activeReqId) {
      this.companionPos = { active: true, x: evt.x + 24, y: evt.y + 10 };
    } else if (evt.type === 'scene_action_done' && evt.requestId === this.activeReqId) {
      this.activeReqId = null;
      this.companionPos.active = false;
    }
  }

  private spawnBatFlock(): void {
    const fromLeft = Math.random() < 0.5;
    const baseY = this.h * (0.15 + Math.random() * 0.25);
    const count = 4 + Math.floor(Math.random() * 4);
    for (let i = 0; i < count; i++) {
      const b = this.bats.acquire();
      if (!b) break;
      b.x = fromLeft ? -20 - i * 18 : this.w + 20 + i * 18;
      b.y = baseY + (Math.random() - 0.5) * 44;
      b.vx = (fromLeft ? 1 : -1) * (125 + Math.random() * 45);
      b.vy = (Math.random() - 0.5) * 28;
      b.phase = Math.random() * Math.PI * 2;
    }
  }

  update(dt: number, env: SceneEnv): void {
    this.lastEnv = env;
    this.time = env.time;
    if (env.reducedMotion || env.tier === 'low') return;

    const scale = tierParticleScale(env.tier) * this.intensity;
    this.eyeBlinkTimer = Math.max(0, this.eyeBlinkTimer - dt);
    if (Math.random() < dt * 0.22) this.eyeBlinkTimer = 0.2;

    // Bat flock
    this.nextFlockAt -= dt;
    if (this.nextFlockAt <= 0 && scale > 0) {
      this.spawnBatFlock();
      this.nextFlockAt =
        DARK_CONFIG.flockCooldownMin +
        Math.random() * (DARK_CONFIG.flockCooldownMax - DARK_CONFIG.flockCooldownMin);
    }

    this.bats.forEachActive((b) => {
      b.x += b.vx * dt;
      b.y += (b.vy + Math.sin(env.time * 4 + b.phase) * 24) * dt;
      if (b.x < -60 || b.x > this.w + 60) {
        this.bats.release(b);
      }
    });

    // Rare soft lightning flash
    this.lightningAlpha = Math.max(0, this.lightningAlpha - dt * 1.6);
    this.nextLightningAt -= dt;
    if (this.nextLightningAt <= 0) {
      this.lightningAlpha = 0.14;
      this.nextLightningAt = 45 + Math.random() * 55;
    }

    // Mascot bat companion choreography
    if (env.mascotJoinsIn && !this.activeReqId) {
      this.nextChoreoAt -= dt;
      if (this.nextChoreoAt <= 0) {
        this.nextChoreoAt = 55 + Math.random() * 55;
        const reqId = `dark-bat-${Math.round(env.time * 1000)}`;
        this.activeReqId = reqId;
        mascotBus.emit({
          type: 'scene_action_request',
          requestId: reqId,
          theme: 'dark',
          action: 'bat_companion',
          targetX: Math.max(120, this.w * 0.65),
          targetY: this.h,
          durationMs: 4200,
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

    if (this.lightningAlpha > 0.005) {
      ctx.fillStyle = `rgba(226, 232, 240, ${this.lightningAlpha.toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
    }

    // Sparse twinkling stars
    const starLimit = tier === 'low' ? 16 : tier === 'medium' ? 22 : 36;
    let drawnStars = 0;
    this.stars.forEachActive((s) => {
      if (drawnStars >= starLimit) return;
      drawnStars++;
      const tw = tier === 'low' ? 0.5 : 0.25 + 0.55 * Math.abs(Math.sin(this.time * 1.5 + s.phase));
      ctx.fillStyle = `rgba(226, 232, 240, ${tw.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    });

    // Large moon with soft pulsing halo & slow parallax
    const px = env?.cursorActive ? (env.cursorX - w * 0.5) * -0.015 : 0;
    const mx = w * 0.82 + px;
    const my = h * 0.18;
    const pulse = 1 + Math.sin(this.time * 0.8) * 0.06;
    const halo = ctx.createRadialGradient(mx, my, 18, mx, my, 82 * pulse);
    halo.addColorStop(0, 'rgba(226, 232, 240, 0.22)');
    halo.addColorStop(1, 'rgba(226, 232, 240, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(mx, my, 82 * pulse, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(241, 245, 249, 0.72)';
    ctx.beginPath();
    ctx.arc(mx, my, 28, 0, Math.PI * 2);
    ctx.fill();

    // Gothic castle & dead trees silhouette at bottom with moonlight rim highlight
    ctx.fillStyle = 'rgba(24, 34, 54, 0.90)';
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(0, h - 44);
    ctx.lineTo(44, h - 44);
    ctx.lineTo(44, h - 92);
    ctx.lineTo(54, h - 92);
    ctx.lineTo(54, h - 82);
    ctx.lineTo(68, h - 114);
    ctx.lineTo(82, h - 82);
    ctx.lineTo(82, h - 92);
    ctx.lineTo(92, h - 92);
    ctx.lineTo(92, h - 50);
    ctx.lineTo(136, h - 50);
    ctx.lineTo(154, h - 26);
    ctx.lineTo(w - 110, h - 22);
    // Distant dead tree on right
    ctx.lineTo(w - 94, h - 68);
    ctx.lineTo(w - 108, h - 84);
    ctx.lineTo(w - 92, h - 74);
    ctx.lineTo(w - 78, h - 92);
    ctx.lineTo(w - 86, h - 66);
    ctx.lineTo(w - 64, h - 22);
    ctx.lineTo(w, h - 20);
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Candle-flicker red window accent
    const flicker = 0.65 + Math.sin(this.time * 9) * 0.2 + Math.cos(this.time * 15) * 0.15;
    ctx.fillStyle = `rgba(239, 68, 68, ${flicker.toFixed(2)})`;
    ctx.fillRect(65, h - 80, 6, 10);

    // Faint blinking red eyes in dark bushes
    if (this.eyeBlinkTimer <= 0) {
      ctx.fillStyle = 'rgba(239, 68, 68, 0.65)';
      ctx.fillRect(162, h - 18, 2, 2);
      ctx.fillRect(168, h - 18, 2, 2);
    }

    // Bat flock
    this.bats.forEachActive((b) => {
      const flap = Math.sin(this.time * 18 + b.phase) > 0 ? -5 : 4;
      ctx.strokeStyle = 'rgba(203, 213, 225, 0.68)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(b.x - 8, b.y + flap);
      ctx.quadraticCurveTo(b.x - 3, b.y - 3, b.x, b.y);
      ctx.quadraticCurveTo(b.x + 3, b.y - 3, b.x + 8, b.y + flap);
      ctx.stroke();
    });

    // Mascot bat companion
    if (this.companionPos.active) {
      const bx = this.companionPos.x + Math.cos(this.time * 3.8) * 34;
      const by = this.companionPos.y - 26 + Math.sin(this.time * 5.2) * 10;
      const flap = Math.sin(this.time * 20) > 0 ? -4 : 3;
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.8)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(bx - 7, by + flap);
      ctx.lineTo(bx, by);
      ctx.lineTo(bx + 7, by + flap);
      ctx.stroke();
    }
  }

  drawFront(): void {
    const ctx = this.frontCtx;
    const w = this.w;
    const h = this.h;
    const env = this.lastEnv;

    // Layered rolling fog along bottom
    const fogY = h - 32;
    const grad = ctx.createLinearGradient(0, fogY, 0, h);
    grad.addColorStop(0, 'rgba(30, 41, 59, 0)');
    grad.addColorStop(1, 'rgba(30, 41, 59, 0.38)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, fogY, w, 32);

    // Ledge cobwebs + hanging bat (high/ultra)
    if (env?.ledgeDecorations && env.ledges.length > 0) {
      ctx.strokeStyle = 'rgba(203, 213, 225, 0.28)';
      ctx.lineWidth = 1;
      for (let i = 0; i < env.ledges.length; i++) {
        const ledge = env.ledges[i];
        // Corner cobweb
        ctx.beginPath();
        ctx.moveTo(ledge.x1, ledge.y);
        ctx.lineTo(ledge.x1 + 14, ledge.y);
        ctx.moveTo(ledge.x1, ledge.y);
        ctx.lineTo(ledge.x1, ledge.y + 12);
        ctx.moveTo(ledge.x1, ledge.y);
        ctx.lineTo(ledge.x1 + 10, ledge.y + 9);
        ctx.stroke();

        // Hanging resting bat on first ledge
        if (i === 0) {
          const bx = ledge.x2 - 22;
          const by = ledge.y + 4;
          ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
          ctx.beginPath();
          ctx.ellipse(bx, by + 4, 4, 6, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  getParticleCount(): number {
    return this.stars.activeCount + this.bats.activeCount;
  }

  destroy(): void {
    this.activeReqId = null;
    this.stars.clear();
    this.bats.clear();
  }
}
