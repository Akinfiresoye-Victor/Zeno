import { NavigationTab } from '../types';
import { Theme } from '../ui/theme';

export type MascotState =
  | 'idle'
  | 'walk'
  | 'jump'
  | 'dance'
  | 'wave'
  | 'talk'
  | 'happy'
  | 'love'
  | 'sad'
  | 'pained'
  | 'think'
  | 'alarm'
  | 'sleep';

export const MASCOT_STATES: { id: MascotState; label: string }[] = [
  { id: 'idle', label: 'Idle' },
  { id: 'walk', label: 'Walk' },
  { id: 'jump', label: 'Jump' },
  { id: 'dance', label: 'Dance' },
  { id: 'wave', label: 'Wave' },
  { id: 'talk', label: 'Talk' },
  { id: 'happy', label: 'Happy' },
  { id: 'love', label: 'Love' },
  { id: 'sad', label: 'Sad' },
  { id: 'pained', label: 'Pained' },
  { id: 'think', label: 'Think' },
  { id: 'alarm', label: 'Alarm' },
  { id: 'sleep', label: 'Sleep' },
];

export type EyeStyle = 'round' | 'sparkly' | 'sleepy' | 'lashes';

export type WardrobeCategory =
  | 'body'
  | 'head'
  | 'tops'
  | 'bottoms'
  | 'shoes'
  | 'accessories';

export type WardrobeLayerOrder =
  | 'back'
  | 'body'
  | 'bottoms'
  | 'shoes'
  | 'tops'
  | 'face'
  | 'head'
  | 'handheld';

export type ColorSlot = 'primary' | 'secondary' | 'accent';

/**
 * A single pixel coordinate in the 16x20 grid (or slightly above for tall hats).
 * r can be negative (e.g. -2 to -1) for tall hats/crowns/antennae.
 */
export interface WardrobePixel {
  r: number;
  c: number;
  slot: ColorSlot;
  /** Optional pose behavior: 'legL' | 'legR' | 'armL' | 'armR' */
  attach?: 'legL' | 'legR' | 'armL' | 'armR';
}

export interface WardrobeItemDef {
  id: string;
  name: string;
  category: Exclude<WardrobeCategory, 'body'>;
  layer: WardrobeLayerOrder;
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
  headId: string | null;
  headColor: string;
  topId: string | null;
  topColor: string;
  bottomId: string | null;
  bottomColor: string;
  shoesId: string | null;
  shoesColor: string;
  accessoryIds: string[];
  accessoryColors: Record<string, string>;
}

export type ActivityLevel = 'calm' | 'normal' | 'playful';
export type ChatterLevel = 'silent' | 'occasional' | 'chatty';

export interface MascotBehaviorSettings {
  activity: ActivityLevel;
  chatter: ChatterLevel;
  bottomOnly: boolean;
}

export interface MascotConfig {
  enabled: boolean;
  nickname: string;
  outfit: MascotOutfit;
  behavior: MascotBehaviorSettings;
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
  | { type: 'custom_say'; text: string };

export interface MascotContextSnapshot {
  page: NavigationTab;
  chatStatus: 'idle' | 'thinking' | 'streaming';
  recentMessages: string[];
  recentExtensions: string[];
  workspaceName: string | null;
  messageCountInSession: number;
  lastTheme: Theme | null;
}
