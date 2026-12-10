import React, { useEffect, useRef } from 'react';
import type {
  BloomOption,
  BodyColorOption,
  ColorSlot,
  MascotOutfit,
  MascotState,
  WardrobeItemDef,
  WardrobePixel,
} from '../../mascot/types';
import { BLOOM_OPTIONS, BODY_COLOR_OPTIONS, WARDROBE_BY_ID } from '../../mascot/wardrobe';
import type { Theme } from '../../ui/theme';
import { usePrefersReducedMotion } from './usePrefersReducedMotion';

/**
 * 16x20 base pixel grid: rows 0..11 match zenothistle_mascot_v2.html identically;
 * rows 12..19 extend the torso and legs so wardrobe items have real room.
 */
export const THISTLE_GRID: readonly string[] = [
  '..P...P..P...P..',
  '.PLP.PLPPLP.PLP.',
  '.PPPPPPPPPPPPPP.',
  '..PPLPPPPPPLPP..',
  '...PPPPPPPPPP...',
  '..GGGGGGGGGGGG..',
  '.GGGGGGGGGGGGGG.',
  '.GGEEGGGGGGEEGG.',
  '.GGEEGGGGGGEEGG.',
  '.GMGGGGGGGGGGMG.',
  '.GGGGGGGGGGGGGG.',
  '..GGGGGGGGGGGG..',
  '...DDDDDDDDDD...',
  '...GGGGGGGGGG...',
  '...GGGGGGGGGG...',
  '...DDDDDDDDDD...',
  '....DD....DD....',
  '....DD....DD....',
  '....DD....DD....',
  '...DDDD..DDDD...',
];

/** Empty space (in sprite pixels) kept around the sprite for wings, hats and particles. */
export const SPRITE_PAD_COLS = 3; // each side: wings / handheld items
export const SPRITE_PAD_TOP_ROWS = 6; // tall hats and Zzz / hearts
export const SPRITE_PAD_BOTTOM_ROWS = 1;

/* -------------------------------------------------------------------------- */
/*  Constant data (built ONCE, not on every frame)                            */
/* -------------------------------------------------------------------------- */

type MouthKey = 'neutral' | 'smile' | 'frown' | 'pained' | 'O' | 'grin';
type EyeMode = 'open' | 'closed' | 'happy' | 'up' | 'wide' | 'squint' | 'heart';
type ArmMode = 'down' | 'both' | 'L' | 'R' | 'waveR';
type Cell = readonly [row: number, col: number];

const MOUTHS: Record<MouthKey, ReadonlyArray<readonly [number, number, string?]>> = {
  neutral: [
    [10, 7],
    [10, 8],
  ],
  smile: [
    [10, 6],
    [11, 7],
    [11, 8],
    [10, 9],
  ],
  frown: [
    [11, 6],
    [10, 7],
    [10, 8],
    [11, 9],
  ],
  pained: [
    [10, 5],
    [11, 6],
    [10, 7],
    [11, 8],
    [10, 9],
    [11, 10],
  ],
  O: [
    [10, 7],
    [10, 8],
    [11, 7],
    [11, 8],
  ],
  grin: [
    [10, 6],
    [10, 7],
    [10, 8],
    [10, 9],
    [11, 7, 't'],
    [11, 8, 't'],
  ],
};

const HEART_PIXELS: readonly Cell[] = [
  [0, 1],
  [0, 3],
  [1, 0],
  [1, 1],
  [1, 2],
  [1, 3],
  [1, 4],
  [2, 1],
  [2, 2],
  [2, 3],
  [3, 2],
];

const MINI_HEART = ['X.X', 'XXX', '.X.'];
const Z_SPRITE = ['XXX', '..X', '.X.', 'X..', 'XXX'];

const HAPPY_EYES: readonly Cell[] = [
  [8, 3],
  [7, 4],
  [8, 5],
  [8, 10],
  [7, 11],
  [8, 12],
];

const SQUINT_EYES: readonly Cell[] = [
  [7, 3],
  [8, 4],
  [9, 3],
  [7, 12],
  [8, 11],
  [9, 12],
];

const LEFT_ARM_DOWN: readonly Cell[] = [
  [10, 0],
  [11, 0],
  [12, 0],
];
const RIGHT_ARM_DOWN: readonly Cell[] = [
  [10, 15],
  [11, 15],
  [12, 15],
];
const LEFT_ARM_UP: readonly Cell[] = [
  [7, 0],
  [6, 0],
  [5, 0],
];
const RIGHT_ARM_UP: readonly Cell[] = [
  [7, 15],
  [6, 15],
  [5, 15],
];
const RIGHT_ARM_WAVE_A: readonly Cell[] = [
  [7, 15],
  [6, 15],
  [5, 15],
];
const RIGHT_ARM_WAVE_B: readonly Cell[] = [
  [7, 15],
  [6, 15],
  [5, 14],
];

