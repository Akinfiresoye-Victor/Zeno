import React, { useEffect, useRef } from 'react';
import { MascotOutfit, MascotState, WardrobeItemDef, WardrobePixel } from '../../mascot/types';
import {
  BLOOM_OPTIONS,
  BODY_COLOR_OPTIONS,
  WARDROBE_BY_ID,
} from '../../mascot/wardrobe';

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

type MouthKey = 'neutral' | 'smile' | 'frown' | 'pained' | 'O' | 'grin';
type EyeMode = 'open' | 'closed' | 'happy' | 'up' | 'wide' | 'squint' | 'heart';
type ArmMode = 'down' | 'both' | 'L' | 'R' | 'waveR';

const MOUTHS: Record<MouthKey, [number, number, string?][]> = {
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

const HEART_PIXELS: [number, number][] = [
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
}

function drawPix(
  ctx: CanvasRenderingContext2D,
  c: number,
  r: number,
  col: string,
  ox: number,
  oy: number,
  S: number,
): void {
  ctx.fillStyle = col;
  ctx.fillRect(Math.round(ox + c * S), Math.round(oy + r * S), S, S);
}

function resolveItemColor(
  item: WardrobeItemDef,
  primaryOverride: string | undefined,
  slot: WardrobePixel['slot'],
): string {
  if (slot === 'primary') return primaryOverride || item.defaultColor;
  if (slot === 'secondary') return item.secondaryColor || primaryOverride || item.defaultColor;
  return item.accentColor || item.secondaryColor || item.defaultColor;
}

export function renderThistleFrame(
  ctx: CanvasRenderingContext2D,
  opts: RenderThistleOptions,
): void {
  const {
    state,
    outfit,
    pixelSize: S,
    originX,
    originY,
    dir = 1,
    t = 0,
    stT = 0,
    particleColor = '#94A3B8',
    sitting = false,
    hanging = false,
    studying = false,
    staticFrame = false,
  } = opts;

  const bloom = BLOOM_OPTIONS.find((b) => b.id === outfit.bloomId) || BLOOM_OPTIONS[0];
  const bodyCol = BODY_COLOR_OPTIONS.find((b) => b.id === outfit.bodyColorId) || BODY_COLOR_OPTIONS[0];

  const time = staticFrame ? 0 : t;
  const ph = staticFrame ? 0 : Math.floor(time / 140) % 2;
  const q = staticFrame ? 0 : Math.floor(time / 250) % 2;
  const bob = staticFrame ? 0 : (Math.floor(time / 500) % 2) * (S >= 6 ? 4 : 1);
  const blink = staticFrame ? false : time % 3200 < 140;

  let dy = 0;
  let dx = 0;
  let mode: EyeMode = 'open';
  let mouth: MouthKey = 'neutral';
  let arms: ArmMode = 'down';

  if (state === 'idle') {
    dy = bob;
    mode = blink ? 'closed' : 'open';
    mouth = !staticFrame && time % 6000 > 4500 ? 'smile' : 'neutral';
  } else if (state === 'walk') {
    dy = ph * -(S >= 6 ? 4 : 1);
    mouth = 'smile';
  } else if (state === 'jump') {
    const p = staticFrame ? 0.5 : (stT % 800) / 800;
    dy = -Math.round((Math.sin(Math.PI * p) * (S * 4)) / 2) * 2;
    mode = 'happy';
    mouth = 'grin';
  } else if (state === 'dance') {
    dx = q ? Math.max(1, Math.round(S / 2)) : -Math.max(1, Math.round(S / 2));
    dy = ph * -(S >= 6 ? 4 : 1);
    mode = 'happy';
    mouth = 'grin';
    arms = q ? 'L' : 'R';
  } else if (state === 'wave') {
    dy = bob;
    mode = blink ? 'closed' : 'open';
    mouth = 'smile';
    arms = 'waveR';
  } else if (state === 'talk') {
    dy = bob;
    mode = blink ? 'closed' : 'open';
    mouth = !staticFrame && Math.floor(time / 150) % 2 ? 'O' : 'neutral';
  } else if (state === 'happy') {
    dy = ph * -(S >= 6 ? 4 : 1);
    mode = 'happy';
    mouth = 'grin';
    arms = 'both';
  } else if (state === 'love') {
    dy = staticFrame ? 0 : (Math.floor(time / 300) % 2) * Math.max(1, Math.round(S / 2));
    mode = 'heart';
    mouth = 'smile';
  } else if (state === 'sad') {
    dy = Math.max(1, Math.round(S / 2));
    mode = 'open';
    mouth = 'frown';
  } else if (state === 'pained') {
    dx = staticFrame ? 0 : Math.floor(time / 70) % 2 ? Math.max(1, Math.round(S / 2)) : -Math.max(1, Math.round(S / 2));
    mode = 'squint';
    mouth = 'pained';
  } else if (state === 'think') {
    dy = bob;
    mode = 'up';
    mouth = 'neutral';
  } else if (state === 'alarm') {
    dx = staticFrame ? 0 : Math.floor(time / 60) % 2 ? Math.max(1, Math.round(S / 2)) : -Math.max(1, Math.round(S / 2));
    mode = 'wide';
    mouth = 'O';
    arms = 'both';
  } else if (state === 'sleep') {
    dy = staticFrame ? 0 : (Math.floor(time / 900) % 2) * Math.max(1, Math.round(S / 2));
    mode = 'closed';
    mouth = 'neutral';
  }

  if (hanging) {
    arms = 'both';
    dx = staticFrame ? 0 : Math.round(Math.sin(time / 420) * (S * 0.7));
  }

  const ox = Math.round(originX + dx);
  const y0 = Math.round(originY + dy);
  const ec = '#26215C';
  const ad = bodyCol.dark;
  const pal: Record<string, string> = {
    P: bloom.primary,
    L: bloom.light,
    G: bodyCol.body,
    D: bodyCol.dark,
    M: outfit.blush ? '#ED93B1' : bodyCol.body,
  };

  const m = (c: number) => (dir < 0 ? 15 - c : c);

  // Gather active wardrobe items by layer
  const activeItems: { item: WardrobeItemDef; color: string }[] = [];
  for (const accId of outfit.accessoryIds) {
    const def = WARDROBE_BY_ID[accId];
    if (def) {
      activeItems.push({ item: def, color: outfit.accessoryColors[accId] || def.defaultColor });
    }
  }
  if (outfit.bottomId && WARDROBE_BY_ID[outfit.bottomId]) {
    activeItems.push({ item: WARDROBE_BY_ID[outfit.bottomId], color: outfit.bottomColor });
  }
  if (outfit.shoesId && WARDROBE_BY_ID[outfit.shoesId]) {
    activeItems.push({ item: WARDROBE_BY_ID[outfit.shoesId], color: outfit.shoesColor });
  }
  if (outfit.topId && WARDROBE_BY_ID[outfit.topId]) {
    activeItems.push({ item: WARDROBE_BY_ID[outfit.topId], color: outfit.topColor });
  }
  if (outfit.headId && WARDROBE_BY_ID[outfit.headId]) {
    activeItems.push({ item: WARDROBE_BY_ID[outfit.headId], color: outfit.headColor });
  }

  const drawWardrobeLayer = (layerName: WardrobeItemDef['layer']) => {
    for (const { item, color } of activeItems) {
      if (item.layer !== layerName) continue;
      const pixels =
        arms === 'both' && item.armUpPixels
          ? [...item.pixels.filter((p) => !p.attach?.startsWith('arm')), ...item.armUpPixels]
          : arms === 'waveR' && item.armWavePixels
            ? [...item.pixels.filter((p) => !p.attach?.startsWith('arm')), ...item.armWavePixels]
            : item.pixels;

      for (const p of pixels) {
        let rr = p.r;
        let cc = p.c;
        if (state === 'walk' && (p.attach === 'legL' || p.attach === 'legR')) {
          if ((p.attach === 'legL') === (ph === 0)) rr = rr - 1;
        }
        if (sitting && (p.attach === 'legL' || p.attach === 'legR')) {
          const swing = (p.attach === 'legL') === (q === 0) ? 1 : 0;
          rr = Math.min(18, rr - 1 + swing);
        }
        if (arms === 'L' && p.attach === 'armL') rr -= 4;
        if (arms === 'R' && p.attach === 'armR') rr -= 4;
        drawPix(ctx, m(cc), rr, resolveItemColor(item, color, p.slot), ox, y0, S);
      }
    }
  };

  // 1. Back layer (cape, wings, backpack)
  drawWardrobeLayer('back');

  // 2. Body + legs + arms
  const eyes: [number, number][] = [];
  for (let r = 0; r < THISTLE_GRID.length; r++) {
    for (let c = 0; c < 16; c++) {
      const ch = THISTLE_GRID[r][c];
      if (ch === '.') continue;
      if (ch === 'E') {
        eyes.push([r, c]);
        continue;
      }
      let rr = r;
      if (state === 'walk' && r >= 16 && (c < 8) === (ph === 0)) {
        rr = r - 1;
      }
      if (sitting && r >= 16) {
        const swing = (c < 8) === (q === 0) ? 1 : 0;
        rr = Math.min(18, r - 1 + swing);
      }
      drawPix(ctx, m(c), rr, pal[ch], ox, y0, S);
    }
  }

  // Arms
  const lDown: [number, number][] = [
    [10, 0],
    [11, 0],
    [12, 0],
  ];
  const rDown: [number, number][] = [
    [10, 15],
    [11, 15],
    [12, 15],
  ];
  const lUp: [number, number][] = [
    [7, 0],
    [6, 0],
    [5, 0],
  ];
  const rUp: [number, number][] = [
    [7, 15],
    [6, 15],
    [5, 15],
  ];
  let la = lDown;
  let ra = rDown;
  if (arms === 'both') {
    la = lUp;
    ra = rUp;
  } else if (arms === 'L') {
    la = lUp;
  } else if (arms === 'R') {
    ra = rUp;
  } else if (arms === 'waveR') {
    ra = [[7, 15], [6, 15], q ? [5, 15] : [5, 14]];
  }
  for (const [r, c] of [...la, ...ra]) {
    drawPix(ctx, m(c), r, ad, ox, y0, S);
  }

  // 3. Clothing layers (bottoms -> shoes -> tops)
  drawWardrobeLayer('bottoms');
  drawWardrobeLayer('shoes');
  drawWardrobeLayer('tops');

  // 4. Eyes (always visible above clothes)
  const effectiveMode: EyeMode =
    mode === 'open' && outfit.eyeStyle === 'sleepy' ? 'closed' : mode;

  if (effectiveMode === 'open') {
    for (const [r, c] of eyes) {
      drawPix(ctx, m(c), r, ec, ox, y0, S);
    }
    if (outfit.eyeStyle === 'sparkly') {
      drawPix(ctx, m(3), 7, '#FFFFFF', ox, y0, S);
      drawPix(ctx, m(11), 7, '#FFFFFF', ox, y0, S);
    } else if (outfit.eyeStyle === 'lashes') {
      drawPix(ctx, m(2), 7, ec, ox, y0, S);
      drawPix(ctx, m(13), 7, ec, ox, y0, S);
    }
  } else if (effectiveMode === 'closed') {
    for (const [r, c] of eyes) {
      if (r === 8) drawPix(ctx, m(c), r, ec, ox, y0, S);
    }
    if (outfit.eyeStyle === 'lashes') {
      drawPix(ctx, m(2), 8, ec, ox, y0, S);
      drawPix(ctx, m(13), 8, ec, ox, y0, S);
    }
  } else if (effectiveMode === 'happy') {
    const happyPts: [number, number][] = [
      [8, 3],
      [7, 4],
      [8, 5],
      [8, 10],
      [7, 11],
      [8, 12],
    ];
    for (const [r, c] of happyPts) drawPix(ctx, m(c), r, ec, ox, y0, S);
  } else if (effectiveMode === 'up') {
    for (const [r, c] of eyes) drawPix(ctx, m(c), r - 1, ec, ox, y0, S);
  } else if (effectiveMode === 'wide') {
    for (const [r, c] of eyes) {
      drawPix(ctx, m(c), r, ec, ox, y0, S);
      if (r === 7) drawPix(ctx, m(c), 6, ec, ox, y0, S);
    }
  } else if (effectiveMode === 'squint') {
    const sq: [number, number][] = [
      [7, 3],
      [8, 4],
      [9, 3],
      [7, 12],
      [8, 11],
      [9, 12],
    ];
    for (const [r, c] of sq) drawPix(ctx, m(c), r, ec, ox, y0, S);
  } else if (effectiveMode === 'heart') {
    for (const [r, c] of HEART_PIXELS) {
      drawPix(ctx, m(2 + c), 6 + r, '#E24B4A', ox, y0, S);
      drawPix(ctx, m(9 + c), 6 + r, '#E24B4A', ox, y0, S);
    }
  }

  // 5. Mouth (always visible above clothes)
  const hasLipstick = outfit.accessoryIds.includes('lipstick');
  const mouthPrimaryColor = hasLipstick
    ? outfit.accessoryColors.lipstick || '#E11D48'
    : ec;
  for (const [r, c, k] of MOUTHS[mouth]) {
    drawPix(ctx, m(c), r, k === 't' ? '#ED93B1' : mouthPrimaryColor, ox, y0, S);
  }

  // 6. Face, Head, Handheld layers
  drawWardrobeLayer('face');
  drawWardrobeLayer('head');
  drawWardrobeLayer('handheld');

  // 7. State particles & study prop
  if (studying) {
    // Draw a cute open pixel book / notepad held in front of Bud
    const bookBase = [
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
    ] as const;
    for (const [r, c, col] of bookBase) {
      drawPix(ctx, m(c), r, col, ox, y0, S);
    }
    // Animated flipping page highlight
    const pageFlip = staticFrame ? 0 : Math.floor(time / 280) % 3;
    if (pageFlip === 0) {
      drawPix(ctx, m(6), 11, '#F8FAFC', ox, y0, S);
      drawPix(ctx, m(9), 12, '#94A3B8', ox, y0, S);
    } else if (pageFlip === 1) {
      drawPix(ctx, m(7), 11, '#F8FAFC', ox, y0, S);
      drawPix(ctx, m(8), 11, '#CBD5E1', ox, y0, S);
    } else {
      drawPix(ctx, m(9), 11, '#F8FAFC', ox, y0, S);
      drawPix(ctx, m(6), 12, '#94A3B8', ox, y0, S);
    }
  }

  if (state === 'sleep') {
    const st = staticFrame ? 1 : Math.floor((time % 2400) / 600);
    Z_SPRITE.forEach((rowStr, i) => {
      for (let j = 0; j < 3; j++) {
        if (rowStr[j] === 'X') {
          drawPix(ctx, m(12 + j), -6 - st + i, particleColor, ox, y0, S);
        }
      }
    });
  } else if (state === 'think') {
    const n = staticFrame ? 3 : 1 + (Math.floor(time / 400) % 3);
    for (let i = 0; i < n; i++) {
      drawPix(ctx, m(10 + i * 2), -2, particleColor, ox, y0, S);
    }
  } else if (state === 'alarm') {
    for (const r of [-5, -4, -3, -1]) {
      drawPix(ctx, m(7), r, '#E24B4A', ox, y0, S);
    }
  } else if (state === 'sad') {
    const tearY = staticFrame ? 9 : 9 + (Math.floor(time / 300) % 3);
    drawPix(ctx, m(3), tearY, '#85B7EB', ox, y0, S);
  } else if (state === 'pained') {
    if (q) {
      drawPix(ctx, 0, 1, '#EF9F27', ox, y0, S);
      drawPix(ctx, 15, 3, '#EF9F27', ox, y0, S);
    } else {
      drawPix(ctx, 15, 1, '#EF9F27', ox, y0, S);
      drawPix(ctx, 0, 3, '#EF9F27', ox, y0, S);
    }
  } else if (state === 'love') {
    const st = staticFrame ? 1 : Math.floor((time % 1800) / 600);
    MINI_HEART.forEach((rowStr, i) => {
      for (let j = 0; j < 3; j++) {
        if (rowStr[j] === 'X') {
          drawPix(ctx, m(12 + j), -4 - st + i, '#D4537E', ox, y0, S);
        }
      }
    });
  }
}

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
  // Pad top by 6 rows for tall hats & particles, sides by 3 cols for wings/handheld
  const padCols = 3;
  const padTopRows = 6;
  const padBottomRows = 1;
  const width = (16 + padCols * 2) * pixelSize;
  const height = (20 + padTopRows + padBottomRows) * pixelSize;

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;

    const particleCol = getComputedStyle(cv).color || '#94A3B8';
    const ox = padCols * pixelSize;
    const oy = padTopRows * pixelSize;

    if (!animated) {
      ctx.clearRect(0, 0, width, height);
      renderThistleFrame(ctx, {
        state,
        outfit,
        pixelSize,
        originX: ox,
        originY: oy,
        dir,
        particleColor: particleCol,
        staticFrame: true,
      });
      return;
    }

    let rafId = 0;
    const start = performance.now();
    const tick = (now: number) => {
      ctx.clearRect(0, 0, width, height);
      renderThistleFrame(ctx, {
        state,
        outfit,
        pixelSize,
        originX: ox,
        originY: oy,
        dir,
        t: now,
        stT: now - start,
        particleColor: particleCol,
      });
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [state, outfit, pixelSize, dir, animated, width, height]);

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
