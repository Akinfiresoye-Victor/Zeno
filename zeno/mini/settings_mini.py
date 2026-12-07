"""
Settings, app data paths, rotating logging, hotkey validation, and Windows
startup registration for ThistleMini.
"""

from __future__ import annotations

import copy
import json
import logging
from logging.handlers import RotatingFileHandler
import os
from pathlib import Path
import re
import sys
import threading
from typing import Any

from zeno.persistence import atomic_write_json
from zeno.safety.database import redact_secrets
from zeno.settings import BASE_DIR, DEFAULT_MODEL, PROVIDER_MODELS_MAP

APP_NAME = "ThistleMini"

# Use Windows %APPDATA%\ZenoThistle\mini when available, else ~/.zenothistle/mini
def get_app_data_dir() -> Path:
    if sys.platform == "win32":
        appdata = os.environ.get("APPDATA")
        if appdata:
            path = Path(appdata) / "ZenoThistle" / "mini"
        else:
            path = Path.home() / "AppData" / "Roaming" / "ZenoThistle" / "mini"
    else:
        path = Path.home() / ".zenothistle" / "mini"
    path.mkdir(parents=True, exist_ok=True)
    return path


MINI_DATA_DIR = get_app_data_dir()
MINI_LOGS_DIR = MINI_DATA_DIR / "logs"
MINI_LOGS_DIR.mkdir(parents=True, exist_ok=True)
MINI_SETTINGS_PATH = MINI_DATA_DIR / "mini_settings.json"
MINI_DB_PATH = MINI_DATA_DIR / "mini.db"
MINI_LOCK_PATH = MINI_DATA_DIR / "mini.lock"
MINI_HANDOFF_PATH = MINI_DATA_DIR / "mini_handoff.json"
MINI_INBOX_PATH = MINI_DATA_DIR / "mini_inbox.md"


class SecretRedactingFilter(logging.Filter):
    """Redacts API keys and tokens from all log records."""

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            if isinstance(record.msg, str):
                record.msg = redact_secrets(record.msg)
            if record.args:
                if isinstance(record.args, tuple):
                    record.args = tuple(
                        redact_secrets(str(a)) if isinstance(a, str) else a
                        for a in record.args
                    )
                elif isinstance(record.args, dict):
                    record.args = {
                        k: redact_secrets(str(v)) if isinstance(v, str) else v
                        for k, v in record.args.items()
                    }
        except Exception:
            pass
        return True


_logger_configured = False
_logger_lock = threading.Lock()


def setup_mini_logging(level: int = logging.INFO) -> logging.Logger:
    """Configure rotating file logging for ThistleMini with secret redaction."""
    global _logger_configured
    logger = logging.getLogger("zeno.mini")
    with _logger_lock:
        if _logger_configured:
            return logger
        logger.setLevel(level)
        log_file = MINI_LOGS_DIR / "thistlemini.log"
        handler = RotatingFileHandler(
            str(log_file),
            maxBytes=2 * 1024 * 1024,  # 2 MB
            backupCount=3,
            encoding="utf-8",
        )
        formatter = logging.Formatter(
            "%(asctime)s [%(levelname)s] %(name)s: %(message)s",
            datefmt="%Y-%m-%d %H:%M:%S",
        )
        handler.setFormatter(formatter)
        handler.addFilter(SecretRedactingFilter())
        logger.addHandler(handler)
        logger.propagate = False
        _logger_configured = True
    return logger


DEFAULT_MASCOT_OUTFIT: dict[str, Any] = {
    "bloomId": "purple",
    "bodyColorId": "classic",
    "blush": True,
    "eyeStyle": "round",
    "headId": None,
    "headColor": "#FF2E7E",
    "topId": None,
    "topColor": "#378ADD",
    "bottomId": None,
    "bottomColor": "#334155",
    "shoesId": None,
    "shoesColor": "#E24B4A",
    "accessoryIds": [],
    "accessoryColors": {},
}