const BOOK_PIXELS: ReadonlyArray<readonly [number, number, string]> = [
  [12, 4, '#38BDF8'],
  [12, 5, '#F8FAFC'],
  [12, 6, '#F8FAFC'],
  [12, 7, '#CBD5E1'],
  [12, 8, '#CBD5E1'],
  [12, 9, '#F8FAFC'],
  [12, 10, '#F8FAFC'],
  [12, 11, '#38BDF8'],
  [13, 4, '#0284C7'],
  [13, 5, '#F8FAFC'],
  [13, 6, '#E2E8F0'],
  [13, 7, '#94A3B8'],
  [13, 8, '#94A3B8'],
  [13, 9, '#E2E8F0'],
  [13, 10, '#F8FAFC'],
  [13, 11, '#0284C7'],
  [14, 5, '#0284C7'],
  [14, 6, '#0284C7'],
  [14, 7, '#0284C7'],
  [14, 8, '#0284C7'],
  [14, 9, '#0284C7'],
  [14, 10, '#0284C7'],
];

const COLOR_EYE = '#26215C';
const COLOR_BLUSH = '#ED93B1';
const COLOR_TONGUE = '#ED93B1';
const COLOR_LIPSTICK_DEFAULT = '#E11D48';
const COLOR_HEART_EYE = '#E24B4A';
const COLOR_HEART_PARTICLE = '#D4537E';
const COLOR_TEAR = '#85B7EB';
const COLOR_SWEAT = '#EF9F27';
const COLOR_ALARM = '#E24B4A';
const COLOR_WHITE = '#FFFFFF';
const FALLBACK_PARTICLE_COLOR = '#94A3B8';

// The grid never changes, so we read it once into two short lists instead of
// re-reading 320 characters on every frame.
interface BodyCell {
  r: number;
  c: number;
  ch: string;
}
const BODY_CELLS: BodyCell[] = [];
const EYE_CELLS: Cell[] = [];
THISTLE_GRID.forEach((row, r) => {
  for (let c = 0; c < 16; c++) {
    const ch = row[c];
    if (ch === '.') continue;
    if (ch === 'E') EYE_CELLS.push([r, c]);
    else BODY_CELLS.push({ r, c, ch });
  }
});

/* -------------------------------------------------------------------------- */
/*  Options                                                                   */
/* -------------------------------------------------------------------------- */

export interface RenderThistleOptions {
  state: MascotState;
  outfit: MascotOutfit;
  /** Pixel size in canvas pixels (e.g. 3 for 48x60 overlay, 6 for preview) */
  pixelSize: number;
  /** Origin X in canvas pixels (top-left of 16-wide grid) */
  originX: number;
  /** Origin Y in canvas pixels (top-left of 20-tall grid) */
  originY: number;
  /** Facing direction: 1 = right, -1 = left */
  dir?: 1 | -1;
  /** Elapsed time in ms */
  t?: number;
  /** State-local time in ms */
  stT?: number;
  /** Foreground color for particles (Zzz, ...) */
  particleColor?: string;
  /** Sitting pose on floor edge */
  sitting?: boolean;
  /** Hanging from ceiling */
  hanging?: boolean;
  /** Studying / reading a tiny book */
  studying?: boolean;
  /** Freeze to static frame (Lite mode / reduced motion) */
  staticFrame?: boolean;
  /** Optional active theme accessory overlay */
  themeAccessory?: Theme;
  /** Opacity (0..1) for crossfading theme accessories */
  themeAccessoryAlpha?: number;
}

/* -------------------------------------------------------------------------- */
/*  Drawing helpers                                                           */
/* -------------------------------------------------------------------------- */

// A "brush" bundles everything needed to draw one sprite pixel, so helper
// functions take 2 arguments instead of 7.
interface Brush {
  ctx: CanvasRenderingContext2D;
  ox: number;
  y0: number;
  S: number;
  dir: 1 | -1;
}

/** Draws one sprite pixel at an exact grid position (no mirroring). */
function fillRaw(b: Brush, c: number, r: number, color: string): void {
  b.ctx.fillStyle = color;
  b.ctx.fillRect(Math.round(b.ox + c * b.S), Math.round(b.y0 + r * b.S), b.S, b.S);
}

