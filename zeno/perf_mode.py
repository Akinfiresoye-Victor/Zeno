"""Runtime performance-mode state shared with the desktop UI."""

from __future__ import annotations

import os
import threading
from typing import Any

_VALID_MODES = {"low", "medium", "high", "ultra"}
_mode: str | None = None
_lock = threading.Lock()


def get_mode() -> str:
    """Return the active mode, falling back to the configured mode or High."""
    with _lock:
        mode = _mode
    configured = mode or os.environ.get("ZENO_PERFORMANCE_MODE", "high").strip().lower()
    return configured if configured in _VALID_MODES else "high"


def set_mode(mode: Any) -> str:
    """Update the in-process mode when the value is supported."""
    normalized = str(mode or "").strip().lower()
    if normalized not in _VALID_MODES:
        return get_mode()
    global _mode
    with _lock:
        _mode = normalized
    return normalized


def is_ultra() -> bool:
    return get_mode() == "ultra"
