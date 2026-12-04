"""
Global hotkey registration for ThistleMini.
Uses Windows RegisterHotKey API via ctypes in a dedicated message-loop thread.
Cleanly falls back on non-Windows platforms without crashing.
"""

from __future__ import annotations

import ctypes
import logging
import queue
import sys
import threading
from typing import Callable, Optional

logger = logging.getLogger("zeno.mini.hotkeys")

# Win32 modifier flags
MOD_ALT = 0x0001
MOD_CONTROL = 0x0002
MOD_SHIFT = 0x0004
MOD_WIN = 0x0008
MOD_NOREPEAT = 0x4000

WM_HOTKEY = 0x0312
WM_QUIT = 0x0012

_MOD_ALIASES: dict[str, int] = {
    "ctrl": MOD_CONTROL,
    "control": MOD_CONTROL,
    "alt": MOD_ALT,
    "shift": MOD_SHIFT,
    "win": MOD_WIN,
    "super": MOD_WIN,
    "meta": MOD_WIN,
}

_VK_MAP: dict[str, int] = {
    "space": 0x20,
    "enter": 0x0D,
    "return": 0x0D,
    "tab": 0x09,
    "esc": 0x1B,
    "escape": 0x1B,
    "backspace": 0x08,
    "delete": 0x2E,
    "del": 0x2E,
    "insert": 0x2D,
    "home": 0x24,
    "end": 0x23,
    "pageup": 0x21,
    "pagedown": 0x22,
    "up": 0x26,
    "down": 0x28,
    "left": 0x25,
    "right": 0x27,
    "slash": 0xBF,
    "/": 0xBF,
    "`": 0xC0,
    "backtick": 0xC0,
    "-": 0xBD,
    "=": 0xBB,
    "[": 0xDB,
    "]": 0xDD,
    ";": 0xBA,
    "'": 0xDE,
    ",": 0xBC,
    ".": 0xBE,
}
for _i in range(1, 13):
    _VK_MAP[f"f{_i}"] = 0x6F + _i
for _ch in "abcdefghijklmnopqrstuvwxyz0123456789":
    _VK_MAP[_ch] = ord(_ch.upper())

SUGGESTED_ALTERNATIVES: dict[str, list[str]] = {
    "summon": ["Ctrl+Alt+Space", "Ctrl+Shift+Space", "Alt+Shift+Space", "Ctrl+Alt+K"],
    "selection": ["Ctrl+Alt+Enter", "Ctrl+Shift+Enter", "Ctrl+Alt+E", "Alt+Shift+Enter"],
    "panic": ["Ctrl+Alt+Shift+X", "Ctrl+Alt+Shift+P", "Ctrl+Shift+Escape", "Ctrl+Alt+F12"],
}


def parse_hotkey(combo: str) -> tuple[bool, int, int, str, str]:
    """
    Parse a hotkey combo string like 'Ctrl+Alt+Space'.
    Returns: (is_valid, modifiers_bitmask, vk_code, normalized_combo, error_message)
    """
    if not isinstance(combo, str) or not combo.strip():
        return False, 0, 0, "", "Hotkey cannot be empty."

    parts = [p.strip() for p in combo.split("+") if p.strip()]
    if len(parts) < 2:
        return False, 0, 0, "", "Hotkey must include at least one modifier (Ctrl, Alt, Shift) and a key."

    mods = 0
    mod_names: list[str] = []
    key_token: Optional[str] = None

    for part in parts:
        low = part.lower()
        if low in _MOD_ALIASES:
            flag = _MOD_ALIASES[low]
            if not (mods & flag):
                mods |= flag
                canonical_mod = {
                    MOD_CONTROL: "Ctrl",
                    MOD_ALT: "Alt",
                    MOD_SHIFT: "Shift",
                    MOD_WIN: "Win",
                }[flag]
                mod_names.append(canonical_mod)
        else:
            if key_token is not None:
                return False, 0, 0, "", f"Multiple non-modifier keys specified: '{key_token}' and '{part}'."
            key_token = low

    if mods == 0:
        return False, 0, 0, "", "Hotkey must include a modifier key (Ctrl, Alt, or Shift)."
    if not key_token or key_token not in _VK_MAP:
        return False, 0, 0, "", f"Unsupported key: '{key_token or ''}'."

    vk = _VK_MAP[key_token]
    # Canonical ordering: Ctrl, Alt, Shift, Win
    ordered_mods = []
    if mods & MOD_CONTROL:
        ordered_mods.append("Ctrl")
    if mods & MOD_ALT:
        ordered_mods.append("Alt")
    if mods & MOD_SHIFT:
        ordered_mods.append("Shift")
    if mods & MOD_WIN:
        ordered_mods.append("Win")

    key_display = key_token.upper() if len(key_token) == 1 else key_token.capitalize()
    if key_token.startswith("f") and key_token[1:].isdigit():
        key_display = key_token.upper()
    elif key_token == "return":
        key_display = "Enter"
    elif key_token == "escape":
        key_display = "Esc"

    normalized = "+".join(ordered_mods + [key_display])
    return True, mods, vk, normalized, ""


