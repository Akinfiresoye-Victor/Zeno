import React, { useEffect, useRef, useState } from 'react';
import { mascotBus } from '../mascot/bus';
import type { MascotEvent } from '../mascot/types';
import { usePrefersReducedMotion } from '../components/mascot/usePrefersReducedMotion';
import { usePerformanceMode } from '../ui/lite';
import {
  THEME_INTENSITIES,
  Theme,
  useLedgeDecorations,
  useMascotJoinsIn,
  useTheme,
  useThemeAnimationsEnabled,
  useThemeIntensity,
} from '../ui/theme';
import { createScene } from './registry';
import { ActivityEnergy } from './systems/ActivityEnergy';
import { GroundSystem } from './systems/GroundSystem';
import { LedgeSystem } from './systems/LedgeSystem';
import { WindField } from './systems/WindField';
import type { Scene, SceneEnv } from './types';
import './themes';

const HOVER_INTENT_MS = 150;
const CROSSFADE_MS = 400;
const MAX_DPR = 1.75;
const MAX_DT = 0.05;
const MEDIUM_FRAME_MS = 1000 / 30;

export const ThemeStage: React.FC<{ minimal?: boolean }> = ({ minimal = false }) => {
  const theme = useTheme();
  const tier = usePerformanceMode();
  const animsEnabled = useThemeAnimationsEnabled();
  const intensityMode = useThemeIntensity();
  const mascotJoinsIn = useMascotJoinsIn();
  const ledgeDecorations = useLedgeDecorations();
  const reducedMotion = usePrefersReducedMotion();

  const backCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const frontCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const activeSceneRef = useRef<Scene | null>(null);
  const cachedSceneRef = useRef<Scene | null>(null);
  const fadingOutSceneRef = useRef<Scene | null>(null);
  const fadeProgressRef = useRef<number>(1);

  const windRef = useRef(new WindField());
  const ledgesRef = useRef(new LedgeSystem());
  const groundRef = useRef(new GroundSystem());
  const energyRef = useRef(new ActivityEnergy());

  const cursorRef = useRef({ x: -9999, y: -9999, active: false });
  const sizeRef = useRef({ w: 1280, h: 720, dpr: 1 });
  const intentTimerRef = useRef<number | null>(null);
  const isStatic = reducedMotion || !animsEnabled || tier === 'low';

  const intensityMultiplier =
    THEME_INTENSITIES.find((i) => i.id === intensityMode)?.multiplier ?? 1.0;

  const settingsRef = useRef({
    theme,
    tier,
    intensity: intensityMultiplier,
    reducedMotion,
    animsEnabled,
    mascotJoinsIn,
    ledgeDecorations,
    isStatic,
    minimal,
  });
  settingsRef.current = {
    theme,
    tier,
    intensity: minimal ? Math.min(0.35, intensityMultiplier * 0.35) : intensityMultiplier,
    reducedMotion,
    animsEnabled,
    mascotJoinsIn: mascotJoinsIn && !minimal,
    ledgeDecorations: ledgeDecorations && !minimal,
    isStatic,
    minimal,
  };

  const [devStats, setDevStats] = useState<{ fps: number; particles: number } | null>(null);

  // Resize canvases with DPR cap
  const syncCanvasSize = () => {
    const back = backCanvasRef.current;
    const front = frontCanvasRef.current;
    if (!back || !front) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    sizeRef.current = { w, h, dpr };

    for (const cv of [back, front]) {
      const targetW = Math.max(1, Math.round(w * dpr));
      const targetH = Math.max(1, Math.round(h * dpr));
      if (cv.width !== targetW || cv.height !== targetH) {
        cv.width = targetW;
        cv.height = targetH;
      }
    }

    ledgesRef.current.resize(w, h);
    groundRef.current.refresh(w, h);
    activeSceneRef.current?.resize(w, h, dpr);
    cachedSceneRef.current?.resize(w, h, dpr);
  };

  const buildEnv = (timeSec: number): SceneEnv => {
    const s = settingsRef.current;
    const { w, h, dpr } = sizeRef.current;
    return {
      width: w,
      height: h,
      dpr,
      time: timeSec,
      tier: s.tier,
      intensity: s.intensity,
      reducedMotion: s.reducedMotion || !s.animsEnabled,
      mascotJoinsIn: s.mascotJoinsIn && !s.isStatic,
      ledgeDecorations: s.ledgeDecorations && (s.tier === 'high' || s.tier === 'ultra'),
      activityEnergy: energyRef.current.value,
      cursorX: cursorRef.current.x,
      cursorY: cursorRef.current.y,
      cursorActive: cursorRef.current.active,
      wind: windRef.current,
      ledges: ledgesRef.current.current,
      ground: groundRef.current.current,
    };
  };

  const renderFrame = (timeSec: number) => {
    const back = backCanvasRef.current;
    const front = frontCanvasRef.current;
    if (!back || !front) return;
    const backCtx = back.getContext('2d');
    const frontCtx = front.getContext('2d');
    if (!backCtx || !frontCtx) return;

    const { w, h, dpr } = sizeRef.current;
    backCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    frontCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    backCtx.clearRect(0, 0, w, h);
    frontCtx.clearRect(0, 0, w, h);

    const fade = fadeProgressRef.current;
    const fading = fadingOutSceneRef.current;
    const active = activeSceneRef.current;

    if (fading && fade < 1) {
      backCtx.save();
      backCtx.globalAlpha = 1 - fade;
      fading.drawBack();
      backCtx.restore();

      if (!settingsRef.current.minimal) {
        frontCtx.save();
        frontCtx.globalAlpha = 1 - fade;
        fading.drawFront();
        frontCtx.restore();
      }
    }

    if (active) {
      backCtx.save();
      backCtx.globalAlpha = fade;
      active.drawBack();
      backCtx.restore();

      if (!settingsRef.current.minimal) {
        frontCtx.save();
        frontCtx.globalAlpha = fade;
        active.drawFront();
        frontCtx.restore();
      }
    }
  };

  const switchToTheme = (nextTheme: Theme) => {
    const back = backCanvasRef.current;
    const front = frontCanvasRef.current;
    if (!back || !front) return;
    const backCtx = back.getContext('2d');
    const frontCtx = front.getContext('2d');
    if (!backCtx || !frontCtx) return;

    const current = activeSceneRef.current;
    if (current && current.id === nextTheme) return;

    const { w, h, dpr } = sizeRef.current;
    let nextScene: Scene | null = null;

    // Reuse cached previous scene if user hovers back!
    if (cachedSceneRef.current && cachedSceneRef.current.id === nextTheme) {
      nextScene = cachedSceneRef.current;
      cachedSceneRef.current = null;
      nextScene.resize(w, h, dpr);
    } else {
      nextScene = createScene(nextTheme);
      if (nextScene) {
        nextScene.init({ backCtx, frontCtx, width: w, height: h, dpr });
      }
    }

    if (nextScene) {
      nextScene.setIntensity(settingsRef.current.intensity);
    }

    // Evict older cached scene if we already have one
    if (cachedSceneRef.current && cachedSceneRef.current !== current) {
      cachedSceneRef.current.destroy();
      cachedSceneRef.current = null;
    }

    if (current) {
      cachedSceneRef.current = current;
      fadingOutSceneRef.current = current;
      fadeProgressRef.current = 0;
    } else {
      fadingOutSceneRef.current = null;
      fadeProgressRef.current = 1;
    }

    activeSceneRef.current = nextScene;

    // If static, draw immediately once
    if (settingsRef.current.isStatic && nextScene) {
      nextScene.update(0, buildEnv(0));
      fadeProgressRef.current = 1;
      fadingOutSceneRef.current = null;
      renderFrame(0);
    }
  };

  // Mount shared systems + initial scene + global listeners
  useEffect(() => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    ledgesRef.current.init(w, h);
    groundRef.current.init(w, h);
    energyRef.current.init();
    syncCanvasSize();
    switchToTheme(settingsRef.current.theme);

    const onResize = () => {
      syncCanvasSize();
      if (settingsRef.current.isStatic && activeSceneRef.current) {
        activeSceneRef.current.update(0, buildEnv(0));
        renderFrame(0);
      }
    };

    const onMouseMove = (e: MouseEvent) => {
      cursorRef.current.x = e.clientX;
      cursorRef.current.y = e.clientY;
      cursorRef.current.active = true;
    };

    const onMouseLeave = () => {
      cursorRef.current.active = false;
    };

    const unsubMascot = mascotBus.subscribe((evt: MascotEvent) => {
      activeSceneRef.current?.onMascot(evt);
    });

    // Watch DPR changes via matchMedia
    let dprMedia: MediaQueryList | null = null;
    const setupDprListener = () => {
      if (typeof window.matchMedia !== 'function') return;
      dprMedia = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      dprMedia.addEventListener?.('change', onResize);
    };
    setupDprListener();

    window.addEventListener('resize', onResize, { passive: true });
    window.addEventListener('mousemove', onMouseMove, { passive: true });
    document.addEventListener('mouseleave', onMouseLeave);

    return () => {
      if (intentTimerRef.current !== null) {
        window.clearTimeout(intentTimerRef.current);
        intentTimerRef.current = null;
      }
      dprMedia?.removeEventListener?.('change', onResize);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseleave', onMouseLeave);
      unsubMascot();

      activeSceneRef.current?.destroy();
      activeSceneRef.current = null;
      if (cachedSceneRef.current) {
        cachedSceneRef.current.destroy();
        cachedSceneRef.current = null;
      }
      fadingOutSceneRef.current = null;
      ledgesRef.current.destroy();
      groundRef.current.destroy();
      energyRef.current.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Hover-preview 150ms intent debounce on theme changes
  useEffect(() => {
    if (intentTimerRef.current !== null) {
      window.clearTimeout(intentTimerRef.current);
    }
    intentTimerRef.current = window.setTimeout(() => {
      intentTimerRef.current = null;
      switchToTheme(theme);
    }, HOVER_INTENT_MS);

    return () => {
      if (intentTimerRef.current !== null) {
        window.clearTimeout(intentTimerRef.current);
        intentTimerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme]);

  // Intensity updates
  useEffect(() => {
    activeSceneRef.current?.setIntensity(intensityMultiplier);
  }, [intensityMultiplier]);

  // Main rAF loop (pauses when hidden, blurred, reduced-motion, disabled, or low tier)
  useEffect(() => {
    if (isStatic) {
      if (activeSceneRef.current) {
        activeSceneRef.current.update(0, buildEnv(0));
        fadeProgressRef.current = 1;
        fadingOutSceneRef.current = null;
        renderFrame(0);
      }
      setDevStats(null);
      return;
    }

    let rafId = 0;
    let lastNow = performance.now();
    let lastDrawNow = -Infinity;
    let elapsed = 0;
    let paused = document.hidden || !document.hasFocus();
    let fpsFrames = 0;
    let fpsWindowStart = performance.now();

    const onVisibilityOrBlur = () => {
      paused = document.hidden || !document.hasFocus();
      if (!paused) {
        lastNow = performance.now();
      }
    };

    document.addEventListener('visibilitychange', onVisibilityOrBlur);
    window.addEventListener('blur', onVisibilityOrBlur);
    window.addEventListener('focus', onVisibilityOrBlur);

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (paused) {
        lastNow = now;
        return;
      }

      const s = settingsRef.current;
      if (s.tier === 'medium' && now - lastDrawNow < MEDIUM_FRAME_MS) {
        return;
      }

      const dt = Math.min(MAX_DT, Math.max(0.001, (now - lastNow) / 1000));
      lastNow = now;
      lastDrawNow = now;
      elapsed += dt;

      windRef.current.update(
        dt,
        cursorRef.current.x,
        cursorRef.current.y,
        cursorRef.current.active,
      );
      energyRef.current.update(dt);

      if (fadeProgressRef.current < 1) {
        fadeProgressRef.current = Math.min(1, fadeProgressRef.current + (dt * 1000) / CROSSFADE_MS);
        if (fadeProgressRef.current >= 1) {
          fadingOutSceneRef.current = null;
        }
      }

      const env = buildEnv(elapsed);
      if (fadingOutSceneRef.current && fadeProgressRef.current < 1) {
        fadingOutSceneRef.current.update(dt, env);
      }
      activeSceneRef.current?.update(dt, env);
      renderFrame(elapsed);

      if (import.meta.env.DEV) {
        fpsFrames++;
        if (now - fpsWindowStart >= 500) {
          const fps = Math.round((fpsFrames * 1000) / (now - fpsWindowStart));
          const particles = activeSceneRef.current?.getParticleCount?.() ?? 0;
          setDevStats({ fps, particles });
          fpsFrames = 0;
          fpsWindowStart = now;
        }
      }
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', onVisibilityOrBlur);
      window.removeEventListener('blur', onVisibilityOrBlur);
      window.removeEventListener('focus', onVisibilityOrBlur);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isStatic, tier, animsEnabled, intensityMode, mascotJoinsIn, ledgeDecorations]);

  return (
    <>
      <canvas
        ref={backCanvasRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 h-full w-full"
      />
      <canvas
        ref={frontCanvasRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[35] h-full w-full"
      />
      {import.meta.env.DEV && devStats && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed bottom-2 left-2 z-[60] rounded px-2 py-0.5 font-mono text-[10px] opacity-60"
          style={{ background: 'rgba(0,0,0,0.45)', color: '#fff' }}
        >
          {theme} · {tier} · {devStats.fps} fps · {devStats.particles} pts
        </div>
      )}
    </>
  );
};
