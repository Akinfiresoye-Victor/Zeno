import type { ActivityLevel, MascotContextSnapshot, MascotState } from './types';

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
  /** The actionTimer value (in ms) at which queuedState kicks in. Use queueState() to set it safely. */
  queuedAt: number;
}

export const SPRITE_COLS = 16;
export const SPRITE_ROWS = 20;
export const OVERLAY_PIXEL_SCALE = 3; // 48x60 px crisp sprite
export const SPRITE_W = SPRITE_COLS * OVERLAY_PIXEL_SCALE; // 48
export const SPRITE_H = SPRITE_ROWS * OVERLAY_PIXEL_SCALE; // 60
export const IDLE_SLEEP_MS = 180_000; // 3 minutes

/* -------------------------------------------------------------------------- */
/*  Tuning numbers (change a value here instead of hunting through the code)  */
/* -------------------------------------------------------------------------- */

const WALK_SPEED_PX_PER_SEC = 64;
const HOP_DURATION_MS = 650;
const HOP_ARC_PX = 46;
const MAX_HOP_VERTICAL_PX = 280; // how far up/down a random hop may reach
const GROUNDED_TOLERANCE_PX = 12; // feet this close to a floor count as "standing on it"
const MAX_STEP_MS = 500; // see stepBehavior for why this exists
const REPEAT_PENALTY = 0.25; // repeating the same action is 4x less likely

/* -------------------------------------------------------------------------- */
/*  Randomness + clock, wrapped so tests can control them                     */
/* -------------------------------------------------------------------------- */

let random: () => number = Math.random;
let now: () => Date = () => new Date();

/** For tests: replace the random function and/or the clock. */
export function setBehaviorTestHooks(hooks: { random?: () => number; now?: () => Date }): void {
  if (hooks.random) random = hooks.random;
  if (hooks.now) now = hooks.now;
}

/** For tests: go back to the real Math.random and real clock. */
export function resetBehaviorTestHooks(): void {
  random = Math.random;
  now = () => new Date();
}

function randBetween(min: number, max: number): number {
  return min + random() * (max - min);
}

function randomItem<T>(items: T[]): T {
  return items[Math.floor(random() * items.length)];
}

function assertNever(_value: never): void {
  // If you add a new BehaviorAction and forget to handle it in the switch,
  // TypeScript points here with a compile error.
}

/* -------------------------------------------------------------------------- */
/*  Geometry helpers                                                          */
/* -------------------------------------------------------------------------- */

export function snapGrid(val: number): number {
  return Math.round(val / OVERLAY_PIXEL_SCALE) * OVERLAY_PIXEL_SCALE;
}

function windowFloor(winW: number, winH: number): SurfaceRect {
  return { x1: 8, x2: Math.max(80, winW - 8), y: winH };
}

function feetY(rt: MascotRuntime): number {
  return rt.y + SPRITE_H;
}

/** The right-most x where the whole sprite still fits on this floor. */
function floorMaxX(floor: SurfaceRect): number {
  return Math.max(floor.x1, floor.x2 - SPRITE_W);
}

/** Keeps an x position inside a floor so the whole sprite fits on it. */
function clampToFloor(x: number, floor: SurfaceRect): number {
  return Math.min(floorMaxX(floor), Math.max(floor.x1, x));
}

/** The floor the mascot is standing on right now, or null if it is in the air. */
function findFloorUnderFeet(rt: MascotRuntime, floors: SurfaceRect[]): SurfaceRect | null {
  return (
    floors.find(
      (f) =>
        Math.abs(f.y - feetY(rt)) < GROUNDED_TOLERANCE_PX && rt.x >= f.x1 - 20 && rt.x <= f.x2 + 20,
    ) ?? null
  );
}

/** When airborne, the closest floor underneath (where it would land). */
function findNearestFloorBelow(
  rt: MascotRuntime,
  floors: SurfaceRect[],
  winW: number,
  winH: number,
): SurfaceRect {
  const feet = feetY(rt);
  const below = floors
    .filter((f) => f.y >= feet - GROUNDED_TOLERANCE_PX && rt.x + SPRITE_W > f.x1 && rt.x < f.x2)
    .sort((a, b) => a.y - b.y);
  return below[0] ?? floors[0] ?? windowFloor(winW, winH);
}

