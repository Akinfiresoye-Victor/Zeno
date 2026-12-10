import { mascotBus } from '../../mascot/bus';
import type { MascotEvent } from '../../mascot/types';
import { ParticlePool } from '../systems/ParticlePool';
import { SpriteCache } from '../systems/SpriteCache';
import type { Scene, SceneEnv, SceneInitContext } from '../types';
import { clamp, easeOutBack, mulberry32, tierParticleScale } from './baseScene';

const SNOW_CONFIG = {
  maxFlakes: 150,
  maxFrontFlakes: 16,
  maxBursts: 48,
  maxFootprints: 24,
  accumulationSec: 120,
  maxSnowHeight: 28,
  snowmanDelaySec: 4.5,
  choreoCooldownMin: 45,
  choreoCooldownMax: 95,
};

interface Flake {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  layer: 0 | 1 | 2;
  phase: number;
  alpha: number;
}

interface BurstDot {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  r: number;
}

interface Footprint {
  active: boolean;
  x: number;
  y: number;
  life: number;
  maxLife: number;
}

type SnowmanStep =
  | 'waiting'
  | 'walking_spot'
  | 'roll_base'
  | 'roll_mid'
  | 'add_head'
  | 'decorate'
  | 'cheer'
  | 'built';

export class SnowScene implements Scene {
  readonly id = 'light' as const;
  private backCtx!: CanvasRenderingContext2D;
  private frontCtx!: CanvasRenderingContext2D;
  private w = 1280;
  private h = 720;
  private intensity = 1;
  private time = 0;

  private readonly sprites = new SpriteCache();
  private readonly windOut = { fx: 0, fy: 0 };

  private flakes!: ParticlePool<Flake>;
  private frontFlakes!: ParticlePool<Flake>;
  private bursts!: ParticlePool<BurstDot>;
  private footprints!: ParticlePool<Footprint>;

  private snowAccum = 0.12;
  private snowmanState: SnowmanStep = 'waiting';
  private snowmanX = 140;
  private snowmanTimer = 0;
  private snowmanStepTimer = 0;
  private snowmanPop = 0;
  private snowmanBlink = 0;
  private snowmanWave = 0;
  private activeReqId: string | null = null;
  private rollingBallX = 0;
  private rollingBallR = 4;
  private mascotTrackX = 0;
  private lastFootprintX = -999;

  private nextChoreoAt = 55;
  private snowballActive = false;
  private snowballX = 0;
  private snowballY = 0;
  private snowballVx = 0;
  private snowballVy = 0;

  private lastEnv: SceneEnv | null = null;

