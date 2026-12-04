import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Dices, RotateCcw, Copy, ClipboardPaste } from 'lucide-react';
import { renderThistleFrame } from '../../components/mascot/ThistleSprite';
import { DEFAULT_OUTFIT, OUTFIT_PRESETS, randomizeOutfit } from '../../mascot/storage';
import { EyeStyle, MascotOutfit, WardrobeCategory } from '../../mascot/types';
import {
  BLOOM_OPTIONS,
  BODY_COLOR_OPTIONS,
  EYE_STYLE_OPTIONS,
  SWATCH_COLORS,
  WARDROBE_ITEMS,
} from '../../mascot/wardrobe';

interface MiniWardrobePickerProps {
  nickname: string;
  outfit: MascotOutfit;
  onChangeNickname: (nick: string) => void;
  onChangeOutfit: (outfit: MascotOutfit) => void;
}

const CATEGORIES: { id: WardrobeCategory; label: string }[] = [
  { id: 'body', label: 'Body' },
  { id: 'head', label: 'Head' },
  { id: 'tops', label: 'Tops' },
  { id: 'bottoms', label: 'Bottoms' },
  { id: 'shoes', label: 'Shoes' },
  { id: 'accessories', label: 'Extras' },
];

export const MiniWardrobePicker: React.FC<MiniWardrobePickerProps> = ({
  nickname,
  outfit,
  onChangeNickname,
  onChangeOutfit,
}) => {
  const [tab, setTab] = useState<WardrobeCategory>('body');
  const [pasteMode, setPasteMode] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const previewRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = previewRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    renderThistleFrame(ctx, {
      state: 'happy',
      outfit,
      pixelSize: 4,
      originX: 16,
      originY: 14,
      dir: 1,
      staticFrame: true,
    });
  }, [outfit]);

  const items = useMemo(
    () => WARDROBE_ITEMS.filter((i) => i.category === tab),
    [tab],
  );

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(outfit));
      setStatusMsg('Copied outfit code!');
      window.setTimeout(() => setStatusMsg(''), 2000);
    } catch {
      setStatusMsg('Clipboard unavailable');
    }
  };

  const handleApplyPaste = () => {
    try {
      const parsed = JSON.parse(pasteText) as Partial<MascotOutfit>;
      if (!parsed || typeof parsed !== 'object') throw new Error('Invalid');
      onChangeOutfit({
        ...DEFAULT_OUTFIT,
        ...parsed,
        accessoryIds: Array.isArray(parsed.accessoryIds) ? parsed.accessoryIds : [],
        accessoryColors:
          parsed.accessoryColors && typeof parsed.accessoryColors === 'object'
            ? parsed.accessoryColors
            : {},
      });
      setPasteMode(false);
      setPasteText('');
      setStatusMsg('Applied outfit!');
      window.setTimeout(() => setStatusMsg(''), 2000);
    } catch {
      setStatusMsg('Invalid outfit JSON');
    }
  };

  return (
    <div className="space-y-3 rounded-lg p-3" style={{ background: 'var(--surface-1)', border: '1px solid var(--line)' }}>
      <div className="flex items-center gap-3">
        <canvas
          ref={previewRef}
          width={96}
          height={104}
          className="rounded-md shrink-0"
          style={{ background: 'var(--surface-2)', border: '1px solid var(--line)' }}
        />
        <div className="flex-1 space-y-2">
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={nickname}
              maxLength={24}
              onChange={(e) => onChangeNickname(e.target.value)}
              placeholder="Nickname"
              className="flex-1 rounded px-2 py-1 text-xs outline-none"
              style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text)' }}
            />
            <button
              type="button"
              onClick={() => onChangeOutfit(randomizeOutfit())}
              className="flex items-center gap-1 rounded px-2 py-1 text-xs cursor-pointer"
              style={{ background: 'var(--surface-2)', border: '1px solid var(--line)' }}
              title="Randomize outfit"
            >
              <Dices size={12} /> Random
            </button>
            <button
              type="button"
              onClick={() => onChangeOutfit({ ...DEFAULT_OUTFIT, accessoryIds: [], accessoryColors: {} })}
              className="flex items-center gap-1 rounded px-2 py-1 text-xs cursor-pointer"
              style={{ background: 'var(--surface-2)', border: '1px solid var(--line)' }}
              title="Reset outfit"
            >
              <RotateCcw size={12} /> Reset
            </button>
          </div>

          <div className="flex flex-wrap gap-1">
            {OUTFIT_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onChangeOutfit({ ...p.outfit })}
                className="rounded px-2 py-0.5 text-[11px] cursor-pointer"
                style={{ background: 'var(--surface-2)', border: '1px solid var(--line)' }}
              >
                {p.name}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyCode}
              className="flex items-center gap-1 rounded px-2 py-0.5 text-[11px] cursor-pointer"
              style={{ background: 'var(--surface-2)', border: '1px solid var(--line)' }}
            >
              <Copy size={11} /> Copy outfit code
            </button>
            <button
              type="button"
              onClick={() => setPasteMode((v) => !v)}
              className="flex items-center gap-1 rounded px-2 py-0.5 text-[11px] cursor-pointer"
              style={{ background: 'var(--surface-2)', border: '1px solid var(--line)' }}
            >
              <ClipboardPaste size={11} /> Paste outfit code
            </button>
            {statusMsg && <span className="text-[11px]" style={{ color: 'var(--ok)' }}>{statusMsg}</span>}
          </div>
        </div>
      </div>

      {pasteMode && (
        <div className="flex gap-1.5">
          <input
            type="text"
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder="Paste outfit JSON code here..."
            className="flex-1 rounded px-2 py-1 text-xs outline-none"
            style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text)' }}
          />
          <button
            type="button"
            onClick={handleApplyPaste}
            className="rounded px-2.5 py-1 text-xs font-medium cursor-pointer"
            style={{ background: 'var(--ember)', color: '#fff' }}
          >
            Apply
          </button>
        </div>
      )}

      <div className="flex gap-1 border-b pb-1.5" style={{ borderColor: 'var(--line)' }}>
        {CATEGORIES.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => setTab(c.id)}
            className="rounded px-2 py-1 text-[11px] font-medium cursor-pointer"
            style={{
              background: tab === c.id ? 'var(--surface-3)' : 'transparent',
              color: tab === c.id ? 'var(--text)' : 'var(--text-2)',
            }}
          >
            {c.label}
          </button>
        ))}
      </div>

      {tab === 'body' ? (
        <div className="space-y-2 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] w-14" style={{ color: 'var(--text-2)' }}>Bloom:</span>
            {BLOOM_OPTIONS.map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => onChangeOutfit({ ...outfit, bloomId: b.id })}
                className="h-5 w-5 rounded-full cursor-pointer"
                style={{
                  background: b.primary,
                  outline: outfit.bloomId === b.id ? '2px solid var(--text)' : 'none',
                }}
                title={b.name}
              />
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] w-14" style={{ color: 'var(--text-2)' }}>Stem:</span>
            {BODY_COLOR_OPTIONS.map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => onChangeOutfit({ ...outfit, bodyColorId: b.id })}
                className="h-5 w-5 rounded-full cursor-pointer"
                style={{
                  background: b.body,
                  outline: outfit.bodyColorId === b.id ? '2px solid var(--text)' : 'none',
                }}
                title={b.name}
              />
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] w-14" style={{ color: 'var(--text-2)' }}>Eyes:</span>
            {EYE_STYLE_OPTIONS.map((e) => (
              <button
                key={e.id}
                type="button"
                onClick={() => onChangeOutfit({ ...outfit, eyeStyle: e.id as EyeStyle })}
                className="rounded px-2 py-0.5 text-[11px] cursor-pointer"
                style={{
                  background: outfit.eyeStyle === e.id ? 'var(--surface-3)' : 'var(--surface-2)',
                  border: '1px solid var(--line)',
                }}
              >
                {e.name}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1.5">
            {tab !== 'accessories' && (
              <button
                type="button"
                onClick={() => {
                  if (tab === 'head') onChangeOutfit({ ...outfit, headId: null });
                  if (tab === 'tops') onChangeOutfit({ ...outfit, topId: null });
                  if (tab === 'bottoms') onChangeOutfit({ ...outfit, bottomId: null });
                  if (tab === 'shoes') onChangeOutfit({ ...outfit, shoesId: null });
                }}
                className="rounded px-2 py-1 text-[11px] cursor-pointer"
                style={{ background: 'var(--surface-2)', border: '1px solid var(--line)' }}
              >
                None
              </button>
            )}
            {items.map((item) => {
              const selected =
                tab === 'accessories'
                  ? outfit.accessoryIds.includes(item.id)
                  : (tab === 'head' && outfit.headId === item.id) ||
                    (tab === 'tops' && outfit.topId === item.id) ||
                    (tab === 'bottoms' && outfit.bottomId === item.id) ||
                    (tab === 'shoes' && outfit.shoesId === item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (tab === 'head') onChangeOutfit({ ...outfit, headId: item.id, headColor: item.defaultColor });
                    if (tab === 'tops') onChangeOutfit({ ...outfit, topId: item.id, topColor: item.defaultColor });
                    if (tab === 'bottoms') onChangeOutfit({ ...outfit, bottomId: item.id, bottomColor: item.defaultColor });
                    if (tab === 'shoes') onChangeOutfit({ ...outfit, shoesId: item.id, shoesColor: item.defaultColor });
                    if (tab === 'accessories') {
                      const exists = outfit.accessoryIds.includes(item.id);
                      const nextIds = exists
                        ? outfit.accessoryIds.filter((id) => id !== item.id)
                        : [...outfit.accessoryIds, item.id];
                      onChangeOutfit({ ...outfit, accessoryIds: nextIds });
                    }
                  }}
                  className="rounded px-2 py-1 text-[11px] cursor-pointer"
                  style={{
                    background: selected ? 'var(--surface-3)' : 'var(--surface-2)',
                    border: selected ? '1px solid var(--ember)' : '1px solid var(--line)',
                  }}
                >
                  {item.name}
                </button>
              );
            })}
          </div>
          {tab !== 'accessories' && (
            <div className="flex flex-wrap gap-1">
              {SWATCH_COLORS.slice(0, 12).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => {
                    if (tab === 'head') onChangeOutfit({ ...outfit, headColor: c });
                    if (tab === 'tops') onChangeOutfit({ ...outfit, topColor: c });
                    if (tab === 'bottoms') onChangeOutfit({ ...outfit, bottomColor: c });
                    if (tab === 'shoes') onChangeOutfit({ ...outfit, shoesColor: c });
                  }}
                  className="h-4 w-4 rounded-sm cursor-pointer"
                  style={{ background: c, border: '1px solid var(--line)' }}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
