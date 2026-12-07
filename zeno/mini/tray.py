"""
System tray controller for ThistleMini using pystray.
Updates icon only on state changes (no polling timer).
"""

from __future__ import annotations

import logging
import threading
from typing import Callable, Optional

import pystray
from pystray import MenuItem as Item
from pystray._base import Icon as BaseIcon

from zeno.mini.mascot_tray import TrayStatus, TrayStyle, render_tray_icon

logger = logging.getLogger("zeno.mini.tray")


def _state_int(state: dict[str, object], key: str) -> int:
    value = state.get(key, 0)
    if isinstance(value, int):
        return value
    logger.warning("Ignoring non-integer tray state value for %s.", key)
    return 0


class MiniTray:
    """Manages the system tray icon, menu, tooltip, and toast notifications."""

    def __init__(
        self,
        on_open_bar: Callable[[], None],
        on_toggle_pause: Callable[[], None],
        on_set_autonomy: Callable[[str], None],
        on_open_main_app: Callable[[], None],
        on_open_logs: Callable[[], None],
        on_open_settings: Callable[[], None],
        on_quit: Callable[[], None],
        get_state: Callable[[], dict[str, object]],
    ) -> None:
        self._on_open_bar = on_open_bar
        self._on_toggle_pause = on_toggle_pause
        self._on_set_autonomy = on_set_autonomy
        self._on_open_main_app = on_open_main_app
        self._on_open_logs = on_open_logs
        self._on_open_settings = on_open_settings
        self._on_quit = on_quit
        self._get_state = get_state

        self._icon: Optional[BaseIcon] = None
        self._thread: Optional[threading.Thread] = None
        self._status: TrayStatus = "idle"
        self._style: TrayStyle = "logo"
        self._done_revert_timer: Optional[threading.Timer] = None
        self._lock = threading.Lock()

    def _build_menu(self) -> pystray.Menu:
        def _is_paused(_item: Item) -> bool:
            return bool(self._get_state().get("paused", False))

        def _autonomy_checked(level: str) -> Callable[[Item], bool]:
            return lambda _item: str(self._get_state().get("autonomy", "assist")) == level

        def _stats_label(_item: Item) -> str:
            st = self._get_state()
            saved = _state_int(st, "tokens_saved_est")
            active = _state_int(st, "active_count")
            return f"Active: {active} | Diet saved: ~{saved:,} tok"

        return pystray.Menu(
            Item("Open ThistleMini", lambda _icon, _item: self._on_open_bar(), default=True),
            Item(_stats_label, None, enabled=False),
            pystray.Menu.SEPARATOR,
            Item(
                lambda _item: "Resume ThistleMini" if _is_paused(_item) else "Pause ThistleMini",
                lambda _icon, _item: self._on_toggle_pause(),
            ),
            Item(
                "Autonomy level",
                pystray.Menu(
                    Item("Ask (confirm all)", lambda _i, _m: self._on_set_autonomy("ask"), checked=_autonomy_checked("ask"), radio=True),
                    Item("Assist (confirm writes)", lambda _i, _m: self._on_set_autonomy("assist"), checked=_autonomy_checked("assist"), radio=True),
                    Item("Auto (Orchid guarded)", lambda _i, _m: self._on_set_autonomy("auto"), checked=_autonomy_checked("auto"), radio=True),
                ),
            ),
            pystray.Menu.SEPARATOR,
            Item("Open ZenoThistle", lambda _icon, _item: self._on_open_main_app()),
            Item("Open logs folder", lambda _icon, _item: self._on_open_logs()),
            Item("Settings", lambda _icon, _item: self._on_open_settings()),
            pystray.Menu.SEPARATOR,
            Item("Quit", lambda _icon, _item: self._on_quit()),
        )

    def start(self, initial_style: TrayStyle = "logo") -> None:
        self._style = initial_style
        image = render_tray_icon(self._status, style=self._style, size=64)
        self._icon = pystray.Icon(
            "ThistleMini",
            image,
            "ThistleMini — Ready (0 active)",
            menu=self._build_menu(),
        )
        self._thread = threading.Thread(target=self._icon.run, name="ThistleMini-Tray", daemon=True)
        self._thread.start()

    def set_status(self, status: TrayStatus, active_count: int = 0, style: Optional[TrayStyle] = None) -> None:
        with self._lock:
            if self._done_revert_timer is not None:
                self._done_revert_timer.cancel()
                self._done_revert_timer = None

            if style is not None:
                self._style = style
            changed = (status != self._status) or (style is not None)
            self._status = status

            if self._icon is not None:
                if changed:
                    try:
                        self._icon.icon = render_tray_icon(status, style=self._style, size=64)
                    except Exception as exc:
                        logger.debug("Tray icon update failed: %s", exc)
                try:
                    self._icon.title = f"ThistleMini — {status.capitalize()} ({active_count} active)"
                    self._icon.update_menu()
                except Exception:
                    pass

            if status == "done":
                def _revert() -> None:
                    st = self._get_state()
                    if st.get("paused"):
                        self.set_status("paused", active_count=_state_int(st, "active_count"))
                    elif _state_int(st, "active_count") == 0:
                        self.set_status("idle", active_count=0)

                self._done_revert_timer = threading.Timer(10.0, _revert)
                self._done_revert_timer.daemon = True
                self._done_revert_timer.start()

    def notify(self, title: str, message: str) -> None:
        if self._icon is None:
            return
        try:
            self._icon.notify(message[:240], title[:64])
        except Exception as exc:
            logger.debug("Tray notification skipped: %s", exc)

    def stop(self) -> None:
        with self._lock:
            if self._done_revert_timer is not None:
                self._done_revert_timer.cancel()
                self._done_revert_timer = None
            if self._icon is not None:
                try:
                    self._icon.stop()
                except Exception:
                    pass
                self._icon = None
