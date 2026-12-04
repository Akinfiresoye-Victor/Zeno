"""
Tray icon renderer for ThistleMini.
Supports two styles:
1. 'logo' (default): ZenoThistle ZT icon with a small colored status dot.
2. 'thistle': Thistle pixel face rendered with Pillow from the same 16x16 base
   rows as src/components/mascot/ThistleSprite.tsx (single source of truth).
"""

from __future__ import annotations

from pathlib import Path
from typing import Literal

from PIL import Image, ImageDraw

from zeno.settings import BASE_DIR

TrayStatus = Literal["idle", "working", "approval", "done", "error", "paused"]
TrayStyle = Literal["logo", "thistle"]

# Single source of truth for pixel grid: rows 0..15 of THISTLE_GRID in
# src/components/mascot/ThistleSprite.tsx
THISTLE_FACE_ROWS: tuple[str, ...] = (
    "..P...P..P...P..",
    ".PLP.PLPPLP.PLP.",
    ".PPPPPPPPPPPPPP.",
    "..PPLPPPPPPLPP..",
    "...PPPPPPPPPP...",
    "..GGGGGGGGGGGG..",
    ".GGGGGGGGGGGGGG.",
    ".GGEEGGGGGGEEGG.",
    ".GGEEGGGGGGEEGG.",
    ".GMGGGGGGGGGGMG.",
    ".GGGGGGGGGGGGGG.",
    "..GGGGGGGGGGGG..",
    "...DDDDDDDDDD...",
    "...GGGGGGGGGG...",
    "...GGGGGGGGGG...",
    "...DDDDDDDDDD...",
)

PALETTE: dict[str, tuple[int, int, int, int]] = {
    "P": (168, 85, 247, 255),   # Purple bloom
    "L": (216, 180, 254, 255),  # Light bloom highlight
    "G": (34, 197, 94, 255),    # Classic green body
    "D": (21, 128, 61, 255),    # Darker green shade
    "E": (15, 23, 42, 255),     # Eye dark
    "M": (244, 114, 182, 255),  # Blush
    "W": (255, 255, 255, 255),  # Eye highlight / teeth
    "R": (255, 46, 126, 255),   # Flare / alarm
    "A": (255, 194, 51, 255),   # Solar / amber
}

STATUS_DOT_COLORS: dict[TrayStatus, tuple[int, int, int, int]] = {
    "idle": (200, 255, 61, 255),      # Acid
    "working": (255, 90, 31, 255),    # Ember
    "approval": (255, 194, 51, 255),  # Solar
    "done": (169, 230, 25, 255),      # Acid bright
    "error": (255, 46, 126, 255),     # Flare
    "paused": (148, 163, 184, 255),   # Slate
}


def _find_repo_icon() -> Path | None:
    root = BASE_DIR.parent
    for candidate in (
        root / "zeno_icon.png",
        root / "public" / "zeno_icon.png",
        root / "zeno_icon.ico",
        root / "public" / "zeno_icon.ico",
    ):
        if candidate.is_file():
            return candidate
    return None


