import type { MascotEvent, SceneGroundInfo } from '../mascot/types';
import type { PerformanceMode } from '../ui/lite';
import type { Theme } from '../ui/theme';
import type { WindField } from './systems/WindField';

export interface LedgeRect {
  x1: number;
  x2: number;
  y: number;
  width: number;
}

export interface SceneInitContext {
  backCtx: CanvasRenderingContext2D;
  frontCtx: CanvasRenderingContext2D;
  width: number;
  height: number;
  dpr: number;
}

export interface SceneEnv {
  width: number;
  height: number;
  dpr: number;
  time: number;
  tier: PerformanceMode;
  intensity: number;
  reducedMotion: boolean;
  mascotJoinsIn: boolean;
  ledgeDecorations: boolean;
  activityEnergy: number;
  cursorX: number;
  cursorY: number;
  cursorActive: boolean;
  wind: WindField;
  ledges: readonly LedgeRect[];
  ground: SceneGroundInfo;
}

export interface Scene {
  readonly id: Theme;
  init(ctx: SceneInitContext): void;
  resize(w: number, h: number, dpr: number): void;
  update(dt: number, env: SceneEnv): void;
  drawBack(): void;
  drawFront(): void;
  onMascot(evt: MascotEvent): void;
  setIntensity(n: number): void;
  destroy(): void;
  getParticleCount?(): number;
}

export type SceneFactory = () => Scene;