/** Draws one sprite pixel, mirrored left-right when the mascot faces left. */
function paint(b: Brush, c: number, r: number, color: string): void {
  fillRaw(b, b.dir < 0 ? 15 - c : c, r, color);
}

function paintCells(b: Brush, cells: readonly Cell[], color: string): void {
  for (const [r, c] of cells) paint(b, c, r, color);
}

function resolveItemColor(item: WardrobeItemDef, primaryOverride: string | undefined, slot: ColorSlot): string {
  // A non-tintable item ignores the outfit's saved colour. Otherwise a colour
  // picked for the PREVIOUS top would stay applied after switching to a top
  // that cannot be tinted.
  const override = item.tintable ? primaryOverride : undefined;
  if (slot === 'primary') return override || item.defaultColor;
  if (slot === 'secondary') return item.secondaryColor || override || item.defaultColor;
  return item.accentColor || item.secondaryColor || item.defaultColor;
}

function paletteColor(ch: string, bloom: BloomOption, bodyCol: BodyColorOption, blush: boolean): string {
  switch (ch) {
    case 'P':
      return bloom.primary;
    case 'L':
      return bloom.light;
    case 'D':
      return bodyCol.dark;
    case 'M':
      return blush ? COLOR_BLUSH : bodyCol.body;
    default:
      return bodyCol.body; // 'G'
  }
}

/* -------------------------------------------------------------------------- */
/*  Animation clock + pose                                                    */
/* -------------------------------------------------------------------------- */

interface Clock {
  time: number;
  /** flips 0/1 every 140ms: used for walking legs and bounces */
  ph: 0 | 1;
  /** flips 0/1 every 250ms: used for dancing arms and waving */
  q: 0 | 1;
  bob: number;
  blink: boolean;
}

function makeClock(t: number, S: number, staticFrame: boolean): Clock {
  if (staticFrame) return { time: 0, ph: 0, q: 0, bob: 0, blink: false };
  const bigPixels = S >= 6;
  return {
    time: t,
    ph: (Math.floor(t / 140) % 2) as 0 | 1,
    q: (Math.floor(t / 250) % 2) as 0 | 1,
    bob: (Math.floor(t / 500) % 2) * (bigPixels ? 4 : 1),
    blink: t % 3200 < 140,
  };
}

interface Pose {
  dx: number;
  dy: number;
  eyes: EyeMode;
  mouth: MouthKey;
  arms: ArmMode;
}

function computePose(
  state: MascotState,
  clock: Clock,
  S: number,
  stT: number,
  staticFrame: boolean,
  hanging: boolean,
): Pose {
  const { time, ph, q, bob, blink } = clock;
  const lift = ph ? -(S >= 6 ? 4 : 1) : 0; // little bounce up
  const half = Math.max(1, Math.round(S / 2)); // sideways shake distance
  const openOrBlink: EyeMode = blink ? 'closed' : 'open';
  const pose: Pose = { dx: 0, dy: 0, eyes: 'open', mouth: 'neutral', arms: 'down' };

  switch (state) {
    case 'idle':
      pose.dy = bob;
      pose.eyes = openOrBlink;
      pose.mouth = !staticFrame && time % 6000 > 4500 ? 'smile' : 'neutral';
      break;
    case 'walk':
      pose.dy = lift;
      pose.mouth = 'smile';
      break;
    case 'jump': {
      const p = staticFrame ? 0.5 : (stT % 800) / 800;
      pose.dy = -Math.round((Math.sin(Math.PI * p) * (S * 4)) / 2) * 2;
      pose.eyes = 'happy';
      pose.mouth = 'grin';
      break;
    }
    case 'dance':
      pose.dx = q ? half : -half;
      pose.dy = lift;
      pose.eyes = 'happy';
      pose.mouth = 'grin';
      pose.arms = q ? 'L' : 'R';
      break;
    case 'wave':
      pose.dy = bob;
      pose.eyes = openOrBlink;
      pose.mouth = 'smile';
      pose.arms = 'waveR';
      break;
    case 'talk':
      pose.dy = bob;
      pose.eyes = openOrBlink;
      pose.mouth = !staticFrame && Math.floor(time / 150) % 2 ? 'O' : 'neutral';
      break;
    case 'happy':
      pose.dy = lift;
      pose.eyes = 'happy';
      pose.mouth = 'grin';
      pose.arms = 'both';
      break;
    case 'love':
      pose.dy = staticFrame ? 0 : (Math.floor(time / 300) % 2) * half;
      pose.eyes = 'heart';
      pose.mouth = 'smile';
      break;
    case 'sad':
      pose.dy = half;
      pose.mouth = 'frown';
      break;
    case 'pained':
      pose.dx = staticFrame ? 0 : Math.floor(time / 70) % 2 ? half : -half;
      pose.eyes = 'squint';
      pose.mouth = 'pained';
      break;
    case 'think':
      pose.dy = bob;
      pose.eyes = 'up';
      break;
    case 'alarm':
      pose.dx = staticFrame ? 0 : Math.floor(time / 60) % 2 ? half : -half;
      pose.eyes = 'wide';
      pose.mouth = 'O';
      pose.arms = 'both';
      break;
    case 'sleep':
      pose.dy = staticFrame ? 0 : (Math.floor(time / 900) % 2) * half;
      pose.eyes = 'closed';
      break;
    default: {
      const unhandled: never = state; // compile error if a new MascotState is added but not handled here
      void unhandled;
    }
  }

  if (hanging) {
    pose.arms = 'both';
    pose.dx = staticFrame ? 0 : Math.round(Math.sin(time / 420) * (S * 0.7));
  }
  return pose;
}