def _build_fallback_zt_icon(size: int = 64) -> Image.Image:
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    draw.rounded_rectangle([2, 2, size - 3, size - 3], radius=size // 5, fill=(10, 10, 12, 255))
    # Draw crisp ZT monogram
    pad = size // 4
    w = size - pad * 2
    stroke = max(3, size // 12)
    # Z on left half
    zx2 = pad + int(w * 0.48)
    draw.line([(pad, pad), (zx2, pad), (pad, size - pad), (zx2, size - pad)], fill=(255, 255, 255, 255), width=stroke)
    # T on right half
    tx1 = pad + int(w * 0.56)
    tx2 = size - pad
    tmid = (tx1 + tx2) // 2
    draw.line([(tx1, pad), (tx2, pad)], fill=(255, 90, 31, 255), width=stroke)
    draw.line([(tmid, pad), (tmid, size - pad)], fill=(255, 90, 31, 255), width=stroke)
    return img


def render_logo_tray_icon(status: TrayStatus, size: int = 64) -> Image.Image:
    """Render ZT logo with a small colored status dot in the bottom-right."""
    icon_path = _find_repo_icon()
    if icon_path is not None:
        try:
            base = Image.open(icon_path).convert("RGBA").resize((size, size), Image.Resampling.LANCZOS)
        except Exception:
            base = _build_fallback_zt_icon(size)
    else:
        base = _build_fallback_zt_icon(size)

    dot_color = STATUS_DOT_COLORS.get(status, STATUS_DOT_COLORS["idle"])
    draw = ImageDraw.Draw(base)
    r = max(5, size // 6)
    cx = size - r - 2
    cy = size - r - 2
    draw.ellipse([cx - r - 2, cy - r - 2, cx + r + 2, cy + r + 2], fill=(0, 0, 0, 230))
    draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=dot_color)
    return base


def render_thistle_face_icon(status: TrayStatus, size: int = 64) -> Image.Image:
    """
    Render Thistle's 16x16 face with Pillow and nearest-neighbor scale to 32/64px.
    """
    grid = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    px = grid.load()
    if px is None:
        return grid

    for r, row in enumerate(THISTLE_FACE_ROWS):
        for c, ch in enumerate(row):
            if ch != "." and ch in PALETTE:
                px[c, r] = PALETTE[ch]

    # Apply expression overrides by status
    if status == "working":
        # Thinking: eyes looking up, small neutral mouth
        for c in (3, 4, 11, 12):
            px[c, 8] = PALETTE["G"]
            px[c, 7] = PALETTE["E"]
        px[3, 7] = PALETTE["W"]
        px[11, 7] = PALETTE["W"]
        px[7, 10] = PALETTE["E"]
        px[8, 10] = PALETTE["E"]
    elif status == "approval":
        # Alarm: wide eyes + exclamation tint
        for r_eye in (7, 8):
            for c_eye in (3, 4, 11, 12):
                px[c_eye, r_eye] = PALETTE["W"]
        px[4, 8] = PALETTE["E"]
        px[11, 8] = PALETTE["E"]
        px[7, 10] = PALETTE["A"]
        px[8, 10] = PALETTE["A"]
    elif status == "done":
        # Happy: ^ ^ eyes and smile
        for c in (3, 4, 11, 12):
            px[c, 7] = PALETTE["G"]
            px[c, 8] = PALETTE["G"]
        px[3, 8] = PALETTE["E"]
        px[4, 7] = PALETTE["E"]
        px[11, 7] = PALETTE["E"]
        px[12, 8] = PALETTE["E"]
        for c, r_m in ((6, 10), (7, 11), (8, 11), (9, 10)):
            px[c, r_m] = PALETTE["E"]
    elif status == "error":
        # Pained: X/squint eyes + zig-zag mouth
        for c in (3, 4, 11, 12):
            px[c, 7] = PALETTE["G"]
            px[c, 8] = PALETTE["G"]
        px[3, 7] = PALETTE["R"]
        px[4, 8] = PALETTE["R"]
        px[11, 8] = PALETTE["R"]
        px[12, 7] = PALETTE["R"]
        for c, r_m in ((6, 11), (7, 10), (8, 11), (9, 10)):
            px[c, r_m] = PALETTE["E"]
    elif status == "paused":
        # Sleeping: closed eyes
        for c in (3, 4, 11, 12):
            px[c, 7] = PALETTE["G"]
            px[c, 8] = PALETTE["D"]
        px[7, 10] = PALETTE["D"]
        px[8, 10] = PALETTE["D"]
    else:
        # Idle: neutral mouth
        px[7, 10] = PALETTE["E"]
        px[8, 10] = PALETTE["E"]

    return grid.resize((size, size), Image.Resampling.NEAREST)


def render_tray_icon(status: TrayStatus, style: TrayStyle = "logo", size: int = 64) -> Image.Image:
    if style == "thistle":
        return render_thistle_face_icon(status, size=size)
    return render_logo_tray_icon(status, size=size)
