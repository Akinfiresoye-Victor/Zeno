import React, { useMemo, useState } from 'react';
import { Bookmark, Check, Dices, Eye, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import { useMascot } from '../components/mascot/MascotProvider';
import { ThistleSprite } from '../components/mascot/ThistleSprite';
import {
  clearOutfitSlot,
  loadSavedOutfitSlots,
  OUTFIT_PRESETS,
  SavedOutfitSlot,
  saveOutfitSlot,
} from '../mascot/storage';
import {
  ActivityLevel,
  ChatterLevel,
  MASCOT_STATES,
  MascotOutfit,
  MascotState,
  WardrobeCategory,
  WardrobeItemDef,
} from '../mascot/types';
import {
  BLOOM_OPTIONS,
  BODY_COLOR_OPTIONS,
  EYE_STYLE_OPTIONS,
  SWATCH_COLORS,
  WARDROBE_BY_ID,
  WARDROBE_ITEMS,
} from '../mascot/wardrobe';

const CATEGORIES: { id: WardrobeCategory; label: string }[] = [
  { id: 'body', label: 'Body' },
  { id: 'head', label: 'Hair & Head' },
  { id: 'tops', label: 'Tops' },
  { id: 'bottoms', label: 'Bottoms' },
  { id: 'shoes', label: 'Shoes' },
  { id: 'accessories', label: 'Face & Accessories' },
];

export const MascotPage: React.FC = () => {
  const {
    config,
    setEnabled,
    setNickname,
    updateOutfit,
    applyPreset,
    randomize,
    resetAll,
    updateBehavior,
  } = useMascot();

  const [previewState, setPreviewState] = useState<MascotState>('idle');
  const [previewDir, setPreviewDir] = useState<1 | -1>(1);
  const [activeCategory, setActiveCategory] = useState<WardrobeCategory>('body');
  const [activeAccForColor, setActiveAccForColor] = useState<string | null>(null);
  const [savedSlots, setSavedSlots] = useState<(SavedOutfitSlot | null)[]>(() => loadSavedOutfitSlots());
  const [previewingSlot, setPreviewingSlot] = useState<number | null>(null);
  const [slotNames, setSlotNames] = useState<string[]>(() =>
    loadSavedOutfitSlots().map((s, idx) => s?.name || `Outfit ${idx + 1}`),
  );

  const previewedOutfit =
    previewingSlot !== null && savedSlots[previewingSlot]
      ? savedSlots[previewingSlot]!.outfit
      : config.outfit;

  const handleSaveSlot = (idx: number) => {
    const next = saveOutfitSlot(idx, slotNames[idx] || `Outfit ${idx + 1}`, config.outfit);
    setSavedSlots(next);
    if (previewingSlot === idx) setPreviewingSlot(null);
  };

  const handleWearSlot = (idx: number) => {
    const slot = savedSlots[idx];
    if (!slot) return;
    updateOutfit(slot.outfit);
    setPreviewingSlot(null);
  };

  const handleClearSlot = (idx: number) => {
    const next = clearOutfitSlot(idx);
    setSavedSlots(next);
    if (previewingSlot === idx) setPreviewingSlot(null);
  };

  const categoryItems = useMemo(
    () => WARDROBE_ITEMS.filter((i) => i.category === activeCategory),
    [activeCategory],
  );

  const selectedSingleId = useMemo(() => {
    if (activeCategory === 'head') return config.outfit.headId;
    if (activeCategory === 'tops') return config.outfit.topId;
    if (activeCategory === 'bottoms') return config.outfit.bottomId;
    if (activeCategory === 'shoes') return config.outfit.shoesId;
    return null;
  }, [activeCategory, config.outfit]);

  const activeColorTarget = useMemo((): {
    item: WardrobeItemDef | null;
    color: string;
    onPick: (c: string) => void;
  } => {
    if (activeCategory === 'head' && config.outfit.headId) {
      return {
        item: WARDROBE_BY_ID[config.outfit.headId] || null,
        color: config.outfit.headColor,
        onPick: (c) => updateOutfit({ headColor: c }),
      };
    }
    if (activeCategory === 'tops' && config.outfit.topId) {
      return {
        item: WARDROBE_BY_ID[config.outfit.topId] || null,
        color: config.outfit.topColor,
        onPick: (c) => updateOutfit({ topColor: c }),
      };
    }
    if (activeCategory === 'bottoms' && config.outfit.bottomId) {
      return {
        item: WARDROBE_BY_ID[config.outfit.bottomId] || null,
        color: config.outfit.bottomColor,
        onPick: (c) => updateOutfit({ bottomColor: c }),
      };
    }
    if (activeCategory === 'shoes' && config.outfit.shoesId) {
      return {
        item: WARDROBE_BY_ID[config.outfit.shoesId] || null,
        color: config.outfit.shoesColor,
        onPick: (c) => updateOutfit({ shoesColor: c }),
      };
    }
    if (activeCategory === 'accessories') {
      const targetId =
        activeAccForColor && config.outfit.accessoryIds.includes(activeAccForColor)
          ? activeAccForColor
          : config.outfit.accessoryIds[config.outfit.accessoryIds.length - 1] || null;
      const item = targetId ? WARDROBE_BY_ID[targetId] || null : null;
      if (item) {
        return {
          item,
          color: config.outfit.accessoryColors[item.id] || item.defaultColor,
          onPick: (c) =>
            updateOutfit({
              accessoryColors: { ...config.outfit.accessoryColors, [item.id]: c },
            }),
        };
      }
    }
    return { item: null, color: '#7F77DD', onPick: () => {} };
  }, [activeCategory, activeAccForColor, config.outfit, updateOutfit]);

  const selectCategoryItem = (itemId: string | null) => {
    if (activeCategory === 'head') {
      const def = itemId ? WARDROBE_BY_ID[itemId] : null;
      updateOutfit({
        headId: itemId,
        headColor: def ? def.defaultColor : config.outfit.headColor,
      });
    } else if (activeCategory === 'tops') {
      const def = itemId ? WARDROBE_BY_ID[itemId] : null;
      updateOutfit({
        topId: itemId,
        topColor: def ? def.defaultColor : config.outfit.topColor,
      });
    } else if (activeCategory === 'bottoms') {
      const def = itemId ? WARDROBE_BY_ID[itemId] : null;
      updateOutfit({
        bottomId: itemId,
        bottomColor: def ? def.defaultColor : config.outfit.bottomColor,
      });
    } else if (activeCategory === 'shoes') {
      const def = itemId ? WARDROBE_BY_ID[itemId] : null;
      updateOutfit({
        shoesId: itemId,
        shoesColor: def ? def.defaultColor : config.outfit.shoesColor,
      });
    } else if (activeCategory === 'accessories') {
      if (itemId === null) {
        updateOutfit({ accessoryIds: [] });
        setActiveAccForColor(null);
      } else {
        const exists = config.outfit.accessoryIds.includes(itemId);
        const nextIds = exists
          ? config.outfit.accessoryIds.filter((id) => id !== itemId)
          : [...config.outfit.accessoryIds, itemId];
        updateOutfit({ accessoryIds: nextIds });
        setActiveAccForColor(exists ? null : itemId);
      }
    }
  };

  const buildThumbnailOutfit = (itemId: string | null): MascotOutfit => {
    const base: MascotOutfit = {
      ...config.outfit,
      headId: activeCategory === 'head' ? itemId : null,
      topId: activeCategory === 'tops' ? itemId : null,
      bottomId: activeCategory === 'bottoms' ? itemId : null,
      shoesId: activeCategory === 'shoes' ? itemId : null,
      accessoryIds: activeCategory === 'accessories' && itemId ? [itemId] : [],
    };
    return base;
  };

  return (
    <div
      className="flex flex-1 flex-col overflow-y-auto px-6 py-6"
      style={{ background: 'transparent', color: 'var(--text)' }}
    >
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        {/* 1. Enable switch + Nickname + Quick Actions */}
        <section
          data-mascot-floor="true"
          className="flex flex-wrap items-center justify-between gap-4 rounded-sheet border p-4"
          style={{ background: 'var(--surface-1)', borderColor: 'var(--line)' }}
        >
          <div className="flex items-center gap-3">
            <button
              type="button"
              role="switch"
              aria-checked={config.enabled}
              aria-label="Enable Thistle mascot overlay"
              onClick={() => setEnabled(!config.enabled)}
              className="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors"
              style={{
                background: config.enabled ? 'var(--color-acid-500, #A9E619)' : 'var(--surface-2)',
                borderColor: 'var(--line-strong)',
              }}
            >
              <span
                className="inline-block h-4 w-4 rounded-full transition-transform"
                style={{
                  background: config.enabled ? '#000000' : 'var(--text-2)',
                  transform: config.enabled ? 'translateX(22px)' : 'translateX(3px)',
                }}
              />
            </button>
            <div>
              <div className="text-[14px] font-semibold">
                Bud Mascot {config.enabled ? 'Enabled' : 'Disabled'}
              </div>
              <div className="text-[12px]" style={{ color: 'var(--text-2)' }}>
                Let {config.nickname || 'Bud'} roam across the app, react to your work, and hang out on panels.
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-[12px]" style={{ color: 'var(--text-2)' }}>
              <span>Nickname</span>
              <input
                type="text"
                value={config.nickname}
                maxLength={24}
                onChange={(e) => setNickname(e.target.value)}
                placeholder="Bud"
                aria-label="Mascot nickname"
                className="w-32 rounded-control border px-2.5 py-1 text-[13px] outline-none"
                style={{
                  background: 'var(--bg)',
                  color: 'var(--text)',
                  borderColor: 'var(--line-strong)',
                }}
              />
            </label>

            <button
              type="button"
              onClick={randomize}
              className="inline-flex items-center gap-1.5 rounded-control border px-3 py-1.5 text-[12px] font-medium transition-colors hover:opacity-90"
              style={{
                background: 'var(--surface-2)',
                borderColor: 'var(--line-strong)',
                color: 'var(--text)',
              }}
            >
              <Dices size={14} />
              Randomize
            </button>

            <button
              type="button"
              onClick={resetAll}
              className="inline-flex items-center gap-1.5 rounded-control border px-3 py-1.5 text-[12px] font-medium transition-colors hover:opacity-90"
              style={{
                background: 'transparent',
                borderColor: 'var(--line)',
                color: 'var(--text-2)',
              }}
            >
              <RotateCcw size={14} />
              Reset
            </button>
          </div>
        </section>

        {/* 2. Live Preview + State Tester */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section
            data-mascot-floor="true"
            className="flex flex-col items-center justify-between gap-4 rounded-sheet border p-5 lg:col-span-5"
            style={{ background: 'var(--surface-1)', borderColor: 'var(--line)' }}
          >
            <div className="flex w-full items-center justify-between">
              <h2 className="text-[14px] font-semibold">Live Preview</h2>
              <button
                type="button"
                onClick={() => setPreviewDir((d) => (d === 1 ? -1 : 1))}
                className="rounded-control border px-2.5 py-1 text-[11px]"
                style={{ borderColor: 'var(--line-strong)', color: 'var(--text-2)' }}
              >
                Flip ({previewDir === 1 ? 'Right' : 'Left'})
              </button>
            </div>

            <div
              className="flex h-48 w-full items-center justify-center rounded-control border"
              style={{ background: 'var(--bg)', borderColor: 'var(--line)' }}
            >
              <ThistleSprite
                state={previewState}
                outfit={previewedOutfit}
                pixelSize={6}
                dir={previewDir}
                animated
                ariaLabel={`Live preview of ${config.nickname || 'Bud'} in ${previewState} state`}
              />
            </div>

            {previewingSlot !== null && savedSlots[previewingSlot] && (
              <div
                className="flex w-full items-center justify-between gap-2 rounded-control border px-3 py-2 text-[12px]"
                style={{ borderColor: 'var(--accent, #84cc16)', background: 'var(--bg)' }}
              >
                <span className="truncate font-medium">
                  Previewing: {savedSlots[previewingSlot]!.name}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleWearSlot(previewingSlot)}
                    className="rounded-control px-2.5 py-1 text-[11px] font-semibold"
                    style={{ background: 'var(--text)', color: 'var(--bg)' }}
                  >
                    <Check size={11} style={{ marginRight: 4, display: 'inline' }} />
                    Wear
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewingSlot(null)}
                    className="rounded-control border px-2 py-1 text-[11px]"
                    style={{ borderColor: 'var(--line-strong)', color: 'var(--text-2)' }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            <div className="w-full">
              <div className="mb-2 text-[11px] font-medium uppercase tracking-wider" style={{ color: 'var(--text-3)' }}>
                Test State
              </div>
              <div className="flex flex-wrap gap-1.5">
                {MASCOT_STATES.map((s) => {
                  const active = previewState === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setPreviewState(s.id)}
                      className="rounded-control border px-2.5 py-1 text-[12px] transition-colors"
                      style={{
                        background: active ? 'var(--text)' : 'var(--surface-2)',
                        color: active ? 'var(--bg)' : 'var(--text-2)',
                        borderColor: active ? 'var(--text)' : 'var(--line)',
                      }}
                    >
                      {s.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* 3. Wardrobe */}
          <section
            data-mascot-floor="true"
            className="flex flex-col gap-4 rounded-sheet border p-5 lg:col-span-7"
            style={{ background: 'var(--surface-1)', borderColor: 'var(--line)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[14px] font-semibold">Wardrobe</h2>
              <div className="flex flex-wrap gap-1" role="tablist" aria-label="Wardrobe categories">
                {CATEGORIES.map((cat) => {
                  const active = activeCategory === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setActiveCategory(cat.id)}
                      className="rounded-control border px-2.5 py-1 text-[12px] font-medium transition-colors"
                      style={{
                        background: active ? 'var(--text)' : 'transparent',
                        color: active ? 'var(--bg)' : 'var(--text-2)',
                        borderColor: active ? 'var(--text)' : 'var(--line)',
                      }}
                    >
                      {cat.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {activeCategory === 'body' ? (
              <div className="flex flex-col gap-5">
                {/* Bloom colors */}
                <div>
                  <div className="mb-2 text-[12px] font-medium" style={{ color: 'var(--text-2)' }}>
                    Bloom Color ({BLOOM_OPTIONS.length} options)
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {BLOOM_OPTIONS.map((b) => {
                      const active = config.outfit.bloomId === b.id;
                      return (
                        <button
                          key={b.id}
                          type="button"
                          aria-label={b.name}
                          title={b.name}
                          aria-pressed={active}
                          onClick={() => updateOutfit({ bloomId: b.id })}
                          className="h-7 w-7 rounded-full border-2 transition-transform hover:scale-110"
                          style={{
                            background: b.primary,
                            borderColor: active ? 'var(--text)' : 'transparent',
                            boxShadow: active ? '0 0 0 2px var(--bg)' : undefined,
                          }}
                        />
                      );
                    })}
                  </div>
                </div>

                {/* Body colors */}
                <div>
                  <div className="mb-2 text-[12px] font-medium" style={{ color: 'var(--text-2)' }}>
                    Body Color
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {BODY_COLOR_OPTIONS.map((b) => {
                      const active = config.outfit.bodyColorId === b.id;
                      return (
                        <button
                          key={b.id}
                          type="button"
                          aria-label={b.name}
                          title={b.name}
                          aria-pressed={active}
                          onClick={() => updateOutfit({ bodyColorId: b.id })}
                          className="h-7 w-7 rounded-full border-2 transition-transform hover:scale-110"
                          style={{
                            background: b.body,
                            borderColor: active ? 'var(--text)' : 'transparent',
                          }}
                        />
                      );
                    })}
                  </div>
                </div>

                {/* Eye Style & Cheek Blush */}
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="mb-2 text-[12px] font-medium" style={{ color: 'var(--text-2)' }}>
                      Eye Style
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {EYE_STYLE_OPTIONS.map((e) => {
                        const active = config.outfit.eyeStyle === e.id;
                        return (
                          <button
                            key={e.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => updateOutfit({ eyeStyle: e.id })}
                            className="rounded-control border px-3 py-1 text-[12px]"
                            style={{
                              background: active ? 'var(--text)' : 'var(--surface-2)',
                              color: active ? 'var(--bg)' : 'var(--text-2)',
                              borderColor: active ? 'var(--text)' : 'var(--line)',
                            }}
                          >
                            {e.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <div className="mb-2 text-[12px] font-medium" style={{ color: 'var(--text-2)' }}>
                      Cheek Blush
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={config.outfit.blush}
                      onClick={() => updateOutfit({ blush: !config.outfit.blush })}
                      className="rounded-control border px-3 py-1 text-[12px]"
                      style={{
                        background: config.outfit.blush ? 'var(--text)' : 'var(--surface-2)',
                        color: config.outfit.blush ? 'var(--bg)' : 'var(--text-2)',
                        borderColor: config.outfit.blush ? 'var(--text)' : 'var(--line)',
                      }}
                    >
                      {config.outfit.blush ? 'Blush On' : 'Blush Off'}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-5">
                  {/* None option */}
                  <button
                    type="button"
                    aria-pressed={
                      activeCategory === 'accessories'
                        ? config.outfit.accessoryIds.length === 0
                        : selectedSingleId === null
                    }
                    onClick={() => selectCategoryItem(null)}
                    className="flex flex-col items-center gap-1.5 rounded-control border p-2 text-center transition-colors"
                    style={{
                      background:
                        (activeCategory === 'accessories'
                          ? config.outfit.accessoryIds.length === 0
                          : selectedSingleId === null)
                          ? 'var(--surface-3)'
                          : 'var(--bg)',
                      borderColor:
                        (activeCategory === 'accessories'
                          ? config.outfit.accessoryIds.length === 0
                          : selectedSingleId === null)
                          ? 'var(--text)'
                          : 'var(--line)',
                    }}
                  >
                    <ThistleSprite
                      state="idle"
                      outfit={buildThumbnailOutfit(null)}
                      pixelSize={2}
                      animated={false}
                      ariaLabel="None"
                    />
                    <span className="text-[11px] font-medium">None</span>
                  </button>

                  {categoryItems.map((item) => {
                    const isSelected =
                      activeCategory === 'accessories'
                        ? config.outfit.accessoryIds.includes(item.id)
                        : selectedSingleId === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => selectCategoryItem(item.id)}
                        className="flex flex-col items-center gap-1.5 rounded-control border p-2 text-center transition-colors"
                        style={{
                          background: isSelected ? 'var(--surface-3)' : 'var(--bg)',
                          borderColor: isSelected ? 'var(--text)' : 'var(--line)',
                        }}
                      >
                        <ThistleSprite
                          state="idle"
                          outfit={buildThumbnailOutfit(item.id)}
                          pixelSize={2}
                          animated={false}
                          ariaLabel={item.name}
                        />
                        <span className="line-clamp-1 text-[11px] font-medium">{item.name}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Color Swatch Row for selected tintable item */}
                {activeColorTarget.item && activeColorTarget.item.tintable && (
                  <div className="flex flex-wrap items-center gap-2 border-t pt-3" style={{ borderColor: 'var(--line)' }}>
                    <span className="text-[12px]" style={{ color: 'var(--text-2)' }}>
                      {activeColorTarget.item.name} color:
                    </span>
                    {SWATCH_COLORS.map((hex) => {
                      const active = activeColorTarget.color.toLowerCase() === hex.toLowerCase();
                      return (
                        <button
                          key={hex}
                          type="button"
                          aria-label={`Color ${hex}`}
                          aria-pressed={active}
                          onClick={() => activeColorTarget.onPick(hex)}
                          className="h-6 w-6 rounded-full border-2 transition-transform hover:scale-110"
                          style={{
                            background: hex,
                            borderColor: active ? 'var(--text)' : 'transparent',
                          }}
                        />
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </section>
        </div>

        {/* 3.5 Saved Outfit Slots (3 Slots with Preview Before Wearing) */}
        <section
          data-mascot-floor="true"
          className="flex flex-col gap-3 rounded-sheet border p-4"
          style={{ background: 'var(--surface-1)', borderColor: 'var(--line)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[14px] font-semibold">
              <Bookmark size={15} />
              <span>Saved Outfits (3 Slots)</span>
            </div>
            <span className="text-[11px]" style={{ color: 'var(--text-3)' }}>
              Preview an outfit before wearing it
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {[0, 1, 2].map((idx) => {
              const slot = savedSlots[idx];
              const isPreviewing = previewingSlot === idx;
              return (
                <div
                  key={idx}
                  className="flex flex-col gap-2.5 rounded-control border p-3"
                  style={{
                    background: 'var(--bg)',
                    borderColor: isPreviewing ? 'var(--accent, #84cc16)' : 'var(--line)',
                  }}
                >
                  <div className="flex items-center gap-2.5">
                    <div
                      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-control border"
                      style={{ background: 'var(--surface-1)', borderColor: 'var(--line)' }}
                    >
                      {slot ? (
                        <ThistleSprite
                          state="idle"
                          outfit={slot.outfit}
                          pixelSize={1.5}
                          animated={false}
                          ariaLabel={slot.name}
                        />
                      ) : (
                        <span className="text-[11px]" style={{ color: 'var(--text-3)' }}>Empty</span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-3)' }}>
                        Slot {idx + 1}
                      </div>
                      <input
                        type="text"
                        value={slotNames[idx] ?? `Outfit ${idx + 1}`}
                        onChange={(e) => {
                          const val = e.target.value;
                          setSlotNames((prev) => prev.map((n, i) => (i === idx ? val : n)));
                        }}
                        aria-label={`Name for outfit slot ${idx + 1}`}
                        className="mt-0.5 w-full rounded border bg-transparent px-1.5 py-0.5 text-[12px] font-medium outline-none"
                        style={{ borderColor: 'var(--line)', color: 'var(--text)' }}
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {slot ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setPreviewingSlot(isPreviewing ? null : idx)}
                          className="rounded-control border px-2 py-1 text-[11px] font-medium"
                          style={{
                            borderColor: isPreviewing ? 'var(--accent, #84cc16)' : 'var(--line-strong)',
                            color: isPreviewing ? 'var(--text)' : 'var(--text-2)',
                          }}
                        >
                          <Eye size={11} style={{ marginRight: 4, display: 'inline' }} />
                          {isPreviewing ? 'Stop Preview' : 'Preview'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleWearSlot(idx)}
                          className="rounded-control px-2.5 py-1 text-[11px] font-semibold"
                          style={{ background: 'var(--text)', color: 'var(--bg)' }}
                        >
                          <Check size={11} style={{ marginRight: 4, display: 'inline' }} />
                          Wear
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSaveSlot(idx)}
                          className="rounded-control border px-2 py-1 text-[11px]"
                          style={{ borderColor: 'var(--line-strong)', color: 'var(--text-2)' }}
                          title="Overwrite this slot with your current outfit"
                        >
                          Overwrite
                        </button>
                        <button
                          type="button"
                          onClick={() => handleClearSlot(idx)}
                          className="rounded-control border px-1.5 py-1 text-[11px]"
                          style={{ borderColor: 'var(--line-strong)', color: 'var(--text-3)' }}
                          title="Clear slot"
                        >
                          <Trash2 size={11} />
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleSaveSlot(idx)}
                        className="w-full rounded-control border px-2.5 py-1.5 text-[11px] font-medium"
                        style={{
                          background: 'var(--surface-2)',
                          borderColor: 'var(--line-strong)',
                          color: 'var(--text)',
                        }}
                      >
                        <Bookmark size={11} style={{ marginRight: 5, display: 'inline' }} />
                        Save Current Outfit
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* 4. Presets Row */}
        <section
          data-mascot-floor="true"
          className="flex flex-col gap-3 rounded-sheet border p-4"
          style={{ background: 'var(--surface-1)', borderColor: 'var(--line)' }}
        >
          <div className="flex items-center gap-2 text-[14px] font-semibold">
            <Sparkles size={15} />
            <span>Presets</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {OUTFIT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyPreset(preset)}
                className="flex items-center gap-2 rounded-control border px-3 py-1.5 text-[12px] font-medium transition-colors hover:opacity-90"
                style={{
                  background: 'var(--surface-2)',
                  borderColor: 'var(--line-strong)',
                  color: 'var(--text)',
                }}
              >
                <ThistleSprite
                  state="idle"
                  outfit={preset.outfit}
                  pixelSize={1}
                  animated={false}
                  ariaLabel={preset.name}
                />
                <span>{preset.name}</span>
              </button>
            ))}
          </div>
        </section>

        {/* 5. Behavior Settings */}
        <section
          data-mascot-floor="true"
          className="flex flex-wrap items-center justify-between gap-6 rounded-sheet border p-4"
          style={{ background: 'var(--surface-1)', borderColor: 'var(--line)' }}
        >
          <div>
            <div className="mb-1.5 text-[12px] font-medium" style={{ color: 'var(--text-2)' }}>
              Activity Level
            </div>
            <div className="flex gap-1.5">
              {(['calm', 'normal', 'playful'] as ActivityLevel[]).map((lvl) => {
                const active = config.behavior.activity === lvl;
                return (
                  <button
                    key={lvl}
                    type="button"
                    aria-pressed={active}
                    onClick={() => updateBehavior({ activity: lvl })}
                    className="rounded-control border px-3 py-1 text-[12px] capitalize"
                    style={{
                      background: active ? 'var(--text)' : 'var(--surface-2)',
                      color: active ? 'var(--bg)' : 'var(--text-2)',
                      borderColor: active ? 'var(--text)' : 'var(--line)',
                    }}
                  >
                    {lvl}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="mb-1.5 text-[12px] font-medium" style={{ color: 'var(--text-2)' }}>
              Chatter Level
            </div>
            <div className="flex gap-1.5">
              {(['silent', 'occasional', 'chatty'] as ChatterLevel[]).map((lvl) => {
                const active = config.behavior.chatter === lvl;
                return (
                  <button
                    key={lvl}
                    type="button"
                    aria-pressed={active}
                    onClick={() => updateBehavior({ chatter: lvl })}
                    className="rounded-control border px-3 py-1 text-[12px] capitalize"
                    style={{
                      background: active ? 'var(--text)' : 'var(--surface-2)',
                      color: active ? 'var(--bg)' : 'var(--text-2)',
                      borderColor: active ? 'var(--text)' : 'var(--line)',
                    }}
                  >
                    {lvl}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              role="switch"
              aria-checked={config.behavior.bottomOnly}
              aria-label="Restrict Thistle to the bottom of the window"
              onClick={() => updateBehavior({ bottomOnly: !config.behavior.bottomOnly })}
              className="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors"
              style={{
                background: config.behavior.bottomOnly ? 'var(--text)' : 'var(--surface-2)',
                borderColor: 'var(--line-strong)',
              }}
            >
              <span
                className="inline-block h-4 w-4 rounded-full transition-transform"
                style={{
                  background: config.behavior.bottomOnly ? 'var(--bg)' : 'var(--text-2)',
                  transform: config.behavior.bottomOnly ? 'translateX(22px)' : 'translateX(3px)',
                }}
              />
            </button>
            <div>
              <div className="text-[13px] font-medium">Bottom of window only</div>
              <div className="text-[11px]" style={{ color: 'var(--text-3)' }}>
                Keep him on the bottom bar without climbing panels or ceilings
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
