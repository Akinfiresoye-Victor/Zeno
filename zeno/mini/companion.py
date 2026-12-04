"""
Optional Desktop Buddy window (Phase 8D) for ThistleMini.
OFF by default. Lazy-created when enabled and destroyed when disabled.
Transparent, frameless, always-on-top 240x240 pywebview window with
WS_EX_TOOLWINDOW (hidden from taskbar & Alt+Tab), docked at bottom-right.
Auto-hides on fullscreen apps, Pause, Focus mode, Lite mode, and battery saver.
"""

from __future__ import annotations

import ctypes
import json
import logging
import sys
import threading
from typing import Any, Callable, Optional

from zeno.mini.window import _get_cursor_monitor_work_area

logger = logging.getLogger("zeno.mini.companion")

BUDDY_SIZE = 240


def _apply_toolwindow_style(hwnd: int) -> None:
    """Hide window from taskbar and Alt+Tab using WS_EX_TOOLWINDOW."""
    if sys.platform != "win32" or not hwnd:
        return
    try:
        GWL_EXSTYLE = -20
        WS_EX_TOOLWINDOW = 0x00000080
        WS_EX_APPWINDOW = 0x00040000
        user32 = ctypes.windll.user32
        style = user32.GetWindowLongW(hwnd, GWL_EXSTYLE)
        style = (style | WS_EX_TOOLWINDOW) & ~WS_EX_APPWINDOW
        user32.SetWindowLongW(hwnd, GWL_EXSTYLE, style)
    except Exception as exc:
        logger.debug("WS_EX_TOOLWINDOW failed: %s", exc)


def is_battery_saver_on() -> bool:
    if sys.platform != "win32":
        return False
    try:
        class SYSTEM_POWER_STATUS(ctypes.Structure):
            _fields_ = [
                ("ACLineStatus", ctypes.c_byte),
                ("BatteryFlag", ctypes.c_byte),
                ("BatteryLifePercent", ctypes.c_byte),
                ("SystemStatusFlag", ctypes.c_byte),
                ("BatteryLifeTime", ctypes.c_ulong),
                ("BatteryFullLifeTime", ctypes.c_ulong),
            ]

        sps = SYSTEM_POWER_STATUS()
        if ctypes.windll.kernel32.GetSystemPowerStatus(ctypes.byref(sps)):
            return bool(sps.SystemStatusFlag == 1)
    except Exception:
        pass
    return False


def is_fullscreen_app_active() -> bool:
    """Check if the foreground window covers the full monitor (games, videos)."""
    if sys.platform != "win32":
        return False
    try:
        from ctypes import wintypes

        class RECT(ctypes.Structure):
            _fields_ = [
                ("left", ctypes.c_long),
                ("top", ctypes.c_long),
                ("right", ctypes.c_long),
                ("bottom", ctypes.c_long),
            ]

        class MONITORINFO(ctypes.Structure):
            _fields_ = [
                ("cbSize", wintypes.DWORD),
                ("rcMonitor", RECT),
                ("rcWork", RECT),
                ("dwFlags", wintypes.DWORD),
            ]

        user32 = ctypes.windll.user32
        fg = user32.GetForegroundWindow()
        if not fg:
            return False
        # Ignore desktop / shell
        buf = ctypes.create_unicode_buffer(64)
        user32.GetClassNameW(fg, buf, 64)
        if buf.value in ("Progman", "WorkerW", "Shell_TrayWnd"):
            return False

        rect = RECT()
        if not user32.GetWindowRect(fg, ctypes.byref(rect)):
            return False
        MONITOR_DEFAULTTONEAREST = 2
        hmon = user32.MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST)
        mi = MONITORINFO()
        mi.cbSize = ctypes.sizeof(MONITORINFO)
        if not user32.GetMonitorInfoW(hmon, ctypes.byref(mi)):
            return False
        mr = mi.rcMonitor
        return (
            rect.left <= mr.left
            and rect.top <= mr.top
            and rect.right >= mr.right
            and rect.bottom >= mr.bottom
        )
    except Exception:
        return False