/* -------------------------------------------------------------------------- */
/*  Wardrobe                                                                  */
/* -------------------------------------------------------------------------- */

interface ActiveItem {
  item: WardrobeItemDef;
  color: string | undefined;
}

function collectActiveItems(outfit: MascotOutfit): ActiveItem[] {
  const items: ActiveItem[] = [];
  for (const accId of outfit.accessoryIds) {
    const def = WARDROBE_BY_ID[accId];
    if (def) items.push({ item: def, color: outfit.accessoryColors[accId] || def.defaultColor });
  }
  const single: [string | null, string][] = [
    [outfit.bottomId, outfit.bottomColor],
    [outfit.shoesId, outfit.shoesColor],
    [outfit.topId, outfit.topColor],
    [outfit.headId, outfit.headColor],
  ];
  for (const [id, color] of single) {
    const def = id ? WARDROBE_BY_ID[id] : undefined;
    if (def) items.push({ item: def, color });
  }
  return items;
}

// Item definitions never change while the app runs, so we build the
// "arms raised" / "waving" pixel lists once per item and reuse them.
const armVariantCache = new WeakMap<WardrobeItemDef, { both?: WardrobePixel[]; wave?: WardrobePixel[] }>();

function isArmPixel(p: WardrobePixel): boolean {
  return !!p.attach && p.attach.startsWith('arm');
}

function pixelsForArms(item: WardrobeItemDef, arms: ArmMode): WardrobePixel[] {
  if (arms !== 'both' && arms !== 'waveR') return item.pixels;
  const replacement = arms === 'both' ? item.armUpPixels : item.armWavePixels;
  if (!replacement) return item.pixels;

  let cached = armVariantCache.get(item);
  if (!cached) {
    cached = {};
    armVariantCache.set(item, cached);
  }
  const key = arms === 'both' ? 'both' : 'wave';
  if (!cached[key]) {
    cached[key] = [...item.pixels.filter((p) => !isArmPixel(p)), ...replacement];
  }
  return cached[key] as WardrobePixel[];
}

interface LayerContext {
  state: MascotState;
  arms: ArmMode;
  sitting: boolean;
  clock: Clock;
}

function drawWardrobeLayer(
  b: Brush,
  items: ActiveItem[],
  layer: WardrobeItemDef['layer'],
  lc: LayerContext,
): void {
  const { state, arms, sitting, clock } = lc;
  for (const { item, color } of items) {
    if (item.layer !== layer) continue;
    for (const p of pixelsForArms(item, arms)) {
      let rr = p.r;
      const isLeg = p.attach === 'legL' || p.attach === 'legR';
      if (state === 'walk' && isLeg && (p.attach === 'legL') === (clock.ph === 0)) rr -= 1;
      if (sitting && isLeg) {
        const swing = (p.attach === 'legL') === (clock.q === 0) ? 1 : 0;
        rr = Math.min(18, rr - 1 + swing);
      }
      if (arms === 'L' && p.attach === 'armL') rr -= 4;
      if (arms === 'R' && p.attach === 'armR') rr -= 4;
      paint(b, p.c, rr, resolveItemColor(item, color, p.slot));
    }
  }
}

