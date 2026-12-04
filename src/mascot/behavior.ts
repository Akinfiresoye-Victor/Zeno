import { ActivityLevel, MascotContextSnapshot, MascotState } from './types';

export type BehaviorAction =
  | 'idle'
  | 'walk'
  | 'hop'
  | 'sit'
  | 'hang'
  | 'peek'
  | 'nap'
  | 'wave'
  | 'dance'
  | 'look'
  | 'stretch'
  | 'study'
  | 'investigate'
  | 'waveAtCursor';

export interface SurfaceRect {
  x1: number;
  x2: number;
  y: number;
  el?: Element;
}

export interface MascotRuntime {
  x: number;
  y: number;
  vx: number;
  vy: number;
  dir: 1 | -1;
  state: MascotState;
  action: BehaviorAction;
  actionTimer: number;
  nextDecisionAt: number;
  /** 0 = upright, 90 = peeking from left edge, -90 = peeking from right edge */
  rotationDeg: number;
  sitting: boolean;
  hanging: boolean;
  studying: boolean;
  dragging: boolean;
  dragOffsetX: number;
  dragOffsetY: number;
  targetFloor: SurfaceRect | null;
  targetX: number | null;
  jumpStartX: number;
  jumpStartY: number;
  jumpEndX: number;
  jumpEndY: number;
  jumpProgress: number;
  peekSide: 'left' | 'right';
  /** Queue a follow-up state (e.g. alarm -> wave, happy -> dance) */
  queuedState: MascotState | null;
  queuedAt: number;
}

export const SPRITE_COLS = 16;
export const SPRITE_ROWS = 20;
export const OVERLAY_PIXEL_SCALE = 3; // 48x60 px crisp sprite
export const SPRITE_W = SPRITE_COLS * OVERLAY_PIXEL_SCALE; // 48
export const SPRITE_H = SPRITE_ROWS * OVERLAY_PIXEL_SCALE; // 60
export const IDLE_SLEEP_MS = 180_000; // 3 minutes

export function snapGrid(val: number): number {
  return Math.round(val / OVERLAY_PIXEL_SCALE) * OVERLAY_PIXEL_SCALE;
}

export function createInitialRuntime(winW: number, winH: number): MascotRuntime {
  const x = snapGrid(Math.max(24, winW - SPRITE_W - 36));
  const y = snapGrid(Math.max(0, winH - SPRITE_H));
  return {
    x,
    y,
    vx: 0,
    vy: 0,
    dir: -1,
    state: 'idle',
    action: 'idle',
    actionTimer: 0,
    nextDecisionAt: 2600,
    rotationDeg: 0,
    sitting: false,
    hanging: false,
    studying: false,
    dragging: false,
    dragOffsetX: 0,
    dragOffsetY: 0,
    targetFloor: { x1: 0, x2: winW, y: winH },
    targetX: null,
    jumpStartX: x,
    jumpStartY: y,
    jumpEndX: x,
    jumpEndY: y,
    jumpProgress: 0,
    peekSide: 'right',
    queuedState: null,
    queuedAt: 0,
  };
}

export function scanFloors(winW: number, winH: number, bottomOnly: boolean): SurfaceRect[] {
  const windowFloor: SurfaceRect = { x1: 8, x2: Math.max(80, winW - 8), y: winH };
  if (bottomOnly || typeof document === 'undefined') {
    return [windowFloor];
  }

  const floors: SurfaceRect[] = [windowFloor];
  const nodes = document.querySelectorAll('[data-mascot-floor]');
  nodes.forEach((el) => {
    const rect = el.getBoundingClientRect();
    if (rect.width < SPRITE_W + 16 || rect.height <= 0) return;
    if (rect.top < SPRITE_H + 8 || rect.top > winH - 12) return;
    // Skip elements inside hidden parents
    if (rect.right <= 0 || rect.left >= winW) return;
    floors.push({
      x1: Math.max(8, rect.left + 8),
      x2: Math.min(winW - 8, rect.right - 8),
      y: rect.top,
      el,
    });
  });
  return floors;
}