DEFAULT_MINI_SETTINGS: dict[str, Any] = {
    "theme": "dark",
    "lite_mode": False,
    "autonomy": "assist",  # ask | assist | auto
    "model_mode": "fast",  # fast | smart | local
    "fast_model": DEFAULT_MODEL,
    "smart_model": "gemini-3.8-flash",
    "local_model": "llama3.2",
    "ollama_url": "http://localhost:11434",
    "daily_token_cap": 250000,
    "hide_on_blur": True,
    "voice_input_enabled": True,
    "voice_output_enabled": True,
    "start_with_windows": False,
    "paused": False,
    "focus_mode": False,
    "routines_enabled": False,  # Global kill switch: everything off by default
    "quiet_hours_enabled": False,
    "quiet_hours_start": "22:00",
    "quiet_hours_end": "07:00",
    "hotkeys": {
        "summon": "Ctrl+Alt+Space",
        "selection": "Ctrl+Alt+Enter",
        "panic": "Ctrl+Alt+Shift+X",
    },
    "context": {
        "capture_selection": True,
        "capture_clipboard": True,
        "capture_window": True,
        "capture_workspace": True,
        "capture_screenshot": False,
    },
    "always_allow_folders": [],
    "window_pos": None,  # {"x": int, "y": int}
    "buddy_pos": None,  # {"x": int, "y": int}
    "mascot": {
        "enabled": True,
        "nickname": "Thistle",
        "speech_bubbles": True,
        "chatter": "occasional",  # silent | occasional | chatty
        "activity": "normal",  # calm | normal | playful
        "buddy_enabled": False,
        "tray_style": "logo",  # logo | thistle
        "outfit": copy.deepcopy(DEFAULT_MASCOT_OUTFIT),
    },
}


def _deep_merge(base: dict[str, Any], override: dict[str, Any]) -> dict[str, Any]:
    result = copy.deepcopy(base)
    for k, v in override.items():
        if isinstance(v, dict) and isinstance(result.get(k), dict):
            result[k] = _deep_merge(result[k], v)
        else:
            result[k] = copy.deepcopy(v)
    return result


def _sanitize_mascot(raw: Any) -> dict[str, Any]:
    defaults = copy.deepcopy(DEFAULT_MINI_SETTINGS["mascot"])
    if not isinstance(raw, dict):
        return defaults
    out = _deep_merge(defaults, raw)
    out["enabled"] = bool(out.get("enabled", True))
    out["speech_bubbles"] = bool(out.get("speech_bubbles", True))
    out["buddy_enabled"] = bool(out.get("buddy_enabled", False))
    if out.get("chatter") not in ("silent", "occasional", "chatty"):
        out["chatter"] = "occasional"
    if out.get("activity") not in ("calm", "normal", "playful"):
        out["activity"] = "normal"
    if out.get("tray_style") not in ("logo", "thistle"):
        out["tray_style"] = "logo"
    nick = str(out.get("nickname") or "Thistle").strip()
    out["nickname"] = nick[:24] if nick else "Thistle"

    outfit = out.get("outfit")
    if not isinstance(outfit, dict):
        out["outfit"] = copy.deepcopy(DEFAULT_MASCOT_OUTFIT)
    else:
        clean_outfit = copy.deepcopy(DEFAULT_MASCOT_OUTFIT)
        for k in clean_outfit:
            if k in outfit:
                clean_outfit[k] = outfit[k]
        if not isinstance(clean_outfit.get("accessoryIds"), list):
            clean_outfit["accessoryIds"] = []
        if not isinstance(clean_outfit.get("accessoryColors"), dict):
            clean_outfit["accessoryColors"] = {}
        out["outfit"] = clean_outfit
    return out


_settings_lock = threading.Lock()
_cached_settings: dict[str, Any] | None = None


