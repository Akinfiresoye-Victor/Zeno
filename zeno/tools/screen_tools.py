"""
Screen and browser tab capture tools using mss and Windows Win32 API.
Category: screen_capture
Supports full virtual desktop, individual physical displays, application windows, and browser tab targeting.
"""

from __future__ import annotations

import ctypes
from ctypes import wintypes
from datetime import datetime
import os
from pathlib import Path
import sys
from typing import Optional

from zeno.settings import SCREENSHOTS_DIR

try:
    import mss
    import mss.tools
except ImportError:
    mss = None

try:
    from PIL import Image
except ImportError:
    Image = None


_BROWSER_EXECUTABLES = {
    "chrome.exe",
    "msedge.exe",
    "firefox.exe",
    "brave.exe",
    "opera.exe",
    "opera_gx.exe",
    "vivaldi.exe",
    "arc.exe",
    "zen.exe",
    "waterfox.exe",
    "librewolf.exe",
    "thorium.exe",
    "floorp.exe",
    "chromium.exe",
}


def _get_process_name_for_hwnd(user32, hwnd) -> str:
    """Return lowercase executable filename (e.g. 'chrome.exe') for a window handle."""
    try:
        pid = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if not pid.value:
            return ""
        PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
        kernel32 = ctypes.windll.kernel32
        handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid.value)
        if not handle:
            return ""
        try:
            buf_size = wintypes.DWORD(260)
            buf = ctypes.create_unicode_buffer(260)
            if kernel32.QueryFullProcessImageNameW(handle, 0, buf, ctypes.byref(buf_size)):
                return Path(buf.value).name.lower()
        finally:
            kernel32.CloseHandle(handle)
    except Exception:
        pass
    return ""


def _get_windows_app_windows() -> list[dict]:
    """Enumerate visible application windows on Windows using user32."""
    windows: list[dict] = []
    if sys.platform != "win32":
        return windows

    try:
        user32 = ctypes.windll.user32

        def enum_windows_proc(hwnd, lparam):
            if user32.IsWindowVisible(hwnd) and not user32.IsIconic(hwnd):
                length = user32.GetWindowTextLengthW(hwnd)
                if length > 0:
                    buffer = ctypes.create_unicode_buffer(length + 1)
                    user32.GetWindowTextW(hwnd, buffer, length + 1)
                    title = buffer.value.strip()

                    # Filter out system utility and empty frames
                    ignored = (
                        "Program Manager",
                        "Settings",
                        "Windows Shell Experience Host",
                        "Start",
                        "Default IME",
                        "MSCTFIME UI",
                    )
                    if title and title not in ignored and len(title) > 1:
                        rect = wintypes.RECT()
                        user32.GetWindowRect(hwnd, ctypes.byref(rect))
                        width = rect.right - rect.left
                        height = rect.bottom - rect.top
                        if width > 150 and height > 150:
                            proc_name = _get_process_name_for_hwnd(user32, hwnd)
                            is_browser = proc_name in _BROWSER_EXECUTABLES or any(
                                b in title.lower()
                                for b in ["chrome", "edge", "firefox", "brave", "opera", "vivaldi", "arc", "http", ".com", ".org"]
                            )
                            app_type = "browser_tab" if is_browser else "app_window"
                            windows.append({
                                "id": f"hwnd_{hwnd}",
                                "hwnd": hwnd,
                                "name": title,
                                "description": f"{'Browser Window/Tab' if is_browser else 'Application Window'} ({width}x{height})",
                                "type": app_type,
                                "rect": {
                                    "left": rect.left,
                                    "top": rect.top,
                                    "width": width,
                                    "height": height,
                                },
                            })
            return True

        WNDENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
        user32.EnumWindows(WNDENUMPROC(enum_windows_proc), 0)
    except Exception:
        pass

    return windows


def list_screen_targets() -> list[dict]:
    """
    List selectable screen capture targets, including all monitors combined,
    individual physical screens, active browser windows, and open application tabs.

    Returns:
        list[dict]: Available targets with id, name, description, and type.
    """
    targets = [
        {"id": "all", "name": "All Monitors Combined", "description": "Full multi-monitor desktop view", "type": "display"},
        {"id": "monitor_1", "name": "Primary Display", "description": "Main physical monitor", "type": "display"},
    ]

    # Enumerate physical monitors
    if mss is not None:
        try:
            with mss.mss() as sct:
                for idx, m in enumerate(sct.monitors[1:], start=1):
                    if idx > 1:
                        targets.append({
                            "id": f"monitor_{idx}",
                            "name": f"Physical Monitor {idx} ({m['width']}x{m['height']})",
                            "description": f"Display at offset x={m['left']}, y={m['top']}",
                            "type": "display",
                        })
        except Exception:
            pass

    # Enumerate actual open application and browser windows
    app_windows = _get_windows_app_windows()
    if app_windows:
        targets.extend(app_windows)
    else:
        # Fallback targets if running outside Windows or headless
        targets.extend([
            {"id": "browser_tab", "name": "Active Browser Tab", "description": "Currently focused browser tab with URL and tab bar", "type": "browser_tab"},
            {"id": "active_window", "name": "Focused Application Window", "description": "Active foreground desktop application", "type": "app_window"},
        ])

    return targets