export function scanCeilings(winW: number, winH: number, bottomOnly: boolean): SurfaceRect[] {
  if (bottomOnly || typeof document === 'undefined') return [];
  const ceilings: SurfaceRect[] = [];
  const nodes = document.querySelectorAll('[data-mascot-ceiling]');
  nodes.forEach((el) => {
    const rect = el.getBoundingClientRect();
    if (rect.width < SPRITE_W + 24 || rect.height <= 0) return;
    if (rect.bottom < 10 || rect.bottom > winH - SPRITE_H - 20) return;
    ceilings.push({
      x1: Math.max(64, rect.left + 12),
      x2: Math.min(winW - 12, rect.right - 12),
      y: rect.bottom,
      el,
    });
  });
  return ceilings;
}

function decisionInterval(activity: ActivityLevel): number {
  if (activity === 'calm') return 3600 + Math.random() * 3600;
  if (activity === 'playful') return 1400 + Math.random() * 1800;
  return 2000 + Math.random() * 2400;
}

export function pickTaskBehavior(
  rt: MascotRuntime,
  bottomOnly: boolean,
  winW: number,
  winH: number,
  activity: ActivityLevel,
): void {
  const floors = scanFloors(winW, winH, bottomOnly);
  const ceilings = scanCeilings(winW, winH, bottomOnly);
  const taskPool: BehaviorAction[] = [
    'study',
    'study',
    'study',
    'look',
    'walk',
    'hop',
    'dance',
  ];
  const chosen = taskPool[Math.floor(Math.random() * taskPool.length)];
  applyBehaviorAction(rt, chosen, floors, ceilings, winW, winH, null, activity);
  rt.nextDecisionAt = 1800 + Math.random() * 1400;
}

export function pickNextBehavior(
  rt: MascotRuntime,
  ctx: MascotContextSnapshot,
  activity: ActivityLevel,
  bottomOnly: boolean,
  winW: number,
  winH: number,
  lastInteractedRect: DOMRect | null,
): void {
  const floors = scanFloors(winW, winH, bottomOnly);
  const ceilings = scanCeilings(winW, winH, bottomOnly);
  const hour = new Date().getHours();
  const isLateNight = hour >= 23 || hour < 5;

  const pool: BehaviorAction[] = ['idle', 'walk', 'walk', 'look', 'wave', 'sit', 'dance', 'study', 'stretch'];

  if (activity === 'playful') {
    pool.push('dance', 'hop', 'walk', 'stretch', 'hop');
  } else if (activity === 'normal') {
    pool.push('hop', 'dance', 'stretch', 'peek');
  }

  if (!bottomOnly) {
    if (ceilings.length > 0) pool.push('hang');
    if (floors.length > 1) pool.push('hop', 'hop');
    pool.push('peek');
  }

  if (lastInteractedRect && lastInteractedRect.width > 0) {
    pool.push('investigate', 'investigate');
  }

  if (ctx.page === 'memory' || ctx.page === 'tools' || ctx.page === 'files') {
    pool.push('investigate', 'look');
  }
  if (isLateNight || ctx.messageCountInSession >= 8) {
    pool.push('stretch', 'nap');
  }

  const chosen = pool[Math.floor(Math.random() * pool.length)];
  applyBehaviorAction(rt, chosen, floors, ceilings, winW, winH, lastInteractedRect, activity);
}