/* -------------------------------------------------------------------------- */
/*  Body parts                                                                */
/* -------------------------------------------------------------------------- */

function drawBody(
  b: Brush,
  state: MascotState,
  sitting: boolean,
  clock: Clock,
  bloom: BloomOption,
  bodyCol: BodyColorOption,
  blush: boolean,
): void {
  for (const { r, c, ch } of BODY_CELLS) {
    let rr = r;
    if (state === 'walk' && r >= 16 && c < 8 === (clock.ph === 0)) rr = r - 1;
    if (sitting && r >= 16) {
      const swing = c < 8 === (clock.q === 0) ? 1 : 0;
      rr = Math.min(18, r - 1 + swing);
    }
    paint(b, c, rr, paletteColor(ch, bloom, bodyCol, blush));
  }
}

function drawArms(b: Brush, arms: ArmMode, q: 0 | 1, color: string): void {
  let left = LEFT_ARM_DOWN;
  let right = RIGHT_ARM_DOWN;
  if (arms === 'both') {
    left = LEFT_ARM_UP;
    right = RIGHT_ARM_UP;
  } else if (arms === 'L') {
    left = LEFT_ARM_UP;
  } else if (arms === 'R') {
    right = RIGHT_ARM_UP;
  } else if (arms === 'waveR') {
    right = q ? RIGHT_ARM_WAVE_A : RIGHT_ARM_WAVE_B;
  }
  paintCells(b, left, color);
  paintCells(b, right, color);
}

function drawEyes(b: Brush, mode: EyeMode, eyeStyle: MascotOutfit['eyeStyle']): void {
  const effective: EyeMode = mode === 'open' && eyeStyle === 'sleepy' ? 'closed' : mode;

  switch (effective) {
    case 'open':
      paintCells(b, EYE_CELLS, COLOR_EYE);
      if (eyeStyle === 'sparkly') {
        paint(b, 3, 7, COLOR_WHITE);
        paint(b, 11, 7, COLOR_WHITE);
      } else if (eyeStyle === 'lashes') {
        paint(b, 2, 7, COLOR_EYE);
        paint(b, 13, 7, COLOR_EYE);
      }
      break;
    case 'closed':
      for (const [r, c] of EYE_CELLS) {
        if (r === 8) paint(b, c, r, COLOR_EYE);
      }
      if (eyeStyle === 'lashes') {
        paint(b, 2, 8, COLOR_EYE);
        paint(b, 13, 8, COLOR_EYE);
      }
      break;
    case 'happy':
      paintCells(b, HAPPY_EYES, COLOR_EYE);
      break;
    case 'up':
      for (const [r, c] of EYE_CELLS) paint(b, c, r - 1, COLOR_EYE);
      break;
    case 'wide':
      for (const [r, c] of EYE_CELLS) {
        paint(b, c, r, COLOR_EYE);
        if (r === 7) paint(b, c, 6, COLOR_EYE);
      }
      break;
    case 'squint':
      paintCells(b, SQUINT_EYES, COLOR_EYE);
      break;
    case 'heart':
      for (const [r, c] of HEART_PIXELS) {
        paint(b, 2 + c, 6 + r, COLOR_HEART_EYE);
        paint(b, 9 + c, 6 + r, COLOR_HEART_EYE);
      }
      break;
  }
}

function drawMouth(b: Brush, mouth: MouthKey, outfit: MascotOutfit): void {
  const hasLipstick = outfit.accessoryIds.includes('lipstick');
  const color = hasLipstick ? outfit.accessoryColors.lipstick || COLOR_LIPSTICK_DEFAULT : COLOR_EYE;
  for (const [r, c, k] of MOUTHS[mouth]) {
    paint(b, c, r, k === 't' ? COLOR_TONGUE : color);
  }
}

function drawBook(b: Brush, clock: Clock, staticFrame: boolean): void {
  for (const [r, c, col] of BOOK_PIXELS) paint(b, c, r, col);

  // Animated flipping page highlight
  const pageFlip = staticFrame ? 0 : Math.floor(clock.time / 280) % 3;
  if (pageFlip === 0) {
    paint(b, 6, 11, '#F8FAFC');
    paint(b, 9, 12, '#94A3B8');
  } else if (pageFlip === 1) {
    paint(b, 7, 11, '#F8FAFC');
    paint(b, 8, 11, '#CBD5E1');
  } else {
    paint(b, 9, 11, '#F8FAFC');
    paint(b, 6, 12, '#94A3B8');
  }
}

