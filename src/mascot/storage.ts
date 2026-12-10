import {
  ActivityLevel,
  ChatterLevel,
  EyeStyle,
  MascotConfig,
  MascotOutfit,
} from './types';
import {
  BLOOM_OPTIONS,
  BODY_COLOR_OPTIONS,
  EYE_STYLE_OPTIONS,
  SWATCH_COLORS,
  WARDROBE_BY_ID,
  WARDROBE_ITEMS,
} from './wardrobe';

export const DEFAULT_ENABLED = false;
export const STORAGE_KEY = 'zenothistle.mascot.v1';

export const DEFAULT_OUTFIT: MascotOutfit = {
  bloomId: 'purple',
  bodyColorId: 'classic',
  blush: true,
  eyeStyle: 'round',
  headId: null,
  headColor: '#FF2E7E',
  topId: null,
  topColor: '#378ADD',
  bottomId: null,
  bottomColor: '#334155',
  shoesId: null,
  shoesColor: '#E24B4A',
  accessoryIds: [],
  accessoryColors: {},
};

export const DEFAULT_CONFIG: MascotConfig = {
  enabled: DEFAULT_ENABLED,
  nickname: 'Bud',
  outfit: { ...DEFAULT_OUTFIT },
  behavior: {
    activity: 'normal',
    chatter: 'occasional',
    bottomOnly: false,
  },
};

export interface OutfitPreset {
  id: string;
  name: string;
  outfit: MascotOutfit;
}

export const OUTFIT_PRESETS: OutfitPreset[] = [
  {
    id: 'classic',
    name: 'Classic',
    outfit: { ...DEFAULT_OUTFIT },
  },
  {
    id: 'office',
    name: 'Office',
    outfit: {
      bloomId: 'purple',
      bodyColorId: 'classic',
      blush: false,
      eyeStyle: 'round',
      headId: null,
      headColor: '#334155',
      topId: 'suit_tie',
      topColor: '#334155',
      bottomId: 'trousers',
      bottomColor: '#1E293B',
      shoesId: 'boots',
      shoesColor: '#334155',
      accessoryIds: ['glasses', 'tiny_laptop'],
      accessoryColors: { glasses: '#334155', tiny_laptop: '#64748B' },
    },
  },
  {
    id: 'cozy',
    name: 'Cozy',
    outfit: {
      bloomId: 'amber',
      bodyColorId: 'sage',
      blush: true,
      eyeStyle: 'sleepy',
      headId: 'beanie',
      headColor: '#FF5A1F',
      topId: 'sweater',
      topColor: '#FF5A1F',
      bottomId: 'jeans',
      bottomColor: '#2563EB',
      shoesId: 'boots',
      shoesColor: '#92400E',
      accessoryIds: ['scarf'],
      accessoryColors: { scarf: '#E24B4A' },
    },
  },
  {
    id: 'fairy',
    name: 'Fairy',
    outfit: {
      bloomId: 'pink',
      bodyColorId: 'mint',
      blush: true,
      eyeStyle: 'sparkly',
      headId: 'flower_crown',
      headColor: '#F472B6',
      topId: 'dress',
      topColor: '#C084FC',
      bottomId: null,
      bottomColor: '#7F77DD',
      shoesId: 'heels',
      shoesColor: '#F472B6',
      accessoryIds: ['wings', 'necklace'],
      accessoryColors: { wings: '#C084FC', necklace: '#FBBF24' },
    },
  },
  {
    id: 'cool',
    name: 'Cool',
    outfit: {
      bloomId: 'ember',
      bodyColorId: 'classic',
      blush: false,
      eyeStyle: 'round',
      headId: 'cap',
      headColor: '#0F172A',
      topId: 'hoodie',
      topColor: '#334155',
      bottomId: 'jeans',
      bottomColor: '#1D4ED8',
      shoesId: 'sneakers',
      shoesColor: '#FF5A1F',
      accessoryIds: ['sunglasses', 'headphones'],
      accessoryColors: { sunglasses: '#0F172A' },
    },
  },
  {
    id: 'gardener',
    name: 'Gardener',
    outfit: {
      bloomId: 'acid',
      bodyColorId: 'moss',
      blush: true,
      eyeStyle: 'round',
      headId: 'flower_crown',
      headColor: '#FBBF24',
      topId: 'overalls',
      topColor: '#378ADD',
      bottomId: null,
      bottomColor: '#334155',
      shoesId: 'boots',
      shoesColor: '#92400E',
      accessoryIds: ['backpack'],
      accessoryColors: { backpack: '#1D9E75' },
    },
  },
  {
    id: 'night_owl',
    name: 'Night owl',
    outfit: {
      bloomId: 'lavender',
      bodyColorId: 'lavender',
      blush: false,
      eyeStyle: 'sleepy',
      headId: 'headphones',
      headColor: '#38BDF8',
      topId: 'hoodie',
      topColor: '#312E81',
      bottomId: 'trousers',
      bottomColor: '#1E293B',
      shoesId: 'sneakers',
      shoesColor: '#38BDF8',
      accessoryIds: ['round_glasses', 'tiny_laptop'],
      accessoryColors: { round_glasses: '#FBBF24', tiny_laptop: '#334155' },
    },
  },
];

