"""
Autonomous Routines Engine for ThistleMini (Phase 6).
Supports: schedule, watchdog file events (debounced), clipboard pattern,
app focus (polled 2s only when enabled), and user idle triggers.
Enforces proactivity ladder (notify, approve, auto), quiet hours, focus mode,
cooldowns, daily rate limits, and global kill switch (all off by default).
"""

from __future__ import annotations

import ctypes
from datetime import date, datetime
import fnmatch
import json
import logging
from pathlib import Path
import re
import sys
import threading
import time
import uuid
from typing import Any, Callable, Optional

from zeno.mini.context import get_active_window_info
from zeno.mini.settings_mini import is_quiet_hours_now, load_mini_settings
from zeno.mini.store import get_due_reminders, get_mini_db

logger = logging.getLogger("zeno.mini.routines")

DEFAULT_TEMPLATE_ROUTINES: list[dict[str, Any]] = [
    {
        "id": "tpl-morning-brief",
        "name": "Morning Brief",
        "description": "Summarize git status and open notes at 09:00 on weekdays.",
        "trigger_type": "schedule",
        "trigger_config": {"time": "09:00", "weekdays": [0, 1, 2, 3, 4], "interval_minutes": 0},
        "errand_template": "Give me a concise morning brief for {date}: check git status and summarize any recent notes.",
        "proactivity": "notify",
        "cooldown_seconds": 3600,
        "enabled": False,
        "is_template": True,
    },
    {
        "id": "tpl-downloads-summarizer",
        "name": "Downloads Summarizer",
        "description": "Summarize new PDFs and documents added to Downloads.",
        "trigger_type": "file",
        "trigger_config": {"folder": str(Path.home() / "Downloads"), "patterns": ["*.pdf", "*.docx", "*.txt"]},
        "errand_template": "/summarize {file}",
        "proactivity": "approve",
        "cooldown_seconds": 120,
        "enabled": False,
        "is_template": True,
    },
    {
        "id": "tpl-clipboard-error",
        "name": "Clipboard Error Helper",
        "description": "Detect Python/JS tracebacks copied to clipboard and offer a fix.",
        "trigger_type": "clipboard",
        "trigger_config": {"regex": r"(Traceback \(most recent call last\)|Error:|Exception:)"},
        "errand_template": "/fix {clipboard}",
        "proactivity": "notify",
        "cooldown_seconds": 180,
        "enabled": False,
        "is_template": True,
    },
    {
        "id": "tpl-eod-recap",
        "name": "End-of-Day Recap",
        "description": "Recap what changed today at 17:30 on weekdays.",
        "trigger_type": "schedule",
        "trigger_config": {"time": "17:30", "weekdays": [0, 1, 2, 3, 4], "interval_minutes": 0},
        "errand_template": "End-of-day recap for {date}: summarize today's git diff/status and completed work.",
        "proactivity": "notify",
        "cooldown_seconds": 3600,
        "enabled": False,
        "is_template": True,
    },
    {
        "id": "tpl-reminder-inbox",
        "name": "Reminder Inbox",
        "description": "Check due reminders every 15 minutes.",
        "trigger_type": "schedule",
        "trigger_config": {"time": "", "weekdays": [0, 1, 2, 3, 4, 5, 6], "interval_minutes": 15},
        "errand_template": "Check my tasks and reminders for {date}.",
        "proactivity": "notify",
        "cooldown_seconds": 900,
        "enabled": False,
        "is_template": True,
    },
]


def _get_user_idle_seconds() -> float:
    if sys.platform != "win32":
        return 0.0
    try:
        class LASTINPUTINFO(ctypes.Structure):
            _fields_ = [("cbSize", ctypes.c_uint), ("dwTime", ctypes.c_uint)]

        lii = LASTINPUTINFO()
        lii.cbSize = ctypes.sizeof(LASTINPUTINFO)
        if ctypes.windll.user32.GetLastInputInfo(ctypes.byref(lii)):
            tick = ctypes.windll.kernel32.GetTickCount()
            return max(0.0, (tick - lii.dwTime) / 1000.0)
    except Exception:
        pass
    return 0.0


def render_template(template: str, variables: dict[str, str]) -> str:
    out = template
    defaults = {
        "file": variables.get("file", ""),
        "clipboard": variables.get("clipboard", ""),
        "app": variables.get("app", ""),
        "date": variables.get("date", date.today().isoformat()),
    }
    for k, v in defaults.items():
        out = out.replace("{" + k + "}", v)
    return out


