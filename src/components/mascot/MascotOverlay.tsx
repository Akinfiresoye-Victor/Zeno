import React, { useEffect, useRef, useState } from 'react';
import {
  applyBehaviorAction,
  createInitialRuntime,
  IDLE_SLEEP_MS,
  MascotRuntime,
  OVERLAY_PIXEL_SCALE,
  pickNextBehavior,
  scanCeilings,
  scanFloors,
  snapGrid,
  SPRITE_H,
  SPRITE_W,
  stepBehavior,
} from '../../mascot/behavior';
import { mascotBus } from '../../mascot/bus';
import { mascotContext } from '../../mascot/context';
import { useLiteMode } from '../../ui/lite';
import { useMascot } from './MascotProvider';
import { renderThistleFrame } from './ThistleSprite';

const PAD_X = 3 * OVERLAY_PIXEL_SCALE; // 9px each side for wings/handheld
const PAD_TOP = 6 * OVERLAY_PIXEL_SCALE; // 18px top for hats/particles
const PAD_BOTTOM = 1 * OVERLAY_PIXEL_SCALE; // 3px bottom
const CANVAS_W = SPRITE_W + PAD_X * 2;
const CANVAS_H = SPRITE_H + PAD_TOP + PAD_BOTTOM;

interface BubbleState {
  text: string;
  x: number;
  y: number;
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

function isUserTyping(): boolean {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return true;
  if ((el as HTMLElement).isContentEditable) return true;
  return false;
}

export const MascotOverlay: React.FC = () => {
  const { config } = useMascot();
  const liteMode = useLiteMode();
  const reducedMotion = usePrefersReducedMotion();
  const isFrozen = liteMode || reducedMotion;

  const spriteWrapRef = useRef<HTMLDivElement | null>(null);
  const bubbleWrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const runtimeRef = useRef<MascotRuntime | null>(null);
  const configRef = useRef(config);
  configRef.current = config;

  const lastUserActivityRef = useRef<number>(Date.now());
  const lastInteractedRectRef = useRef<DOMRect | null>(null);
  const lastBubbleAtRef = useRef<number>(0);
  const nextBubbleCooldownRef = useRef<number>(8_000);
  const bubbleTimerRef = useRef<number | null>(null);

  const [bubble, setBubble] = useState<BubbleState | null>(null);

  const showBubble = (text: string, force = false) => {
    if (!text || isFrozen) return;
    const chatter = configRef.current.behavior.chatter;
    if (!force && chatter === 'silent') return;
    if (!force && isUserTyping()) return;

    const now = Date.now();
    if (!force && now - lastBubbleAtRef.current < nextBubbleCooldownRef.current) {
      return;
    }

    lastBubbleAtRef.current = now;
    const minCd = chatter === 'chatty' ? 10_000 : 20_000;
    const maxCd = chatter === 'chatty' ? 18_000 : 36_000;
    nextBubbleCooldownRef.current = minCd + Math.random() * (maxCd - minCd);

    const rt = runtimeRef.current;
    if (rt && mascotContext.getSnapshot().chatStatus === 'idle' && !rt.dragging) {
      rt.state = 'talk';
      rt.queuedState = 'idle';
      rt.queuedAt = 1600;
      rt.actionTimer = 0;
    }
    const bx = rt ? Math.max(16, Math.min(window.innerWidth - 240, rt.x - 40)) : 24;
    const by = rt ? Math.max(16, rt.y - 18) : window.innerHeight - 90;
    setBubble({ text, x: bx, y: by });

    if (bubbleTimerRef.current !== null) {
      window.clearTimeout(bubbleTimerRef.current);
    }
    bubbleTimerRef.current = window.setTimeout(() => {
      setBubble(null);
    }, 6200);
  };

  // Clear bubble if frozen or disabled
  useEffect(() => {
    if (!config.enabled || isFrozen) {
      setBubble(null);
      if (bubbleTimerRef.current !== null) {
        window.clearTimeout(bubbleTimerRef.current);
        bubbleTimerRef.current = null;
      }
    }
  }, [config.enabled, isFrozen]);

  // Subscribe to mascotBus events
  useEffect(() => {
    if (!config.enabled) return;

    return mascotBus.subscribe((event) => {
      const rt = runtimeRef.current;
      if (!rt || isFrozen) return;

      switch (event.type) {
        case 'chat_sent':
          if (event.text) mascotContext.recordUserMessage(event.text);
          mascotContext.setChatStatus('thinking');
          rt.state = 'think';
          rt.action = 'study';
          rt.studying = true;
          rt.targetX = null;
          rt.queuedState = null;
          rt.sitting = false;
          rt.hanging = false;
          rt.rotationDeg = 0;
          rt.actionTimer = 0;
          rt.nextDecisionAt = 999_999;
          break;
        case 'chat_streaming':
          mascotContext.setChatStatus('streaming');
          rt.state = 'think';
          rt.action = 'study';
          rt.studying = true;
          rt.targetX = null;
          rt.queuedState = null;
          rt.actionTimer = 0;
          rt.nextDecisionAt = 999_999;
          break;
        case 'chat_finished':
          mascotContext.setChatStatus('idle');
          rt.studying = false;
          rt.state = 'happy';
          rt.action = 'idle';
          rt.actionTimer = 0;
          rt.nextDecisionAt = 2400;
          if (configRef.current.behavior.chatter !== 'silent') {
            showBubble(mascotContext.pickHoorayQuip(), true);
          }
          break;
        case 'chat_error':
          mascotContext.setChatStatus('idle');
          rt.studying = false;
          rt.state = 'pained';
          rt.action = 'idle';
          rt.actionTimer = 0;
          rt.nextDecisionAt = 2600;
          break;
        case 'orchid_block':
          rt.studying = false;
          rt.state = 'alarm';
          rt.action = 'idle';
          rt.actionTimer = 0;
          rt.nextDecisionAt = 2600;
          break;
        case 'memory_updated':
          rt.studying = false;
          rt.state = 'love';
          rt.action = 'idle';
          rt.actionTimer = 0;
          rt.nextDecisionAt = 2600;
          break;
        case 'zenobud_completed':
          mascotContext.setChatStatus('idle');
          rt.studying = false;
          rt.state = 'happy';
          rt.queuedState = 'dance';
          rt.queuedAt = 1000;
          rt.action = 'idle';
          rt.actionTimer = 0;
          rt.nextDecisionAt = 3200;
          if (configRef.current.behavior.chatter !== 'silent') {
            showBubble(mascotContext.pickHoorayQuip(), true);
          }
          break;
        case 'page_changed': {
          mascotContext.setPage(event.page);
          const floors = scanFloors(
            window.innerWidth,
            window.innerHeight,
            configRef.current.behavior.bottomOnly,
          );
          const destFloor = floors[Math.min(1, floors.length - 1)] || floors[0];
          rt.targetFloor = destFloor;
          rt.action = 'walk';
          rt.state = 'walk';
          rt.targetX = snapGrid(
            Math.max(destFloor.x1, Math.min(destFloor.x2 - SPRITE_W, destFloor.x1 + 40)),
          );
          rt.y = snapGrid(destFloor.y - SPRITE_H);
          rt.dir = rt.targetX >= rt.x ? 1 : -1;
          rt.queuedState = 'wave';
          rt.queuedAt = 900;
          rt.actionTimer = 0;
          rt.nextDecisionAt = 2800;
          break;
        }
        case 'theme_changed':
          mascotContext.setLastTheme(event.theme);
          rt.state = 'happy';
          rt.actionTimer = 0;
          showBubble(mascotContext.pickThemeQuip(event.theme), false);
          break;
        case 'file_opened':
          mascotContext.recordFileExtension(event.extension);
          rt.state = 'think';
          rt.actionTimer = 0;
          break;
        case 'custom_state':
          rt.state = event.state;
          rt.action = 'idle';
          rt.actionTimer = 0;
          rt.nextDecisionAt = 3500;
          break;
        case 'custom_say':
          showBubble(event.text, true);
          break;
        case 'lite_toggled':
          break;
      }
    });
  }, [config.enabled, isFrozen]);

  // Main animation & behavior loop
  useEffect(() => {
    if (!config.enabled) return;

    const winW = window.innerWidth;
    const winH = window.innerHeight;
    if (!runtimeRef.current) {
      runtimeRef.current = createInitialRuntime(winW, winH);
    }

    const drawStaticCorner = () => {
      const cv = canvasRef.current;
      const wrap = spriteWrapRef.current;
      if (!cv || !wrap) return;
      const ctx = cv.getContext('2d');
      if (!ctx) return;

      const x = snapGrid(Math.max(20, window.innerWidth - SPRITE_W - 24));
      const y = snapGrid(Math.max(0, window.innerHeight - SPRITE_H));
      wrap.style.transform = `translate3d(${x - PAD_X}px, ${y - PAD_TOP}px, 0)`;

      const particleCol = getComputedStyle(cv).color || '#94A3B8';
      ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
      renderThistleFrame(ctx, {
        state: 'idle',
        outfit: configRef.current.outfit,
        pixelSize: OVERLAY_PIXEL_SCALE,
        originX: PAD_X,
        originY: PAD_TOP,
        dir: -1,
        particleColor: particleCol,
        staticFrame: true,
      });
    };

    if (isFrozen) {
      drawStaticCorner();
      const onResize = () => drawStaticCorner();
      window.addEventListener('resize', onResize);
      return () => window.removeEventListener('resize', onResize);
    }

    // Track user activity, last interacted element, and cursor proximity
    const onPointerDown = (e: PointerEvent) => {
      lastUserActivityRef.current = Date.now();
      const target = e.target as Element | null;
      if (target && !target.closest('[data-mascot-ui]')) {
        lastInteractedRectRef.current = target.getBoundingClientRect();
      }
    };
    const onKeyDown = () => {
      lastUserActivityRef.current = Date.now();
    };
    const onMouseMove = (e: MouseEvent) => {
      lastUserActivityRef.current = Date.now();
      const rt = runtimeRef.current;
      if (!rt || rt.dragging) return;
      if (mascotContext.getSnapshot().chatStatus !== 'idle') return;

      // Wake from nap with startled alarm then wave
      if (rt.action === 'nap' || rt.state === 'sleep') {
        rt.action = 'idle';
        rt.state = 'alarm';
        rt.queuedState = 'wave';
        rt.queuedAt = 650;
        rt.actionTimer = 0;
        rt.nextDecisionAt = 2400;
        return;
      }

      // Wave at cursor if near
      const cx = rt.x + SPRITE_W / 2;
      const cy = rt.y + SPRITE_H / 2;
      const dist = Math.hypot(e.clientX - cx, e.clientY - cy);
      if (dist < 72 && rt.action === 'idle' && rt.state === 'idle' && rt.actionTimer > 900) {
        rt.dir = e.clientX >= cx ? 1 : -1;
        rt.action = 'waveAtCursor';
        rt.state = 'wave';
        rt.actionTimer = 0;
        rt.nextDecisionAt = 1600;
      }
    };

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('mousemove', onMouseMove, { passive: true });

    let rafId = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      if (document.hidden) {
        lastTime = now;
        rafId = requestAnimationFrame(tick);
        return;
      }

      const dt = Math.min(50, now - lastTime);
      lastTime = now;

      const rt = runtimeRef.current!;
      const curW = window.innerWidth;
      const curH = window.innerHeight;
      const { behavior, outfit } = configRef.current;

      const snap = mascotContext.getSnapshot();
      const isTaskRunning = snap.chatStatus !== 'idle';

      // When a task is running, disable all random behavior and stay in thinking/studying mode
      if (isTaskRunning && !rt.dragging) {
        rt.state = 'think';
        rt.action = 'study';
        rt.studying = true;
        rt.targetX = null;
        rt.sitting = false;
        rt.hanging = false;
        rt.rotationDeg = 0;
      } else {
        // Check 3-minute idle -> sleep in corner
        const idleMs = Date.now() - lastUserActivityRef.current;
        if (idleMs > IDLE_SLEEP_MS && rt.action !== 'nap' && !rt.dragging) {
          const floors = scanFloors(curW, curH, behavior.bottomOnly);
          applyBehaviorAction(rt, 'nap', floors, [], curW, curH, null, behavior.activity);
        }

        stepBehavior(rt, dt, curW, curH);

        // Next autonomous decision & random screen-side chatter
        if (!rt.dragging && rt.actionTimer >= rt.nextDecisionAt && rt.action !== 'nap') {
          pickNextBehavior(
            rt,
            snap,
            behavior.activity,
            behavior.bottomOnly,
            curW,
            curH,
            lastInteractedRectRef.current,
          );
          const bubbleChance = behavior.chatter === 'chatty' ? 0.65 : 0.45;
          if (Math.random() < bubbleChance) {
            showBubble(mascotContext.pickContextualQuip(), false);
          }
        }
      }

      // Avoid resting directly over an active composer input
      const activeEl = document.activeElement;
      if (
        !rt.dragging &&
        activeEl &&
        (activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'INPUT')
      ) {
        const r = activeEl.getBoundingClientRect();
        if (
          rt.x + SPRITE_W > r.left &&
          rt.x < r.right &&
          rt.y + SPRITE_H > r.top &&
          rt.y < r.bottom
        ) {
          rt.y = snapGrid(Math.max(8, r.top - SPRITE_H - 4));
        }
      }

      // Position wrapper & render canvas
      const wrap = spriteWrapRef.current;
      const cv = canvasRef.current;
      if (wrap && cv) {
        const renderX = snapGrid(rt.x) - PAD_X;
        const renderY = snapGrid(rt.y) - PAD_TOP;
        wrap.style.transform = `translate3d(${renderX}px, ${renderY}px, 0) rotate(${rt.rotationDeg}deg)`;

        const bWrap = bubbleWrapRef.current;
        if (bWrap) {
          const bx = Math.max(12, Math.min(curW - 242, rt.x - 40));
          const by = Math.max(64, rt.y - 18);
          bWrap.style.transform = `translate3d(${bx}px, ${by}px, 0) translateY(-100%)`;
        }

        const ctx = cv.getContext('2d');
        if (ctx) {
          const particleCol = getComputedStyle(cv).color || '#94A3B8';
          ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
          renderThistleFrame(ctx, {
            state: rt.state,
            outfit,
            pixelSize: OVERLAY_PIXEL_SCALE,
            originX: PAD_X,
            originY: PAD_TOP,
            dir: rt.dir,
            t: now,
            stT: rt.actionTimer,
            particleColor: particleCol,
            sitting: rt.sitting,
            hanging: rt.hanging,
            studying: rt.studying,
          });
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('mousemove', onMouseMove);
    };
  }, [config.enabled, isFrozen]);

  if (!config.enabled) return null;

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isFrozen) return;
    const rt = runtimeRef.current;
    if (!rt) return;
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    rt.dragOffsetX = e.clientX - rt.x;
    rt.dragOffsetY = e.clientY - rt.y;

    let moved = false;

    const onMove = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) > 5) {
        moved = true;
        rt.dragging = true;
        rt.sitting = false;
        rt.hanging = false;
        rt.rotationDeg = 0;
        rt.state = 'alarm';
      }
      if (moved) {
        rt.x = Math.max(4, Math.min(window.innerWidth - SPRITE_W - 4, ev.clientX - rt.dragOffsetX));
        rt.y = Math.max(4, Math.min(window.innerHeight - SPRITE_H, ev.clientY - rt.dragOffsetY));
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (moved) {
        rt.dragging = false;
        const floors = scanFloors(
          window.innerWidth,
          window.innerHeight,
          configRef.current.behavior.bottomOnly,
        );
        // Find nearest floor at or below current y
        const below = floors
          .filter((f) => f.y >= rt.y + SPRITE_H - 12 && rt.x + SPRITE_W > f.x1 && rt.x < f.x2)
          .sort((a, b) => a.y - b.y);
        const target = below[0] || floors[0];
        rt.action = 'hop';
        rt.state = 'jump';
        rt.jumpStartX = rt.x;
        rt.jumpStartY = rt.y;
        rt.jumpEndX = snapGrid(Math.max(target.x1, Math.min(target.x2 - SPRITE_W, rt.x)));
        rt.jumpEndY = snapGrid(target.y - SPRITE_H);
        rt.jumpProgress = 0;
        rt.actionTimer = 0;
        rt.nextDecisionAt = 1800;
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div
      data-mascot-ui="true"
      className="pointer-events-none fixed inset-0 z-40 overflow-hidden"
      aria-live="polite"
    >
      {bubble && !isFrozen && (
        <div
          ref={bubbleWrapRef}
          role="status"
          onClick={() => setBubble(null)}
          style={{
            left: 0,
            top: 0,
            transform: `translate3d(${bubble.x}px, ${bubble.y}px, 0) translateY(-100%)`,
            background: 'var(--bg)',
            color: 'var(--text)',
            borderColor: 'var(--line-strong)',
          }}
          className="pointer-events-auto absolute max-w-[230px] cursor-pointer rounded-sheet border px-3 py-2 text-[12px] leading-snug shadow-lg will-change-transform"
          title="Click to dismiss"
        >
          <div
            className="mb-0.5 text-[10px] font-semibold uppercase tracking-wider"
            style={{ color: 'var(--text-3)' }}
          >
            {config.nickname || 'Bud'}
          </div>
          <div>{bubble.text}</div>
        </div>
      )}

      <div
        ref={spriteWrapRef}
        className="pointer-events-none absolute left-0 top-0 will-change-transform"
        style={{ width: CANVAS_W, height: CANVAS_H }}
      >
        <canvas
          ref={canvasRef}
          width={CANVAS_W}
          height={CANVAS_H}
          onPointerDown={handlePointerDown}
          aria-label={`${config.nickname || 'Bud'} mascot`}
          title={`${config.nickname || 'Bud'} — drag to move`}
          style={{
            imageRendering: 'pixelated',
            color: 'var(--text-2)',
            cursor: isFrozen ? 'default' : 'grab',
          }}
          className="pointer-events-auto block"
        />
      </div>
    </div>
  );
};
