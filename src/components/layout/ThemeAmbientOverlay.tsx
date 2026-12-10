import React, { useMemo } from 'react';
import { Theme, useTheme, useThemeFxLevel } from '../../ui/theme';
import { usePrefersReducedMotion } from '../mascot/usePrefersReducedMotion';

const CSS = `
@keyframes zenoSnowFall {
  0% { transform: translate3d(0, -8vh, 0) rotate(0deg); opacity: 0; }
  12% { opacity: 0.72; }
  88% { opacity: 0.65; }
  100% { transform: translate3d(var(--drift, 24px), 106vh, 0) rotate(220deg); opacity: 0; }
}
@keyframes zenoForestBreeze {
  0% { transform: translate3d(-8vw, 0, 0) rotate(0deg); opacity: 0; }
  15% { opacity: 0.45; }
  85% { opacity: 0.35; }
  100% { transform: translate3d(108vw, var(--drift, 40px), 0) rotate(140deg); opacity: 0; }
}
@keyframes zenoAbyssRise {
  0% { transform: translate3d(0, 105vh, 0) scale(0.8); opacity: 0; }
  15% { opacity: 0.38; }
  85% { opacity: 0.3; }
  100% { transform: translate3d(var(--drift, 16px), -10vh, 0) scale(1.1); opacity: 0; }
}
@keyframes zenoSparkleFloat {
  0%, 100% { transform: translate3d(0, 0, 0) scale(0.75); opacity: 0.12; }
  50% { transform: translate3d(var(--drift, 10px), -14px, 0) scale(1.15); opacity: 0.45; }
}
`;

interface Particle {
  id: number;
  left: string;
  top: string;
  size: number;
  duration: string;
  delay: string;
  drift: string;
  glyph: string;
}

const THEME_GLYPHS: Record<Theme, string> = {
  light: '❄',
  forest: '🍃',
  abyss: '•',
  violet: '✦',
  dark: '·',
  grey: '·',
};

export const ThemeAmbientOverlay: React.FC = () => {
  const theme = useTheme();
  const fxLevel = useThemeFxLevel();
  const reducedMotion = usePrefersReducedMotion();

  const count = fxLevel === 'low' || reducedMotion ? 0 : fxLevel === 'medium' ? 10 : 22;

  const particles = useMemo<Particle[]>(() => {
    if (count === 0) return [];
    const glyph = THEME_GLYPHS[theme] || '·';
    return Array.from({ length: count }, (_, i) => {
      const seed = (i * 37 + 13) % 100;
      const seed2 = (i * 53 + 29) % 100;
      return {
        id: i,
        left: `${(seed * 0.96 + 2).toFixed(1)}%`,
        top: `${(seed2 * 0.9 + 4).toFixed(1)}%`,
        size: theme === 'light' ? 9 + (i % 6) : theme === 'forest' ? 10 + (i % 5) : 7 + (i % 5),
        duration: `${(9 + (i % 7) * 1.8).toFixed(1)}s`,
        delay: `${-((i * 1.35) % 11).toFixed(2)}s`,
        drift: `${(i % 2 === 0 ? 1 : -1) * (14 + (i % 5) * 9)}px`,
        glyph,
      };
    });
  }, [count, theme]);

  if (count === 0) return null;

  const animName =
    theme === 'light'
      ? 'zenoSnowFall'
      : theme === 'forest'
      ? 'zenoForestBreeze'
      : theme === 'abyss'
      ? 'zenoAbyssRise'
      : 'zenoSparkleFloat';

  const color =
    theme === 'light'
      ? 'rgba(56, 139, 253, 0.35)'
      : theme === 'forest'
      ? 'rgba(110, 231, 153, 0.36)'
      : theme === 'abyss'
      ? 'rgba(125, 211, 252, 0.35)'
      : theme === 'violet'
      ? 'rgba(216, 180, 254, 0.35)'
      : 'rgba(255, 255, 255, 0.18)';

  return (
    <div
      aria-hidden="true"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 5,
        pointerEvents: 'none',
        overflow: 'hidden',
      }}
    >
      <style>{CSS}</style>
      {particles.map((p) => (
        <span
          key={`${theme}-${p.id}`}
          style={
            {
              position: 'absolute',
              left: theme === 'forest' ? '-5%' : p.left,
              top: theme === 'light' ? '-6%' : theme === 'abyss' ? '0%' : p.top,
              fontSize: p.size,
              lineHeight: 1,
              color,
              userSelect: 'none',
              willChange: 'transform, opacity',
              '--drift': p.drift,
              animation: `${animName} ${p.duration} linear ${p.delay} infinite`,
            } as React.CSSProperties
          }
        >
          {p.glyph}
        </span>
      ))}
    </div>
  );
};
