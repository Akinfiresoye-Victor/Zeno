import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  applyBehaviorAction,
  createInitialRuntime,
  IDLE_SLEEP_MS,
  OVERLAY_PIXEL_SCALE,
  pickNextBehavior,
  queueState,
  scanFloors,
  settleToFloor,
  snapGrid,
  SPRITE_H,
  SPRITE_W,
  startHop,
  stepBehavior,
} from '../../mascot/behavior';
import type { MascotRuntime } from '../../mascot/behavior';
import { mascotBus } from '../../mascot/bus';
import { mascotContext } from '../../mascot/context';
import type { MascotEvent, MascotState, SceneMascotAction } from '../../mascot/types';
import { useLiteMode, usePerformanceMode } from '../../ui/lite';
import { Theme, useMascotJoinsIn, useTheme, useThemeAnimationsEnabled } from '../../ui/theme';
import { useMascot } from './MascotProvider';
import {
  createParticleColorReader,
  renderThistleFrame,
  SPRITE_PAD_BOTTOM_ROWS,
  SPRITE_PAD_COLS,
  SPRITE_PAD_TOP_ROWS,
} from './ThistleSprite';
import { usePrefersReducedMotion } from './usePrefersReducedMotion';

/* -------------------------------------------------------------------------- */
/*  Layout + tuning numbers                                                   */
/* -------------------------------------------------------------------------- */

const PAD_X = SPRITE_PAD_COLS * OVERLAY_PIXEL_SCALE; // 9px each side for wings/handheld
const PAD_TOP = SPRITE_PAD_TOP_ROWS * OVERLAY_PIXEL_SCALE; // 18px top for hats/particles
const PAD_BOTTOM = SPRITE_PAD_BOTTOM_ROWS * OVERLAY_PIXEL_SCALE; // 3px bottom
const CANVAS_W = SPRITE_W + PAD_X * 2;
const CANVAS_H = SPRITE_H + PAD_TOP + PAD_BOTTOM;

const DRAW_INTERVAL_MS = 30; // redraw the sprite ~30 times per second (movement still updates every frame)
const MAX_FRAME_DT_MS = 50; // never simulate more than 50ms in one frame
const HOLD_FOREVER_MS = 999_999; // "do not pick a new behaviour until something else happens"
const BUBBLE_VISIBLE_MS = 6200;
const TALK_STATE_MS = 1600;
const HOP_SETTLE_MS = 700; // a hop takes ~650ms, so emotions are queued just after it
const DRAG_THRESHOLD_PX = 5; // moving less than this counts as a click, not a drag

// Actions during which it looks natural to briefly switch the face (talk, happy...).
// While walking or hopping we do NOT, otherwise the legs stop moving mid-walk.
const EMOTE_OK_ACTIONS = new Set<MascotRuntime['action']>(['idle', 'sit', 'look', 'wave', 'waveAtCursor']);

/* -------------------------------------------------------------------------- */
/*  Small pure helpers                                                        */
/* -------------------------------------------------------------------------- */

function isUserTyping(): boolean {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return true;
  return (el as HTMLElement).isContentEditable === true;
}

function canEmote(rt: MascotRuntime): boolean {
  return !rt.dragging && rt.state !== 'sleep' && EMOTE_OK_ACTIONS.has(rt.action);
}

/** Forget whatever special pose the mascot was in (sitting, hanging, peeking...). */
function clearPose(rt: MascotRuntime): void {
  rt.sitting = false;
  rt.hanging = false;
  rt.studying = false;
  rt.rotationDeg = 0;
  rt.targetX = null;
  rt.queuedState = null;
}

/** The "I am busy working" pose used while a chat task runs. */
function holdStudyPose(rt: MascotRuntime): void {
  rt.state = 'think';
  rt.action = 'study';
  rt.studying = true;
  rt.targetX = null;
  rt.sitting = false;
  rt.hanging = false;
  rt.rotationDeg = 0;
}

function bubblePosition(rt: MascotRuntime, winW: number): { x: number; y: number } {
  return {
    x: Math.max(12, Math.min(winW - 242, rt.x - 40)),
    y: Math.max(64, rt.y - 18),
  };
}