function drawParticles(
  b: Brush,
  state: MascotState,
  clock: Clock,
  staticFrame: boolean,
  particleColor: string,
): void {
  const { time, q } = clock;
  switch (state) {
    case 'sleep': {
      const st = staticFrame ? 1 : Math.floor((time % 2400) / 600);
      Z_SPRITE.forEach((rowStr, i) => {
        for (let j = 0; j < 3; j++) {
          if (rowStr[j] === 'X') paint(b, 12 + j, -6 - st + i, particleColor);
        }
      });
      break;
    }
    case 'think': {
      const n = staticFrame ? 3 : 1 + (Math.floor(time / 400) % 3);
      for (let i = 0; i < n; i++) paint(b, 10 + i * 2, -2, particleColor);
      break;
    }
    case 'alarm':
      for (const r of [-5, -4, -3, -1]) paint(b, 7, r, COLOR_ALARM);
      break;
    case 'sad': {
      const tearY = staticFrame ? 9 : 9 + (Math.floor(time / 300) % 3);
      paint(b, 3, tearY, COLOR_TEAR);
      break;
    }
    case 'pained':
      // Sweat drops sit at the sprite edges, so they are NOT mirrored.
      if (q) {
        fillRaw(b, 0, 1, COLOR_SWEAT);
        fillRaw(b, 15, 3, COLOR_SWEAT);
      } else {
        fillRaw(b, 15, 1, COLOR_SWEAT);
        fillRaw(b, 0, 3, COLOR_SWEAT);
      }
      break;
    case 'love': {
      const st = staticFrame ? 1 : Math.floor((time % 1800) / 600);
      MINI_HEART.forEach((rowStr, i) => {
        for (let j = 0; j < 3; j++) {
          if (rowStr[j] === 'X') paint(b, 12 + j, -4 - st + i, COLOR_HEART_PARTICLE);
        }
      });
      break;
    }
    default:
      break;
  }
}

/* -------------------------------------------------------------------------- */
/*  The main render function                                                  */
/* -------------------------------------------------------------------------- */