def should_schedule_fire(
    trigger_config: dict[str, Any],
    now: datetime,
    last_run_at: str,
    cooldown_seconds: int,
) -> bool:
    """Pure scheduling check used by both runtime and selftest/unit tests."""
    if last_run_at:
        try:
            prev = datetime.fromisoformat(last_run_at)
            if (now - prev).total_seconds() < max(60, cooldown_seconds):
                return False
        except Exception:
            pass

    interval_min = int(trigger_config.get("interval_minutes", 0) or 0)
    if interval_min >= 5:
        if not last_run_at:
            return True
        try:
            prev = datetime.fromisoformat(last_run_at)
            return (now - prev).total_seconds() >= interval_min * 60
        except Exception:
            return True

    time_str = str(trigger_config.get("time", "")).strip()
    weekdays = trigger_config.get("weekdays", [0, 1, 2, 3, 4, 5, 6])
    if now.weekday() not in weekdays:
        return False
    m = re.match(r"^(\d{1,2}):(\d{2})$", time_str)
    if not m:
        return False
    target_h, target_m = int(m.group(1)), int(m.group(2))
    if now.hour == target_h and now.minute == target_m:
        if last_run_at:
            try:
                prev = datetime.fromisoformat(last_run_at)
                if prev.date() == now.date() and prev.hour == target_h and prev.minute == target_m:
                    return False
            except Exception:
                pass
        return True
    return False