export function applyBehaviorAction(
  rt: MascotRuntime,
  action: BehaviorAction,
  floors: SurfaceRect[],
  ceilings: SurfaceRect[],
  winW: number,
  winH: number,
  lastInteractedRect: DOMRect | null,
  activity: ActivityLevel,
): void {
  rt.action = action;
  rt.actionTimer = 0;
  rt.nextDecisionAt = decisionInterval(activity);
  rt.rotationDeg = 0;
  rt.sitting = false;
  rt.hanging = false;
  rt.studying = false;
  rt.targetX = null;

  const currentFloor =
    floors.find((f) => Math.abs(f.y - (rt.y + SPRITE_H)) < 12 && rt.x >= f.x1 - 20 && rt.x <= f.x2 + 20) ||
    floors[0];

  switch (action) {
    case 'idle':
      rt.state = 'idle';
      break;
    case 'look':
      rt.state = 'think';
      rt.dir = rt.dir === 1 ? -1 : 1;
      break;
    case 'wave':
      rt.state = 'wave';
      break;
    case 'waveAtCursor':
      rt.state = 'wave';
      rt.nextDecisionAt = 1800;
      break;
    case 'dance':
      rt.state = 'dance';
      rt.nextDecisionAt = 2400;
      break;
    case 'stretch':
      rt.state = 'happy';
      rt.nextDecisionAt = 1800;
      break;
    case 'study':
      rt.state = 'think';
      rt.studying = true;
      rt.nextDecisionAt = 2600 + Math.random() * 1600;
      break;
    case 'sit': {
      rt.state = 'idle';
      rt.sitting = true;
      // Move near an edge of the current floor if needed, or sit right here
      rt.y = snapGrid(currentFloor.y - SPRITE_H);
      rt.targetFloor = currentFloor;
      rt.nextDecisionAt = 3500 + Math.random() * 2500;
      break;
    }
    case 'walk': {
      rt.state = 'walk';
      rt.targetFloor = currentFloor;
      rt.y = snapGrid(currentFloor.y - SPRITE_H);
      const minX = currentFloor.x1;
      const maxX = Math.max(minX, currentFloor.x2 - SPRITE_W);
      const dest = minX + Math.random() * (maxX - minX);
      rt.targetX = snapGrid(dest);
      rt.dir = rt.targetX >= rt.x ? 1 : -1;
      break;
    }
    case 'investigate': {
      rt.state = 'walk';
      const targetFloor =
        (lastInteractedRect &&
          floors.find((f) => Math.abs(f.y - lastInteractedRect.top) < 40)) ||
        currentFloor;
      rt.targetFloor = targetFloor;
      if (Math.abs(targetFloor.y - (rt.y + SPRITE_H)) > 16) {
        // Hop to that floor instead
        rt.action = 'hop';
        rt.state = 'jump';
        rt.jumpStartX = rt.x;
        rt.jumpStartY = rt.y;
        const maxX = Math.max(targetFloor.x1, targetFloor.x2 - SPRITE_W);
        rt.jumpEndX = snapGrid(Math.min(maxX, Math.max(targetFloor.x1, lastInteractedRect ? lastInteractedRect.left + 16 : rt.x)));
        rt.jumpEndY = snapGrid(targetFloor.y - SPRITE_H);
        rt.jumpProgress = 0;
        rt.dir = rt.jumpEndX >= rt.x ? 1 : -1;
      } else {
        const minX = targetFloor.x1;
        const maxX = Math.max(minX, targetFloor.x2 - SPRITE_W);
        const dest = lastInteractedRect
          ? Math.min(maxX, Math.max(minX, lastInteractedRect.left + 12))
          : minX + Math.random() * (maxX - minX);
        rt.targetX = snapGrid(dest);
        rt.dir = rt.targetX >= rt.x ? 1 : -1;
      }
      break;
    }
    case 'hop': {
      const candidates = floors.filter((f) => Math.abs(f.y - (rt.y + SPRITE_H)) < 280);
      const destFloor =
        candidates.length > 0
          ? candidates[Math.floor(Math.random() * candidates.length)]
          : currentFloor;
      rt.targetFloor = destFloor;
      rt.state = 'jump';
      rt.jumpStartX = rt.x;
      rt.jumpStartY = rt.y;
      const minX = destFloor.x1;
      const maxX = Math.max(minX, destFloor.x2 - SPRITE_W);
      rt.jumpEndX = snapGrid(minX + Math.random() * (maxX - minX));
      rt.jumpEndY = snapGrid(destFloor.y - SPRITE_H);
      rt.jumpProgress = 0;
      rt.dir = rt.jumpEndX >= rt.x ? 1 : -1;
      rt.nextDecisionAt = 1200;
      break;
    }
    case 'hang': {
      if (ceilings.length === 0) {
        rt.action = 'idle';
        rt.state = 'idle';
        break;
      }
      const ceil = ceilings[Math.floor(Math.random() * ceilings.length)];
      const minX = ceil.x1;
      const maxX = Math.max(minX, ceil.x2 - SPRITE_W);
      rt.x = snapGrid(minX + Math.random() * (maxX - minX));
      rt.y = snapGrid(ceil.y - 6);
      rt.hanging = true;
      rt.state = 'happy';
      rt.nextDecisionAt = 3200 + Math.random() * 2000;
      break;
    }
    case 'peek': {
      const side = Math.random() < 0.5 ? 'left' : 'right';
      rt.peekSide = side;
      rt.state = 'idle';
      rt.y = snapGrid(Math.max(80, Math.min(winH - SPRITE_H - 80, winH * (0.3 + Math.random() * 0.4))));
      if (side === 'left') {
        rt.x = -SPRITE_W / 2 + 4;
        rt.rotationDeg = 90;
        rt.dir = 1;
      } else {
        rt.x = winW - SPRITE_W / 2 - 4;
        rt.rotationDeg = -90;
        rt.dir = -1;
      }
      rt.nextDecisionAt = 2800 + Math.random() * 1400;
      break;
    }
    case 'nap': {
      rt.state = 'sleep';
      const cornerLeft = Math.random() < 0.5;
      rt.x = snapGrid(cornerLeft ? 76 : Math.max(76, winW - SPRITE_W - 20));
      rt.y = snapGrid(winH - SPRITE_H);
      rt.dir = cornerLeft ? 1 : -1;
      rt.nextDecisionAt = 12000;
      break;
    }
  }
}

