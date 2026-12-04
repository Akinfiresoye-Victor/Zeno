import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

import { isTheme } from './ui/theme';

// Apply saved theme and lite mode before first render to avoid flash
let liteOnStartup = false;
try {
  const savedTheme = localStorage.getItem('zeno-theme');
  if (isTheme(savedTheme)) {
    document.documentElement.setAttribute('data-theme', savedTheme);
  }
  liteOnStartup = localStorage.getItem('zeno-lite') === 'true';
  if (liteOnStartup) {
    document.documentElement.setAttribute('data-lite', 'true');
  }
} catch {}

const root = document.getElementById('root')!;

// The splash lives in index.html inside #root. React clears #root on its first
// render, so move the splash out first, then fade it ourselves.
const splash = document.getElementById('zeno-splash');
if (splash) document.body.appendChild(splash);
const shownAt = performance.now();

createRoot(root).render(<App />);

// Keep the splash up for a short minimum so the orbit reads as a moment, not a
// flicker. In Lite mode, dismiss immediately to minimize startup overhead.
const MIN_VISIBLE_MS = liteOnStartup ? 0 : 700;

function dismissSplash() {
  if (!splash) return;
  const wait = Math.max(0, MIN_VISIBLE_MS - (performance.now() - shownAt));
  window.setTimeout(() => {
    splash.classList.add('is-leaving'); // fade rules live in index.css
    const remove = () => splash.remove();
    splash.addEventListener('transitionend', remove, { once: true });
    window.setTimeout(remove, 500); // safety net if the transition never fires
  }, wait);
}

// Wait for fonts (max 1.5s) so text does not swap under the user's eyes, then
// wait two frames so the first React paint is on screen before the fade starts.
const fontsReady: Promise<unknown> = document.fonts?.ready ?? Promise.resolve();
Promise.race([fontsReady, new Promise((resolve) => window.setTimeout(resolve, 1500))]).then(() =>
  requestAnimationFrame(() => requestAnimationFrame(dismissSplash))
);