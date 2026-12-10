import type { NavigationTab } from '../types';
import type { Theme } from '../ui/theme';

/* -------------------------------------------------------------------------- */
/*  Small helper: turns a list of allowed strings into a "type guard".        */
/*  A type guard is a function that checks a value at RUNTIME and tells       */
/*  TypeScript "yes, this really is one of the allowed strings".              */
/*  Useful when you load saved settings from disk (TypeScript types vanish    */
/*  when the app runs, so a bad saved value would otherwise slip through).    */
/* -------------------------------------------------------------------------- */

function makeGuard<T extends string>(values: readonly T[]) {
  return (value: unknown): value is T =>
    typeof value === 'string' && (values as readonly string[]).indexOf(value) !== -1;
}

/* -------------------------------------------------------------------------- */
/*  Mascot states                                                             */
/* -------------------------------------------------------------------------- */

// Single source of truth: the type, the list and the labels all come from here,
// so they can never drift apart.
export const MASCOT_STATE_IDS = [
  'idle',
  'walk',
  'jump',
  'dance',
  'wave',
  'talk',
  'happy',
  'love',
  'sad',
  'pained',
  'think',
  'alarm',
  'sleep',
] as const;

export type MascotState = (typeof MASCOT_STATE_IDS)[number];

// Record<MascotState, string> forces a label for EVERY state. If you add a new
// id above and forget its label here, TypeScript shows an error.
const MASCOT_STATE_LABELS: Record<MascotState, string> = {
  idle: 'Idle',
  walk: 'Walk',
  jump: 'Jump',
  dance: 'Dance',
  wave: 'Wave',
  talk: 'Talk',
  happy: 'Happy',
  love: 'Love',
  sad: 'Sad',
  pained: 'Pained',
  think: 'Think',
  alarm: 'Alarm',
  sleep: 'Sleep',
};

export const MASCOT_STATES: { id: MascotState; label: string }[] = MASCOT_STATE_IDS.map((id) => ({
  id,
  label: MASCOT_STATE_LABELS[id],
}));

export const isMascotState = makeGuard(MASCOT_STATE_IDS);

/* -------------------------------------------------------------------------- */
/*  Appearance                                                                */
/* -------------------------------------------------------------------------- */

export const EYE_STYLES = ['round', 'sparkly', 'sleepy', 'lashes'] as const;
export type EyeStyle = (typeof EYE_STYLES)[number];
export const isEyeStyle = makeGuard(EYE_STYLES);

export const WARDROBE_CATEGORIES = ['body', 'head', 'tops', 'bottoms', 'shoes', 'accessories'] as const;
export type WardrobeCategory = (typeof WARDROBE_CATEGORIES)[number];

/**
 * The order layers are painted, first = painted first (furthest back),
 * last = painted last (on top of everything).
 * NOTE: I assumed the order you wrote in the original union is the paint order.
 * If your renderer uses a different order, change it here, in one place.
 */
export const WARDROBE_LAYER_ORDER = [
  'back',
  'body',
  'bottoms',
  'shoes',
  'tops',
  'face',
  'head',
  'handheld',
] as const;

export type WardrobeLayerOrder = (typeof WARDROBE_LAYER_ORDER)[number];

/** Use with Array.sort to paint layers in the right order: items.sort((a, b) => compareWardrobeLayers(a.layer, b.layer)) */
export function compareWardrobeLayers(a: WardrobeLayerOrder, b: WardrobeLayerOrder): number {
  return WARDROBE_LAYER_ORDER.indexOf(a) - WARDROBE_LAYER_ORDER.indexOf(b);
}

export const COLOR_SLOTS = ['primary', 'secondary', 'accent'] as const;
export type ColorSlot = (typeof COLOR_SLOTS)[number];

/** Which limb a pixel belongs to, so it moves when that limb moves. */
export type WardrobeAttach = 'legL' | 'legR' | 'armL' | 'armR';

/**
 * A single pixel coordinate in the 16x20 sprite grid.
 * r = row (0 is the top row, 19 is the bottom row)
 * c = column (0 is the left column, 15 is the right column)
 * r can be negative (e.g. -2 to -1) for tall hats, crowns and antennae that
 * stick out above the head.
 */
export interface WardrobePixel {
  r: number;
  c: number;
  /** Which of the item's colours this pixel uses (see WardrobeItemDef). */
  slot: ColorSlot;
  /** Optional: make this pixel move together with a limb. */
  attach?: WardrobeAttach;
}

export interface WardrobeItemDef {
  id: string;
  name: string;
  category: Exclude<WardrobeCategory, 'body'>;
  layer: WardrobeLayerOrder;
  /** If true, the user can change the primary colour. */
  tintable: boolean;
  defaultColor: string;
  secondaryColor?: string;
  accentColor?: string;
  pixels: WardrobePixel[];
  /** Optional pixels used when arms are raised (e.g. sleeves) */
  armUpPixels?: WardrobePixel[];
  /** Optional pixels used when waving right arm */
  armWavePixels?: WardrobePixel[];
}

