"""
Frameless, always-on-top Command Bar window controller for ThistleMini.
Pre-created hidden at startup for <200ms summon latency, positioned in the
upper third of the monitor holding the mouse cursor, with reliable Windows
foreground focus (AttachThreadInput) and Lite-mode idle destruction.
"""

from __future__ import annotations

import ctypes
import http.server
import json
import logging
import os
from pathlib import Path
import socket
import socketserver
import sys
import threading
import time
from typing import Any, Callable, Optional

from zeno.settings import BASE_DIR

logger = logging.getLogger("zeno.mini.window")

BAR_WIDTH = 430
BAR_COLLAPSED_HEIGHT = 64
BAR_EXPANDED_HEIGHT = 360
LITE_IDLE_DESTROY_SECONDS = 600  # 10 minutes


def _get_cursor_monitor_work_area() -> tuple[int, int, int, int]:
    """Return (left, top, right, bottom) work area of the monitor under the mouse cursor."""
    if sys.platform != "win32":
        return (0, 0, 1920, 1040)
    try:
        from ctypes import wintypes

        class POINT(ctypes.Structure):
            _fields_ = [("x", ctypes.c_long), ("y", ctypes.c_long)]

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
        pt = POINT()
        user32.GetCursorPos(ctypes.byref(pt))
        MONITOR_DEFAULTTONEAREST = 2
        hmon = user32.MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST)
        mi = MONITORINFO()
        mi.cbSize = ctypes.sizeof(MONITORINFO)
        if user32.GetMonitorInfoW(hmon, ctypes.byref(mi)):
            r = mi.rcWork
            return (int(r.left), int(r.top), int(r.right), int(r.bottom))
    except Exception as exc:
        logger.debug("Monitor work area query failed: %s", exc)
    return (0, 0, 1920, 1040)


def force_foreground_window(hwnd: int) -> None:
    """Reliably focus a window on Windows using AttachThreadInput."""
    if sys.platform != "win32" or not hwnd:
        return
    try:
        user32 = ctypes.windll.user32
        kernel32 = ctypes.windll.kernel32
        fg_hwnd = user32.GetForegroundWindow()
        if fg_hwnd == hwnd:
            return
        fg_tid = user32.GetWindowThreadProcessId(fg_hwnd, None) if fg_hwnd else 0
        cur_tid = kernel32.GetCurrentThreadId()
        attached = False
        if fg_tid and fg_tid != cur_tid:
            attached = bool(user32.AttachThreadInput(cur_tid, fg_tid, True))
        try:
            user32.ShowWindow(hwnd, 9)  # SW_RESTORE
            user32.BringWindowToTop(hwnd)
            user32.SetForegroundWindow(hwnd)
        finally:
            if attached:
                user32.AttachThreadInput(cur_tid, fg_tid, False)
    except Exception as exc:
        logger.debug("force_foreground_window failed: %s", exc)


def _find_window_hwnd(title: str) -> int:
    if sys.platform != "win32":
        return 0
    try:
        return int(ctypes.windll.user32.FindWindowW(None, title) or 0)
    except Exception:
        return 0


class _MiniStaticHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: object) -> None:
        pass

    def end_headers(self) -> None:
        if hasattr(self, "path") and (
            self.path.startswith("/assets/")
            or self.path.endswith((".js", ".css", ".woff2", ".ico", ".png"))
        ):
            self.send_header("Cache-Control", "public, max-age=604800, immutable")
        super().end_headers()


def start_mini_static_server() -> tuple[socketserver.TCPServer, int]:
    """Serve dist/ on an ephemeral localhost port."""
    dist_dir = BASE_DIR.parent / "dist"
    if getattr(sys, "frozen", False):
        meipass = getattr(sys, "_MEIPASS", None)
        if meipass:
            cand = Path(meipass) / "dist"
            if cand.is_dir():
                dist_dir = cand
    if not dist_dir.is_dir():
        dist_dir = BASE_DIR.parent

    class ReusableTCPServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
        allow_reuse_address = True
        daemon_threads = True

    def handler(*args: Any, **kwargs: Any) -> _MiniStaticHandler:
        return _MiniStaticHandler(*args, directory=str(dist_dir), **kwargs)

    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()

    httpd = ReusableTCPServer(("127.0.0.1", port), handler)
    t = threading.Thread(target=httpd.serve_forever, name="ThistleMini-HTTP", daemon=True)
    t.start()
    return httpd, port