function isRendered(el: Element): boolean {
  // checkVisibility() is a newer browser feature. If it does not exist, assume visible.
  const e = el as Element & { checkVisibility?: (options?: { checkVisibilityCSS?: boolean }) => boolean };
  return typeof e.checkVisibility === 'function' ? e.checkVisibility({ checkVisibilityCSS: true }) : true;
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
    targetFloor: windowFloor(winW, winH),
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

/* -------------------------------------------------------------------------- */
/*  Scanning the page for places to stand / hang                              */
/* -------------------------------------------------------------------------- */

export function scanFloors(winW: number, winH: number, bottomOnly: boolean): SurfaceRect[] {
  const base = windowFloor(winW, winH);
  if (bottomOnly || typeof document === 'undefined') {
    return [base];
  }

  const floors: SurfaceRect[] = [base];
  const nodes = document.querySelectorAll('[data-mascot-floor]');
  nodes.forEach((el) => {
    if (!isRendered(el)) return; // display:none / visibility:hidden elements
    const rect = el.getBoundingClientRect();
    if (rect.width < SPRITE_W + 16 || rect.height <= 0) return;
    if (rect.top < SPRITE_H + 8 || rect.top > winH - 12) return;
    // Skip elements fully outside the window horizontally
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
    if (!isRendered(el)) return;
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

/* -------------------------------------------------------------------------- */
/*  Choosing what to do next                                                  */
/* -------------------------------------------------------------------------- */

function decisionInterval(activity: ActivityLevel): number {
  if (activity === 'calm') return randBetween(3600, 7200);
  if (activity === 'playful') return randBetween(1400, 3200);
  return randBetween(2000, 4400);
}

type ActionWeights = Map<BehaviorAction, number>;

function addWeight(weights: ActionWeights, action: BehaviorAction, amount = 1): void {
  weights.set(action, (weights.get(action) ?? 0) + amount);
}

// Weighted random pick: an action with weight 3 is three times as likely as
// one with weight 1. (The old code got this effect by pasting the same action
// into an array several times. A table of numbers says the same thing clearly.)
function pickWeighted(weights: ActionWeights): BehaviorAction {
  const entries = Array.from(weights.entries());
  const total = entries.reduce((sum, [, w]) => sum + w, 0);
  if (entries.length === 0 || total <= 0) return 'idle';
  let roll = random() * total;
  for (const [action, weight] of entries) {
    roll -= weight;
    if (roll <= 0) return action;
  }
  return entries[entries.length - 1][0];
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

  // While a task runs, mostly look busy (study), with some variety.
  const weights: ActionWeights = new Map();
  addWeight(weights, 'study', 3);
  addWeight(weights, 'look');
  addWeight(weights, 'walk');
  addWeight(weights, 'hop');
  addWeight(weights, 'dance');

  applyBehaviorAction(rt, pickWeighted(weights), floors, ceilings, winW, winH, null, activity);
  rt.nextDecisionAt = randBetween(1800, 3200);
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
  const hour = now().getHours();
  const isLateNight = hour >= 23 || hour < 5;

  const weights: ActionWeights = new Map();

  // Base behaviours everyone gets
  addWeight(weights, 'idle');
  addWeight(weights, 'walk', 2);
  addWeight(weights, 'look');
  addWeight(weights, 'wave');
  addWeight(weights, 'sit');
  addWeight(weights, 'dance');
  addWeight(weights, 'study');
  addWeight(weights, 'stretch');

  // Personality
  if (activity === 'playful') {
    addWeight(weights, 'dance');
    addWeight(weights, 'hop', 2);
    addWeight(weights, 'walk');
    addWeight(weights, 'stretch');
  } else if (activity === 'normal') {
    addWeight(weights, 'hop');
    addWeight(weights, 'dance');
    addWeight(weights, 'stretch');
    addWeight(weights, 'peek');
  }

  // Climbing / hanging only when allowed and possible
  if (!bottomOnly) {
    if (ceilings.length > 0) addWeight(weights, 'hang');
    if (floors.length > 1) addWeight(weights, 'hop', 2);
    addWeight(weights, 'peek');
  }

  // Curiosity about what the user just touched
  if (lastInteractedRect && lastInteractedRect.width > 0) {
    addWeight(weights, 'investigate', 2);
  }
  if (ctx.page === 'memory' || ctx.page === 'tools' || ctx.page === 'files') {
    addWeight(weights, 'investigate');
    addWeight(weights, 'look');
  }
  if (ctx.page === 'help') {
    addWeight(weights, 'study', 2);
    addWeight(weights, 'investigate', 2);
    addWeight(weights, 'wave');
    addWeight(weights, 'hop');
  }
  const activeTheme = typeof document !== 'undefined' ? document.documentElement.getAttribute('data-theme') : null;
  if (activeTheme === 'light' || activeTheme === 'forest') {
    // Play with falling snow or bounce in the forest breeze
    addWeight(weights, 'hop', 2);
    addWeight(weights, 'dance', 2);
  }

  // Tired mascot
  if (isLateNight || ctx.messageCountInSession >= 8) {
    addWeight(weights, 'stretch');
    addWeight(weights, 'nap');
  }

  // Make repeating the exact same action less likely (no dance, dance, dance).
  const previous = weights.get(rt.action);
  if (previous !== undefined) {
    weights.set(rt.action, previous * REPEAT_PENALTY);
  }

  applyBehaviorAction(rt, pickWeighted(weights), floors, ceilings, winW, winH, lastInteractedRect, activity);
}

/* -------------------------------------------------------------------------- */
/*  Applying an action                                                        */
/* -------------------------------------------------------------------------- */

// Actions that only make sense while standing on something.
const NEEDS_GROUND = new Set<BehaviorAction>([
  'idle',
  'look',
  'wave',
  'waveAtCursor',
  'dance',
  'stretch',
  'study',
  'sit',
  'walk',
]);

/** Sets up a hop (a little jump arc) from the current spot to a spot on `floor`. */
export function startHop(rt: MascotRuntime, floor: SurfaceRect, endX: number): void {
  rt.action = 'hop';
  rt.state = 'jump';
  rt.targetFloor = floor;
  rt.jumpStartX = rt.x;
  rt.jumpStartY = rt.y;
  rt.jumpEndX = snapGrid(clampToFloor(endX, floor));
  rt.jumpEndY = snapGrid(floor.y - SPRITE_H);
  rt.jumpProgress = 0;
  rt.dir = rt.jumpEndX >= rt.x ? 1 : -1;
  rt.nextDecisionAt = 1200;
}

/**
 * Call after the user lets go of a drag: if the mascot was dropped in mid-air,
 * it hops down to the nearest floor. Returns true if a hop was started.
 */
export function settleToFloor(rt: MascotRuntime, floors: SurfaceRect[], winW: number, winH: number): boolean {
  if (findFloorUnderFeet(rt, floors)) return false;
  rt.actionTimer = 0;
  rt.rotationDeg = 0;
  rt.sitting = false;
  rt.hanging = false;
  rt.studying = false;
  rt.targetX = null;
  startHop(rt, findNearestFloorBelow(rt, floors, winW, winH), rt.x);
  return true;
}

/** Safely schedule a follow-up state `delayMs` from now (e.g. alarm now, wave 1.2 s later). */
export function queueState(rt: MascotRuntime, state: MascotState, delayMs = 0): void {
  rt.queuedState = state;
  rt.queuedAt = rt.actionTimer + delayMs;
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

  const floorUnderFeet = findFloorUnderFeet(rt, floors);
  const currentFloor = floorUnderFeet ?? findNearestFloorBelow(rt, floors, winW, winH);

  // If the mascot is floating (after hanging from a ceiling, peeking from the
  // edge, or being dropped), a "stand-on-the-ground" action first needs a hop
  // down. Before this check the mascot just stayed in mid-air.
  if (!floorUnderFeet && NEEDS_GROUND.has(action)) {
    startHop(rt, currentFloor, rt.x);
    return;
  }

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
      rt.nextDecisionAt = randBetween(2600, 4200);
      break;
    case 'sit':
      rt.state = 'idle';
      rt.sitting = true;
      // Sit right where we stand, lined up exactly with the floor
      rt.y = snapGrid(currentFloor.y - SPRITE_H);
      rt.targetFloor = currentFloor;
      rt.nextDecisionAt = randBetween(3500, 6000);
      break;
    case 'walk': {
      rt.state = 'walk';
      rt.targetFloor = currentFloor;
      rt.y = snapGrid(currentFloor.y - SPRITE_H);
      rt.targetX = snapGrid(randBetween(currentFloor.x1, floorMaxX(currentFloor)));
      rt.dir = rt.targetX >= rt.x ? 1 : -1;
      break;
    }
    case 'investigate': {
      const targetFloor =
        (lastInteractedRect && floors.find((f) => Math.abs(f.y - lastInteractedRect.top) < 40)) ||
        currentFloor;
      rt.targetFloor = targetFloor;
      if (Math.abs(targetFloor.y - feetY(rt)) > 16) {
        // Different floor: hop over to it
        startHop(rt, targetFloor, lastInteractedRect ? lastInteractedRect.left + 16 : rt.x);
      } else {
        rt.state = 'walk';
        const dest = lastInteractedRect
          ? clampToFloor(lastInteractedRect.left + 12, targetFloor)
          : randBetween(targetFloor.x1, floorMaxX(targetFloor));
        rt.targetX = snapGrid(dest);
        rt.dir = rt.targetX >= rt.x ? 1 : -1;
      }
      break;
    }
    case 'hop': {
      const nearby = floors.filter((f) => Math.abs(f.y - feetY(rt)) < MAX_HOP_VERTICAL_PX);
      // Prefer a different floor so a "hop" actually goes somewhere
      const others = nearby.filter((f) => f !== currentFloor);
      const choices = others.length > 0 ? others : nearby;
      const destFloor = choices.length > 0 ? randomItem(choices) : currentFloor;
      startHop(rt, destFloor, randBetween(destFloor.x1, floorMaxX(destFloor)));
      break;
    }
    case 'hang': {
      if (ceilings.length === 0) {
        rt.action = 'idle';
        rt.state = 'idle';
        break;
      }
      const ceil = randomItem(ceilings);
      rt.x = snapGrid(randBetween(ceil.x1, Math.max(ceil.x1, ceil.x2 - SPRITE_W)));
      rt.y = snapGrid(ceil.y - 6);
      rt.hanging = true;
      rt.state = 'happy';
      rt.nextDecisionAt = randBetween(3200, 5200);
      break;
    }
    case 'peek': {
      const side = random() < 0.5 ? 'left' : 'right';
      rt.peekSide = side;
      rt.state = 'idle';
      rt.y = snapGrid(Math.max(80, Math.min(winH - SPRITE_H - 80, winH * (0.3 + random() * 0.4))));
      if (side === 'left') {
        rt.x = -SPRITE_W / 2 + 4;
        rt.rotationDeg = 90;
        rt.dir = 1;
      } else {
        rt.x = winW - SPRITE_W / 2 - 4;
        rt.rotationDeg = -90;
        rt.dir = -1;
      }
      rt.nextDecisionAt = randBetween(2800, 4200);
      break;
    }
    case 'nap': {
      rt.state = 'sleep';
      const cornerLeft = random() < 0.5;
      rt.x = snapGrid(cornerLeft ? 76 : Math.max(76, winW - SPRITE_W - 20));
      rt.y = snapGrid(winH - SPRITE_H);
      rt.dir = cornerLeft ? 1 : -1;
      rt.nextDecisionAt = 12000;
      break;
    }
    default:
      assertNever(action);
  }
}

/* -------------------------------------------------------------------------- */
/*  Per-frame update                                                          */
/* -------------------------------------------------------------------------- */

export function stepBehavior(rt: MascotRuntime, dtMs: number, winW: number, winH: number): void {
  if (rt.dragging) return;

  // If the window was in the background, the browser can pause animation for
  // seconds, and the next frame would report a huge dtMs: the mascot would
  // warp across the screen. Capping dtMs avoids that.
  const dt = Math.min(Math.max(dtMs, 0), MAX_STEP_MS);
  rt.actionTimer += dt;

  if (rt.queuedState && rt.actionTimer >= rt.queuedAt) {
    rt.state = rt.queuedState;
    rt.queuedState = null;
  }

  if (rt.action === 'walk' || rt.action === 'investigate') {
    const step = (WALK_SPEED_PX_PER_SEC * dt) / 1000;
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
    rt.jumpProgress = Math.min(1, rt.jumpProgress + dt / HOP_DURATION_MS);
    const p = rt.jumpProgress;
    const arc = Math.sin(Math.PI * p) * HOP_ARC_PX;
    rt.x = rt.jumpStartX + (rt.jumpEndX - rt.jumpStartX) * p;
    rt.y = rt.jumpStartY + (rt.jumpEndY - rt.jumpStartY) * p - arc;
    if (p >= 1) {
      rt.x = snapGrid(rt.jumpEndX);
      rt.y = snapGrid(rt.jumpEndY);
      rt.state = 'idle';
      rt.action = 'idle';
    }
  }
  // Hanging needs no movement code: the sway is drawn by the renderer.

  // Clamp inside window unless peeking
  if (rt.action !== 'peek') {
    rt.x = Math.max(4, Math.min(winW - SPRITE_W - 4, rt.x));
    rt.y = Math.max(4, Math.min(winH - SPRITE_H, rt.y));
  }
}