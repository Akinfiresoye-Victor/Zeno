"""
Context Capture for ThistleMini (Phase 5).
Captures selected text (safe Ctrl+C with clipboard save/restore), clipboard text,
active window title & process name, guessed workspace folder, and optional
active-window screenshot. Redacts secrets from logs.
"""

from __future__ import annotations

import base64
import ctypes
import io
import logging
from pathlib import Path
import re
import sys
import time
from typing import Any

from zeno.mini.settings_mini import load_mini_settings
from zeno.safety.database import redact_secrets

logger = logging.getLogger("zeno.mini.context")


def get_active_window_info() -> tuple[str, str]:
    """Return (window_title, process_name) of the current foreground window."""
    if sys.platform != "win32":
        return ("", "")
    try:
        from ctypes import wintypes

        user32 = ctypes.windll.user32
        hwnd = user32.GetForegroundWindow()
        if not hwnd:
            return ("", "")

        length = user32.GetWindowTextLengthW(hwnd)
        buf = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, buf, length + 1)
        title = buf.value.strip()

        pid = wintypes.DWORD(0)
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        proc_name = ""
        if pid.value:
            try:
                import psutil

                proc_name = psutil.Process(int(pid.value)).name()
            except Exception:
                proc_name = ""
        return (title, proc_name)
    except Exception as exc:
        logger.debug("Active window capture failed: %s", exc)
        return ("", "")


def guess_workspace_from_title(title: str, process_name: str = "") -> str:
    """Heuristically guess workspace/folder from VS Code, Explorer, or Terminal titles."""
    if not title:
        return ""
    # Explorer often has a full path like C:\Users\...
    m_path = re.search(r"([A-Za-z]:\\[^<>:\"|?*]+)", title)
    if m_path:
        cand = Path(m_path.group(1).strip())
        if cand.exists():
            return str(cand if cand.is_dir() else cand.parent)

    # VS Code: "file.py - project-name - Visual Studio Code"
    if "visual studio code" in title.lower() or "code.exe" in process_name.lower():
        parts = [p.strip() for p in title.split(" - ")]
        if len(parts) >= 3:
            folder_name = parts[-2]
            # Check common code roots
            for base in (
                Path.home() / "Desktop",
                Path.home() / "Desktop" / "Applications",
                Path.home() / "Documents",
                Path.home() / "Projects",
                Path.home(),
            ):
                cand = base / folder_name
                if cand.is_dir():
                    return str(cand)
            return folder_name
    return ""


def _read_clipboard_text() -> str:
    try:
        import pyperclip

        val = pyperclip.paste()
        return val if isinstance(val, str) else ""
    except Exception:
        return ""


def _write_clipboard_text(text: str) -> None:
    try:
        import pyperclip

        pyperclip.copy(text)
    except Exception:
        pass


def capture_selected_text_safely() -> str:
    """
    Safely capture currently selected text in the active window by saving the
    clipboard, sending Ctrl+C, reading the new clipboard, and restoring the old one.
    """
    if sys.platform != "win32":
        return ""
    prev = _read_clipboard_text()
    sentinel = f"__THISTLE_MINI_EMPTY_{time.monotonic_ns()}__"
    try:
        _write_clipboard_text(sentinel)
        user32 = ctypes.windll.user32
        VK_CONTROL = 0x11
        VK_C = 0x43
        KEYEVENTF_KEYUP = 0x0002
        user32.keybd_event(VK_CONTROL, 0, 0, 0)
        user32.keybd_event(VK_C, 0, 0, 0)
        user32.keybd_event(VK_C, 0, KEYEVENTF_KEYUP, 0)
        user32.keybd_event(VK_CONTROL, 0, KEYEVENTF_KEYUP, 0)
        time.sleep(0.08)
        copied = _read_clipboard_text()
        if copied and copied != sentinel:
            return copied[:8000]
        return ""
    except Exception as exc:
        logger.debug("Safe Ctrl+C selection capture failed: %s", exc)
        return ""
    finally:
        _write_clipboard_text(prev)


def capture_active_window_screenshot_b64() -> str:
    """Capture a small PNG screenshot (base64) of the primary/active screen."""
    try:
        import mss
        from PIL import Image

        with mss.mss() as sct:
            mon = sct.monitors[1] if len(sct.monitors) > 1 else sct.monitors[0]
            raw = sct.grab(mon)
            img = Image.frombytes("RGB", raw.size, raw.bgra, "raw", "BGRX")
            img.thumbnail((1280, 720))
            buf = io.BytesIO()
            img.save(buf, format="PNG", optimize=True)
            return base64.b64encode(buf.getvalue()).decode("ascii")
    except Exception as exc:
        logger.debug("Screenshot capture failed: %s", exc)
        return ""


def capture_context_snapshot(
    include_selection: bool = False,
    allow_screenshot: bool = False,
) -> dict[str, Any]:
    """
    Capture active context respecting all per-source privacy toggles in settings.
    """
    settings = load_mini_settings()
    toggles = settings.get("context", {})

    title, proc = ("", "")
    if toggles.get("capture_window", True):
        title, proc = get_active_window_info()

    workspace = ""
    if toggles.get("capture_workspace", True) and title:
        workspace = guess_workspace_from_title(title, proc)

    clipboard_text = ""
    if toggles.get("capture_clipboard", True):
        clipboard_text = _read_clipboard_text()[:4000]

    selection_text = ""
    if include_selection and toggles.get("capture_selection", True):
        selection_text = capture_selected_text_safely()

    screenshot_b64 = ""
    if allow_screenshot and toggles.get("capture_screenshot", False):
        screenshot_b64 = capture_active_window_screenshot_b64()

    logger.debug(
        "Captured context: title=%r proc=%r workspace=%r sel_len=%d clip_len=%d",
        redact_secrets(title[:80]),
        proc,
        workspace,
        len(selection_text),
        len(clipboard_text),
    )

    return {
        "window_title": title,
        "process_name": proc,
        "workspace": workspace,
        "clipboard": clipboard_text,
        "selection": selection_text,
        "screenshot_b64": screenshot_b64,
    }