function drawThemeAccessoryLayer(
  b: Brush,
  theme: Theme,
  alpha: number,
  layer: 'back' | 'face' | 'head' | 'handheld',
): void {
  if (alpha <= 0.02) return;
  const prevAlpha = b.ctx.globalAlpha;
  b.ctx.globalAlpha = prevAlpha * Math.min(1, Math.max(0, alpha));

  if (theme === 'dark') {
    if (layer === 'back') {
      // Vampire cape
      for (const c of [1, 2, 13, 14]) paint(b, c, 12, '#F59E0B');
      for (const r of [13, 14]) for (const c of [1, 2, 13, 14]) paint(b, c, r, '#7F1D1D');
      for (const c of [0, 1, 2, 13, 14, 15]) paint(b, c, 15, '#7F1D1D');
      for (const c of [0, 1, 2, 3, 12, 13, 14, 15]) paint(b, c, 16, '#450A0A');
      for (const c of [1, 2, 13, 14]) paint(b, c, 17, '#450A0A');
    } else if (layer === 'face') {
      // Tiny fangs grin
      paint(b, 6, 11, '#FFFFFF');
      paint(b, 9, 11, '#FFFFFF');
    }
  } else if (theme === 'light') {
    if (layer === 'face') {
      // Festive red & white scarf
      for (const c of [3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
        paint(b, c, 12, c === 5 || c === 10 ? '#F8FAFC' : '#DC2626');
      }
      paint(b, 10, 13, '#DC2626');
      paint(b, 10, 14, '#F8FAFC');
      paint(b, 10, 15, '#DC2626');
    } else if (layer === 'head') {
      // Cozy winter beanie
      for (const c of [6, 7, 8, 9]) paint(b, c, 0, '#F8FAFC');
      for (const c of [4, 5, 6, 7, 8, 9, 10, 11]) paint(b, c, 1, '#2563EB');
      for (const c of [3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) paint(b, c, 2, '#2563EB');
      for (const c of [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]) paint(b, c, 3, '#1D4ED8');
      for (const c of [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]) paint(b, c, 4, '#F8FAFC');
    }
  } else if (theme === 'forest') {
    if (layer === 'head') {
      // Woodland leaf hat + sprout
      paint(b, 7, -1, '#4ADE80');
      paint(b, 8, -1, '#22C55E');
      paint(b, 7, 0, '#16A34A');
      paint(b, 9, 0, '#4ADE80');
      paint(b, 10, 0, '#22C55E');
      for (const c of [4, 5, 6, 7, 8, 9, 10, 11]) paint(b, c, 1, '#15803D');
      for (const c of [3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) paint(b, c, 2, '#166534');
      for (const c of [3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) paint(b, c, 3, '#22C55E');
    }
  } else if (theme === 'abyss') {
    if (layer === 'face') {
      // Brass & glass diving helmet rim
      for (const c of [3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) paint(b, c, 4, '#D97706');
      for (const c of [3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) paint(b, c, 12, '#D97706');
      for (const r of [5, 6, 7, 8, 9, 10, 11]) {
        paint(b, 2, r, '#B45309');
        paint(b, 13, r, '#B45309');
      }
      // Subtle glass glint
      paint(b, 4, 6, '#BAE6FD');
      paint(b, 5, 5, '#E0F2FE');
    }
  } else if (theme === 'violet') {
    if (layer === 'head') {
      // Starry wizard hat
      paint(b, 8, -4, '#FDE047');
      paint(b, 7, -3, '#7C3AED');
      paint(b, 8, -3, '#7C3AED');
      for (const c of [6, 7, 8, 9]) paint(b, c, -2, '#6D28D9');
      for (const c of [5, 6, 7, 8, 9, 10]) paint(b, c, -1, '#6D28D9');
      for (const c of [5, 6, 7, 8, 9, 10]) paint(b, c, 0, '#5B21B6');
      paint(b, 7, 0, '#FDE047');
      for (const c of [4, 5, 6, 7, 8, 9, 10, 11]) paint(b, c, 1, '#5B21B6');
      for (const c of [4, 5, 6, 7, 8, 9, 10, 11]) paint(b, c, 2, '#F59E0B');
      for (const c of [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]) paint(b, c, 3, '#4C1D95');
    }
  } else if (theme === 'grey') {
    if (layer === 'handheld') {
      // Rain umbrella held on right side
      for (const r of [-2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
        paint(b, 15, r, '#94A3B8');
      }
      paint(b, 14, 11, '#475569');
      paint(b, 15, 11, '#475569');
      for (const c of [8, 9, 10, 11, 12, 13, 14, 15, 16, 17]) paint(b, c, -3, '#3B82F6');
      for (const c of [10, 11, 12, 13, 14, 15, 16]) paint(b, c, -4, '#60A5FA');
      for (const c of [12, 13, 14]) paint(b, c, -5, '#93C5FD');
    }
  }

  b.ctx.globalAlpha = prevAlpha;
}

export function renderThistleFrame(ctx: CanvasRenderingContext2D, opts: RenderThistleOptions): void {
  const {
    state,
    outfit,
    pixelSize: S,
    originX,
    originY,
    dir = 1,
    t = 0,
    stT = 0,
    particleColor = FALLBACK_PARTICLE_COLOR,
    sitting = false,
    hanging = false,
    studying = false,
    staticFrame = false,
    themeAccessory,
    themeAccessoryAlpha = 1,
  } = opts;

  const bloom = BLOOM_OPTIONS.find((o) => o.id === outfit.bloomId) || BLOOM_OPTIONS[0];
  const bodyCol = BODY_COLOR_OPTIONS.find((o) => o.id === outfit.bodyColorId) || BODY_COLOR_OPTIONS[0];

  const clock = makeClock(t, S, staticFrame);
  const pose = computePose(state, clock, S, stT, staticFrame, hanging);

  const b: Brush = {
    ctx,
    ox: Math.round(originX + pose.dx),
    y0: Math.round(originY + pose.dy),
    S,
    dir,
  };
  const items = collectActiveItems(outfit);
  const layerCtx: LayerContext = { state, arms: pose.arms, sitting, clock };

  // Paint order (back to front)
  drawWardrobeLayer(b, items, 'back', layerCtx); //     1. cape, wings, backpack
  if (themeAccessory) drawThemeAccessoryLayer(b, themeAccessory, themeAccessoryAlpha, 'back');
  drawBody(b, state, sitting, clock, bloom, bodyCol, outfit.blush); // 2. body + legs
  drawArms(b, pose.arms, clock.q, bodyCol.dark); //      2b. arms
  drawWardrobeLayer(b, items, 'bottoms', layerCtx); //   3. clothes
  drawWardrobeLayer(b, items, 'shoes', layerCtx);
  drawWardrobeLayer(b, items, 'tops', layerCtx);
  drawEyes(b, pose.eyes, outfit.eyeStyle); //            4. face parts always above clothes
  drawMouth(b, pose.mouth, outfit);
  drawWardrobeLayer(b, items, 'face', layerCtx); //      5. glasses, masks...
  if (themeAccessory) drawThemeAccessoryLayer(b, themeAccessory, themeAccessoryAlpha, 'face');
  drawWardrobeLayer(b, items, 'head', layerCtx); //      hats
  if (themeAccessory) drawThemeAccessoryLayer(b, themeAccessory, themeAccessoryAlpha, 'head');
  drawWardrobeLayer(b, items, 'handheld', layerCtx); //  held items
  if (themeAccessory) drawThemeAccessoryLayer(b, themeAccessory, themeAccessoryAlpha, 'handheld');

  if (studying) drawBook(b, clock, staticFrame);
  drawParticles(b, state, clock, staticFrame, particleColor);
}

/* -------------------------------------------------------------------------- */
/*  Reading the particle colour cheaply                                       */
/* -------------------------------------------------------------------------- */

/**
 * getComputedStyle() makes the browser work out CSS, which is slow to do 60
 * times per second. The particle colour only changes when the theme changes,
 * so this returns a reader that re-checks at most once per `maxAgeMs`.
 */
export function createParticleColorReader(el: Element, maxAgeMs = 1000): () => string {
  let color = FALLBACK_PARTICLE_COLOR;
  let checkedAt = -Infinity;
  return () => {
    const nowMs = performance.now();
    if (nowMs - checkedAt > maxAgeMs) {
      color = getComputedStyle(el).color || FALLBACK_PARTICLE_COLOR;
      checkedAt = nowMs;
    }
    return color;
  };
}

/* -------------------------------------------------------------------------- */
/*  React component                                                           */
/* -------------------------------------------------------------------------- */

const PREVIEW_FRAME_INTERVAL_MS = 30; // ~30 frames per second is plenty for pixel art

interface ThistleSpriteProps {
  state: MascotState;
  outfit: MascotOutfit;
  pixelSize?: number;
  dir?: 1 | -1;
  animated?: boolean;
  className?: string;
  ariaLabel?: string;
}

/**
 * Self-contained canvas sprite component used in MascotPage preview and wardrobe thumbnails.
 * Animation pauses when the tab is hidden or the sprite is scrolled out of view,
 * and is replaced by a still frame when the OS asks for reduced motion.
 */
export const ThistleSprite: React.FC<ThistleSpriteProps> = ({
  state,
  outfit,
  pixelSize = 6,
  dir = 1,
  animated = true,
  className = '',
  ariaLabel = 'Thistle mascot preview',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const reducedMotion = usePrefersReducedMotion();
  const shouldAnimate = animated && !reducedMotion;

  const width = (16 + SPRITE_PAD_COLS * 2) * pixelSize;
  const height = (20 + SPRITE_PAD_TOP_ROWS + SPRITE_PAD_BOTTOM_ROWS) * pixelSize;

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;

    const readParticleColor = createParticleColorReader(cv);
    const originX = SPRITE_PAD_COLS * pixelSize;
    const originY = SPRITE_PAD_TOP_ROWS * pixelSize;

    if (!shouldAnimate) {
      ctx.clearRect(0, 0, width, height);
      renderThistleFrame(ctx, {
        state,
        outfit,
        pixelSize,
        originX,
        originY,
        dir,
        particleColor: readParticleColor(),
        staticFrame: true,
      });
      return;
    }

    let rafId = 0;
    let lastDrawAt = -Infinity;
    let visible = true;
    const start = performance.now();

    // Stop drawing while scrolled out of view (wardrobe grids can hold many sprites).
    const observer =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver((entries) => {
            const last = entries[entries.length - 1];
            if (last) visible = last.isIntersecting;
          })
        : null;
    observer?.observe(cv);

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (document.hidden || !visible) return;
      if (now - lastDrawAt < PREVIEW_FRAME_INTERVAL_MS) return;
      lastDrawAt = now;

      ctx.clearRect(0, 0, width, height);
      renderThistleFrame(ctx, {
        state,
        outfit,
        pixelSize,
        originX,
        originY,
        dir,
        t: now,
        stT: now - start,
        particleColor: readParticleColor(),
      });
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, [state, outfit, pixelSize, dir, shouldAnimate, width, height]);

  return (
    <canvas
      ref={canvasRef}
      width={width}
      height={height}
      role="img"
      aria-label={ariaLabel}
      className={className}
      style={{ imageRendering: 'pixelated' }}
    />
  );
};