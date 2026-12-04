import React, { useEffect, useRef, useState } from 'react';
import { renderThistleFrame } from '../../components/mascot/ThistleSprite';
import { DEFAULT_OUTFIT } from '../../mascot/storage';
import { MascotState } from '../../mascot/types';
import { getMiniApi, subscribeMiniEvents, waitForMiniApi } from '../bridge';
import { MiniMascotSettings } from '../types';
import { mapMiniEventToState, MiniBubblePicker, MiniMascotEventKind } from './MiniMascotEvents';

export const BuddyApp: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pickerRef = useRef(new MiniBubblePicker());
  const [mascotCfg, setMascotCfg] = useState<MiniMascotSettings | null>(null);
  const [state, setState] = useState<MascotState>('idle');
  const [bubble, setBubble] = useState<string | null>(null);
  const [visible, setVisible] = useState(true);
  const [paused, setPaused] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    document.documentElement.classList.add('mini-buddy-mode');
    waitForMiniApi().then(async (api) => {
      if (!api) return;
      const s = await api.get_settings();
      setMascotCfg(s.mascot);
      setPaused(s.paused);
    });

    return subscribeMiniEvents((ev) => {
      if (ev.type === 'mascot_config_updated') {
        setMascotCfg(ev.payload as unknown as MiniMascotSettings);
      } else if (ev.type === 'buddy_visibility') {
        setVisible(Boolean(ev.payload.visible));
      } else if (ev.type === 'pause_toggled') {
        const p = Boolean(ev.payload.paused);
        setPaused(p);
        setState(p ? 'sleep' : 'idle');
      } else if (ev.type === 'errand_updated') {
        const st = String(ev.payload.status || '');
        const kind: MiniMascotEventKind =
          st === 'done'
            ? 'done'
            : st === 'failed'
              ? 'failed'
              : st === 'needs_approval'
                ? 'approval'
                : st === 'cancelled'
                  ? 'cancelled'
                  : 'running';
        setState(mapMiniEventToState(kind));
        const line = pickerRef.current.pickLine(kind, { step: String(ev.payload.current_step || '') }, true);
        if (line) {
          setBubble(line);
          window.setTimeout(() => setBubble(null), 5000);
        }
        if (st === 'done' || st === 'failed' || st === 'cancelled') {
          window.setTimeout(() => setState('idle'), 2600);
        }
      }
    });
  }, []);

  // Capped FPS: 20fps active (~50ms), 5fps idle/sleep (~200ms), stopped when hidden
  useEffect(() => {
    if (!visible) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const outfit = mascotCfg?.outfit || DEFAULT_OUTFIT;
    let rafId = 0;
    let lastDraw = 0;
    const intervalMs = state === 'idle' || state === 'sleep' ? 200 : 50;

    const loop = (ts: number) => {
      if (ts - lastDraw >= intervalMs) {
        lastDraw = ts;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        renderThistleFrame(ctx, {
          state: paused ? 'sleep' : state,
          outfit,
          pixelSize: 4,
          originX: 28,
          originY: 42,
          dir: 1,
          t: ts,
          stT: ts,
        });
      }
      rafId = window.requestAnimationFrame(loop);
    };
    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, [visible, state, paused, mascotCfg]);

  return (
    <div
      className="relative flex h-full w-full flex-col items-center justify-end pb-2"
      onContextMenu={(e) => {
        e.preventDefault();
        setMenuOpen((v) => !v);
      }}
    >
      {bubble && (
        <div
          className="mb-1 max-w-[210px] rounded-lg px-2.5 py-1 text-[11px] font-medium shadow-lg"
          style={{
            background: 'var(--bg)',
            color: 'var(--text)',
            border: '1px solid var(--line-strong)',
          }}
        >
          {bubble}
        </div>
      )}

      {menuOpen && (
        <div
          className="mb-1.5 flex flex-col rounded-lg p-1 text-xs shadow-xl"
          style={{ background: 'var(--bg)', border: '1px solid var(--line-strong)' }}
        >
          <button
            type="button"
            onClick={() => {
              setMenuOpen(false);
              getMiniApi()?.toggle_bar();
            }}
            className="rounded px-3 py-1 text-left hover:opacity-80 cursor-pointer"
          >
            Open bar
          </button>
          <button
            type="button"
            onClick={() => {
              setMenuOpen(false);
              getMiniApi()?.toggle_pause();
            }}
            className="rounded px-3 py-1 text-left hover:opacity-80 cursor-pointer"
          >
            {paused ? 'Resume' : 'Pause'}
          </button>
          <button
            type="button"
            onClick={() => {
              setMenuOpen(false);
              getMiniApi()?.hide_buddy();
            }}
            className="rounded px-3 py-1 text-left hover:opacity-80 cursor-pointer"
            style={{ color: 'var(--danger)' }}
          >
            Hide buddy
          </button>
        </div>
      )}

      <canvas
        ref={canvasRef}
        width={120}
        height={132}
        className="pywebview-drag-region cursor-pointer"
        onClick={() => {
          if (menuOpen) {
            setMenuOpen(false);
            return;
          }
          getMiniApi()?.toggle_bar();
        }}
      />
    </div>
  );
};
