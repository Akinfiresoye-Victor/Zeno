import { mascotBus } from '../../mascot/bus';
import type { MascotEvent } from '../../mascot/types';
import { ParticlePool } from '../systems/ParticlePool';
import { SpriteCache } from '../systems/SpriteCache';
import type { Scene, SceneEnv, SceneInitContext } from '../types';
import { clamp, easeOutBack, easeOutCubic, mulberry32, tierParticleScale } from './baseScene';

const FOREST_CONFIG = {
  treeCount: 9,
  maxSprouts: 28,
  maxLeaves: 44,
  maxFireflies: 24,
  maxButterflies: 4,
  choreoCooldownMin: 45,
  choreoCooldownMax: 100,
};

interface TreeDef {
  xFrac: number;
  layer: 0 | 1 | 2;
  height: number;
  width: number;
  delay: number;
  growSec: number;
  seed: number;
  spriteKey: string;
}

interface Sprout {
  xFrac: number;
  kind: 'grass' | 'fern' | 'mushroom' | 'flower';
  hue: string;
  growth: number; // 0..1
  age: number;
  maxAge: number;
  withering: boolean;
}

interface Leaf {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vRot: number;
  phase: number;
  color: string;
}

interface Firefly {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  phase: number;
}

interface Butterfly {
  x: number;
  y: number;
  vx: number;
  vy: number;
  phase: number;
  color: string;
}

interface Bird {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  phase: number;
}

export class ForestScene implements Scene {
  readonly id = 'forest' as const;
  private backCtx!: CanvasRenderingContext2D;
  private frontCtx!: CanvasRenderingContext2D;
  private w = 1280;
  private h = 720;
  private intensity = 1;
  private time = 0;
  private entryTime = 0;

  private readonly sprites = new SpriteCache();
  private readonly windOut = { fx: 0, fy: 0 };

  private trees: TreeDef[] = [];
  private sprouts: Sprout[] = [];
  private leaves!: ParticlePool<Leaf>;
  private fireflies!: ParticlePool<Firefly>;
  private butterflies: Butterfly[] = [];
  private bird: Bird = { active: false, x: 0, y: 0, vx: 65, phase: 0 };
  private nextBirdAt = 14;

  // Mascot sapling & watering
  private sapling: { active: boolean; x: number; growth: number } = { active: false, x: 220, growth: 0 };
  private waterBoost = 0;
  private nextChoreoAt = 16;
  private activeReqId: string | null = null;
  private lastEnv: SceneEnv | null = null;

