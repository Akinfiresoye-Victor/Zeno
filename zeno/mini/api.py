"""
pywebview js_api bridge (`MiniApi`) for ThistleMini Command Bar & Buddy windows.
"""

from __future__ import annotations

import logging
import os
from pathlib import Path
import subprocess
import sys
from typing import Any, Optional

from zeno.mini.context import capture_context_snapshot
from zeno.mini.hotkeys import parse_hotkey
from zeno.mini.settings_mini import (
    MINI_LOGS_DIR,
    is_start_with_windows_enabled,
    load_mini_settings,
    save_mini_settings,
    set_start_with_windows,
)
from zeno.mini.store import get_errand, get_usage_stats, write_handoff_record

logger = logging.getLogger("zeno.mini.api")


class MiniApi:
    """Exposed as `window.pywebview.api` to mini.html."""

    def __init__(self, app: Any) -> None:
        self._app = app
        self._last_context: dict[str, Any] = {}

    def set_last_context(self, ctx: dict[str, Any]) -> None:
        self._last_context = dict(ctx or {})

    def submit_errand(
        self,
        text: str,
        source: str = "typed",
        context: Optional[dict[str, Any]] = None,
        keep_open: bool = False,
    ) -> dict[str, Any]:
        clean = (text or "").strip()
        if not clean:
            return {"ok": False, "error": "Errand text cannot be empty."}
        ctx = context if context is not None else dict(self._last_context)
        transient_context = self._app.recent_conversation_context()
        rec = self._app.errands.submit(
            clean,
            source=source,
            context=ctx,
            transient_context=transient_context,
        )
        self._app.sync_tray_status()
        if not keep_open:
            self._app.window.hide()
        return {"ok": True, "errand": rec}

    def list_errands(self, limit: int = 40) -> list[dict[str, Any]]:
        return self._app.errands.list_recent(limit=int(limit))

    def cancel_errand(self, errand_id: str) -> dict[str, Any]:
        ok = self._app.errands.cancel(errand_id)
        self._app.sync_tray_status()
        return {"ok": ok}

    def retry_errand(self, errand_id: str) -> dict[str, Any]:
        rec = self._app.errands.retry(errand_id)
        self._app.sync_tray_status()
        return {"ok": rec is not None, "errand": rec}

    def approve(self, approval_id: str, always_allow_folder: bool = False) -> dict[str, Any]:
        ok = self._app.broker.resolve(approval_id, True, always_allow_folder=bool(always_allow_folder))
        self._app.sync_tray_status()
        return {"ok": ok}

    def deny(self, approval_id: str) -> dict[str, Any]:
        ok = self._app.broker.resolve(approval_id, False, always_allow_folder=False)
        self._app.sync_tray_status()
        return {"ok": ok}

    def get_context(self, refresh: bool = False) -> dict[str, Any]:
        if refresh or not self._last_context:
            self._last_context = capture_context_snapshot(include_selection=False, allow_screenshot=False)
        return dict(self._last_context)

    def get_settings(self) -> dict[str, Any]:
        s = load_mini_settings()
        s["start_with_windows"] = is_start_with_windows_enabled()
        s["hotkey_conflicts"] = self._app.hotkeys.get_conflicts()
        supported, reason = self._app.buddy.is_supported()
        s["buddy_supported"] = supported
        s["buddy_unsupported_reason"] = reason
        return s

    def set_settings(self, patch: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(patch, dict):
            return {"ok": False, "error": "Invalid settings payload."}

        if "start_with_windows" in patch:
            ok, message = set_start_with_windows(bool(patch["start_with_windows"]))
            if not ok:
                return {"ok": False, "error": message}

        updated = save_mini_settings(patch)

        if "hotkeys" in patch and isinstance(patch["hotkeys"], dict):
            conflicts = self._app.hotkeys.update_bindings(updated.get("hotkeys", {}))
            updated["hotkey_conflicts"] = conflicts
        else:
            updated["hotkey_conflicts"] = self._app.hotkeys.get_conflicts()

        if "routines_enabled" in patch:
            self._app.routines.reload_watchers()

        if "mascot" in patch or "paused" in patch or "focus_mode" in patch or "lite_mode" in patch:
            self._app.buddy.sync_with_settings()
            self._app.sync_tray_status()
            self._app.emit_all("mascot_config_updated", updated.get("mascot", {}))

        self._app.emit_all("settings_updated", updated)
        return {"ok": True, "settings": updated}

    def hide(self) -> dict[str, Any]:
        self._app.window.hide()
        return {"ok": True}

    def toggle_bar(self) -> dict[str, Any]:
        self._app.summon_bar()
        return {"ok": True}

    def resize_bar(self, expanded: bool) -> dict[str, Any]:
        self._app.window.set_expanded(bool(expanded))
        return {"ok": True}

    def open_in_main_app(self, errand_id: Optional[str] = None) -> dict[str, Any]:
        handoff_path = ""
        if errand_id:
            rec = get_errand(errand_id)
            if rec:
                handoff_path = write_handoff_record(rec)
        launched = self._app.launch_main_app()
        return {"ok": launched, "handoff_path": handoff_path}

    def open_file(self, file_path: str) -> dict[str, Any]:
        p = Path(file_path).expanduser()
        if not p.exists():
            return {"ok": False, "error": "File does not exist."}
        try:
            if sys.platform == "win32":
                os.startfile(str(p))  # type: ignore[attr-defined]
            elif sys.platform == "darwin":
                subprocess.Popen(["open", str(p)])
            else:
                subprocess.Popen(["xdg-open", str(p)])
            return {"ok": True}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def capture_hotkey(self, action: str, combo: str) -> dict[str, Any]:
        ok, _mods, _vk, normalized, err = parse_hotkey(combo)
        if not ok:
            return {"ok": False, "error": err}
        settings = load_mini_settings()
        hk = dict(settings.get("hotkeys", {}))
        hk[action] = normalized
        updated = save_mini_settings({"hotkeys": hk})
        conflicts = self._app.hotkeys.update_bindings(updated.get("hotkeys", {}))
        return {
            "ok": action not in conflicts,
            "combo": normalized,
            "conflict": conflicts.get(action),
            "conflicts": conflicts,
        }

    def list_routines(self) -> list[dict[str, Any]]:
        return self._app.routines.list_routines()

    def save_routine(self, routine: dict[str, Any]) -> dict[str, Any]:
        saved = self._app.routines.save_routine(routine)
        return {"ok": True, "routine": saved}

    def delete_routine(self, routine_id: str) -> dict[str, Any]:
        ok = self._app.routines.delete_routine(routine_id)
        return {"ok": ok}

    def test_routine(self, routine_id: str) -> dict[str, Any]:
        return self._app.routines.test_run(routine_id)

    def get_stats(self) -> dict[str, Any]:
        stats = get_usage_stats()
        stats["active_count"] = self._app.errands.active_count()
        stats["pending_approvals"] = self._app.broker.list_pending()
        return stats

    def get_mascot_config(self) -> dict[str, Any]:
        return load_mini_settings().get("mascot", {})

    def set_mascot_config(self, mascot_patch: dict[str, Any]) -> dict[str, Any]:
        res = self.set_settings({"mascot": mascot_patch})
        return {"ok": res.get("ok", False), "mascot": res.get("settings", {}).get("mascot", {})}

    def toggle_pause(self) -> dict[str, Any]:
        self._app.toggle_pause()
        return {"ok": True, "paused": load_mini_settings().get("paused", False)}

    def open_logs_folder(self) -> dict[str, Any]:
        self._app.open_logs_folder()
        return {"ok": True, "path": str(MINI_LOGS_DIR)}

    def hide_buddy(self) -> dict[str, Any]:
        self.set_settings({"mascot": {"buddy_enabled": False}})
        return {"ok": True}