class CommandBarWindow:
    """Manages the pre-warmed pywebview Command Bar window."""

    WINDOW_TITLE = "ThistleMini Command Bar"

    def __init__(
        self,
        api: Any,
        base_url: str,
        get_settings: Callable[[], dict[str, Any]],
        save_settings: Callable[[dict[str, Any]], dict[str, Any]],
        on_shown: Optional[Callable[[], None]] = None,
        on_hidden: Optional[Callable[[], None]] = None,
    ) -> None:
        self._api = api
        self._base_url = base_url
        self._get_settings = get_settings
        self._save_settings = save_settings
        self._on_shown = on_shown
        self._on_hidden = on_hidden

        self._window: Any = None
        self._visible = False
        self._prewarming = False
        self._expanded = False
        self._last_hidden_at = time.monotonic()
        self._idle_timer: Optional[threading.Timer] = None
        self._lock = threading.Lock()
        self._ready = threading.Event()

    def create_hidden(self) -> None:
        """Pre-create and pre-warm the pywebview window off-screen so summon is <200ms."""
        import webview

        with self._lock:
            if self._window is not None:
                return
            self._prewarming = True
            self._ready.clear()
            url = f"{self._base_url}/mini.html"
            self._window = webview.create_window(
                self.WINDOW_TITLE,
                url=url,
                js_api=self._api,
                width=BAR_WIDTH,
                height=BAR_COLLAPSED_HEIGHT,
                x=-32000,
                y=-32000,
                frameless=True,
                on_top=True,
                resizable=False,
                hidden=False,
                easy_drag=False,
                background_color="#0A0A0C",
            )
            self._window.events.loaded += self._handle_loaded
            try:
                self._window.events.moved += self._handle_moved
            except Exception:
                pass
            try:
                self._window.events.minimized += lambda: self.hide()
            except Exception:
                pass

    def _handle_loaded(self) -> None:
        self._ready.set()
        if self._prewarming and not self._visible and self._window is not None:
            self._prewarming = False
            try:
                self._window.hide()
                x, y = self._compute_target_position()
                self._window.move(x, y)
            except Exception:
                pass
        elif self._visible:
            self.emit_event("bar_shown", {"open_settings": False})
        self._apply_hide_on_blur()

    def _handle_moved(self, x: int, y: int) -> None:
        if self._visible:
            try:
                self._save_settings({"window_pos": {"x": int(x), "y": int(y)}})
            except Exception:
                pass

    def _apply_hide_on_blur(self) -> None:
        # Blur hiding is handled cleanly via JS window blur -> api.hide() when enabled,
        # avoiding native polling loops.
        pass

    def _compute_target_position(self) -> tuple[int, int]:
        settings = self._get_settings()
        saved = settings.get("window_pos")
        left, top, right, bottom = _get_cursor_monitor_work_area()
        mon_w = max(800, right - left)
        mon_h = max(600, bottom - top)
        if isinstance(saved, dict) and "x" in saved and "y" in saved:
            sx, sy = int(saved["x"]), int(saved["y"])
            if left - 100 <= sx <= right - 100 and top - 40 <= sy <= bottom - 60:
                return (sx, sy)
        x = left + (mon_w - BAR_WIDTH) // 2
        y = top + int(mon_h * 0.16)
        return (x, y)

    def show(self, open_settings: bool = False) -> None:
        with self._lock:
            self._cancel_idle_timer()
            if self._window is None:
                self.create_hidden()
            win = self._window
            if win is None:
                return
            self._prewarming = False

        # Wait briefly outside lock so _handle_loaded can complete if just created
        self._ready.wait(timeout=2.5)

        with self._lock:
            win = self._window
            if win is None:
                return
            # Move to upper third of cursor monitor (or remembered pos)
            try:
                x, y = self._compute_target_position()
                win.move(x, y)
            except Exception:
                pass

            try:
                win.show()
            except Exception as exc:
                logger.warning("Failed to show command bar: %s", exc)
                return

            self._visible = True
            hwnd = _find_window_hwnd(self.WINDOW_TITLE)
            if hwnd:
                force_foreground_window(hwnd)

        if open_settings:
            self.set_expanded(True)
            self.emit_event("open_settings", {})
        self.emit_event("bar_shown", {"open_settings": open_settings})
        if self._on_shown:
            try:
                self._on_shown()
            except Exception:
                pass

    def hide(self) -> None:
        with self._lock:
            if not self._visible:
                return
            self._visible = False
            self._last_hidden_at = time.monotonic()
            if self._window is not None:
                try:
                    self._window.hide()
                except Exception:
                    pass
            self._schedule_lite_idle_destroy()
        self.emit_event("bar_hidden", {})
        if self._on_hidden:
            try:
                self._on_hidden()
            except Exception:
                pass

    def toggle(self) -> None:
        if self._visible:
            self.hide()
        else:
            self.show()

    def is_visible(self) -> bool:
        return self._visible

    def set_expanded(self, expanded: bool) -> None:
        with self._lock:
            self._expanded = bool(expanded)
            if self._window is not None:
                h = BAR_EXPANDED_HEIGHT if self._expanded else BAR_COLLAPSED_HEIGHT
                try:
                    self._window.resize(BAR_WIDTH, h)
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

    def _cancel_idle_timer(self) -> None:
        if self._idle_timer is not None:
            self._idle_timer.cancel()
            self._idle_timer = None

    def _schedule_lite_idle_destroy(self) -> None:
        self._cancel_idle_timer()
        if not self._get_settings().get("lite_mode"):
            return

        def _destroy_if_still_hidden() -> None:
            with self._lock:
                if self._visible or not self._get_settings().get("lite_mode"):
                    return
                if self._window is not None:
                    try:
                        self._window.destroy()
                    except Exception:
                        pass
                    self._window = None
                    self._ready.clear()
                    logger.info("Destroyed idle command bar window (Lite mode).")

        self._idle_timer = threading.Timer(LITE_IDLE_DESTROY_SECONDS, _destroy_if_still_hidden)
        self._idle_timer.daemon = True
        self._idle_timer.start()

    def destroy(self) -> None:
        with self._lock:
            self._cancel_idle_timer()
            if self._window is not None:
                try:
                    self._window.destroy()
                except Exception:
                    pass
                self._window = None
                self._visible = False
                self._ready.clear()