  init(ctx: SceneInitContext): void {
    this.backCtx = ctx.backCtx;
    this.frontCtx = ctx.frontCtx;
    this.w = ctx.width;
    this.h = ctx.height;
    this.entryTime = 0;

    const sessionSeed = Math.floor(Math.random() * 100000);
    const rng = mulberry32(sessionSeed);

    this.trees = [];
    for (let i = 0; i < FOREST_CONFIG.treeCount; i++) {
      const layer = (i % 3) as 0 | 1 | 2;
      const height = (layer === 0 ? 220 : layer === 1 ? 185 : 155) + rng() * 55;
      const width = 95 + rng() * 35;
      const spriteKey = `tree-${layer}-${i}`;
      const seed = Math.floor(rng() * 100000);
      this.trees.push({
        xFrac: (i + 0.3 + rng() * 0.4) / FOREST_CONFIG.treeCount,
        layer,
        height,
        width,
        delay: layer * 0.45 + rng() * 1.1,
        growSec: 2.6 + rng() * 1.6,
        seed,
        spriteKey,
      });
      this.bakeTreeSprite(spriteKey, Math.round(width), Math.round(height), layer, seed);
    }

    this.sprouts = [];
    for (let i = 0; i < 14; i++) {
      this.sprouts.push(this.makeSprout(rng(), i < 8 ? 0.5 + rng() * 0.5 : 0.05));
    }

    this.leaves = new ParticlePool<Leaf>(FOREST_CONFIG.maxLeaves, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      rot: 0,
      vRot: 0,
      phase: 0,
      color: '#4ADE80',
    }));

    this.fireflies = new ParticlePool<Firefly>(FOREST_CONFIG.maxFireflies, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      phase: 0,
    }));

    const bfColors = ['#FDE047', '#F472B6', '#38BDF8', '#FB923C'];
    this.butterflies = Array.from({ length: FOREST_CONFIG.maxButterflies }, (_, idx) => ({
      x: (0.2 + idx * 0.2) * this.w,
      y: this.h - 45 - idx * 8,
      vx: (idx % 2 === 0 ? 1 : -1) * 26,
      vy: 0,
      phase: idx * 1.7,
      color: bfColors[idx % bfColors.length],
    }));
  }

  private makeSprout(xFrac: number, initialGrowth = 0): Sprout {
    const kinds: Sprout['kind'][] = ['grass', 'grass', 'fern', 'flower', 'mushroom'];
    const kind = kinds[Math.floor(Math.random() * kinds.length)];
    const flowerColors = ['#F472B6', '#FBBF24', '#A78BFA', '#38BDF8'];
    return {
      xFrac,
      kind,
      hue: kind === 'flower' ? flowerColors[Math.floor(Math.random() * flowerColors.length)] : '#4ADE80',
      growth: initialGrowth,
      age: 0,
      maxAge: 28 + Math.random() * 24,
      withering: false,
    };
  }

  private bakeTreeSprite(key: string, w: number, h: number, layer: 0 | 1 | 2, seed: number): void {
    this.sprites.getOrCreate(key, w, h, (c, cw, ch) => {
      const rng = mulberry32(seed);
      const cx = cw * 0.5;
      const trunkTone = layer === 0 ? 'rgba(20, 42, 30, 0.45)' : layer === 1 ? 'rgba(28, 56, 38, 0.58)' : 'rgba(38, 72, 48, 0.72)';
      const leafTones =
        layer === 0
          ? ['rgba(22, 101, 52, 0.36)', 'rgba(21, 128, 61, 0.32)']
          : layer === 1
          ? ['rgba(22, 163, 74, 0.42)', 'rgba(34, 197, 94, 0.35)']
          : ['rgba(74, 222, 128, 0.40)', 'rgba(52, 211, 153, 0.35)'];

      // Trunk + branches
      c.fillStyle = trunkTone;
      c.beginPath();
      c.moveTo(cx - 7, ch);
      c.lineTo(cx - 3, ch * 0.36);
      c.lineTo(cx + 3, ch * 0.36);
      c.lineTo(cx + 7, ch);
      c.closePath();
      c.fill();

      c.strokeStyle = trunkTone;
      c.lineWidth = 3;
      c.beginPath();
      c.moveTo(cx, ch * 0.55);
      c.lineTo(cx - cw * 0.22, ch * 0.35);
      c.moveTo(cx, ch * 0.48);
      c.lineTo(cx + cw * 0.22, ch * 0.3);
      c.stroke();

      // Layered canopy puffs
      for (let i = 0; i < 6; i++) {
        const px = cx + (rng() - 0.5) * cw * 0.44;
        const py = ch * (0.2 + rng() * 0.28);
        const r = 18 + rng() * 16;
        c.fillStyle = leafTones[i % leafTones.length];
        c.beginPath();
        c.arc(px, py, r, 0, Math.PI * 2);
        c.fill();
      }
    });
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
      if (evt.completed && evt.action === 'water_plants') {
        this.waterBoost = 6.0;
      } else if (evt.completed && evt.action === 'plant_sapling') {
        this.sapling = { active: true, x: clamp(this.w * 0.28, 120, this.w - 120), growth: 0.05 };
      }
    }
  }

  update(dt: number, env: SceneEnv): void {
    this.lastEnv = env;
    this.time = env.time;
    const isStatic = env.reducedMotion || env.tier === 'low';
    if (isStatic) {
      this.entryTime = 10; // Show full grown forest in static mode
      return;
    }

    this.entryTime += dt;
    this.waterBoost = Math.max(0, this.waterBoost - dt);
    const scale = tierParticleScale(env.tier) * this.intensity * (1 + env.activityEnergy * 0.3);

    // Grow sprouts & recycle oldest
    const sproutRate = (this.waterBoost > 0 ? 0.55 : 0.14) * dt;
    for (let i = 0; i < this.sprouts.length; i++) {
      const sp = this.sprouts[i];
      sp.age += dt;
      if (!sp.withering) {
        sp.growth = Math.min(1, sp.growth + sproutRate);
        if (sp.age > sp.maxAge) sp.withering = true;
      } else {
        sp.growth -= dt * 0.25;
        if (sp.growth <= 0) {
          this.sprouts[i] = this.makeSprout(Math.random(), 0.02);
        }
      }
    }
    if (this.sprouts.length < FOREST_CONFIG.maxSprouts && Math.random() < dt * 0.45) {
      this.sprouts.push(this.makeSprout(Math.random(), 0.02));
    }

    // Sapling growth (~20s)
    if (this.sapling.active && this.sapling.growth < 1) {
      this.sapling.growth = Math.min(1, this.sapling.growth + dt / 20);
    }

    // Drifting leaves
    const targetLeaves = Math.min(FOREST_CONFIG.maxLeaves, Math.round(18 * scale));
    while (this.leaves.activeCount < targetLeaves) {
      const lf = this.leaves.acquire();
      if (!lf) break;
      lf.x = Math.random() * this.w;
      lf.y = -12 - Math.random() * 60;
      lf.vx = 18 + Math.random() * 24;
      lf.vy = 20 + Math.random() * 18;
      lf.rot = Math.random() * Math.PI * 2;
      lf.vRot = (Math.random() - 0.5) * 3;
      lf.phase = Math.random() * Math.PI * 2;
      lf.color = Math.random() < 0.7 ? '#4ADE80' : Math.random() < 0.5 ? '#A3E635' : '#FBBF24';
    }
    this.leaves.forEachActive((lf) => {
      if (this.leaves.activeCount > targetLeaves) {
        this.leaves.release(lf);
        return;
      }
      env.wind.sample(lf.x, lf.y, this.windOut, 'repel', 100, 75);
      lf.x += (lf.vx + this.windOut.fx * 0.7 + Math.sin(env.time * 2 + lf.phase) * 14) * dt;
      lf.y += (lf.vy + Math.cos(env.time * 1.5 + lf.phase) * 6) * dt;
      lf.rot += lf.vRot * dt;
      if (lf.y > this.h + 12 || lf.x > this.w + 20) {
        lf.x = -10;
        lf.y = Math.random() * this.h * 0.65;
      }
    });

    // Butterflies
    const activeBf = env.tier === 'medium' ? 1 : env.tier === 'high' ? 2 : 4;
    for (let i = 0; i < activeBf; i++) {
      const bf = this.butterflies[i];
      bf.x += bf.vx * dt;
      bf.y = this.h - 32 - Math.sin(env.time * 2.4 + bf.phase) * 18;
      if (bf.x < 30 || bf.x > this.w - 30) bf.vx *= -1;
    }

    // Occasional bird
    if (!this.bird.active) {
      this.nextBirdAt -= dt;
      if (this.nextBirdAt <= 0) {
        this.bird.active = true;
        this.bird.x = -20;
        this.bird.y = this.h * (0.12 + Math.random() * 0.2);
        this.bird.vx = 75 + Math.random() * 35;
        this.nextBirdAt = 22 + Math.random() * 25;
      }
    } else {
      this.bird.x += this.bird.vx * dt;
      this.bird.y += Math.sin(env.time * 3) * 8 * dt;
      if (this.bird.x > this.w + 30) this.bird.active = false;
    }

    // Ultra fireflies attracted gently to cursor
    const targetFf = env.tier === 'ultra' ? Math.round(16 * this.intensity * (1 + env.activityEnergy * 0.4)) : 0;
    while (this.fireflies.activeCount < targetFf) {
      const ff = this.fireflies.acquire();
      if (!ff) break;
      ff.x = Math.random() * this.w;
      ff.y = this.h * (0.35 + Math.random() * 0.6);
      ff.vx = (Math.random() - 0.5) * 18;
      ff.vy = (Math.random() - 0.5) * 14;
      ff.phase = Math.random() * Math.PI * 2;
    }
    this.fireflies.forEachActive((ff) => {
      if (targetFf === 0) {
        this.fireflies.release(ff);
        return;
      }
      env.wind.sample(ff.x, ff.y, this.windOut, 'attract', 160, 40);
      ff.x += (ff.vx + this.windOut.fx * 0.35 + Math.sin(env.time * 1.4 + ff.phase) * 10) * dt;
      ff.y += (ff.vy + this.windOut.fy * 0.35 + Math.cos(env.time * 1.1 + ff.phase) * 8) * dt;
      if (ff.x < 10 || ff.x > this.w - 10) ff.vx *= -1;
      if (ff.y < this.h * 0.2 || ff.y > this.h - 14) ff.vy *= -1;
    });

    // Mascot choreography
    if (env.mascotJoinsIn && !this.activeReqId) {
      this.nextChoreoAt -= dt;
      if (this.nextChoreoAt <= 0) {
        this.nextChoreoAt =
          FOREST_CONFIG.choreoCooldownMin +
          Math.random() * (FOREST_CONFIG.choreoCooldownMax - FOREST_CONFIG.choreoCooldownMin);
        const roll = Math.random();
        const action = !this.sapling.active && roll < 0.45
          ? 'plant_sapling'
          : roll < 0.72
          ? 'water_plants'
          : roll < 0.88
          ? 'chase_butterfly'
          : 'rest_tree';
        const reqId = `forest-${action}-${Math.round(env.time * 1000)}`;
        this.activeReqId = reqId;
        mascotBus.emit({
          type: 'scene_action_request',
          requestId: reqId,
          theme: 'forest',
          action,
          targetX: action === 'plant_sapling' ? clamp(this.w * 0.28, 120, this.w - 120) : Math.max(90, this.w * 0.45),
          targetY: this.h,
          durationMs: 3600,
          say: action === 'plant_sapling' ? 'Growing a new sapling!' : action === 'water_plants' ? 'Watering the sprouts!' : undefined,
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

    // God rays through canopy (high/ultra)
    if (tier === 'high' || tier === 'ultra') {
      ctx.save();
      for (let i = 0; i < 3; i++) {
        const rx = w * (0.2 + i * 0.28) + Math.sin(this.time * 0.18 + i) * 35;
        const grad = ctx.createLinearGradient(rx, 0, rx + 90, h * 0.85);
        grad.addColorStop(0, 'rgba(167, 243, 208, 0.08)');
        grad.addColorStop(1, 'rgba(167, 243, 208, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(rx - 28, 0);
        ctx.lineTo(rx + 42, 0);
        ctx.lineTo(rx + 150, h * 0.88);
        ctx.lineTo(rx + 25, h * 0.88);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    // Growing trees with wind sway
    for (const tr of this.trees) {
      const p = clamp((this.entryTime - tr.delay) / tr.growSec, 0, 1);
      if (p <= 0) continue;
      const eased = easeOutCubic(p);
      const sprite = this.sprites.getOrCreate(tr.spriteKey, Math.round(tr.width), Math.round(tr.height), () => {});
      const x = tr.xFrac * w;
      const sway = Math.sin(this.time * 0.9 + tr.seed) * (0.015 + tr.layer * 0.008) + ((env?.wind.globalX ?? 0) * 0.0005);

      ctx.save();
      ctx.translate(x, h);
      ctx.rotate(sway);
      ctx.scale(0.65 + 0.35 * eased, eased);
      ctx.drawImage(sprite, -sprite.width * 0.5, -sprite.height);
      ctx.restore();
    }

    // Bird silhouette
    if (this.bird.active) {
      const flap = Math.sin(this.time * 12) * 4;
      ctx.strokeStyle = 'rgba(167, 243, 208, 0.55)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(this.bird.x - 8, this.bird.y + flap);
      ctx.quadraticCurveTo(this.bird.x - 3, this.bird.y - 3, this.bird.x, this.bird.y);
      ctx.quadraticCurveTo(this.bird.x + 3, this.bird.y - 3, this.bird.x + 8, this.bird.y + flap);
      ctx.stroke();
    }

    // Drifting leaves
    this.leaves.forEachActive((lf) => {
      ctx.save();
      ctx.translate(lf.x, lf.y);
      ctx.rotate(lf.rot);
      ctx.fillStyle = lf.color;
      ctx.globalAlpha = 0.52;
      ctx.beginPath();
      ctx.ellipse(0, 0, 4.5, 2.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });

    // Ultra fireflies
    this.fireflies.forEachActive((ff) => {
      const pulse = 0.35 + 0.65 * Math.abs(Math.sin(this.time * 2.6 + ff.phase));
      ctx.fillStyle = `rgba(217, 249, 157, ${(pulse * 0.85).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(ff.x, ff.y, 2.4, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  drawFront(): void {
    const ctx = this.frontCtx;
    const w = this.w;
    const h = this.h;
    const env = this.lastEnv;
    const tier = env?.tier ?? 'high';

    // Bottom moss & grass strip
    ctx.fillStyle = 'rgba(20, 83, 45, 0.55)';
    ctx.fillRect(0, h - 6, w, 6);

    // Sprouting grass, ferns, mushrooms, flowers
    for (const sp of this.sprouts) {
      const x = sp.xFrac * w;
      const s = easeOutBack(clamp(sp.growth, 0, 1));
      if (s <= 0.05) continue;
      ctx.save();
      ctx.translate(x, h - 4);
      ctx.scale(s, s);
      if (sp.kind === 'grass' || sp.kind === 'fern') {
        ctx.strokeStyle = 'rgba(74, 222, 128, 0.72)';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(-4, -10, -7, -16);
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(3, -12, 6, -18);
        ctx.stroke();
      } else if (sp.kind === 'mushroom') {
        ctx.fillStyle = '#E2E8F0';
        ctx.fillRect(-1.5, -7, 3, 7);
        ctx.fillStyle = '#F87171';
        ctx.beginPath();
        ctx.arc(0, -7, 5, Math.PI, 0);
        ctx.fill();
      } else {
        ctx.strokeStyle = '#22C55E';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, -14);
        ctx.stroke();
        ctx.fillStyle = sp.hue;
        ctx.beginPath();
        ctx.arc(0, -15, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Mascot-planted sapling
    if (this.sapling.active) {
      const sc = 0.35 + 0.85 * this.sapling.growth;
      ctx.save();
      ctx.translate(this.sapling.x, h - 4);
      ctx.scale(sc, sc);
      ctx.fillStyle = '#78350F';
      ctx.fillRect(-2, -26, 4, 26);
      ctx.fillStyle = 'rgba(74, 222, 128, 0.82)';
      ctx.beginPath();
      ctx.arc(0, -30, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Butterflies
    if (tier !== 'low') {
      const activeBf = tier === 'medium' ? 1 : tier === 'high' ? 2 : 4;
      for (let i = 0; i < activeBf; i++) {
        const bf = this.butterflies[i];
        const wing = 2 + Math.abs(Math.sin(this.time * 14 + bf.phase)) * 3.5;
        ctx.fillStyle = bf.color;
        ctx.beginPath();
        ctx.ellipse(bf.x - 2, bf.y, wing, 2.2, -0.3, 0, Math.PI * 2);
        ctx.ellipse(bf.x + 2, bf.y, wing, 2.2, 0.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Ledge moss/ivy/tiny flowers (high/ultra)
    if (env?.ledgeDecorations && env.ledges.length > 0) {
      for (const ledge of env.ledges) {
        ctx.fillStyle = 'rgba(34, 197, 94, 0.48)';
        ctx.beginPath();
        ctx.roundRect(ledge.x1, ledge.y - 2, ledge.width, 3.5, 1.5);
        ctx.fill();

        for (let fx = ledge.x1 + 18; fx < ledge.x2 - 18; fx += 54) {
          ctx.fillStyle = fx % 108 === 0 ? '#F472B6' : '#FBBF24';
          ctx.beginPath();
          ctx.arc(fx, ledge.y - 3, 2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  getParticleCount(): number {
    return this.leaves.activeCount + this.fireflies.activeCount + this.sprouts.length;
  }

  destroy(): void {
    this.activeReqId = null;
    this.leaves.clear();
    this.fireflies.clear();
    this.sprites.clear();
  }
}
