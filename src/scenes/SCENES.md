# Living Themes (`src/scenes/`)

## Architecture

`<ThemeStage />` (`src/scenes/ThemeStage.tsx`) is mounted once at the app root (`src/App.tsx`). It manages two `pointer-events: none`, `aria-hidden="true"` `<canvas>` layers:

- **Back layer (`z-0`)**: Behind all UI panels, rendering atmospheric backgrounds, parallax particles, trees, stars, fish, and silhouettes.
- **Front layer (`z-[35]`)**: Above UI panels (below `MascotOverlay` at `z-40`), constrained to the bottom ~14% of the viewport (accumulated snow, ground foliage, puddles, fog) and thin ledge strips (`<= 6px` tall).

### Shared Systems (`src/scenes/systems/`)

| System | Responsibility |
| --- | --- |
| `ParticlePool<T>` | Pre-allocated fixed-capacity particle pool with zero per-frame heap allocations. |
| `WindField` | Smooth multi-octave wind gusts + cursor "breath" force (`repel` or `attract`). |
| `LedgeSystem` | Throttled `ResizeObserver` / `MutationObserver` scanner for `[data-scene-ledge]`, `.set-card`, and `header` top edges (up to 12 ledges). |
| `GroundSystem` | Exposes bottom ground line and `[data-mascot-floor]` surfaces; answers `scene_ground_query` on `mascotBus`. |
| `ActivityEnergy` | Listens to `mascotBus` (`chat_sent`, `chat_streaming`, `chat_finished`) and eases `0..1` energy without coupling to chat code. |
| `SpriteCache` | Offscreen canvas sprite cache for pre-rendered trees and pines, cleared on `destroy()`. |

### Hover-Preview & Lifecycle

- Theme changes on `document.documentElement[data-theme]` (from both `previewTheme` and `setTheme`) are debounced by `150ms` hover intent.
- Scenes are lazily initialized via `SceneRegistry`, crossfaded over `400ms`, and the previous scene is cached so restoring the applied theme on mouse-leave is instant.
- The single `requestAnimationFrame` loop pauses automatically when `document.hidden` is true, the window loses focus, `prefers-reduced-motion: reduce` is active, "Theme animations" is off, or `PerformanceMode === 'low'`.
- `devicePixelRatio` is capped at `1.75` and `dt` is clamped to `0.05s`.

---

## Performance Tier Table

| Feature | `low` | `medium` | `high` | `ultra` |
| --- | --- | --- | --- | --- |
| Frame rate | Static (1 frame) | 30 fps cap | 60 fps | 60 fps |
| Particle density | 0% (static art) | ~35% | 100% | 125% |
| Ledge decorations | Off | Off | On (if enabled) | On (if enabled) |
| Mascot choreography | Off | On (if enabled) | On (if enabled) | On (if enabled) |
| Aurora / God rays / Boids / Fireflies / Front flakes | Off | Off | God rays & Boids (scaled) | Full ultra flourishes |

---

## Adding a New Theme Scene (7th Theme)

1. Add the new `Theme` id and metadata to `THEMES` and `isTheme` in `src/ui/theme.ts` (plus its CSS variables in `src/index.css`).
2. Create `src/scenes/themes/myThemeScene.ts` implementing the `Scene` interface (`src/scenes/types.ts`).
3. Register it in `src/scenes/themes/index.ts`:
   ```ts
   registerScene('mytheme', () => new MyThemeScene());
   ```
4. Add its optional pixel-art accessory in `drawThemeAccessoryLayer` inside `src/components/mascot/ThistleSprite.tsx`.

---

## Tuning Constants (Per Scene)

- **Snow (`snowScene.ts`)**: `SNOW_CONFIG` (`maxFlakes`, `maxFrontFlakes`, `accumulationSec`, `maxSnowHeight`, `snowmanDelaySec`, `choreoCooldownMin/Max`).
- **Forest (`forestScene.ts`)**: `FOREST_CONFIG` (`treeCount`, `maxSprouts`, `maxLeaves`, `maxFireflies`, `maxButterflies`, `choreoCooldownMin/Max`).
- **Dark (`darkScene.ts`)**: `DARK_CONFIG` (`maxStars`, `maxBats`, `flockCooldownMin/Max`).
- **Grey (`greyScene.ts`)**: `GREY_CONFIG` (`maxDrops`, `maxRipples`, `maxSplashes`).
- **Abyss (`abyssScene.ts`)**: `ABYSS_CONFIG` (`maxBubbles`, `maxPlankton`, `maxFish`, `jellyCount`).
- **Violet (`violetScene.ts`)**: `VIOLET_CONFIG` (`maxStars`, `maxSparkles`).