const isValidColor = (val: unknown): val is string =>
  typeof val === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(val);

const isEyeStyle = (val: unknown): val is EyeStyle =>
  val === 'round' || val === 'sparkly' || val === 'sleepy' || val === 'lashes';

const isActivity = (val: unknown): val is ActivityLevel =>
  val === 'calm' || val === 'normal' || val === 'playful';

const isChatter = (val: unknown): val is ChatterLevel =>
  val === 'silent' || val === 'occasional' || val === 'chatty';

export function sanitizeOutfit(raw: unknown): MascotOutfit {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_OUTFIT };
  const obj = raw as Record<string, unknown>;

  const bloomId =
    typeof obj.bloomId === 'string' && BLOOM_OPTIONS.some((b) => b.id === obj.bloomId)
      ? obj.bloomId
      : DEFAULT_OUTFIT.bloomId;

  const bodyColorId =
    typeof obj.bodyColorId === 'string' && BODY_COLOR_OPTIONS.some((b) => b.id === obj.bodyColorId)
      ? obj.bodyColorId
      : DEFAULT_OUTFIT.bodyColorId;

  const headId =
    typeof obj.headId === 'string' && WARDROBE_BY_ID[obj.headId]?.category === 'head'
      ? obj.headId
      : null;

  const topId =
    typeof obj.topId === 'string' && WARDROBE_BY_ID[obj.topId]?.category === 'tops'
      ? obj.topId
      : null;

  const bottomId =
    typeof obj.bottomId === 'string' && WARDROBE_BY_ID[obj.bottomId]?.category === 'bottoms'
      ? obj.bottomId
      : null;

  const shoesId =
    typeof obj.shoesId === 'string' && WARDROBE_BY_ID[obj.shoesId]?.category === 'shoes'
      ? obj.shoesId
      : null;

  const accessoryIds = Array.isArray(obj.accessoryIds)
    ? obj.accessoryIds.filter(
        (id): id is string =>
          typeof id === 'string' && WARDROBE_BY_ID[id]?.category === 'accessories',
      )
    : [];

  const rawAccColors =
    obj.accessoryColors && typeof obj.accessoryColors === 'object'
      ? (obj.accessoryColors as Record<string, unknown>)
      : {};
  const accessoryColors: Record<string, string> = {};
  for (const id of accessoryIds) {
    const col = rawAccColors[id];
    if (isValidColor(col)) {
      accessoryColors[id] = col;
    }
  }

  return {
    bloomId,
    bodyColorId,
    blush: typeof obj.blush === 'boolean' ? obj.blush : DEFAULT_OUTFIT.blush,
    eyeStyle: isEyeStyle(obj.eyeStyle) ? obj.eyeStyle : DEFAULT_OUTFIT.eyeStyle,
    headId,
    headColor: isValidColor(obj.headColor) ? obj.headColor : DEFAULT_OUTFIT.headColor,
    topId,
    topColor: isValidColor(obj.topColor) ? obj.topColor : DEFAULT_OUTFIT.topColor,
    bottomId,
    bottomColor: isValidColor(obj.bottomColor) ? obj.bottomColor : DEFAULT_OUTFIT.bottomColor,
    shoesId,
    shoesColor: isValidColor(obj.shoesColor) ? obj.shoesColor : DEFAULT_OUTFIT.shoesColor,
    accessoryIds,
    accessoryColors,
  };
}

export function loadMascotConfig(): MascotConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CONFIG, outfit: { ...DEFAULT_OUTFIT } };
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const rawBehavior =
      parsed.behavior && typeof parsed.behavior === 'object'
        ? (parsed.behavior as Record<string, unknown>)
        : {};
    const nickname =
      typeof parsed.nickname === 'string' && parsed.nickname.trim().length > 0
        ? parsed.nickname.trim().slice(0, 24)
        : DEFAULT_CONFIG.nickname;

    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_ENABLED,
      nickname,
      outfit: sanitizeOutfit(parsed.outfit),
      behavior: {
        activity: isActivity(rawBehavior.activity)
          ? rawBehavior.activity
          : DEFAULT_CONFIG.behavior.activity,
        chatter: isChatter(rawBehavior.chatter)
          ? rawBehavior.chatter
          : DEFAULT_CONFIG.behavior.chatter,
        bottomOnly:
          typeof rawBehavior.bottomOnly === 'boolean'
            ? rawBehavior.bottomOnly
            : DEFAULT_CONFIG.behavior.bottomOnly,
      },
    };
  } catch {
    return { ...DEFAULT_CONFIG, outfit: { ...DEFAULT_OUTFIT } };
  }
}

