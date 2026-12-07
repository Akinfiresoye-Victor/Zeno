"""
Main entry point for Zeno Desktop AI Assistant.
Initializes pywebview, launches a local web server for the UI,
and connects native Python tools through js_api.
"""

from __future__ import annotations

import http.server
import json
import os
from pathlib import Path
import socket
import socketserver
import sys
import threading
from urllib.parse import urlsplit

os.environ.setdefault("PYTHONUTF8", "1")
os.environ.setdefault("PYTHONIOENCODING", "utf-8")

# Ensure zeno and root package are on sys.path
CURRENT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = CURRENT_DIR.parent

if str(CURRENT_DIR) not in sys.path:
    sys.path.insert(0, str(CURRENT_DIR))
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

import logging

from dotenv import load_dotenv

from zeno.desktop_api import ZenoDesktopApi
from zeno.settings import ENV_FILE_PATH, MIN_WINDOW_HEIGHT, MIN_WINDOW_WIDTH, USER_DATA_DIR, load_env_cached

load_env_cached()

import warnings

# Suppress verbose Google GenAI AFC recommendations and warnings
warnings.filterwarnings("ignore", message=".*automatic function calling.*")
warnings.filterwarnings("ignore", message=".*AFC.*")
logging.getLogger("google.genai").setLevel(logging.ERROR)
logging.getLogger("google.genai.models").setLevel(logging.ERROR)

_app_logger = logging.getLogger("zeno")
USER_DATA_DIR.mkdir(parents=True, exist_ok=True)
_app_file_handler = logging.FileHandler(USER_DATA_DIR / "zeno.log", encoding="utf-8")
_app_file_handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s"))
_app_logger.addHandler(_app_file_handler)
_app_logger.setLevel(logging.INFO)
_app_logger.propagate = False


def _log_thread_exception(args: threading.ExceptHookArgs) -> None:
    _app_logger.error(
        "Unhandled exception in worker thread %s",
        args.thread.name if args.thread else "<unknown>",
        exc_info=(args.exc_type, args.exc_value, args.exc_traceback),
    )


threading.excepthook = _log_thread_exception


class QuietStaticFileHandler(http.server.SimpleHTTPRequestHandler):
    """Static file handler serving the built web UI assets with suppressed access logs."""

    def __init__(self, *args, directory: str | None = None, api=None, **kwargs):
        self.api = api
        super().__init__(*args, directory=directory, **kwargs)

    def log_message(self, format: str, *args) -> None:
        """Suppress standard HTTP request logging for quiet operation."""
        pass

    def _send_json(self, status: int, payload: dict | list) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _handle_api(self, method: str) -> bool:
        route = (method, urlsplit(self.path).path)
        handlers = {
            ("GET", "/api/permissions"): lambda: self.api.get_permissions(),
            ("GET", "/api/threads"): lambda: self.api.get_assistant_threads(),
            ("GET", "/api/memory"): lambda: self.api.get_user_memory(),
            ("GET", "/api/settings"): lambda: self.api.get_settings(),
            ("GET", "/api/tools"): lambda: self.api.get_tools_catalog(),
            ("POST", "/api/permissions"): lambda payload: self.api.save_all_permissions(payload),
            ("POST", "/api/threads"): lambda payload: self.api.save_assistant_threads(payload),
            ("POST", "/api/memory"): lambda payload: self.api.save_user_memory(payload),
            ("POST", "/api/settings"): lambda payload: self.api.save_settings(payload),
        }
        handler = handlers.get(route)
        if handler is None:
            return False
        if self.api is None:
            self._send_json(503, {"error": "Desktop persistence API is unavailable."})
            return True

        try:
            if method == "GET":
                result = handler()
            else:
                content_length = int(self.headers.get("Content-Length", "0"))
                if content_length < 0 or content_length > 50 * 1024 * 1024:
                    self._send_json(413, {"error": "Request body is too large."})
                    return True
                payload = json.loads(self.rfile.read(content_length) or b"{}")
                if not isinstance(payload, dict):
                    self._send_json(400, {"error": "Request body must be a JSON object."})
                    return True
                result = handler(payload)

            if isinstance(result, dict) and result.get("ok") is False:
                self._send_json(500, result)
            else:
                self._send_json(200, result)
        except (json.JSONDecodeError, UnicodeDecodeError, ValueError) as exc:
            self._send_json(400, {"error": f"Invalid request: {exc}"})
        except Exception as exc:
            logging.exception("Desktop persistence endpoint failed: %s %s", method, self.path)
            self._send_json(500, {"error": str(exc)})
        return True

    def end_headers(self) -> None:
        request_path = urlsplit(self.path).path if hasattr(self, "path") else ""
        if request_path == "/" or request_path.endswith(".html"):
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
            self.send_header("Pragma", "no-cache")
            self.send_header("Expires", "0")
        elif request_path.startswith("/assets/") or request_path.endswith((".js", ".css", ".woff2", ".ico", ".png")):
            # Vite emits content-hashed bundle names, so these can be cached safely.
            self.send_header("Cache-Control", "public, max-age=604800, immutable")
        super().end_headers()

    def do_GET(self) -> None:
        if not self._handle_api("GET"):
            super().do_GET()

    def do_POST(self) -> None:
        if not self._handle_api("POST"):
            self.send_error(404, "Not found")