export interface BloomOption {
  id: string;
  name: string;
  primary: string;
  light: string;
}

export interface BodyColorOption {
  id: string;
  name: string;
  body: string;
  dark: string;
}

export interface MascotOutfit {
  bloomId: string;
  bodyColorId: string;
  blush: boolean;
  eyeStyle: EyeStyle;
  /** For headId / topId / bottomId / shoesId: null means "wearing nothing there". */
  headId: string | null;
  headColor: string;
  topId: string | null;
  topColor: string;
  bottomId: string | null;
  bottomColor: string;
  shoesId: string | null;
  shoesColor: string;
  accessoryIds: string[];
  /** Maps an accessory id to its chosen colour. */
  accessoryColors: Record<string, string>;
}

/* -------------------------------------------------------------------------- */
/*  Behaviour settings                                                        */
/* -------------------------------------------------------------------------- */

export const ACTIVITY_LEVELS = ['calm', 'normal', 'playful'] as const;
export type ActivityLevel = (typeof ACTIVITY_LEVELS)[number];
export const isActivityLevel = makeGuard(ACTIVITY_LEVELS);

export const CHATTER_LEVELS = ['silent', 'occasional', 'chatty'] as const;
export type ChatterLevel = (typeof CHATTER_LEVELS)[number];
export const isChatterLevel = makeGuard(CHATTER_LEVELS);

export interface MascotBehaviorSettings {
  activity: ActivityLevel;
  chatter: ChatterLevel;
  /** If true, the mascot stays on the bottom of the window and never climbs UI elements. */
  bottomOnly: boolean;
}

/** Starting values for a fresh install. These three values are my guess, so change them if you like. */
export const DEFAULT_BEHAVIOR_SETTINGS: MascotBehaviorSettings = {
  activity: 'normal',
  chatter: 'occasional',
  bottomOnly: false,
};

export interface MascotConfig {
  enabled: boolean;
  nickname: string;
  outfit: MascotOutfit;
  behavior: MascotBehaviorSettings;
}

/* -------------------------------------------------------------------------- */
/*  Events                                                                    */
/* -------------------------------------------------------------------------- */

export type SceneMascotAction =
  | 'build_snowman'
  | 'snow_angel'
  | 'throw_snowball'
  | 'chat_snowman'
  | 'water_plants'
  | 'plant_sapling'
  | 'chase_butterfly'
  | 'rest_tree'
  | 'bat_companion'
  | 'puddle_hop'
  | 'shake_water'
  | 'swim_plankton'
  | 'curious_jellyfish'
  | 'stargaze'
  | 'catch_star';

export interface SceneGroundInfo {
  y: number;
  ranges: Array<{ x1: number; x2: number }>;
  floors: Array<{ x1: number; x2: number; y: number }>;
}

export type MascotEvent =
  | { type: 'chat_sent'; text?: string }
  | { type: 'chat_streaming' }
  | { type: 'chat_finished' }
  | { type: 'chat_error'; message?: string }
  | { type: 'orchid_block'; reason?: string }
  | { type: 'memory_updated' }
  | { type: 'zenobud_completed' }
  | { type: 'page_changed'; page: NavigationTab }
  | { type: 'theme_changed'; theme: Theme }
  | { type: 'lite_toggled'; enabled: boolean }
  | { type: 'file_opened'; extension: string }
  | { type: 'custom_state'; state: MascotState }
  | { type: 'custom_say'; text: string }
  | {
      type: 'scene_action_request';
      requestId: string;
      theme: Theme;
      action: SceneMascotAction;
      targetX: number;
      targetY?: number;
      durationMs?: number;
      say?: string;
    }
  | {
      type: 'scene_action_progress';
      requestId: string;
      theme: Theme;
      action: SceneMascotAction;
      progress: number;
      x: number;
      y: number;
    }
  | {
      type: 'scene_action_done';
      requestId: string;
      theme: Theme;
      action: SceneMascotAction;
      completed: boolean;
    }
  | {
      type: 'scene_ground_query';
      callback: (ground: SceneGroundInfo) => void;
    };

/** Just the names: 'chat_sent' | 'chat_streaming' | ... */
export type MascotEventType = MascotEvent['type'];

/**
 * Picks ONE event shape by its name. Handy in handlers:
 *   function onPageChanged(e: MascotEventOf<'page_changed'>) { e.page ... }
 */
export type MascotEventOf<T extends MascotEventType> = Extract<MascotEvent, { type: T }>;

/* -------------------------------------------------------------------------- */
/*  Context snapshot (used by mascotContext.ts)                               */
/* -------------------------------------------------------------------------- */

export type ChatStatus = 'idle' | 'thinking' | 'streaming';

export interface MascotContextSnapshot {
  page: NavigationTab;
  chatStatus: ChatStatus;
  recentMessages: string[];
  recentExtensions: string[];
  workspaceName: string | null;
  messageCountInSession: number;
  lastTheme: Theme | null;
}