class HotkeyManager:
    """
    Dedicated Win32 message-loop thread for global hotkeys.
    Detects conflicts when RegisterHotKey fails and reports suggested alternatives.
    """

    def __init__(self) -> None:
        self._callbacks: dict[str, Callable[[], None]] = {}
        self._combos: dict[str, str] = {}
        self._id_to_name: dict[int, str] = {}
        self._name_to_id: dict[str, int] = {}
        self._conflicts: dict[str, dict[str, object]] = {}
        self._thread: Optional[threading.Thread] = None
        self._thread_id: int = 0
        self._ready = threading.Event()
        self._cmd_queue: queue.Queue[tuple[str, object]] = queue.Queue()
        self._stop_event = threading.Event()

    def start(self, bindings: dict[str, tuple[str, Callable[[], None]]]) -> dict[str, dict[str, object]]:
        """
        Start the hotkey thread and register initial bindings.
        bindings: {action_name: (combo_str, callback)}
        Returns dict of any conflicts detected.
        """
        self._callbacks = {k: v[1] for k, v in bindings.items()}
        self._combos = {k: v[0] for k, v in bindings.items()}

        if sys.platform != "win32":
            logger.info("Global hotkeys via RegisterHotKey are disabled on non-Windows (%s).", sys.platform)
            return {}

        if self._thread and self._thread.is_alive():
            return self.update_bindings(self._combos)

        self._stop_event.clear()
        self._ready.clear()
        self._thread = threading.Thread(
            target=self._run_message_loop,
            name="ThistleMini-Hotkeys",
            daemon=True,
        )
        self._thread.start()
        self._ready.wait(timeout=3.0)
        return dict(self._conflicts)

    def update_bindings(self, combos: dict[str, str]) -> dict[str, dict[str, object]]:
        """Update registered hotkey combos on the running message-loop thread."""
        self._combos.update(combos)
        if sys.platform != "win32" or not self._thread or not self._thread.is_alive():
            return {}
        done = threading.Event()
        result_box: list[dict[str, dict[str, object]]] = []
        self._cmd_queue.put(("update", (dict(self._combos), done, result_box)))
        if self._thread_id:
            try:
                ctypes.windll.user32.PostThreadMessageW(self._thread_id, 0x0400 + 1, 0, 0)
            except Exception:
                pass
        done.wait(timeout=3.0)
        return result_box[0] if result_box else dict(self._conflicts)

    def get_conflicts(self) -> dict[str, dict[str, object]]:
        return dict(self._conflicts)

    def stop(self) -> None:
        self._stop_event.set()
        if sys.platform == "win32" and self._thread_id:
            try:
                ctypes.windll.user32.PostThreadMessageW(self._thread_id, WM_QUIT, 0, 0)
            except Exception:
                pass
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=2.0)
        self._thread = None
        self._thread_id = 0

    def _register_all(self, combos: dict[str, str]) -> dict[str, dict[str, object]]:
        user32 = ctypes.windll.user32
        # Unregister existing
        for hid in list(self._id_to_name.keys()):
            try:
                user32.UnregisterHotKey(None, hid)
            except Exception:
                pass
        self._id_to_name.clear()
        self._name_to_id.clear()
        self._conflicts.clear()

        next_id = 100
        for name, combo in combos.items():
            ok, mods, vk, normalized, err = parse_hotkey(combo)
            if not ok:
                self._conflicts[name] = {
                    "combo": combo,
                    "reason": err,
                    "suggestions": SUGGESTED_ALTERNATIVES.get(name, ["Ctrl+Alt+K"]),
                }
                continue
            hid = next_id
            next_id += 1
            success = bool(user32.RegisterHotKey(None, hid, mods | MOD_NOREPEAT, vk))
            if success:
                self._id_to_name[hid] = name
                self._name_to_id[name] = hid
            else:
                alts = [a for a in SUGGESTED_ALTERNATIVES.get(name, []) if a.lower() != normalized.lower()]
                self._conflicts[name] = {
                    "combo": normalized,
                    "reason": f"'{normalized}' is already in use by another program.",
                    "suggestions": alts or ["Ctrl+Alt+Shift+Space"],
                }
                logger.warning("Hotkey conflict for %s (%s)", name, normalized)
        return dict(self._conflicts)

    def _run_message_loop(self) -> None:
        from ctypes import wintypes

        user32 = ctypes.windll.user32
        kernel32 = ctypes.windll.kernel32
        self._thread_id = kernel32.GetCurrentThreadId()

        # Force creation of message queue
        msg = wintypes.MSG()
        user32.PeekMessageW(ctypes.byref(msg), None, 0, 0, 0)

        self._register_all(self._combos)
        self._ready.set()

        while not self._stop_event.is_set():
            ret = user32.GetMessageW(ctypes.byref(msg), None, 0, 0)
            if ret <= 0:
                break
            if msg.message == WM_HOTKEY:
                hid = int(msg.wParam)
                action = self._id_to_name.get(hid)
                cb = self._callbacks.get(action or "")
                if cb:
                    try:
                        threading.Thread(target=cb, daemon=True).start()
                    except Exception as exc:
                        logger.exception("Hotkey callback failed for %s: %s", action, exc)
            # Drain any pending updates
            while not self._cmd_queue.empty():
                try:
                    cmd, payload = self._cmd_queue.get_nowait()
                    if cmd == "update":
                        new_combos, done_ev, box = payload  # type: ignore[misc]
                        box.append(self._register_all(new_combos))
                        done_ev.set()
                except queue.Empty:
                    break

        for hid in list(self._id_to_name.keys()):
            try:
                user32.UnregisterHotKey(None, hid)
            except Exception:
                pass
        self._id_to_name.clear()
        self._name_to_id.clear()