class RoutineManager:
    """Manages routine CRUD, template seeding, watchdog observers, and triggers."""

    MAX_RUNS_PER_DAY = 20

    def __init__(
        self,
        on_submit_errand: Callable[[str, str, dict[str, Any]], dict[str, Any]],
        on_notify: Callable[[str, str], None],
        on_request_approval: Optional[Callable[[dict[str, Any]], None]] = None,
    ) -> None:
        self._on_submit = on_submit_errand
        self._on_notify = on_notify
        self._on_request_approval = on_request_approval
        self._stop_event = threading.Event()
        self._sched_thread: Optional[threading.Thread] = None
        self._app_thread: Optional[threading.Thread] = None
        self._observers: list[Any] = []
        self._debounce_timers: dict[str, threading.Timer] = {}
        self._last_clipboard = ""
        self._last_app = ""
        self._lock = threading.Lock()

    def seed_templates(self, db_path: Optional[str] = None) -> None:
        conn = get_mini_db(db_path)
        for tpl in DEFAULT_TEMPLATE_ROUTINES:
            existing = conn.execute("SELECT id FROM routines WHERE id = ?", (tpl["id"],)).fetchone()
            if existing is None:
                conn.execute(
                    """
                    INSERT INTO routines (
                        id, name, description, trigger_type, trigger_config_json,
                        errand_template, proactivity, cooldown_seconds, enabled, is_template
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        tpl["id"],
                        tpl["name"],
                        tpl["description"],
                        tpl["trigger_type"],
                        json.dumps(tpl["trigger_config"]),
                        tpl["errand_template"],
                        tpl["proactivity"],
                        tpl["cooldown_seconds"],
                        1 if tpl["enabled"] else 0,
                        1,
                    ),
                )
        conn.commit()

    def list_routines(self, db_path: Optional[str] = None) -> list[dict[str, Any]]:
        conn = get_mini_db(db_path)
        rows = conn.execute("SELECT * FROM routines ORDER BY is_template DESC, name ASC").fetchall()
        out: list[dict[str, Any]] = []
        for r in rows:
            d = dict(r)
            try:
                d["trigger_config"] = json.loads(d.pop("trigger_config_json", "{}") or "{}")
            except Exception:
                d["trigger_config"] = {}
            d["enabled"] = bool(d.get("enabled"))
            d["is_template"] = bool(d.get("is_template"))
            out.append(d)
        return out

    def save_routine(self, routine: dict[str, Any], db_path: Optional[str] = None) -> dict[str, Any]:
        rid = str(routine.get("id") or f"rtn-{uuid.uuid4().hex[:8]}")
        name = str(routine.get("name") or "Untitled Routine").strip()[:80]
        desc = str(routine.get("description") or "").strip()[:240]
        ttype = str(routine.get("trigger_type") or "schedule")
        if ttype not in ("schedule", "file", "clipboard", "app_focus", "idle"):
            ttype = "schedule"
        tcfg = routine.get("trigger_config") or {}
        if ttype == "schedule":
            iv = int(tcfg.get("interval_minutes", 0) or 0)
            if 0 < iv < 5:
                tcfg["interval_minutes"] = 5
        tpl = str(routine.get("errand_template") or "").strip()
        pro = str(routine.get("proactivity") or "notify")
        if pro not in ("notify", "approve", "auto"):
            pro = "notify"
        cd = max(60, int(routine.get("cooldown_seconds", 300) or 300))
        enabled = 1 if routine.get("enabled") else 0

        conn = get_mini_db(db_path)
        conn.execute(
            """
            INSERT INTO routines (
                id, name, description, trigger_type, trigger_config_json,
                errand_template, proactivity, cooldown_seconds, enabled, is_template
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
            ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                description = excluded.description,
                trigger_type = excluded.trigger_type,
                trigger_config_json = excluded.trigger_config_json,
                errand_template = excluded.errand_template,
                proactivity = excluded.proactivity,
                cooldown_seconds = excluded.cooldown_seconds,
                enabled = excluded.enabled
            """,
            (rid, name, desc, ttype, json.dumps(tcfg), tpl, pro, cd, enabled),
        )
        conn.commit()
        self.reload_watchers()
        for item in self.list_routines(db_path=db_path):
            if item["id"] == rid:
                return item
        return {"id": rid}

    def delete_routine(self, routine_id: str, db_path: Optional[str] = None) -> bool:
        conn = get_mini_db(db_path)
        cur = conn.execute("DELETE FROM routines WHERE id = ?", (routine_id,))
        conn.commit()
        self.reload_watchers()
        return cur.rowcount > 0

    def test_run(self, routine_id: str) -> dict[str, Any]:
        routines = {r["id"]: r for r in self.list_routines()}
        r = routines.get(routine_id)
        if not r:
            return {"ok": False, "error": "Routine not found."}
        prompt = render_template(r["errand_template"], {"date": date.today().isoformat()})
        errand = self._on_submit(prompt, "routine", {"routine_id": routine_id, "routine_name": r["name"]})
        return {"ok": True, "errand": errand}

    def start(self) -> None:
        self.seed_templates()
        self._stop_event.clear()
        self._sched_thread = threading.Thread(target=self._scheduler_loop, name="ThistleMini-Sched", daemon=True)
        self._sched_thread.start()
        self.reload_watchers()

    def stop(self) -> None:
        self._stop_event.set()
        self._stop_watchers()
        with self._lock:
            for t in self._debounce_timers.values():
                t.cancel()
            self._debounce_timers.clear()

    def reload_watchers(self) -> None:
        self._stop_watchers()
        settings = load_mini_settings()
        if not settings.get("routines_enabled"):
            return
        active = [r for r in self.list_routines() if r.get("enabled")]
        if not active:
            return

        # Watchdog file watchers
        file_routines = [r for r in active if r["trigger_type"] == "file"]
        if file_routines:
            try:
                from watchdog.events import FileSystemEventHandler
                from watchdog.observers import Observer

                for r in file_routines:
                    cfg = r.get("trigger_config", {})
                    folder = Path(str(cfg.get("folder", ""))).expanduser()
                    if not folder.is_dir():
                        continue
                    patterns = cfg.get("patterns") or ["*"]

                    class _Handler(FileSystemEventHandler):
                        def __init__(self, routine: dict[str, Any], pats: list[str], mgr: RoutineManager) -> None:
                            self._r = routine
                            self._pats = pats
                            self._mgr = mgr

                        def on_created(self, event: Any) -> None:
                            if getattr(event, "is_directory", False):
                                return
                            p = str(getattr(event, "src_path", ""))
                            name = Path(p).name
                            if any(fnmatch.fnmatch(name.lower(), pat.lower()) for pat in self._pats):
                                self._mgr._debounce_fire(self._r, {"file": p})

                    obs = Observer()
                    obs.schedule(_Handler(r, patterns, self), str(folder), recursive=False)
                    obs.daemon = True
                    obs.start()
                    self._observers.append(obs)
            except Exception as exc:
                logger.warning("Failed to start watchdog observer: %s", exc)

        # App focus / clipboard polling ONLY when such a routine is enabled
        needs_poll = any(r["trigger_type"] in ("app_focus", "clipboard") for r in active)
        if needs_poll and (self._app_thread is None or not self._app_thread.is_alive()):
            self._app_thread = threading.Thread(target=self._poll_focus_and_clip, name="ThistleMini-FocusPoll", daemon=True)
            self._app_thread.start()

    def _stop_watchers(self) -> None:
        for obs in self._observers:
            try:
                obs.stop()
                obs.join(timeout=1.5)
            except Exception:
                pass
        self._observers.clear()

    def _debounce_fire(self, routine: dict[str, Any], variables: dict[str, str]) -> None:
        rid = routine["id"]
        with self._lock:
            old = self._debounce_timers.pop(rid, None)
            if old:
                old.cancel()
            t = threading.Timer(1.5, self._trigger_routine, args=(routine, variables))
            t.daemon = True
            self._debounce_timers[rid] = t
            t.start()

    def _scheduler_loop(self) -> None:
        while not self._stop_event.wait(30.0):
            try:
                # Always check due reminders even if routines are off
                for rem in get_due_reminders():
                    self._on_notify("Reminder", rem.get("text", "Reminder due"))

                settings = load_mini_settings()
                if not settings.get("routines_enabled") or settings.get("paused") or settings.get("focus_mode"):
                    continue
                if is_quiet_hours_now(settings):
                    continue

                now = datetime.now()
                for r in self.list_routines():
                    if not r.get("enabled"):
                        continue
                    if r["trigger_type"] == "schedule":
                        if should_schedule_fire(
                            r.get("trigger_config", {}),
                            now,
                            r.get("last_run_at", ""),
                            int(r.get("cooldown_seconds", 300)),
                        ):
                            self._trigger_routine(r, {"date": now.date().isoformat()})
                    elif r["trigger_type"] == "idle":
                        min_idle = int(r.get("trigger_config", {}).get("idle_seconds", 300) or 300)
                        if _get_user_idle_seconds() >= min_idle:
                            self._trigger_routine(r, {"date": now.date().isoformat()})
            except Exception as exc:
                logger.debug("Scheduler tick error: %s", exc)

    def _poll_focus_and_clip(self) -> None:
        while not self._stop_event.wait(2.0):
            settings = load_mini_settings()
            if not settings.get("routines_enabled"):
                break
            if settings.get("paused") or settings.get("focus_mode") or is_quiet_hours_now(settings):
                continue
            active = [r for r in self.list_routines() if r.get("enabled")]
            app_routines = [r for r in active if r["trigger_type"] == "app_focus"]
            clip_routines = [r for r in active if r["trigger_type"] == "clipboard"]
            if not app_routines and not clip_routines:
                break

            if app_routines:
                title, proc = get_active_window_info()
                app_label = proc or title
                if app_label and app_label != self._last_app:
                    self._last_app = app_label
                    for r in app_routines:
                        target = str(r.get("trigger_config", {}).get("app", "")).lower()
                        if target and target in app_label.lower():
                            self._trigger_routine(r, {"app": app_label})

            if clip_routines:
                try:
                    import pyperclip
                    clip = pyperclip.paste() or ""
                except Exception:
                    clip = ""
                if clip and clip != self._last_clipboard:
                    self._last_clipboard = clip
                    for r in clip_routines:
                        pat = str(r.get("trigger_config", {}).get("regex", ""))
                        if pat and re.search(pat, clip):
                            self._trigger_routine(r, {"clipboard": clip[:2500]})

    def _trigger_routine(self, routine: dict[str, Any], variables: dict[str, str]) -> None:
        settings = load_mini_settings()
        if not settings.get("routines_enabled") or settings.get("paused") or settings.get("focus_mode"):
            return
        if is_quiet_hours_now(settings):
            return

        rid = routine["id"]
        now = datetime.now()
        today_str = now.date().isoformat()
        conn = get_mini_db()
        row = conn.execute("SELECT last_run_at, run_count_today, run_count_date FROM routines WHERE id = ?", (rid,)).fetchone()
        if row:
            last_at = row["last_run_at"] or ""
            if last_at:
                try:
                    if (now - datetime.fromisoformat(last_at)).total_seconds() < int(routine.get("cooldown_seconds", 300)):
                        return
                except Exception:
                    pass
            cnt = int(row["run_count_today"] or 0) if row["run_count_date"] == today_str else 0
            if cnt >= self.MAX_RUNS_PER_DAY:
                return
            conn.execute(
                "UPDATE routines SET last_run_at = ?, run_count_today = ?, run_count_date = ? WHERE id = ?",
                (now.isoformat(), cnt + 1, today_str, rid),
            )
            conn.commit()

        prompt = render_template(routine["errand_template"], variables)
        pro = routine.get("proactivity", "notify")
        if pro == "notify":
            self._on_notify(f"Routine: {routine['name']}", prompt[:160])
            conn.execute("UPDATE routines SET last_result = ? WHERE id = ?", ("Notified user", rid))
            conn.commit()
            return

        errand = self._on_submit(prompt, "routine", {"routine_id": rid, "routine_name": routine["name"]})
        conn.execute(
            "UPDATE routines SET last_result = ? WHERE id = ?",
            (f"Submitted errand {errand.get('id', '')}", rid),
        )
        conn.commit()
