"""
ThistleMini Daemon Lifecycle Coordinator (Phase 1 & 7).
- Single-instance named mutex (Windows) + lockfile with PID, random localhost port, and token.
- Second launch sends 'SHOW' over localhost IPC to the running instance and exits.
- Coordinates Tray, Hotkeys, CommandBarWindow, DesktopBuddyWindow, Errands, and Routines.
- Crash-safe: unhandled exceptions are logged and surfaced via tray notification.
"""

from __future__ import annotations

import ctypes
import json
import logging
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import threading
import time
from typing import Any, Optional

from zeno.mini.api import MiniApi
from zeno.mini.companion import DesktopBuddyWindow
from zeno.mini.context import capture_context_snapshot
from zeno.mini.errands import ErrandManager
from zeno.mini.hotkeys import HotkeyManager
from zeno.mini.mascot_tray import TrayStatus, TrayStyle
from zeno.mini.routines import RoutineManager
from zeno.mini.safety_bridge import ApprovalBroker
from zeno.mini.settings_mini import (
    MINI_DATA_DIR,
    MINI_LOCK_PATH,
    MINI_LOGS_DIR,
    load_mini_settings,
    save_mini_settings,
    setup_mini_logging,
)
from zeno.mini.store import get_usage_stats, init_mini_db
from zeno.mini.tray import MiniTray
from zeno.mini.window import CommandBarWindow, start_mini_static_server
from zeno.settings import BASE_DIR, load_env_cached

logger = logging.getLogger("zeno.mini.app")

MUTEX_NAME = "Local\\ThistleMini_SingleInstance_Mutex_v1"


class SingleInstanceLock:
    """Named Windows mutex + lockfile (PID, port, token) for single-instance enforcement."""

    def __init__(self, lock_path: Path = MINI_LOCK_PATH) -> None:
        self._lock_path = lock_path
        self._mutex_handle: int = 0
        self._ipc_sock: Optional[socket.socket] = None
        self._ipc_thread: Optional[threading.Thread] = None
        self._token = secrets.token_hex(16)
        self._port = 0
        self._stop = threading.Event()
        self._on_summon: Optional[Any] = None
        self._on_shutdown: Optional[Any] = None

    def acquire(
        self,
        on_summon: Optional[Any] = None,
        on_shutdown: Optional[Any] = None,
    ) -> bool:
        """
        Try to acquire the single-instance lock.
        Returns True if we are the primary instance, False if another is already running.
        """
        self._on_summon = on_summon
        self._on_shutdown = on_shutdown
        if sys.platform == "win32":
            kernel32 = ctypes.windll.kernel32
            handle = kernel32.CreateMutexW(None, True, MUTEX_NAME)
            err = kernel32.GetLastError()
            ERROR_ALREADY_EXISTS = 183
            if handle and err == ERROR_ALREADY_EXISTS:
                kernel32.CloseHandle(handle)
                return False
            self._mutex_handle = int(handle or 0)
        else:
            # Non-Windows fallback: probe existing lockfile port
            if self._lock_path.exists():
                if self.notify_running_instance():
                    return False

        self._start_ipc_server()
        self._write_lockfile()
        return True

    def _start_ipc_server(self) -> None:
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.bind(("127.0.0.1", 0))
        sock.listen(4)
        sock.settimeout(1.0)
        self._port = sock.getsockname()[1]
        self._ipc_sock = sock

        def _serve() -> None:
            while not self._stop.is_set():
                try:
                    conn, _ = sock.accept()
                except socket.timeout:
                    continue
                except OSError:
                    break
                try:
                    data = conn.recv(512).decode("utf-8", errors="ignore").strip()
                    if data == f"{self._token}:SHOW":
                        conn.sendall(b"OK\n")
                        if self._on_summon:
                            threading.Thread(target=self._on_summon, daemon=True).start()
                    elif data == f"{self._token}:QUIT" and self._on_shutdown:
                        conn.sendall(b"OK\n")
                        threading.Thread(target=self._on_shutdown, daemon=True).start()
                    else:
                        conn.sendall(b"DENY\n")
                except Exception:
                    pass
                finally:
                    try:
                        conn.close()
                    except Exception:
                        pass

        self._ipc_thread = threading.Thread(target=_serve, name="ThistleMini-IPC", daemon=True)
        self._ipc_thread.start()

    def _write_lockfile(self) -> None:
        payload = {
            "pid": os.getpid(),
            "port": self._port,
            "token": self._token,
        }
        self._lock_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock_path.write_text(json.dumps(payload), encoding="utf-8")

    def notify_running_instance(self) -> bool:
        """Ask the running instance to show the Command Bar. Returns True if acknowledged."""
        if not self._lock_path.exists():
            return False
        try:
            data = json.loads(self._lock_path.read_text(encoding="utf-8"))
            port = int(data.get("port", 0))
            token = str(data.get("token", ""))
            if not port or not token:
                return False
            return self._send_command(port, token, "SHOW")
        except Exception:
            return False

    def stop_running_instance(self) -> bool:
        """Ask the current instance to shut down gracefully."""
        if not self._lock_path.exists():
            return False
        try:
            data = json.loads(self._lock_path.read_text(encoding="utf-8"))
            port = int(data.get("port", 0))
            token = str(data.get("token", ""))
            return bool(port and token and self._send_command(port, token, "QUIT"))
        except Exception:
            return False

    @staticmethod
    def _send_command(port: int, token: str, command: str) -> bool:
        with socket.create_connection(("127.0.0.1", port), timeout=1.5) as s:
            s.sendall(f"{token}:{command}\n".encode("utf-8"))
            s.settimeout(1.5)
            return s.recv(64).decode("utf-8", errors="ignore").strip() == "OK"

    def release(self) -> None:
        self._stop.set()
        if self._ipc_sock is not None:
            try:
                self._ipc_sock.close()
            except Exception:
                pass
            self._ipc_sock = None
        if self._lock_path.exists():
            try:
                self._lock_path.unlink()
            except Exception:
                pass
        if sys.platform == "win32" and self._mutex_handle:
            try:
                ctypes.windll.kernel32.CloseHandle(self._mutex_handle)
            except Exception:
                pass
            self._mutex_handle = 0