def find_available_port(preferred: int = 47821) -> int:
    """Return a consistent local TCP port so WebView2 localStorage persists across restarts."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.bind(("127.0.0.1", preferred))
            return preferred
    except OSError:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.bind(("127.0.0.1", 0))
            return s.getsockname()[1]


def start_local_server(assets_dir: Path, port: int, api=None) -> socketserver.TCPServer:
    """Start local threaded HTTP server serving frontend assets."""
    socketserver.ThreadingTCPServer.allow_reuse_address = True
    handler_factory = lambda *args, **kwargs: QuietStaticFileHandler(
        *args, directory=str(assets_dir), api=api, **kwargs
    )
    httpd = socketserver.ThreadingTCPServer(("127.0.0.1", port), handler_factory)
    server_thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    server_thread.start()
    return httpd


# Set explicit AppUserModelID on Windows so the taskbar displays the custom app icon
if sys.platform == "win32":
    try:
        import ctypes
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("zeno.ai.desktop.assistant.1.0")
    except Exception:
        pass


def locate_web_assets() -> Path:
    """Locate the built frontend web assets directory."""
    candidates = []
    if getattr(sys, "frozen", False):
        meipass = Path(sys._MEIPASS)
        exe_dir = Path(sys.executable).parent
        candidates.extend([
            meipass / "dist",
            meipass,
            exe_dir / "dist",
            exe_dir,
        ])
    candidates.extend([
        PROJECT_ROOT / "dist",
        CURRENT_DIR / "dist",
        PROJECT_ROOT,
    ])
    for c in candidates:
        if (c / "index.html").exists():
            return c
    return PROJECT_ROOT / "dist"


def locate_app_icon() -> Path | None:
    """Locate the .ico icon file across source and packaged locations."""
    candidates = []
    if getattr(sys, "frozen", False):
        meipass = Path(sys._MEIPASS)
        exe_dir = Path(sys.executable).parent
        candidates.extend([
            meipass / "zeno_icon.ico",
            meipass / "dist" / "zeno_icon.ico",
            exe_dir / "zeno_icon.ico",
            exe_dir / "dist" / "zeno_icon.ico",
        ])
    candidates.extend([
        PROJECT_ROOT / "zeno_icon.ico",
        CURRENT_DIR / "zeno_icon.ico",
        PROJECT_ROOT / "dist" / "zeno_icon.ico",
    ])
    for c in candidates:
        if c.is_file():
            return c
    return None


def apply_windows_titlebar_theme(theme: str = "dark", title: str = "ZenoThistle") -> None:
    """Style the native Windows 10/11 titlebar to match the app's dark (#000000) or light (#FFFFFF) UI."""
    if sys.platform != "win32":
        return
    try:
        import ctypes
        from ctypes import wintypes

        hwnd = ctypes.windll.user32.FindWindowW(None, title)
        if not hwnd:
            hwnd = ctypes.windll.user32.GetForegroundWindow()
        if not hwnd:
            return

        dwm = ctypes.windll.dwmapi
        is_dark = 0 if theme == "light" else 1
        dark_val = ctypes.c_int(is_dark)
        # DWMWA_USE_IMMERSIVE_DARK_MODE (20 on Win10 20H1+/Win11, 19 on older Win10)
        for attr in (20, 19):
            dwm.DwmSetWindowAttribute(hwnd, attr, ctypes.byref(dark_val), ctypes.sizeof(dark_val))

        # Windows 11 DWMWA_CAPTION_COLOR (35), DWMWA_TEXT_COLOR (36), DWMWA_BORDER_COLOR (34)
        # COLORREF is 0x00BBGGRR
        palette = {
            "light": (0x00FFFFFF, 0x00000000, 0x00E5E5E5),
            "grey": (0x00312D2B, 0x00F5F3F2, 0x004A4542),
            "abyss": (0x00301806, 0x00FFEFE2, 0x00583212),
            "dark": (0x00000000, 0x00FFFFFF, 0x001A1A1A),
        }
        cap, txt, brd = palette.get(theme, palette["dark"])
        caption_color = wintypes.DWORD(cap)
        text_color = wintypes.DWORD(txt)
        border_color = wintypes.DWORD(brd)
        dwm.DwmSetWindowAttribute(hwnd, 35, ctypes.byref(caption_color), ctypes.sizeof(caption_color))
        dwm.DwmSetWindowAttribute(hwnd, 36, ctypes.byref(text_color), ctypes.sizeof(text_color))
        dwm.DwmSetWindowAttribute(hwnd, 34, ctypes.byref(border_color), ctypes.sizeof(border_color))
    except Exception:
        pass


