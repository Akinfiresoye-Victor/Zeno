"""
Host bridge used by ZenoThistle's main desktop_api to inspect, install, launch,
and configure ThistleMini from the ZenoThistle main window.
"""

from __future__ import annotations

import importlib.util
import json
import logging
import os
from pathlib import Path
import socket
import subprocess
import sys
from typing import Any, Optional

from zeno.mini.hotkeys import parse_hotkey
from zeno.mini.routines import RoutineManager
from zeno.mini.settings_mini import (
    MINI_LOCK_PATH,
    is_start_with_windows_enabled,
    load_mini_settings,
    save_mini_settings,
    set_start_with_windows,
)
from zeno.mini.store import get_usage_stats, init_mini_db
from zeno.settings import BASE_DIR

logger = logging.getLogger("zeno.mini.host_bridge")


def find_mini_executable() -> Optional[Path]:
    """Locate packaged ThistleMini executable if present."""
    candidates: list[Path] = []
    if getattr(sys, "frozen", False):
        exe_dir = Path(sys.executable).parent
        candidates.extend([
            exe_dir / "ThistleMini" / "ThistleMini.exe",
            exe_dir / "ThistleMini.exe",
        ])
    root = BASE_DIR.parent
    candidates.extend([
        root / "dist" / "ThistleMini" / "ThistleMini.exe",
        Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "Programs" / "ZenoThistle" / "ThistleMini" / "ThistleMini.exe",
    ])
    for cand in candidates:
        if cand.is_file():
            return cand
    return None


def is_mini_source_ready() -> bool:
    """Check if ThistleMini can run from source in this environment."""
    root = BASE_DIR.parent
    has_pkg = (BASE_DIR / "mini" / "__main__.py").is_file()
    has_dist = (root / "dist" / "mini.html").is_file()
    has_pystray = importlib.util.find_spec("pystray") is not None
    has_watchdog = importlib.util.find_spec("watchdog") is not None
    return has_pkg and has_dist and has_pystray and has_watchdog


def is_mini_running() -> bool:
    """Check if a ThistleMini instance is alive on its IPC localhost port."""
    if not MINI_LOCK_PATH.exists():
        return False
    try:
        data = json.loads(MINI_LOCK_PATH.read_text(encoding="utf-8"))
        port = int(data.get("port", 0))
        if not port:
            return False
        with socket.create_connection(("127.0.0.1", port), timeout=0.4):
            return True
    except Exception:
        return False


def get_thistle_mini_status() -> dict[str, Any]:
    init_mini_db()
    exe_path = find_mini_executable()
    installed = (exe_path is not None) or is_mini_source_ready()
    running = is_mini_running()
    settings = load_mini_settings(force_reload=True)
    settings["start_with_windows"] = is_start_with_windows_enabled()
    stats = get_usage_stats()
    mgr = RoutineManager(on_submit_errand=lambda *_a: {}, on_notify=lambda *_a: {})
    mgr.seed_templates()
    routines = mgr.list_routines()
    return {
        "installed": installed,
        "running": running,
        "exe_path": str(exe_path) if exe_path else "",
        "settings": settings,
        "stats": stats,
        "routines": routines,
    }


def install_thistle_mini() -> dict[str, Any]:
    """Install/repair ThistleMini dependencies and assets on this machine."""
    try:
        init_mini_db()
        exe_path = find_mini_executable()
        if exe_path is not None:
            return {"ok": True, "installed": True, "message": f"ThistleMini found at {exe_path}", "status": get_thistle_mini_status()}

        root = BASE_DIR.parent
        # Source mode installation: ensure pystray + watchdog + dist/mini.html
        missing_pkgs = [
            pkg for pkg in ("pystray", "watchdog", "Pillow")
            if importlib.util.find_spec("PIL" if pkg == "Pillow" else pkg) is None
        ]
        if missing_pkgs:
            subprocess.run(
                [sys.executable, "-m", "pip", "install", *missing_pkgs],
                check=True,
                capture_output=True,
                text=True,
            )

        if not (root / "dist" / "mini.html").is_file() and (root / "package.json").is_file():
            npm_cmd = "npm.cmd" if sys.platform == "win32" else "npm"
            subprocess.run([npm_cmd, "run", "build"], cwd=root, check=True, capture_output=True, text=True)

        ready = is_mini_source_ready() or (find_mini_executable() is not None)
        if ready:
            return {"ok": True, "installed": True, "message": "ThistleMini installed and ready.", "status": get_thistle_mini_status()}
        return {
            "ok": False,
            "installed": False,
            "message": "Could not locate ThistleMini package or build assets. Run install.py and choose the ThistleMini add-on.",
            "status": get_thistle_mini_status(),
        }
    except Exception as exc:
        logger.exception("install_thistle_mini failed: %s", exc)
        return {"ok": False, "installed": False, "message": str(exc), "status": get_thistle_mini_status()}


def launch_thistle_mini(summon: bool = True) -> dict[str, Any]:
    """Start ThistleMini (or summon it if already running)."""
    if is_mini_running():
        from zeno.mini.app import SingleInstanceLock
        ok = SingleInstanceLock().notify_running_instance()
        return {"ok": ok, "running": True, "message": "Summoned running ThistleMini."}

    exe_path = find_mini_executable()
    try:
        args = [] if summon else ["--minimized"]
        if exe_path is not None:
            subprocess.Popen([str(exe_path), *args], cwd=str(exe_path.parent))
            return {"ok": True, "running": True, "message": f"Started {exe_path.name}."}
        root = BASE_DIR.parent
        pyw = Path(sys.executable).with_name("pythonw.exe")
        py_exe = str(pyw) if pyw.is_file() else sys.executable
        subprocess.Popen([py_exe, "-m", "zeno.mini", *args], cwd=str(root))
        return {"ok": True, "running": True, "message": "Started ThistleMini."}
    except Exception as exc:
        return {"ok": False, "running": False, "message": str(exc)}


def update_thistle_mini_settings(patch: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(patch, dict):
        return {"ok": False, "error": "Invalid settings payload."}

    if "hotkeys" in patch and isinstance(patch["hotkeys"], dict):
        cleaned_hk: dict[str, str] = {}
        for k, v in patch["hotkeys"].items():
            ok, _m, _vk, norm, err = parse_hotkey(str(v))
            if not ok:
                return {"ok": False, "error": f"Invalid hotkey for {k}: {err}"}
            cleaned_hk[k] = norm
        patch = {**patch, "hotkeys": cleaned_hk}

    if "start_with_windows" in patch:
        exe_path = find_mini_executable()
        set_start_with_windows(bool(patch["start_with_windows"]), exe_override=exe_path)

    updated = save_mini_settings(patch)
    updated["start_with_windows"] = is_start_with_windows_enabled()
    return {"ok": True, "settings": updated}


def save_thistle_mini_routine(routine: dict[str, Any]) -> dict[str, Any]:
    init_mini_db()
    mgr = RoutineManager(on_submit_errand=lambda *_a: {}, on_notify=lambda *_a: {})
    saved = mgr.save_routine(routine)
    return {"ok": True, "routine": saved}


def delete_thistle_mini_routine(routine_id: str) -> dict[str, Any]:
    init_mini_db()
    mgr = RoutineManager(on_submit_errand=lambda *_a: {}, on_notify=lambda *_a: {})
    ok = mgr.delete_routine(routine_id)
    return {"ok": ok}