class DesktopBuddyWindow:
    """Optional 240x240 transparent desktop buddy window."""

    WINDOW_TITLE = "ThistleMini Buddy"

    def __init__(
        self,
        api: Any,
        base_url: str,
        get_settings: Callable[[], dict[str, Any]],
        save_settings: Callable[[dict[str, Any]], dict[str, Any]],
    ) -> None:
        self._api = api
        self._base_url = base_url
        self._get_settings = get_settings
        self._save_settings = save_settings

        self._window: Any = None
        self._visible = False
        self._supported = True
        self._unsupported_reason = ""
        self._ready = threading.Event()
        self._lock = threading.Lock()
        self._stop_monitor = threading.Event()
        self._monitor_thread: Optional[threading.Thread] = None

    def is_supported(self) -> tuple[bool, str]:
        return self._supported, self._unsupported_reason

    def _compute_position(self) -> tuple[int, int]:
        settings = self._get_settings()
        saved = settings.get("buddy_pos")
        left, top, right, bottom = _get_cursor_monitor_work_area()
        if isinstance(saved, dict) and "x" in saved and "y" in saved:
            sx, sy = int(saved["x"]), int(saved["y"])
            if left <= sx <= right - 60 and top <= sy <= bottom - 60:
                return (sx, sy)
        return (right - BUDDY_SIZE - 16, bottom - BUDDY_SIZE - 8)

    def sync_with_settings(self) -> None:
        settings = self._get_settings()
        mascot_cfg = settings.get("mascot", {})
        enabled = bool(mascot_cfg.get("buddy_enabled", False))
        should_hide = (
            bool(settings.get("paused"))
            or bool(settings.get("focus_mode"))
            or bool(settings.get("lite_mode"))
            or is_battery_saver_on()
        )
        if not enabled:
            self.destroy()
            return
        if self._window is None:
            self.create()
        if self._window is not None:
            if should_hide:
                self.hide()
            else:
                self.show()

    def create(self) -> None:
        import webview

        with self._lock:
            if self._window is not None or not self._supported:
                return
            x, y = self._compute_position()
            url = f"{self._base_url}/mini.html?mode=buddy"
            try:
                self._window = webview.create_window(
                    self.WINDOW_TITLE,
                    url=url,
                    js_api=self._api,
                    width=BUDDY_SIZE,
                    height=BUDDY_SIZE,
                    x=x,
                    y=y,
                    frameless=True,
                    transparent=True,
                    on_top=True,
                    resizable=False,
                    hidden=True,
                    easy_drag=False,
                )
                self._window.events.loaded += self._on_loaded
                try:
                    self._window.events.moved += self._on_moved
                except Exception:
                    pass
                self._start_monitor()
            except Exception as exc:
                self._supported = False
                self._unsupported_reason = f"Transparent buddy window unsupported: {exc}"
                logger.warning(self._unsupported_reason)
                self._window = None

    def _on_loaded(self) -> None:
        self._ready.set()
        if sys.platform == "win32":
            try:
                hwnd = int(ctypes.windll.user32.FindWindowW(None, self.WINDOW_TITLE) or 0)
                if hwnd:
                    _apply_toolwindow_style(hwnd)
            except Exception:
                pass

    def _on_moved(self, x: int, y: int) -> None:
        if self._visible:
            try:
                self._save_settings({"buddy_pos": {"x": int(x), "y": int(y)}})
            except Exception:
                pass

    def show(self) -> None:
        with self._lock:
            if self._window is None or self._visible:
                return
            try:
                self._window.show()
                self._visible = True
                self.emit_event("buddy_visibility", {"visible": True})
            except Exception:
                pass

    def hide(self) -> None:
        with self._lock:
            if self._window is None or not self._visible:
                return
            try:
                self._window.hide()
                self._visible = False
                self.emit_event("buddy_visibility", {"visible": False})
            except Exception:
                pass

    def emit_event(self, event_type: str, payload: dict[str, Any]) -> None:
        win = self._window
        if win is None or not self._ready.is_set():
            return
        try:
            msg = json.dumps({"type": event_type, "payload": payload})
            win.evaluate_js(f"window.__miniEmit && window.__miniEmit({msg})")
        except Exception:
            pass

    def _start_monitor(self) -> None:
        if self._monitor_thread and self._monitor_thread.is_alive():
            return
        self._stop_monitor.clear()

        def _loop() -> None:
            while not self._stop_monitor.wait(3.0):
                if self._window is None:
                    break
                settings = self._get_settings()
                mascot_cfg = settings.get("mascot", {})
                if not mascot_cfg.get("buddy_enabled"):
                    break
                should_hide = (
                    bool(settings.get("paused"))
                    or bool(settings.get("focus_mode"))
                    or bool(settings.get("lite_mode"))
                    or is_battery_saver_on()
                    or is_fullscreen_app_active()
                )
                if should_hide and self._visible:
                    self.hide()
                elif not should_hide and not self._visible:
                    self.show()

        self._monitor_thread = threading.Thread(target=_loop, name="ThistleMini-BuddyMon", daemon=True)
        self._monitor_thread.start()

    def destroy(self) -> None:
        self._stop_monitor.set()
        with self._lock:
            if self._window is not None:
                try:
                    self._window.destroy()
                except Exception:
                    pass
                self._window = None
                self._visible = False
                self._ready.clear()