/**
 * The context store (chat status, last page, last theme...) must ALWAYS hear about
 * events, even when the mascot is frozen (Lite mode) or switched off. Before, these
 * updates were skipped in that case, so a missed "chat_finished" could leave the
 * status stuck on "thinking" and the mascot "studying" forever.
 */
function syncContext(event: MascotEvent): void {
  switch (event.type) {
    case 'chat_sent':
      if (event.text) mascotContext.recordUserMessage(event.text);
      mascotContext.setChatStatus('thinking');
      break;
    case 'chat_streaming':
      mascotContext.setChatStatus('streaming');
      break;
    case 'chat_finished':
    case 'chat_error':
    case 'zenobud_completed':
      mascotContext.setChatStatus('idle');
      break;
    case 'page_changed':
      mascotContext.setPage(event.page);
      break;
    case 'theme_changed':
      mascotContext.setLastTheme(event.theme);
      break;
    case 'file_opened':
      mascotContext.recordFileExtension(event.extension);
      break;
    default:
      break;
  }
}

function assertNever(_value: never): void {
  // Compile error here = a new MascotEvent type was added but not handled below.
}

/* -------------------------------------------------------------------------- */
/*  Component                                                                 */
/* -------------------------------------------------------------------------- */

interface BubbleState {
  text: string;
}

interface ActiveSceneAction {
  requestId: string;
  theme: Theme;
  action: SceneMascotAction;
  targetX: number;
  targetY: number;
  durationMs: number;
  phase: 'moving' | 'acting';
  actStartAt: number;
  lastProgressEmitAt: number;
  say?: string;
}

function stateForSceneAction(action: SceneMascotAction): MascotState {
  switch (action) {
    case 'build_snowman':
    case 'plant_sapling':
    case 'water_plants':
      return 'happy';
    case 'snow_angel':
    case 'catch_star':
      return 'dance';
    case 'throw_snowball':
    case 'puddle_hop':
      return 'jump';
    case 'chat_snowman':
    case 'bat_companion':
      return 'wave';
    case 'stargaze':
    case 'curious_jellyfish':
      return 'think';
    case 'shake_water':
    case 'chase_butterfly':
    case 'swim_plankton':
      return 'dance';
    case 'rest_tree':
      return 'idle';
  }
}