export function saveMascotConfig(config: MascotConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    /* ignore quota / private mode errors */
  }
}

function pickRandom<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function randomizeOutfit(): MascotOutfit {
  const heads = WARDROBE_ITEMS.filter((i) => i.category === 'head');
  const tops = WARDROBE_ITEMS.filter((i) => i.category === 'tops');
  const bottoms = WARDROBE_ITEMS.filter((i) => i.category === 'bottoms');
  const shoes = WARDROBE_ITEMS.filter((i) => i.category === 'shoes');
  const accs = WARDROBE_ITEMS.filter((i) => i.category === 'accessories');

  const head = Math.random() < 0.7 ? pickRandom(heads) : null;
  const top = Math.random() < 0.85 ? pickRandom(tops) : null;
  const bottom =
    top?.id === 'dress' || top?.id === 'overalls'
      ? null
      : Math.random() < 0.8
        ? pickRandom(bottoms)
        : null;
  const shoe = Math.random() < 0.75 ? pickRandom(shoes) : null;

  const chosenAccs: string[] = [];
  const accColors: Record<string, string> = {};
  const accCount = Math.floor(Math.random() * 3); // 0..2 accessories
  for (let i = 0; i < accCount; i++) {
    const pick = pickRandom(accs);
    if (!chosenAccs.includes(pick.id)) {
      chosenAccs.push(pick.id);
      accColors[pick.id] = pickRandom(SWATCH_COLORS);
    }
  }

  return {
    bloomId: pickRandom(BLOOM_OPTIONS).id,
    bodyColorId: pickRandom(BODY_COLOR_OPTIONS).id,
    blush: Math.random() < 0.65,
    eyeStyle: pickRandom(EYE_STYLE_OPTIONS).id,
    headId: head?.id ?? null,
    headColor: pickRandom(SWATCH_COLORS),
    topId: top?.id ?? null,
    topColor: pickRandom(SWATCH_COLORS),
    bottomId: bottom?.id ?? null,
    bottomColor: pickRandom(SWATCH_COLORS),
    shoesId: shoe?.id ?? null,
    shoesColor: pickRandom(SWATCH_COLORS),
    accessoryIds: chosenAccs,
    accessoryColors: accColors,
  };
}

export const OUTFIT_SLOTS_STORAGE_KEY = 'zenothistle.mascot.outfitSlots.v1';

export interface SavedOutfitSlot {
  slotIndex: number;
  name: string;
  outfit: MascotOutfit;
  savedAt: string;
}

export function loadSavedOutfitSlots(): (SavedOutfitSlot | null)[] {
  const empty: (SavedOutfitSlot | null)[] = [null, null, null];
  try {
    const raw = localStorage.getItem(OUTFIT_SLOTS_STORAGE_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return empty;
    return [0, 1, 2].map((idx) => {
      const item = parsed[idx];
      if (!item || typeof item !== 'object' || !item.outfit) return null;
      return {
        slotIndex: idx,
        name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : `Outfit ${idx + 1}`,
        outfit: sanitizeOutfit(item.outfit),
        savedAt: typeof item.savedAt === 'string' ? item.savedAt : new Date().toISOString(),
      };
    });
  } catch {
    return empty;
  }
}

export function saveOutfitSlot(
  slotIndex: number,
  name: string,
  outfit: MascotOutfit,
): (SavedOutfitSlot | null)[] {
  const slots = loadSavedOutfitSlots();
  if (slotIndex < 0 || slotIndex > 2) return slots;
  slots[slotIndex] = {
    slotIndex,
    name: name.trim() || `Outfit ${slotIndex + 1}`,
    outfit: sanitizeOutfit(outfit),
    savedAt: new Date().toISOString(),
  };
  try {
    localStorage.setItem(OUTFIT_SLOTS_STORAGE_KEY, JSON.stringify(slots));
  } catch {}
  return slots;
}

export function clearOutfitSlot(slotIndex: number): (SavedOutfitSlot | null)[] {
  const slots = loadSavedOutfitSlots();
  if (slotIndex < 0 || slotIndex > 2) return slots;
  slots[slotIndex] = null;
  try {
    localStorage.setItem(OUTFIT_SLOTS_STORAGE_KEY, JSON.stringify(slots));
  } catch {}
  return slots;
}
