import React, { useEffect, useRef, useState } from 'react';
import { renderThistleFrame } from '../../components/mascot/ThistleSprite';
import { DEFAULT_OUTFIT } from '../../mascot/storage';
import { MascotOutfit, MascotState } from '../../mascot/types';
import { MiniMascotSettings } from '../types';
import {
  emitMiniMascotBus,
  MiniBubbleContext,
  MiniBubblePicker,
  MiniMascotEventKind,
} from './MiniMascotEvents';

interface MiniBarMascotProps {
  settings: MiniMascotSettings;
  liteMode: boolean;
  expanded: boolean;
  eventSignal: { kind: MiniMascotEventKind; seq: number; ctx?: MiniBubbleContext } | null;
  isUserTyping: boolean;
}

const SLOT_SIZE = 48;
const CANVAS_W = 54;
const CANVAS_H = 60;

export const MiniBarMascot: React.FC<MiniBarMascotProps> = ({
  settings,
  liteMode,
  expanded,
  eventSignal,
  isUserTyping,
}) => {
  const slotCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const roamCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pickerRef = useRef(new MiniBubblePicker());
  const bubbleTimerRef = useRef<number | null>(null);

  const [state, setState] = useState<MascotState>('idle');
  const [bubble, setBubble] = useState<string | null>(null);
  const [roamX, setRoamX] = useState<number>(24);
  const [roamY, setRoamY] = useState<number>(0);
  const [dir, setDir] = useState<1 | -1>(1);
  const [sitting, setSitting] = useState<boolean>(false);
  const [hanging, setHanging] = useState<boolean>(false);

  const outfit: MascotOutfit = settings.outfit || DEFAULT_OUTFIT;
  const isStatic = liteMode;

  const showBubble = (text: string | null) => {
    if (!text || !settings.speech_bubbles || settings.chatter === 'silent' || isStatic) return;
    if (isUserTyping) return;
    setBubble(text);
    if (bubbleTimerRef.current !== null) {
      window.clearTimeout(bubbleTimerRef.current);
    }
    bubbleTimerRef.current = window.setTimeout(() => setBubble(null), 5000);
  };

  useEffect(() => {
    return () => {
      if (bubbleTimerRef.current !== null) {
        window.clearTimeout(bubbleTimerRef.current);
      }
    };
  }, []);

  // React to Mini errand events
  useEffect(() => {
    if (!eventSignal || !settings.enabled) return;
    const { kind, ctx } = eventSignal;
    emitMiniMascotBus(kind);

    if (kind === 'typing') {
      setDir(1);
      setState('idle');
      return;
    }

    if (kind === 'approval') {
      setState('alarm');
      const t = window.setTimeout(() => setState('wave'), 1100);
      showBubble(pickerRef.current.pickLine('approval', ctx, true));
      return () => window.clearTimeout(t);
    }

    if (kind === 'panic') {
      setState('alarm');
      const t = window.setTimeout(() => setState('sleep'), 1400);
      showBubble(pickerRef.current.pickLine('panic', ctx, true));
      return () => window.clearTimeout(t);
    }

    const mapped =
      kind === 'summon'
        ? 'wave'
        : kind === 'queued' || kind === 'running'
          ? 'think'
          : kind === 'streaming'
            ? 'talk'
            : kind === 'done'
              ? 'happy'
              : kind === 'done_long'
                ? 'dance'
                : kind === 'failed'
                  ? 'pained'
                  : kind === 'cancelled'
                    ? 'sad'
                    : kind === 'paused' || kind === 'idle_sleep'
                      ? 'sleep'
                      : kind === 'praise'
                        ? 'love'
                        : 'idle';

    setState(mapped);
    const requested = kind === 'done' || kind === 'done_long' || kind === 'failed' || kind === 'praise';
    if (settings.chatter === 'chatty' || requested || kind === 'summon') {
      showBubble(pickerRef.current.pickLine(kind, ctx, requested));
    }

    if (kind === 'summon' || kind === 'done' || kind === 'done_long' || kind === 'praise') {
      const revert = window.setTimeout(() => setState('idle'), 2600);
      return () => window.clearTimeout(revert);
    }
  }, [eventSignal, settings.enabled]);

  // Expanded roaming along data-mascot-floor & data-mascot-ceiling
  useEffect(() => {
    if (!settings.enabled || !expanded || isStatic) return;
    let targetX = roamX;
    let curX = roamX;
    let curY = 0;

    const pickTarget = () => {
      const floors = Array.from(document.querySelectorAll('[data-mascot-floor]'));
      const ceilings = Array.from(document.querySelectorAll('[data-mascot-ceiling]'));
      const useCeiling = settings.activity === 'playful' && ceilings.length > 0 && Math.random() < 0.25;
      if (useCeiling) {
        const rect = ceilings[0].getBoundingClientRect();
        targetX = Math.max(60, Math.min(rect.right - 60, rect.left + Math.random() * rect.width));
        curY = Math.max(0, rect.bottom - 10);
        setRoamY(curY);
        setHanging(true);
        setSitting(false);
        return;
      }
      setHanging(false);
      if (floors.length > 0) {
        const el = floors[Math.floor(Math.random() * floors.length)];
        const rect = el.getBoundingClientRect();
        targetX = Math.max(30, Math.min(rect.right - 60, rect.left + Math.random() * rect.width));
        curY = Math.max(20, rect.top - CANVAS_H + 6);
        setRoamY(curY);
      } else {
        targetX = 60 + Math.random() * 540;
        setRoamY(414);
      }
      setSitting(Math.random() < 0.35);
    };

    pickTarget();
    const decideMs = settings.activity === 'calm' ? 9000 : settings.activity === 'playful' ? 3500 : 6000;
    const decider = window.setInterval(pickTarget, decideMs);

    const mover = window.setInterval(() => {
      const dx = targetX - curX;
      if (Math.abs(dx) > 4) {
        setDir(dx > 0 ? 1 : -1);
        curX += Math.sign(dx) * 3;
        setRoamX(curX);
        setState((prev) => (prev === 'idle' ? 'walk' : prev));
      } else {
        setState((prev) => (prev === 'walk' ? 'idle' : prev));
      }
    }, 50);

    return () => {
      window.clearInterval(decider);
      window.clearInterval(mover);
    };
  }, [settings.enabled, expanded, isStatic, settings.activity]);

  // Render canvas loop (stopped completely when static/Lite or disabled)
  useEffect(() => {
    if (!settings.enabled) return;
    const canvas = expanded ? roamCanvasRef.current : slotCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const draw = (nowMs: number) => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const pixelSize = expanded ? 2.5 : 2;
      renderThistleFrame(ctx, {
        state: isStatic ? 'idle' : state,
        outfit,
        pixelSize,
        originX: expanded ? 7 : 8,
        originY: expanded ? 8 : 6,
        dir,
        t: nowMs,
        stT: nowMs,
        sitting: expanded && sitting,
        hanging: expanded && hanging,
        staticFrame: isStatic,
      });
    };

    if (isStatic) {
      draw(0);
      return;
    }

    let rafId = 0;
    let lastDraw = 0;
    const frameInterval = state === 'idle' || state === 'sleep' ? 180 : 50;

    const loop = (ts: number) => {
      if (ts - lastDraw >= frameInterval) {
        lastDraw = ts;
        draw(ts);
      }
      rafId = window.requestAnimationFrame(loop);
    };
    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, [settings.enabled, expanded, isStatic, state, outfit, dir, sitting, hanging]);

  if (!settings.enabled) {
    return null;
  }

  const handleClick = () => {
    setState('wave');
    showBubble(pickerRef.current.pickLine('summon', {}, true));
    window.setTimeout(() => setState('idle'), 1800);
  };

  const handleDoubleClick = () => {
    setState('dance');
    showBubble(pickerRef.current.pickLine('done_long', {}, true));
    window.setTimeout(() => setState('idle'), 2600);
  };

  if (!expanded) {
    return (
      <div
        className="relative flex items-center justify-center shrink-0"
        style={{ width: SLOT_SIZE, height: SLOT_SIZE }}
      >
        <canvas
          ref={slotCanvasRef}
          width={SLOT_SIZE}
          height={SLOT_SIZE}
          onClick={handleClick}
          onDoubleClick={handleDoubleClick}
          title={`${settings.nickname || 'Thistle'} — Click to wave, double-click to dance`}
          className="cursor-pointer"
        />
      </div>
    );
  }

  return (
    <div className="pointer-events-none fixed inset-0 z-40 overflow-hidden">
      <div
        className="pointer-events-auto absolute"
        style={{ left: roamX, top: roamY, width: CANVAS_W, height: CANVAS_H }}
      >
        {bubble && (
          <div
            className="pointer-events-auto absolute bottom-full mb-1 left-1/2 -translate-x-1/2 whitespace-nowrap max-w-[240px] truncate rounded-md px-2.5 py-1 text-[11px] font-medium shadow-lg"
            style={{
              background: 'var(--bg)',
              color: 'var(--text)',
              border: '1px solid var(--line-strong)',
            }}
            onClick={() => setBubble(null)}
          >
            {bubble}
          </div>
        )}
        <canvas
          ref={roamCanvasRef}
          width={CANVAS_W}
          height={CANVAS_H}
          onClick={handleClick}
          onDoubleClick={handleDoubleClick}
          title={`${settings.nickname || 'Thistle'} — Click to wave, double-click to dance`}
          className="cursor-pointer"
        />
      </div>
    </div>
  );
};