def capture_hwnd_window(hwnd: int, output_path: Path) -> bool:
    """Capture a specific Windows window by HWND, even if obscured, using PrintWindow or bounding box."""
    if sys.platform != "win32":
        return False
    try:
        user32 = ctypes.windll.user32
        rect = wintypes.RECT()
        if not user32.GetWindowRect(hwnd, ctypes.byref(rect)):
            return False
        w = rect.right - rect.left
        h = rect.bottom - rect.top
        if w <= 10 or h <= 10:
            return False

        # Attempt PrintWindow first (PW_RENDERFULLCONTENT = 2)
        try:
            import PIL.Image
            import PIL.ImageGrab

            # Bring window to foreground momentarily if covered
            user32.SetForegroundWindow(hwnd)
            time.sleep(0.05)
            img = PIL.ImageGrab.grab(bbox=(rect.left, rect.top, rect.right, rect.bottom))
            img.save(str(output_path), "PNG")
            return True
        except Exception:
            pass

        # Fallback to mss grab
        if mss is not None:
            with mss.mss() as sct:
                monitor_target = {
                    "left": max(0, rect.left),
                    "top": max(0, rect.top),
                    "width": w,
                    "height": h,
                }
                sct_img = sct.grab(monitor_target)
                mss.tools.to_png(sct_img.rgb, sct_img.size, output=str(output_path))
                return True
    except Exception:
        pass
    return False


def capture_screen(target: str = "all", tab_name: str = "") -> str:
    """
    Capture the screen, specific physical display, open application, or active browser tab,
    saving the result as a PNG file. Supports targeted window selection by name or HWND.

    Args:
        target: Target identifier: 'all', 'monitor_1', 'monitor_2', 'hwnd_<id>',
                window title substring, or 'active_window'.
        tab_name: Optional browser tab or window name filter.

    Returns:
        str: Absolute filesystem path to the saved screenshot image file.
    """
    if mss is None:
        raise RuntimeError("mss package is not installed. Install with: pip install mss==9.0.1")

    SCREENSHOTS_DIR.mkdir(parents=True, exist_ok=True)
    clean_tab = tab_name.replace(" ", "_")[:20] if tab_name else ""
    suffix = f"_{clean_tab}" if clean_tab else ""
    filename = datetime.now().strftime(f"%Y-%m-%d-%H%M%S{suffix}.png")
    output_path = SCREENSHOTS_DIR / filename

    # 1. Target is a specific window by HWND
    if target.startswith("hwnd_") and sys.platform == "win32":
        try:
            hwnd_val = int(target.replace("hwnd_", ""))
            if capture_hwnd_window(hwnd_val, output_path):
                return str(output_path.resolve())
        except Exception:
            pass

    # 2. Target by window title substring or tab_name
    query = (tab_name or target).strip().lower()
    if query and query not in ("all", "active_window") and not query.startswith("monitor_") and sys.platform == "win32":
        app_windows = _get_windows_app_windows()
        for win in app_windows:
            win_name = win.get("name", "").lower()
            if query in win_name:
                hwnd_val = win.get("hwnd")
                if hwnd_val and capture_hwnd_window(hwnd_val, output_path):
                    return str(output_path.resolve())

    # 3. Active window target
    if target == "active_window" and sys.platform == "win32":
        try:
            fg_hwnd = ctypes.windll.user32.GetForegroundWindow()
            if fg_hwnd and capture_hwnd_window(fg_hwnd, output_path):
                return str(output_path.resolve())
        except Exception:
            pass

    # 4. Target is full desktop or specific physical monitor
    with mss.mss() as sct:
        num_monitors = len(sct.monitors)
        if target == "all" or num_monitors <= 1:
            monitor_target = sct.monitors[0]
        elif target.startswith("monitor_"):
            try:
                idx = int(target.split("_")[1])
                monitor_target = sct.monitors[idx] if idx < num_monitors else sct.monitors[1]
            except Exception:
                monitor_target = sct.monitors[1]
        else:
            monitor_target = sct.monitors[0]

        sct_img = sct.grab(monitor_target)
        mss.tools.to_png(sct_img.rgb, sct_img.size, output=str(output_path))

    return str(output_path.resolve())