class ThistleMiniApp:
    """Main ThistleMini application coordinator."""

    def __init__(self, start_minimized: bool = False) -> None:
        self._start_minimized = start_minimized
        self.lock = SingleInstanceLock()
        self.broker = ApprovalBroker()
        self._httpd: Any = None
        self._http_port = 0

        self.errands = ErrandManager(
            approval_broker=self.broker,
            on_event=self._on_errand_event,
            on_notify=self._notify,
        )
        self.routines = RoutineManager(
            on_submit_errand=self._submit_from_routine,
            on_notify=self._notify,
        )
        self.hotkeys = HotkeyManager()
        self.api = MiniApi(self)
        self.window: CommandBarWindow
        self.buddy: DesktopBuddyWindow
        self._recent_chat: Optional[tuple[str, str, float]] = None
        self._recent_chat_lock = threading.Lock()
        self._shutdown_lock = threading.Lock()
        self._shutdown_event = threading.Event()
        self._ready_event = threading.Event()
        self._shutdown_started = False
        self.tray = MiniTray(
            on_open_bar=self.summon_bar,
            on_toggle_pause=self.toggle_pause,
            on_set_autonomy=self.set_autonomy,
            on_open_main_app=self._open_main_app_from_tray,
            on_open_logs=self.open_logs_folder,
            on_open_settings=lambda: self.summon_bar(open_settings=True),
            on_quit=self.quit,
            get_state=self._get_tray_state,
        )

    def _get_tray_state(self) -> dict[str, object]:
        settings = load_mini_settings()
        stats = get_usage_stats()
        return {
            "paused": bool(settings.get("paused", False)),
            "autonomy": str(settings.get("autonomy", "assist")),
            "active_count": self.errands.active_count(),
            "tokens_saved_est": stats.get("total_tokens_saved_est", 0),
        }

    def _notify(self, title: str, message: str) -> None:
        self.tray.notify(title, message)

    def _submit_from_routine(self, prompt: str, source: str, ctx: dict[str, Any]) -> dict[str, Any]:
        rec = self.errands.submit(prompt, source=source, context=ctx)
        self.sync_tray_status()
        return rec

    def _on_errand_event(self, event_type: str, payload: dict[str, Any]) -> None:
        if (
            event_type == "errand_updated"
            and payload.get("status") == "done"
            and payload.get("source") in {"typed", "voice", "selection"}
        ):
            request = str(payload.get("text", "")).strip()
            result = str(payload.get("result", "")).strip()
            if request and result:
                with self._recent_chat_lock:
                    self._recent_chat = (request[:1200], result[:3000], time.monotonic())
        self.emit_all(event_type, payload)
        self.sync_tray_status(latest_event=event_type, latest_payload=payload)

    def recent_conversation_context(self) -> Optional[str]:
        """Return the last completed user exchange while its short-lived context is valid."""
        with self._recent_chat_lock:
            recent = self._recent_chat
            if not recent:
                return None
            request, result, completed_at = recent
            if time.monotonic() - completed_at > 120:
                self._recent_chat = None
                return None
        return f"Previous request: {request}\nPrevious result: {result}"

    def _request_shutdown(self) -> None:
        self._shutdown_event.set()
        if self._ready_event.is_set():
            self.quit()

    def emit_all(self, event_type: str, payload: dict[str, Any]) -> None:
        if hasattr(self, "window"):
            self.window.emit_event(event_type, payload)
        if hasattr(self, "buddy"):
            self.buddy.emit_event(event_type, payload)

    def sync_tray_status(
        self,
        latest_event: str = "",
        latest_payload: Optional[dict[str, Any]] = None,
    ) -> None:
        settings = load_mini_settings()
        style: TrayStyle = "thistle" if settings.get("mascot", {}).get("tray_style") == "thistle" else "logo"
        active = self.errands.active_count()
        pending = self.broker.list_pending()

        status: TrayStatus = "idle"
        if settings.get("paused"):
            status = "paused"
        elif pending:
            status = "approval"
        elif active > 0:
            status = "working"
        elif latest_event == "errand_updated" and latest_payload:
            st = latest_payload.get("status")
            if st == "done":
                status = "done"
            elif st == "failed":
                status = "error"

        self.tray.set_status(status, active_count=active, style=style)

    def summon_bar(self, open_settings: bool = False) -> None:
        ctx = capture_context_snapshot(include_selection=False, allow_screenshot=False)
        self.api.set_last_context(ctx)
        self.window.show(open_settings=open_settings)
        self.emit_all("context_updated", ctx)

    def summon_with_selection(self) -> None:
        ctx = capture_context_snapshot(include_selection=True, allow_screenshot=False)
        self.api.set_last_context(ctx)
        sel = (ctx.get("selection") or "").strip()
        if sel:
            self.errands.submit(f"Help with selected text:\n{sel[:3000]}", source="selection", context=ctx)
            self.sync_tray_status()
            self._notify("Selection Errand", f"Running errand on {len(sel)} chars...")
        else:
            self.window.show()
            self.emit_all("context_updated", ctx)

    def panic_stop(self) -> None:
        cancelled = self.errands.cancel_all()
        save_mini_settings({"paused": True, "autonomy": "ask"})
        self.sync_tray_status()
        self.buddy.sync_with_settings()
        self.emit_all("panic_stop", {"cancelled": cancelled})
        self._notify("Panic Stop", f"Cancelled {cancelled} errand(s). Paused & switched to Ask mode.")

    def toggle_pause(self) -> None:
        settings = load_mini_settings()
        paused = not bool(settings.get("paused", False))
        save_mini_settings({"paused": paused})
        self.sync_tray_status()
        self.buddy.sync_with_settings()
        self.emit_all("pause_toggled", {"paused": paused})

    def set_autonomy(self, level: str) -> None:
        if level in ("ask", "assist", "auto"):
            save_mini_settings({"autonomy": level})
            self.sync_tray_status()
            self.emit_all("settings_updated", load_mini_settings())

    def launch_main_app(self) -> bool:
        try:
            if getattr(sys, "frozen", False):
                exe_parent = Path(sys.executable).parent
                for cand in (
                    exe_parent.parent / "ZenoThistle.exe",
                    exe_parent / "ZenoThistle.exe",
                ):
                    if cand.is_file():
                        subprocess.Popen([str(cand)], cwd=str(cand.parent))
                        return True
            root = BASE_DIR.parent
            exe_cand = root / "dist" / "ZenoThistle" / "ZenoThistle.exe"
            if exe_cand.is_file():
                subprocess.Popen([str(exe_cand)], cwd=str(exe_cand.parent))
                return True
            main_py = BASE_DIR / "main.py"
            if main_py.is_file():
                subprocess.Popen([sys.executable, str(main_py)], cwd=str(root))
                return True
        except Exception as exc:
            logger.warning("Failed to open ZenoThistle: %s", exc)
        return False

    def _open_main_app_from_tray(self) -> None:
        self.launch_main_app()

    def open_logs_folder(self) -> None:
        try:
            if sys.platform == "win32":
                os.startfile(str(MINI_LOGS_DIR))  # type: ignore[attr-defined]
            elif sys.platform == "darwin":
                subprocess.Popen(["open", str(MINI_LOGS_DIR)])
            else:
                subprocess.Popen(["xdg-open", str(MINI_LOGS_DIR)])
        except Exception as exc:
            logger.warning("Failed to open logs folder: %s", exc)

    def run(self) -> int:
        setup_mini_logging()
        load_env_cached()

        if not self.lock.acquire(on_summon=self.summon_bar, on_shutdown=self._request_shutdown):
            self.lock.notify_running_instance()
            logger.info("Another ThistleMini instance is running; summoned it and exiting.")
            return 0

        # Global crash-safe exception hook
        def _excepthook(exc_type: Any, exc_val: Any, exc_tb: Any) -> None:
            logger.exception("Unhandled exception in ThistleMini", exc_info=(exc_type, exc_val, exc_tb))
            self._notify("ThistleMini Error", str(exc_val)[:120])

        sys.excepthook = _excepthook

        init_mini_db()
        interrupted = self.errands.recover_on_startup()
        if interrupted:
            logger.info("Recovered %d interrupted errand(s) from previous session.", interrupted)

        settings = load_mini_settings()
        self._httpd, self._http_port = start_mini_static_server()
        base_url = os.environ.get("MINI_DEV_URL", f"http://127.0.0.1:{self._http_port}")

        self.window = CommandBarWindow(
            api=self.api,
            base_url=base_url,
            get_settings=load_mini_settings,
            save_settings=save_mini_settings,
        )
        self.buddy = DesktopBuddyWindow(
            api=self.api,
            base_url=base_url,
            get_settings=load_mini_settings,
            save_settings=save_mini_settings,
        )

        # Start tray & hotkeys & routines
        initial_style: TrayStyle = "thistle" if settings.get("mascot", {}).get("tray_style") == "thistle" else "logo"
        self.tray.start(initial_style=initial_style)
        self.sync_tray_status()

        hk = settings.get("hotkeys", {})
        conflicts = self.hotkeys.start({
            "summon": (str(hk.get("summon", "Ctrl+Alt+Space")), self.summon_bar),
            "selection": (str(hk.get("selection", "Ctrl+Alt+Enter")), self.summon_with_selection),
            "panic": (str(hk.get("panic", "Ctrl+Alt+Shift+X")), self.panic_stop),
        })
        if conflicts:
            self._notify("Hotkey Conflict", "One or more hotkeys are in use; check Settings.")

        self.routines.start()

        if self._shutdown_event.is_set():
            self.quit()
            return 0

        import webview

        # Pre-create hidden Command Bar window before webview.start()
        self.window.create_hidden()
        if settings.get("mascot", {}).get("buddy_enabled"):
            self.buddy.create()
        if self._shutdown_event.is_set():
            self.quit()
            return 0
        self._ready_event.set()
        if self._shutdown_event.is_set():
            self.quit()
            return 0

        def _on_webview_ready() -> None:
            if self._shutdown_event.is_set():
                return
            if not self._start_minimized:
                self.summon_bar()
            if settings.get("mascot", {}).get("buddy_enabled"):
                self.buddy.sync_with_settings()

        storage_dir = MINI_DATA_DIR / "webview"
        storage_dir.mkdir(parents=True, exist_ok=True)
        try:
            webview.start(
                func=_on_webview_ready,
                gui="edgechromium" if sys.platform == "win32" else None,
                private_mode=False,
                storage_path=str(storage_dir),
            )
        finally:
            self.quit()
        return 0

    def quit(self) -> None:
        with self._shutdown_lock:
            if self._shutdown_started:
                return
            self._shutdown_started = True
            self._shutdown_event.set()
        logger.info("Shutting down ThistleMini...")
        try:
            self.hotkeys.stop()
        except Exception:
            pass
        try:
            self.routines.stop()
        except Exception:
            pass
        try:
            self.errands.shutdown()
        except Exception:
            pass
        try:
            self.buddy.destroy()
        except Exception:
            pass
        try:
            self.window.destroy()
        except Exception:
            pass
        try:
            self.tray.stop()
        except Exception:
            pass
        try:
            if self._httpd is not None:
                self._httpd.shutdown()
        except Exception:
            pass
        self.lock.release()