def load_mini_settings(force_reload: bool = False) -> dict[str, Any]:
    """Load Mini settings from %APPDATA%/ZenoThistle/mini/mini_settings.json."""
    global _cached_settings
    with _settings_lock:
        if _cached_settings is not None and not force_reload:
            return copy.deepcopy(_cached_settings)
        data: dict[str, Any] = {}
        if MINI_SETTINGS_PATH.exists():
            try:
                raw = json.loads(MINI_SETTINGS_PATH.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    data = raw
            except Exception as exc:
                logging.getLogger("zeno.mini").warning(
                    "Invalid mini_settings.json, using defaults: %s", exc
                )
        merged = _deep_merge(DEFAULT_MINI_SETTINGS, data)
        if merged.get("theme") not in ("dark", "light", "grey", "abyss"):
            merged["theme"] = "dark"
        if merged.get("autonomy") not in ("ask", "assist", "auto"):
            merged["autonomy"] = "assist"
        if merged.get("model_mode") not in ("fast", "smart", "local"):
            merged["model_mode"] = "fast"
        merged["voice_input_enabled"] = bool(merged.get("voice_input_enabled", True))
        merged["voice_output_enabled"] = bool(merged.get("voice_output_enabled", True))
        merged["mascot"] = _sanitize_mascot(merged.get("mascot"))
        _cached_settings = merged
        return copy.deepcopy(merged)


def save_mini_settings(patch: dict[str, Any]) -> dict[str, Any]:
    """Merge patch into settings, validate, and persist atomically."""
    global _cached_settings
    with _settings_lock:
        current = _cached_settings if _cached_settings is not None else copy.deepcopy(DEFAULT_MINI_SETTINGS)
        if MINI_SETTINGS_PATH.exists() and _cached_settings is None:
            try:
                raw = json.loads(MINI_SETTINGS_PATH.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    current = _deep_merge(DEFAULT_MINI_SETTINGS, raw)
            except Exception:
                pass
        updated = _deep_merge(current, patch)
        if updated.get("theme") not in ("dark", "light", "grey", "abyss"):
            updated["theme"] = "dark"
        if updated.get("autonomy") not in ("ask", "assist", "auto"):
            updated["autonomy"] = "assist"
        if updated.get("model_mode") not in ("fast", "smart", "local"):
            updated["model_mode"] = "fast"
        updated["voice_input_enabled"] = bool(updated.get("voice_input_enabled", True))
        updated["voice_output_enabled"] = bool(updated.get("voice_output_enabled", True))
        updated["mascot"] = _sanitize_mascot(updated.get("mascot"))
        atomic_write_json(MINI_SETTINGS_PATH, updated)
        _cached_settings = updated
        return copy.deepcopy(updated)


def get_startup_command(exe_override: Path | None = None) -> str:
    """Build the command string used for Windows Run registry entry."""
    if exe_override is not None and exe_override.is_file():
        return f'"{exe_override}" --minimized'
    if getattr(sys, "frozen", False):
        return f'"{sys.executable}" --minimized'
    mini_entry = BASE_DIR.parent / "mini_main.py"
    pyw = Path(sys.executable).with_name("pythonw.exe")
    exe = str(pyw) if pyw.exists() else sys.executable
    return f'"{exe}" "{mini_entry}" --minimized'


def set_start_with_windows(enabled: bool, exe_override: Path | None = None) -> tuple[bool, str]:
    """Toggle HKCU Run key on Windows (no admin needed)."""
    if sys.platform != "win32":
        return False, "Start with Windows is only supported on Windows."
    try:
        import winreg

        key_path = r"Software\Microsoft\Windows\CurrentVersion\Run"
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key_path, 0, winreg.KEY_SET_VALUE) as key:
            if enabled:
                winreg.SetValueEx(key, APP_NAME, 0, winreg.REG_SZ, get_startup_command(exe_override))
            else:
                try:
                    winreg.DeleteValue(key, APP_NAME)
                except FileNotFoundError:
                    pass
        return True, "Updated Windows startup registration."
    except Exception as exc:
        return False, f"Failed to update Windows startup: {exc}"


def is_start_with_windows_enabled() -> bool:
    if sys.platform != "win32":
        return False
    try:
        import winreg

        key_path = r"Software\Microsoft\Windows\CurrentVersion\Run"
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key_path, 0, winreg.KEY_READ) as key:
            val, _ = winreg.QueryValueEx(key, APP_NAME)
            return bool(val)
    except Exception:
        return False


def get_available_models() -> list[str]:
    return [m for models in PROVIDER_MODELS_MAP.values() for m in models]


def is_quiet_hours_now(settings: dict[str, Any]) -> bool:
    """Return True if quiet hours are enabled and current local time falls inside."""
    if not settings.get("quiet_hours_enabled"):
        return False
    from datetime import datetime

    start_str = str(settings.get("quiet_hours_start", "22:00"))
    end_str = str(settings.get("quiet_hours_end", "07:00"))
    m1 = re.match(r"^(\d{1,2}):(\d{2})$", start_str)
    m2 = re.match(r"^(\d{1,2}):(\d{2})$", end_str)
    if not m1 or not m2:
        return False
    s_min = int(m1.group(1)) * 60 + int(m1.group(2))
    e_min = int(m2.group(1)) * 60 + int(m2.group(2))
    now = datetime.now()
    cur_min = now.hour * 60 + now.minute
    if s_min <= e_min:
        return s_min <= cur_min < e_min
    return cur_min >= s_min or cur_min < e_min