  init(ctx: SceneInitContext): void {
    this.backCtx = ctx.backCtx;
    this.frontCtx = ctx.frontCtx;
    this.w = ctx.width;
    this.h = ctx.height;
    this.snowmanX = Math.max(110, Math.min(200, this.w * 0.14));

    this.flakes = new ParticlePool<Flake>(SNOW_CONFIG.maxFlakes, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      r: 2,
      layer: 0,
      phase: 0,
      alpha: 0.6,
    }));
    this.frontFlakes = new ParticlePool<Flake>(SNOW_CONFIG.maxFrontFlakes, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      r: 4,
      layer: 2,
      phase: 0,
      alpha: 0.75,
    }));
    this.bursts = new ParticlePool<BurstDot>(SNOW_CONFIG.maxBursts, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      life: 0,
      maxLife: 1,
      r: 2,
    }));
    this.footprints = new ParticlePool<Footprint>(SNOW_CONFIG.maxFootprints, () => ({
      active: false,
      x: 0,
      y: 0,
      life: 0,
      maxLife: 8,
    }));

    this.bakePineSprites();
    this.seedFlakes(50);
  }

  private bakePineSprites(): void {
    const configs = [
      { key: 'pine-left', h: 170, w: 96, seed: 101 },
      { key: 'pine-right', h: 190, w: 108, seed: 202 },
    ];
    for (const cfg of configs) {
      this.sprites.getOrCreate(cfg.key, cfg.w, cfg.h, (c, cw, ch) => {
        const rng = mulberry32(cfg.seed);
        const cx = cw * 0.5;
        // Trunk
        c.fillStyle = 'rgba(71, 85, 105, 0.55)';
        c.fillRect(cx - 5, ch - 26, 10, 26);

        // Layered snowy pine tiers
        const tiers = 5;
        for (let t = 0; t < tiers; t++) {
          const frac = t / (tiers - 1);
          const tierY = ch - 24 - frac * (ch - 52);
          const halfW = (cw * 0.44) * (1 - frac * 0.62);
          const tierH = 34 - frac * 10;

          c.fillStyle = 'rgba(51, 78, 96, 0.48)';
          c.beginPath();
          c.moveTo(cx, tierY - tierH);
          c.lineTo(cx + halfW, tierY);
          c.lineTo(cx - halfW, tierY);
          c.closePath();
          c.fill();

          // Snow cap on branch
          c.fillStyle = 'rgba(226, 238, 250, 0.72)';
          c.beginPath();
          c.moveTo(cx, tierY - tierH);
          c.lineTo(cx + halfW * 0.62, tierY - tierH * 0.36);
          c.quadraticCurveTo(cx, tierY - tierH * 0.5, cx - halfW * 0.62, tierY - tierH * 0.36);
          c.closePath();
          c.fill();
        }

        // String light bulbs (unlit base dots; glow drawn dynamically)
        for (let i = 0; i < 8; i++) {
          const bx = cx + (rng() - 0.5) * cw * 0.5;
          const by = ch * 0.25 + rng() * ch * 0.55;
          c.fillStyle = 'rgba(253, 224, 71, 0.35)';
          c.beginPath();
          c.arc(bx, by, 2, 0, Math.PI * 2);
          c.fill();
        }
      });
    }
  }

  private seedFlakes(count: number): void {
    for (let i = 0; i < count; i++) {
      const f = this.flakes.acquire();
      if (!f) break;
      const layer = (i % 3) as 0 | 1 | 2;
      f.x = Math.random() * this.w;
      f.y = Math.random() * this.h;
      f.layer = layer;
      f.r = layer === 0 ? 1.4 + Math.random() * 1.1 : layer === 1 ? 2.2 + Math.random() * 1.4 : 3.2 + Math.random() * 1.8;
      f.vy = (layer === 0 ? 22 : layer === 1 ? 38 : 54) + Math.random() * 14;
      f.vx = (Math.random() - 0.5) * 12;
      f.phase = Math.random() * Math.PI * 2;
      f.alpha = layer === 0 ? 0.35 : layer === 1 ? 0.55 : 0.78;
    }
  }

  resize(w: number, h: number): void {
    this.w = w;
    this.h = h;
    this.snowmanX = Math.max(100, Math.min(220, w * 0.14));
  }

  setIntensity(n: number): void {
    this.intensity = n;
  }

  onMascot(evt: MascotEvent): void {
    if (evt.type === 'scene_action_progress' && evt.requestId === this.activeReqId) {
      this.mascotTrackX = evt.x;
      if (Math.abs(evt.x - this.lastFootprintX) > 14) {
        this.lastFootprintX = evt.x;
        const fp = this.footprints.acquire();
        if (fp) {
          fp.x = evt.x + 24;
          fp.y = this.h - 4;
          fp.life = 0;
          fp.maxLife = 7;
        }
      }
      if (evt.action === 'build_snowman') {
        this.rollingBallX = evt.x + 28;
        this.rollingBallR = 5 + evt.progress * 11;
      }
    } else if (evt.type === 'scene_action_done' && evt.requestId === this.activeReqId) {
      this.activeReqId = null;
      if (!evt.completed && this.snowmanState !== 'built') {
        // Cancelled mid-build: reset cleanly
        this.snowmanState = 'waiting';
        this.snowmanTimer = 0;
        this.snowmanStepTimer = 0;
      } else if (evt.completed && evt.action === 'throw_snowball') {
        this.launchSnowball(evt.theme);
      }
    }
  }

  private launchSnowball(_theme: string): void {
    const env = this.lastEnv;
    if (!env) return;
    this.snowballActive = true;
    this.snowballX = this.mascotTrackX + 24;
    this.snowballY = this.h - 34;
    const tx = env.cursorActive ? env.cursorX : this.w * 0.5;
    const ty = env.cursorActive ? env.cursorY : this.h * 0.45;
    const dx = tx - this.snowballX;
    const dy = ty - this.snowballY;
    const dist = Math.max(40, Math.hypot(dx, dy));
    const speed = 460;
    this.snowballVx = (dx / dist) * speed;
    this.snowballVy = (dy / dist) * speed - 90;
  }

  private spawnSnowBurst(x: number, y: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const b = this.bursts.acquire();
      if (!b) break;
      const ang = Math.random() * Math.PI * 2;
      const spd = 40 + Math.random() * 140;
      b.x = x;
      b.y = y;
      b.vx = Math.cos(ang) * spd;
      b.vy = Math.sin(ang) * spd - 40;
      b.life = 0;
      b.maxLife = 0.5 + Math.random() * 0.4;
      b.r = 1.6 + Math.random() * 2.2;
    }
  }

  update(dt: number, env: SceneEnv): void {
    this.lastEnv = env;
    this.time = env.time;
    const scale = tierParticleScale(env.tier) * this.intensity * (1 + env.activityEnergy * 0.35);

    if (env.reducedMotion || env.tier === 'low') {
      return;
    }

    // Accumulate snow slowly (~2 minutes to reach cap)
    this.snowAccum = Math.min(1, this.snowAccum + dt / SNOW_CONFIG.accumulationSec);

    // Maintain flake count
    const targetFlakes = Math.min(SNOW_CONFIG.maxFlakes, Math.round(78 * scale));
    while (this.flakes.activeCount < targetFlakes) {
      const f = this.flakes.acquire();
      if (!f) break;
      const layer = (this.flakes.activeCount % 3) as 0 | 1 | 2;
      f.x = Math.random() * this.w;
      f.y = -10 - Math.random() * 40;
      f.layer = layer;
      f.r = layer === 0 ? 1.4 + Math.random() * 1.1 : layer === 1 ? 2.2 + Math.random() * 1.4 : 3.2 + Math.random() * 1.8;
      f.vy = (layer === 0 ? 22 : layer === 1 ? 38 : 54) + Math.random() * 14;
      f.vx = (Math.random() - 0.5) * 12;
      f.phase = Math.random() * Math.PI * 2;
      f.alpha = layer === 0 ? 0.35 : layer === 1 ? 0.55 : 0.78;
    }

    let trimmed = 0;
    this.flakes.forEachActive((f) => {
      if (this.flakes.activeCount - trimmed > targetFlakes) {
        this.flakes.release(f);
        trimmed++;
        return;
      }
      env.wind.sample(f.x, f.y, this.windOut, 'repel', 110, 85);
      const layerMult = f.layer === 0 ? 0.45 : f.layer === 1 ? 0.75 : 1.05;
      const sway = Math.sin(env.time * 1.4 + f.phase) * 14 * layerMult;
      f.x += (f.vx + sway + this.windOut.fx * layerMult * 0.65) * dt;
      f.y += (f.vy * (1 + env.activityEnergy * 0.28) + this.windOut.fy * 0.4) * dt;

      if (f.y > this.h + 8) {
        f.y = -8;
        f.x = Math.random() * this.w;
      }
      if (f.x < -12) f.x = this.w + 10;
      if (f.x > this.w + 12) f.x = -10;
    });

    // Rare big slow foreground flakes at ultra
    const targetFront = env.tier === 'ultra' ? Math.round(10 * this.intensity) : 0;
    while (this.frontFlakes.activeCount < targetFront) {
      const ff = this.frontFlakes.acquire();
      if (!ff) break;
      ff.x = Math.random() * this.w;
      ff.y = this.h * 0.86 + Math.random() * this.h * 0.14;
      ff.r = 4.2 + Math.random() * 2.4;
      ff.vy = 18 + Math.random() * 12;
      ff.vx = (Math.random() - 0.5) * 10;
      ff.phase = Math.random() * Math.PI * 2;
      ff.alpha = 0.55;
    }
    this.frontFlakes.forEachActive((ff) => {
      if (targetFront === 0) {
        this.frontFlakes.release(ff);
        return;
      }
      ff.x += (ff.vx + Math.sin(env.time + ff.phase) * 10 + env.wind.globalX * 0.3) * dt;
      ff.y += ff.vy * dt;
      if (ff.y > this.h + 10) {
        ff.y = this.h * 0.86;
        ff.x = Math.random() * this.w;
      }
    });

    // Update bursts & footprints
    this.bursts.forEachActive((b) => {
      b.life += dt;
      if (b.life >= b.maxLife) {
        this.bursts.release(b);
        return;
      }
      b.vy += 260 * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
    });

    this.footprints.forEachActive((fp) => {
      fp.life += dt;
      if (fp.life >= fp.maxLife) this.footprints.release(fp);
    });

    // Snowball flight
    if (this.snowballActive) {
      this.snowballVy += 320 * dt;
      this.snowballX += this.snowballVx * dt;
      this.snowballY += this.snowballVy * dt;
      const distCursor = env.cursorActive
        ? Math.hypot(this.snowballX - env.cursorX, this.snowballY - env.cursorY)
        : 999;
      if (distCursor < 24 || this.snowballY > this.h || this.snowballX < 0 || this.snowballX > this.w) {
        this.snowballActive = false;
        this.spawnSnowBurst(this.snowballX, Math.min(this.h - 10, this.snowballY), 18);
      }
    }

    // Snowman choreography state machine
    this.updateSnowmanStateMachine(dt, env);
  }

  private updateSnowmanStateMachine(dt: number, env: SceneEnv): void {
    if (!env.mascotJoinsIn) return;

    if (this.snowmanState === 'waiting') {
      this.snowmanTimer += dt;
      if (this.snowmanTimer >= SNOW_CONFIG.snowmanDelaySec) {
        this.snowmanState = 'walking_spot';
        this.snowmanStepTimer = 0;
        const reqId = `snow-build-${Math.round(env.time * 1000)}`;
        this.activeReqId = reqId;
        mascotBus.emit({
          type: 'scene_action_request',
          requestId: reqId,
          theme: 'light',
          action: 'build_snowman',
          targetX: this.snowmanX + 34,
          targetY: this.h,
          durationMs: 22000,
          say: 'Let’s build a snowman!',
        });
      }
      return;
    }

    if (this.snowmanState === 'built') {
      this.snowmanBlink = Math.max(0, this.snowmanBlink - dt);
      if (Math.random() < dt * 0.25) this.snowmanBlink = 0.16;

      if (env.cursorActive && Math.hypot(env.cursorX - this.snowmanX, env.cursorY - (this.h - 46)) < 95) {
        this.snowmanWave = Math.min(1, this.snowmanWave + dt * 4);
      } else {
        this.snowmanWave = Math.max(0, this.snowmanWave - dt * 2.5);
      }

      // Occasional idle snow angel or snowball throw
      this.nextChoreoAt -= dt;
      if (this.nextChoreoAt <= 0 && !this.activeReqId) {
        this.nextChoreoAt =
          SNOW_CONFIG.choreoCooldownMin +
          Math.random() * (SNOW_CONFIG.choreoCooldownMax - SNOW_CONFIG.choreoCooldownMin);
        const roll = Math.random();
        const action = roll < 0.4 ? 'throw_snowball' : roll < 0.75 ? 'snow_angel' : 'chat_snowman';
        const reqId = `snow-${action}-${Math.round(env.time * 1000)}`;
        this.activeReqId = reqId;
        mascotBus.emit({
          type: 'scene_action_request',
          requestId: reqId,
          theme: 'light',
          action,
          targetX: action === 'chat_snowman' ? this.snowmanX + 44 : Math.max(80, this.w * 0.55),
          targetY: this.h,
          durationMs: action === 'throw_snowball' ? 1400 : 3400,
          say: action === 'chat_snowman' ? 'Looking frosty!' : undefined,
        });
      }
      return;
    }

    // Advance build stages smoothly
    this.snowmanStepTimer += dt;
    this.snowmanPop = Math.min(1, this.snowmanPop + dt * 3.2);

    const stepDurations: Record<Exclude<SnowmanStep, 'waiting' | 'built'>, number> = {
      walking_spot: 3.5,
      roll_base: 4.5,
      roll_mid: 4.5,
      add_head: 3.5,
      decorate: 4.0,
      cheer: 2.5,
    };
    const nextMap: Record<Exclude<SnowmanStep, 'waiting' | 'built'>, SnowmanStep> = {
      walking_spot: 'roll_base',
      roll_base: 'roll_mid',
      roll_mid: 'add_head',
      add_head: 'decorate',
      decorate: 'cheer',
      cheer: 'built',
    };

    const cur = this.snowmanState as Exclude<SnowmanStep, 'waiting' | 'built'>;
    if (this.snowmanStepTimer >= stepDurations[cur]) {
      this.snowmanState = nextMap[cur];
      this.snowmanStepTimer = 0;
      this.snowmanPop = 0;
    }
  }

  drawBack(): void {
    const ctx = this.backCtx;
    const w = this.w;
    const h = this.h;
    const env = this.lastEnv;
    const tier = env?.tier ?? 'high';

    // Soft winter sky wash so white snow & flakes have crisp contrast against light theme
    const skyWash = ctx.createLinearGradient(0, 0, 0, h);
    skyWash.addColorStop(0, 'rgba(147, 197, 253, 0.16)');
    skyWash.addColorStop(0.55, 'rgba(219, 234, 254, 0.06)');
    skyWash.addColorStop(1, 'rgba(147, 197, 253, 0.18)');
    ctx.fillStyle = skyWash;
    ctx.fillRect(0, 0, w, h);

    // Subtle winter sky glow + ultra aurora + faint moon
    if (tier === 'ultra') {
      const grad = ctx.createLinearGradient(0, 0, w, h * 0.38);
      grad.addColorStop(0, 'rgba(56, 189, 248, 0.14)');
      grad.addColorStop(0.5, 'rgba(52, 211, 153, 0.12)');
      grad.addColorStop(1, 'rgba(167, 139, 250, 0.08)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(0, h * 0.14);
      for (let x = 0; x <= w; x += 48) {
        const y = h * 0.12 + Math.sin(x * 0.008 + this.time * 0.4) * 18 + Math.cos(x * 0.015 - this.time * 0.25) * 10;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, 0);
      ctx.lineTo(0, 0);
      ctx.closePath();
      ctx.fill();

      // Faint winter moon
      ctx.fillStyle = 'rgba(59, 130, 246, 0.22)';
      ctx.beginPath();
      ctx.arc(w * 0.84, h * 0.15, 24, 0, Math.PI * 2);
      ctx.fill();
    }

    // Pine trees at left and right edges
    const leftPine = this.sprites.getOrCreate('pine-left', 96, 170, () => {});
    const rightPine = this.sprites.getOrCreate('pine-right', 108, 190, () => {});
    ctx.drawImage(leftPine, 10, h - leftPine.height - 6);
    ctx.drawImage(rightPine, w - rightPine.width - 12, h - rightPine.height - 6);

    // Twinkling festive string lights on trees
    if (tier !== 'low') {
      const colors = ['#F59E0B', '#EF4444', '#38BDF8', '#22C55E'];
      for (let i = 0; i < 6; i++) {
        const tw = 0.4 + 0.6 * Math.abs(Math.sin(this.time * 2.2 + i * 1.3));
        ctx.fillStyle = colors[i % colors.length];
        ctx.globalAlpha = tw * 0.72;
        ctx.beginPath();
        ctx.arc(42 + ((i * 17) % 36), h - 130 + i * 18, 2.4, 0, Math.PI * 2);
        ctx.arc(w - 78 + ((i * 19) % 42), h - 145 + i * 20, 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    // Parallax falling snow (crisp icy-blue contrast against white background)
    this.flakes.forEachActive((f) => {
      ctx.fillStyle =
        f.layer === 2
          ? `rgba(37, 99, 235, ${(f.alpha * 0.72).toFixed(2)})`
          : f.layer === 1
          ? `rgba(59, 130, 246, ${(f.alpha * 0.65).toFixed(2)})`
          : `rgba(96, 165, 250, ${(f.alpha * 0.55).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
      if (f.layer === 2) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.beginPath();
        ctx.arc(f.x - f.r * 0.25, f.y - f.r * 0.25, f.r * 0.45, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    // Snowball + bursts
    if (this.snowballActive) {
      ctx.fillStyle = '#E0F2FE';
      ctx.beginPath();
      ctx.arc(this.snowballX, this.snowballY, 5, 0, Math.PI * 2);
      ctx.fill();
    }
    this.bursts.forEachActive((b) => {
      const a = 1 - b.life / b.maxLife;
      ctx.fillStyle = `rgba(186, 230, 253, ${a.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  drawFront(): void {
    const ctx = this.frontCtx;
    const w = this.w;
    const h = this.h;
    const env = this.lastEnv;
    const tier = env?.tier ?? 'high';

    // 1. Accumulating soft snow hills along bottom (<= 14% height)
    const hillH = 8 + this.snowAccum * SNOW_CONFIG.maxSnowHeight;
    ctx.fillStyle = 'rgba(219, 234, 254, 0.92)';
    ctx.strokeStyle = 'rgba(59, 130, 246, 0.42)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w; x += 36) {
      const wave = Math.sin(x * 0.012) * 5 + Math.cos(x * 0.025) * 3;
      ctx.lineTo(x, h - hillH + wave);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Sparkle glints on snow
    if (tier !== 'low') {
      for (let i = 0; i < 10; i++) {
        const sx = ((i * 137 + 41) % Math.max(100, w - 20)) + 10;
        const sy = h - hillH * 0.55 + Math.sin(i * 2.1) * 4;
        const gl = Math.max(0, Math.sin(this.time * 3.1 + i * 1.9));
        if (gl > 0.6) {
          ctx.fillStyle = `rgba(255, 255, 255, ${(gl * 0.9).toFixed(2)})`;
          ctx.fillRect(sx, sy, 2.5, 2.5);
        }
      }
    }

    // Footprints in the snow
    this.footprints.forEachActive((fp) => {
      const a = 0.4 * (1 - fp.life / fp.maxLife);
      ctx.fillStyle = `rgba(148, 163, 184, ${a.toFixed(2)})`;
      ctx.beginPath();
      ctx.ellipse(fp.x, fp.y - 2, 4, 2, 0, 0, Math.PI * 2);
      ctx.fill();
    });

    // 2. Snowman (built progressively by mascot)
    this.drawSnowman(ctx);

    // 3. Ledge snow caps + tiny icicles (high/ultra only)
    if (env?.ledgeDecorations && env.ledges.length > 0) {
      for (const ledge of env.ledges) {
        ctx.fillStyle = 'rgba(219, 234, 254, 0.94)';
        ctx.strokeStyle = 'rgba(59, 130, 246, 0.45)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(ledge.x1, ledge.y - 3, ledge.width, 4.5, 2);
        ctx.fill();
        ctx.stroke();

        // Small icicles every ~42px
        ctx.fillStyle = 'rgba(96, 165, 250, 0.72)';
        for (let ix = ledge.x1 + 14; ix < ledge.x2 - 14; ix += 42) {
          const ih = 4 + ((ix * 7) % 4);
          ctx.beginPath();
          ctx.moveTo(ix - 2, ledge.y + 1);
          ctx.lineTo(ix + 2, ledge.y + 1);
          ctx.lineTo(ix, ledge.y + 1 + ih);
          ctx.closePath();
          ctx.fill();
        }
      }
    }

    // 4. Ultra foreground flakes (bottom 14%)
    this.frontFlakes.forEachActive((ff) => {
      ctx.fillStyle = `rgba(224, 242, 254, ${ff.alpha})`;
      ctx.beginPath();
      ctx.arc(ff.x, ff.y, ff.r, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  private drawSnowman(ctx: CanvasRenderingContext2D): void {
    const st = this.snowmanState;
    if (st === 'waiting' || st === 'walking_spot') return;

    const sx = this.snowmanX;
    const baseY = this.h - 14;
    const pop = easeOutBack(clamp(this.snowmanPop, 0, 1));

    // Rolling snowball while mascot pushes it
    if ((st === 'roll_base' || st === 'roll_mid') && this.rollingBallX > 0) {
      ctx.fillStyle = '#F8FAFC';
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.5)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(this.rollingBallX, this.h - this.rollingBallR - 4, this.rollingBallR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    const drawBall = (x: number, y: number, r: number, scale = 1) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(scale, scale);
      ctx.fillStyle = '#F8FAFC';
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    };

    // Base ball
    const hasBase = st !== 'roll_base';
    if (hasBase) {
      drawBall(sx, baseY - 12, 16, st === 'roll_mid' ? pop : 1);
    }

    // Middle ball
    const hasMid = st === 'add_head' || st === 'decorate' || st === 'cheer' || st === 'built';
    if (hasMid) {
      drawBall(sx, baseY - 34, 12, st === 'add_head' ? pop : 1);
    }

    // Head
    const hasHead = st === 'decorate' || st === 'cheer' || st === 'built';
    if (hasHead) {
      drawBall(sx, baseY - 52, 9, st === 'decorate' ? pop : 1);
    }

    // Decorations (arms, scarf, carrot nose, coal eyes, top hat)
    if (st === 'cheer' || st === 'built') {
      const decScale = st === 'cheer' ? pop : 1;
      ctx.save();
      ctx.translate(sx, baseY);
      ctx.scale(decScale, decScale);

      // Stick arms (right arm waves when cursor is near!)
      ctx.strokeStyle = '#78350F';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-11, -35);
      ctx.lineTo(-22, -42);
      ctx.moveTo(11, -35);
      const waveY = -42 - this.snowmanWave * Math.sin(this.time * 10) * 6;
      ctx.lineTo(22, waveY);
      ctx.stroke();

      // Scarf
      ctx.fillStyle = '#DC2626';
      ctx.fillRect(-9, -44, 18, 4);
      ctx.fillRect(3, -40, 4, 8);

      // Coal buttons
      ctx.fillStyle = '#1E293B';
      ctx.fillRect(-1.5, -36, 3, 3);
      ctx.fillRect(-1.5, -29, 3, 3);

      // Eyes (blink!)
      if (this.snowmanBlink <= 0) {
        ctx.fillRect(-4, -55, 2, 2);
        ctx.fillRect(2, -55, 2, 2);
      } else {
        ctx.fillRect(-4, -54, 2, 1);
        ctx.fillRect(2, -54, 2, 1);
      }

      // Carrot nose
      ctx.fillStyle = '#F97316';
      ctx.beginPath();
      ctx.moveTo(0, -53);
      ctx.lineTo(7, -51.5);
      ctx.lineTo(0, -50);
      ctx.closePath();
      ctx.fill();

      // Top hat
      ctx.fillStyle = '#1E293B';
      ctx.fillRect(-11, -61, 22, 3);
      ctx.fillRect(-7, -71, 14, 10);
      ctx.fillStyle = '#DC2626';
      ctx.fillRect(-7, -63, 14, 2);

      // Snow settled on hat
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(-6, -72, 12, 2);

      ctx.restore();
    }
  }

  getParticleCount(): number {
    return (
      this.flakes.activeCount +
      this.frontFlakes.activeCount +
      this.bursts.activeCount +
      this.footprints.activeCount
    );
  }

  destroy(): void {
    this.activeReqId = null;
    this.flakes.clear();
    this.frontFlakes.clear();
    this.bursts.clear();
    this.footprints.clear();
    this.sprites.clear();
  }
}