def main() -> None:
    """Launch the Zeno native desktop window via pywebview."""
    try:
        import webview
    except ImportError:
        print("Error: Required desktop webview package is not installed.")
        print("Please install requirements using:")
        print("    pip install -r requirements.txt")
        sys.exit(1)

    assets_dir = locate_web_assets()
    if not (assets_dir / "index.html").exists():
        print(f"Warning: Built web assets not found at {assets_dir}. Running with root directory.")
        assets_dir = PROJECT_ROOT

    port = find_available_port()
    # Initialize Python tools API bridge
    desktop_api = ZenoDesktopApi()
    start_local_server(assets_dir, port, desktop_api)
    build_version = (assets_dir / "index.html").stat().st_mtime_ns
    app_url = f"http://127.0.0.1:{port}/index.html?v={build_version}"

    # Create native desktop window with text selection and copying enabled
    window = webview.create_window(
        title="ZenoThistle",
        url=app_url,
        js_api=desktop_api,
        width=1280,
        height=840,
        min_size=(MIN_WINDOW_WIDTH, MIN_WINDOW_HEIGHT),
        background_color="#0A0A0C",
        text_select=True,
    )
    desktop_api._window = window

    def _on_shown() -> None:
        apply_windows_titlebar_theme("dark")

    try:
        window.events.shown += _on_shown
    except Exception:
        pass
    try:
        window.events.closing += desktop_api.flush_pending_persistence
    except Exception:
        _app_logger.exception("Could not register the pending persistence shutdown hook.")

    # Start native desktop event loop with custom Zeno app icon and persistent storage
    icon_path = locate_app_icon()
    storage_dir = Path.home() / ".zenothistle" / "webview"
    storage_dir.mkdir(parents=True, exist_ok=True)
    webview.start(
        debug=False,
        icon=str(icon_path) if icon_path else None,
        private_mode=False,
        storage_path=str(storage_dir),
    )


if __name__ == "__main__":
    main()