export function stepBehavior(
  rt: MascotRuntime,
  dtMs: number,
  winW: number,
  winH: number,
): void {
  if (rt.dragging) return;
  rt.actionTimer += dtMs;

  if (rt.queuedState && rt.actionTimer >= rt.queuedAt) {
    rt.state = rt.queuedState;
    rt.queuedState = null;
  }

  if (rt.action === 'walk' || rt.action === 'investigate') {
    const speed = 64; // px/sec
    const step = (speed * dtMs) / 1000;
    if (rt.targetX !== null) {
      const diff = rt.targetX - rt.x;
      if (Math.abs(diff) <= step + 1) {
        rt.x = rt.targetX;
        rt.targetX = null;
        rt.state = rt.action === 'investigate' ? 'think' : 'idle';
      } else {
        rt.x += Math.sign(diff) * step;
      }
    }
  } else if (rt.action === 'hop') {
    rt.jumpProgress = Math.min(1, rt.jumpProgress + dtMs / 650);
    const p = rt.jumpProgress;
    const arc = Math.sin(Math.PI * p) * 46;
    rt.x = rt.jumpStartX + (rt.jumpEndX - rt.jumpStartX) * p;
    rt.y = rt.jumpStartY + (rt.jumpEndY - rt.jumpStartY) * p - arc;
    if (p >= 1) {
      rt.x = snapGrid(rt.jumpEndX);
      rt.y = snapGrid(rt.jumpEndY);
      rt.state = 'idle';
      rt.action = 'idle';
    }
  } else if (rt.hanging) {
    // Gentle sway offset handled visually; keep y anchored
  }

  // Clamp inside window unless peeking
  if (rt.action !== 'peek') {
    rt.x = Math.max(4, Math.min(winW - SPRITE_W - 4, rt.x));
    rt.y = Math.max(4, Math.min(winH - SPRITE_H, rt.y));
  }
}