export const MascotOverlay: React.FC = () => {
  const { config } = useMascot();
  const liteMode = useLiteMode();
  const perfMode = usePerformanceMode();
  const activeTheme = useTheme();
  const themeAnims = useThemeAnimationsEnabled();
  const mascotJoinsIn = useMascotJoinsIn();
  const reducedMotion = usePrefersReducedMotion();
  const isFrozen = liteMode || reducedMotion;
  const nickname = config.nickname || 'Bud';

  const spriteWrapRef = useRef<HTMLDivElement | null>(null);
  const bubbleWrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const runtimeRef = useRef<MascotRuntime | null>(null);

  // "Latest value" refs: callbacks and long-lived listeners read these instead
  // of capturing old values (stale closures).
  const configRef = useRef(config);
  configRef.current = config;
  const isFrozenRef = useRef(isFrozen);
  isFrozenRef.current = isFrozen;
  const mascotJoinsRef = useRef(mascotJoinsIn && themeAnims && perfMode !== 'low');
  mascotJoinsRef.current = mascotJoinsIn && themeAnims && perfMode !== 'low';

  const themeAccRef = useRef<{ theme: Theme; alpha: number; targetTheme: Theme }>({
    theme: activeTheme,
    alpha: mascotJoinsRef.current ? 1 : 0,
    targetTheme: activeTheme,
  });
  if (themeAccRef.current.targetTheme !== activeTheme) {
    themeAccRef.current.targetTheme = activeTheme;
  }

  const sceneActionRef = useRef<ActiveSceneAction | null>(null);
  const cancelSceneAction = useCallback((completed = false) => {
    const cur = sceneActionRef.current;
    if (!cur) return;
    sceneActionRef.current = null;
    mascotBus.emit({
      type: 'scene_action_done',
      requestId: cur.requestId,
      theme: cur.theme,
      action: cur.action,
      completed,
    });
  }, []);

  const lastUserActivityRef = useRef<number>(Date.now());
  const lastInteractedRectRef = useRef<DOMRect | null>(null);
  const lastBubbleAtRef = useRef<number>(0);
  const nextBubbleCooldownRef = useRef<number>(8_000);
  const bubbleTimerRef = useRef<number | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  const [bubble, setBubble] = useState<BubbleState | null>(null);

  const getFloors = useCallback(
    () => scanFloors(window.innerWidth, window.innerHeight, configRef.current.behavior.bottomOnly),
    [],
  );

  /* ------------------------------ speech bubble ------------------------------ */

  const clearBubble = useCallback(() => {
    if (bubbleTimerRef.current !== null) {
      window.clearTimeout(bubbleTimerRef.current);
      bubbleTimerRef.current = null;
    }
    setBubble(null);
  }, []);

  const positionBubble = useCallback(() => {
    const el = bubbleWrapRef.current;
    const rt = runtimeRef.current;
    if (!el || !rt) return;
    const { x, y } = bubblePosition(rt, window.innerWidth);
    el.style.transform = `translate3d(${x}px, ${y}px, 0) translateY(-100%)`;
  }, []);

  // Place a freshly shown bubble BEFORE the browser paints it (no one-frame flash in the wrong spot).
  useLayoutEffect(() => {
    positionBubble();
  }, [bubble, positionBubble]);

  const showBubble = useCallback(
    (text: string, force = false) => {
      if (!text || isFrozenRef.current) return;
      const chatter = configRef.current.behavior.chatter;
      if (!force && chatter === 'silent') return;
      if (!force && isUserTyping()) return;

      const now = Date.now();
      if (!force && now - lastBubbleAtRef.current < nextBubbleCooldownRef.current) return;

      lastBubbleAtRef.current = now;
      const minCd = chatter === 'chatty' ? 10_000 : 20_000;
      const maxCd = chatter === 'chatty' ? 18_000 : 36_000;
      nextBubbleCooldownRef.current = minCd + Math.random() * (maxCd - minCd);

      // Move the mouth while talking, but only when standing still.
      const rt = runtimeRef.current;
      if (rt && mascotContext.getSnapshot().chatStatus === 'idle' && canEmote(rt)) {
        rt.state = 'talk';
        queueState(rt, 'idle', TALK_STATE_MS);
      }

      setBubble({ text });
      if (bubbleTimerRef.current !== null) window.clearTimeout(bubbleTimerRef.current);
      bubbleTimerRef.current = window.setTimeout(() => {
        bubbleTimerRef.current = null;
        setBubble(null);
      }, BUBBLE_VISIBLE_MS);
    },
    [],
  );

  // Hide the bubble if the mascot is switched off or frozen.
  useEffect(() => {
    if (!config.enabled || isFrozen) clearBubble();
  }, [config.enabled, isFrozen, clearBubble]);

  // Clean up timers and any half-finished drag when the component disappears.
  useEffect(
    () => () => {
      if (bubbleTimerRef.current !== null) window.clearTimeout(bubbleTimerRef.current);
      dragCleanupRef.current?.();
    },
    [],
  );

  // Say hello once when the mascot appears.
  useEffect(() => {
    if (!config.enabled) return;
    const id = window.setTimeout(() => showBubble(mascotContext.pickGreetingQuip(), false), 1500);
    return () => window.clearTimeout(id);
  }, [config.enabled, showBubble]);

  /* ------------------------------ mascotBus events ------------------------------ */

  useEffect(() => {
    // Subscribed for the whole life of the component (not re-subscribed when the
    // mascot is toggled), so no event is ever missed.
    return mascotBus.subscribe((event: MascotEvent) => {
      syncContext(event);

      const rt = runtimeRef.current;
      if (!rt || !configRef.current.enabled || isFrozenRef.current) return;

      const chatter = configRef.current.behavior.chatter;
      const winW = window.innerWidth;
      const winH = window.innerHeight;

      // Show an emotion. If the mascot is floating (hanging, peeking...), it first
      // hops down and shows the emotion when it lands.
      const reactWith = (state: MascotState, nextDecisionAt: number, followUp?: [MascotState, number]) => {
        clearPose(rt);
        rt.actionTimer = 0;
        if (settleToFloor(rt, getFloors(), winW, winH)) {
          const [finalState, extraDelay] = followUp ?? [state, 0];
          queueState(rt, finalState, HOP_SETTLE_MS + extraDelay);
          rt.nextDecisionAt = nextDecisionAt + HOP_SETTLE_MS;
          return;
        }
        rt.state = state;
        rt.action = 'idle';
        rt.nextDecisionAt = nextDecisionAt;
        if (followUp) queueState(rt, followUp[0], followUp[1]);
      };

      const enterStudyMode = () => {
        if (rt.action === 'hop') return; // let a hop in progress finish first
        clearPose(rt);
        if (settleToFloor(rt, getFloors(), winW, winH)) return; // hop down, then the loop applies the study pose
        holdStudyPose(rt);
        rt.actionTimer = 0;
        rt.nextDecisionAt = HOLD_FOREVER_MS;
      };

      switch (event.type) {
        case 'chat_sent':
        case 'chat_streaming':
          cancelSceneAction(false);
          enterStudyMode();
          break;
        case 'chat_finished':
          reactWith('happy', 2400);
          if (chatter !== 'silent') showBubble(mascotContext.pickHoorayQuip(), true);
          break;
        case 'chat_error':
          reactWith('pained', 2600);
          showBubble(mascotContext.pickComfortQuip(), false);
          break;
        case 'orchid_block':
          reactWith('alarm', 2600);
          break;
        case 'memory_updated':
          reactWith('love', 2600);
          break;
        case 'zenobud_completed':
          reactWith('happy', 3200, ['dance', 1000]);
          if (chatter !== 'silent') showBubble(mascotContext.pickHoorayQuip(), true);
          break;
        case 'page_changed': {
          cancelSceneAction(false);
          const floors = getFloors();
          const destFloor = floors[Math.min(1, floors.length - 1)] || floors[0];
          const destX = snapGrid(Math.max(destFloor.x1, Math.min(destFloor.x2 - SPRITE_W, destFloor.x1 + 40)));
          clearPose(rt);
          rt.actionTimer = 0;
          if (Math.abs(destFloor.y - (rt.y + SPRITE_H)) < 12) {
            rt.targetFloor = destFloor;
            rt.action = 'walk';
            rt.state = 'walk';
            rt.targetX = destX;
            rt.dir = destX >= rt.x ? 1 : -1;
          } else {
            startHop(rt, destFloor, destX); // different floor: hop there instead of teleporting
          }
          queueState(rt, 'wave', 900);
          rt.nextDecisionAt = 2800;
          break;
        }
        case 'theme_changed':
          cancelSceneAction(false);
          if (canEmote(rt)) {
            if (event.theme === 'light' || event.theme === 'forest' || event.theme === 'abyss' || event.theme === 'violet') {
              rt.action = 'dance';
              rt.state = 'happy';
              rt.actionTimer = 0;
              rt.nextDecisionAt = 2400;
              queueState(rt, 'idle', 2000);
            } else {
              rt.state = 'happy';
              queueState(rt, 'idle', 1200);
            }
          }
          showBubble(mascotContext.pickThemeQuip(event.theme), false);
          break;
        case 'file_opened':
          if (canEmote(rt)) {
            rt.state = 'think';
            queueState(rt, 'idle', 1000);
          }
          break;
        case 'custom_state':
          cancelSceneAction(false);
          reactWith(event.state, 3500);
          break;
        case 'custom_say':
          showBubble(event.text, true);
          break;
        case 'lite_toggled':
          break;
        case 'scene_action_request': {
          if (
            !mascotJoinsRef.current ||
            rt.dragging ||
            rt.action === 'nap' ||
            rt.state === 'sleep' ||
            mascotContext.getSnapshot().chatStatus !== 'idle'
          ) {
            mascotBus.emit({
              type: 'scene_action_done',
              requestId: event.requestId,
              theme: event.theme,
              action: event.action,
              completed: false,
            });
            break;
          }
          cancelSceneAction(false);
          clearPose(rt);
          const groundY = event.targetY ?? winH;
          const clampedX = snapGrid(Math.max(16, Math.min(winW - SPRITE_W - 16, event.targetX)));
          const groundFloor = { x1: 8, x2: Math.max(80, winW - 8), y: groundY };
          sceneActionRef.current = {
            requestId: event.requestId,
            theme: event.theme,
            action: event.action,
            targetX: clampedX,
            targetY: groundY,
            durationMs: event.durationMs ?? 3200,
            phase: 'moving',
            actStartAt: 0,
            lastProgressEmitAt: 0,
            say: event.say,
          };
          rt.actionTimer = 0;
          rt.nextDecisionAt = HOLD_FOREVER_MS;
          if (Math.abs(groundY - (rt.y + SPRITE_H)) > 12) {
            startHop(rt, groundFloor, clampedX);
            rt.nextDecisionAt = HOLD_FOREVER_MS;
          } else {
            rt.targetFloor = groundFloor;
            rt.action = 'walk';
            rt.state = 'walk';
            rt.targetX = clampedX;
            rt.dir = clampedX >= rt.x ? 1 : -1;
          }
          break;
        }
        case 'scene_action_progress':
        case 'scene_action_done':
        case 'scene_ground_query':
          break;
        default:
          assertNever(event);
      }
    });
  }, [cancelSceneAction, getFloors, showBubble]);

  /* ------------------------------ frozen (Lite / reduced motion) ------------------------------ */

  const drawStaticCorner = useCallback(() => {
    const cv = canvasRef.current;
    const wrap = spriteWrapRef.current;
    if (!cv || !wrap) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;

    const x = snapGrid(Math.max(20, window.innerWidth - SPRITE_W - 24));
    const y = snapGrid(Math.max(0, window.innerHeight - SPRITE_H));
    wrap.style.transform = `translate3d(${x - PAD_X}px, ${y - PAD_TOP}px, 0)`;

    ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
    renderThistleFrame(ctx, {
      state: 'idle',
      outfit: configRef.current.outfit,
      pixelSize: OVERLAY_PIXEL_SCALE,
      originX: PAD_X,
      originY: PAD_TOP,
      dir: -1,
      particleColor: createParticleColorReader(cv)(),
      staticFrame: true,
    });
  }, []);

  // Redraws when the outfit changes too (before, a frozen mascot kept showing the OLD outfit).
  useEffect(() => {
    if (!config.enabled || !isFrozen) return;
    drawStaticCorner();
    window.addEventListener('resize', drawStaticCorner);
    return () => window.removeEventListener('resize', drawStaticCorner);
  }, [config.enabled, isFrozen, config.outfit, drawStaticCorner]);

  /* ------------------------------ main animation loop ------------------------------ */

  useEffect(() => {
    if (!config.enabled || isFrozen) return;

    if (!runtimeRef.current) {
      runtimeRef.current = createInitialRuntime(window.innerWidth, window.innerHeight);
    }

    // Any user activity resets the sleep timer and wakes a napping mascot.
    // (Before, only mouse movement woke it, so it kept snoring while you typed.)
    const registerActivity = () => {
      lastUserActivityRef.current = Date.now();
      const rt = runtimeRef.current;
      if (rt && !rt.dragging && (rt.action === 'nap' || rt.state === 'sleep')) {
        rt.action = 'idle';
        rt.state = 'alarm';
        rt.actionTimer = 0;
        rt.nextDecisionAt = 2400;
        queueState(rt, 'wave', 650);
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      registerActivity();
      const target = e.target as Element | null;
      if (target && !target.closest('[data-mascot-ui]')) {
        lastInteractedRectRef.current = target.getBoundingClientRect();
      }
    };
    const onKeyDown = () => registerActivity();
    const onMouseMove = (e: MouseEvent) => {
      registerActivity();
      const rt = runtimeRef.current;
      if (!rt || rt.dragging) return;
      if (mascotContext.getSnapshot().chatStatus !== 'idle') return;

      // Wave at the cursor when it comes close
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
    let lastDrawAt = -Infinity;
    let readParticleColor: (() => string) | null = null;

    const tick = (now: number) => {
      if (document.hidden) {
        lastTime = now;
        rafId = requestAnimationFrame(tick);
        return;
      }

      const dt = Math.min(MAX_FRAME_DT_MS, now - lastTime);
      lastTime = now;

      const rt = runtimeRef.current!;
      const curW = window.innerWidth;
      const curH = window.innerHeight;
      const { behavior, outfit } = configRef.current;

      if (mascotContext.getSnapshot().chatStatus !== 'idle') {
        // A task is running: no random behaviour, just look busy.
        // Exception: a hop already in progress is allowed to finish, otherwise
        // the mascot would freeze in mid-air.
        if (!rt.dragging && rt.action !== 'hop') holdStudyPose(rt);
        stepBehavior(rt, dt, curW, curH);
      } else if (sceneActionRef.current) {
        if (!mascotJoinsRef.current) {
          cancelSceneAction(false);
        } else {
          stepBehavior(rt, dt, curW, curH);
          const sa = sceneActionRef.current;
          if (sa.phase === 'moving') {
            const arrivedX = Math.abs(rt.x - sa.targetX) <= 4 && rt.targetX === null;
            const notHopping = rt.action !== 'hop';
            if (notHopping && (arrivedX || rt.action === 'idle')) {
              if (Math.abs(rt.x - sa.targetX) > 4) {
                rt.action = 'walk';
                rt.state = 'walk';
                rt.targetX = sa.targetX;
                rt.dir = sa.targetX >= rt.x ? 1 : -1;
              } else {
                sa.phase = 'acting';
                sa.actStartAt = now;
                sa.lastProgressEmitAt = now;
                rt.action = 'idle';
                rt.state = stateForSceneAction(sa.action);
                rt.nextDecisionAt = HOLD_FOREVER_MS;
                if (sa.say && behavior.chatter !== 'silent') {
                  showBubble(sa.say, false);
                }
                mascotBus.emit({
                  type: 'scene_action_progress',
                  requestId: sa.requestId,
                  theme: sa.theme,
                  action: sa.action,
                  progress: 0,
                  x: rt.x,
                  y: rt.y,
                });
              }
            }
          } else if (sa.phase === 'acting') {
            const elapsed = now - sa.actStartAt;
            const progress = Math.min(1, elapsed / Math.max(200, sa.durationMs));
            if (now - sa.lastProgressEmitAt >= 180) {
              sa.lastProgressEmitAt = now;
              mascotBus.emit({
                type: 'scene_action_progress',
                requestId: sa.requestId,
                theme: sa.theme,
                action: sa.action,
                progress,
                x: rt.x,
                y: rt.y,
              });
            }
            if (elapsed >= sa.durationMs) {
              rt.state = 'idle';
              rt.action = 'idle';
              rt.actionTimer = 0;
              rt.nextDecisionAt = 2400;
              cancelSceneAction(true);
            }
          }
        }
      } else {
        // 3 minutes without activity: nap in a corner
        const idleMs = Date.now() - lastUserActivityRef.current;
        if (idleMs > IDLE_SLEEP_MS && rt.action !== 'nap' && !rt.dragging) {
          applyBehaviorAction(rt, 'nap', [], [], curW, curH, null, behavior.activity);
        }

        stepBehavior(rt, dt, curW, curH);

        // Time for a new autonomous decision (and maybe a random remark)?
        if (!rt.dragging && rt.actionTimer >= rt.nextDecisionAt && rt.action !== 'nap') {
          pickNextBehavior(
            rt,
            mascotContext.getSnapshot(),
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
        rt.action !== 'hop' &&
        activeEl &&
        (activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'INPUT')
      ) {
        const r = activeEl.getBoundingClientRect();
        if (rt.x + SPRITE_W > r.left && rt.x < r.right && rt.y + SPRITE_H > r.top && rt.y < r.bottom) {
          rt.y = snapGrid(Math.max(8, r.top - SPRITE_H - 4));
        }
      }

      // Position the wrapper + bubble every frame (cheap: only CSS transforms)
      const wrap = spriteWrapRef.current;
      const cv = canvasRef.current;
      if (wrap && cv) {
        const renderX = snapGrid(rt.x) - PAD_X;
        const renderY = snapGrid(rt.y) - PAD_TOP;
        wrap.style.transform = `translate3d(${renderX}px, ${renderY}px, 0) rotate(${rt.rotationDeg}deg)`;
        positionBubble();

        // Crossfade theme accessory
        const acc = themeAccRef.current;
        const fadeStep = dt / 220;
        if (!mascotJoinsRef.current) {
          acc.alpha = Math.max(0, acc.alpha - fadeStep);
        } else if (acc.theme !== acc.targetTheme) {
          acc.alpha = Math.max(0, acc.alpha - fadeStep);
          if (acc.alpha <= 0.01) {
            acc.theme = acc.targetTheme;
          }
        } else {
          acc.alpha = Math.min(1, acc.alpha + fadeStep);
        }

        // Redraw pixels only ~30 times per second (drawing is the expensive part)
        if (now - lastDrawAt >= DRAW_INTERVAL_MS) {
          lastDrawAt = now;
          const ctx = cv.getContext('2d');
          if (ctx) {
            if (!readParticleColor) readParticleColor = createParticleColorReader(cv);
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
              particleColor: readParticleColor(),
              sitting: rt.sitting,
              hanging: rt.hanging,
              studying: rt.studying,
              themeAccessory: acc.alpha > 0.02 ? acc.theme : undefined,
              themeAccessoryAlpha: acc.alpha,
            });
          }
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
  }, [config.enabled, isFrozen, positionBubble, showBubble]);

  /* ------------------------------ dragging + clicking ------------------------------ */

  if (!config.enabled) return null;

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isFrozen) return;
    const rt = runtimeRef.current;
    if (!rt) return;
    e.stopPropagation();
    cancelSceneAction(false);

    const startX = e.clientX;
    const startY = e.clientY;
    rt.dragOffsetX = e.clientX - rt.x;
    rt.dragOffsetY = e.clientY - rt.y;
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) > DRAG_THRESHOLD_PX) {
        moved = true;
        rt.dragging = true;
        clearPose(rt);
        rt.state = 'alarm';
      }
      if (moved) {
        rt.x = Math.max(4, Math.min(window.innerWidth - SPRITE_W - 4, ev.clientX - rt.dragOffsetX));
        rt.y = Math.max(4, Math.min(window.innerHeight - SPRITE_H, ev.clientY - rt.dragOffsetY));
      }
    };

    const stopListening = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      dragCleanupRef.current = null;
    };

    // pointercancel (touch interrupted, window lost focus...) is handled the same as
    // letting go. Before, nothing handled it, so the mascot could stay "dragging" forever.
    const onUp = () => {
      stopListening();

      if (!moved) {
        // A plain click: react a little (new)
        if (configRef.current.behavior.chatter !== 'silent') {
          showBubble(mascotContext.pickContextualQuip(), true);
        } else if (canEmote(rt)) {
          rt.state = 'love';
          queueState(rt, 'idle', 1500);
        }
        return;
      }

      rt.dragging = false;
      rt.actionTimer = 0;
      rt.nextDecisionAt = 1800;
      // Dropped in mid-air? Hop down to the nearest floor.
      if (!settleToFloor(rt, getFloors(), window.innerWidth, window.innerHeight)) {
        rt.action = 'idle';
        rt.state = 'happy';
        queueState(rt, 'idle', 900);
      }
    }

    dragCleanupRef.current = () => {
      stopListening();
      rt.dragging = false;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  return (
    <div data-mascot-ui="true" className="pointer-events-none fixed inset-0 z-40 overflow-hidden">
      {bubble && !isFrozen && (
        <div
          ref={bubbleWrapRef}
          role="status"
          onClick={clearBubble}
          style={{
            left: 0,
            top: 0,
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
            {nickname}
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
          aria-label={`${nickname} mascot`}
          title={`${nickname} — drag to move`}
          style={{
            imageRendering: 'pixelated',
            color: 'var(--text-2)',
            cursor: isFrozen ? 'default' : 'grab',
            touchAction: 'none', // lets touch screens drag the mascot instead of scrolling the page
          }}
          className="pointer-events-auto block"
        />
      </div>
    </div>
  );
};