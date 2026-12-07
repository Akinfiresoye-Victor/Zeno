"""Deterministic, turn-scoped Ultra tool packs for the Gemini agent."""

from __future__ import annotations

import re
from typing import Any, Callable, Iterable


TOOL_PACKS: dict[str, tuple[str, ...]] = {
    "web": (
        "web_search", "fetch_webpage_content", "download_file", "search_youtube",
        "get_youtube_transcript",
    ),
    "files": (
        "list_directory", "read_file", "write_file", "append_file", "search_files",
        "create_document", "create_presentation", "create_folder", "open_in_explorer",
        "read_file_as_base64",
    ),
    "code": (
        "run_python", "run_command", "run_shell_command", "system_info",
        "list_running_processes", "get_network_status",
    ),
    "desktop": (
        "capture_screen", "list_screen_targets", "read_clipboard", "write_clipboard",
        "open_app", "open_url", "click", "type_text", "press_key",
    ),
    "browser": (
        "browser_navigate", "browser_click", "browser_fill", "browser_snapshot",
        "browser_screenshot",
    ),
    "database": ("query_database", "inspect_database", "list_database_tables"),
    "messaging": ("send_email", "send_slack_message", "send_discord_message"),
    "memory": ("memory_read", "remember", "recall"),
}

ULTRA_PARALLEL_READ_TOOLS = frozenset({
    "project_search",
    "project_read",
    "project_list",
    "project_grep",
    "attachment_search",
    "attachment_read",
})

_INTENTS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("web", re.compile(r"\b(search|research|browse|website|webpage|http|url|link|latest|online)\b", re.I)),
    ("files", re.compile(r"\b(file|files|folder|directory|pdf|document|spreadsheet|rename|move|delete|write|edit)\b", re.I)),
    ("code", re.compile(r"\b(run|execute|python|terminal|shell|command|git|test|build|lint|install|process)\b", re.I)),
    ("desktop", re.compile(r"\b(screenshot|screen|clipboard|mouse|click|keyboard|open app|launch app)\b", re.I)),
    ("browser", re.compile(r"\b(browser|playwright|scrape|web automation|fill form)\b", re.I)),
    ("database", re.compile(r"\b(sql|sqlite|database|query|table|schema)\b", re.I)),
    ("messaging", re.compile(r"\b(email|send a message|slack|discord|telegram|webhook)\b", re.I)),
    ("memory", re.compile(r"\b(remember|recall|memory|forget|save this)\b", re.I)),
)


class UltraToolPackRouter:
    def __init__(self, available_tools: Iterable[Callable[..., Any]]) -> None:
        self._tools = {tool.__name__: tool for tool in available_tools}
        self._resolved_packs = {
            pack: tuple(self._tools[name] for name in names if name in self._tools)
            for pack, names in TOOL_PACKS.items()
        }
        self._activated: list[str] = []
        self._on_unlock: Callable[[list[Callable[..., Any]]], None] | None = None

    def set_on_unlock(self, callback: Callable[[list[Callable[..., Any]]], None]) -> None:
        self._on_unlock = callback

    @property
    def activated_packs(self) -> tuple[str, ...]:
        return tuple(self._activated)

    def select_initial_packs(
        self,
        message: str,
        pinned_tools: Iterable[str] = (),
    ) -> list[str]:
        matches = [pack for pack, pattern in _INTENTS if pattern.search(message or "")]
        pinned = {str(name).strip().lstrip("*") for name in pinned_tools}
        for pack, names in TOOL_PACKS.items():
            if pinned.intersection(names) and pack not in matches:
                matches.append(pack)
        return matches[:2]

    def tools_for(self, pack: str) -> list[Callable[..., Any]]:
        return list(self._resolved_packs.get(pack, ()))

    def activate(self, pack: str) -> list[Callable[..., Any]]:
        normalized = str(pack or "").strip().lower()
        if normalized not in TOOL_PACKS or normalized in self._activated:
            return []
        if len(self._activated) >= 2:
            return []
        tools = self.tools_for(normalized)
        if not tools:
            return []
        self._activated.append(normalized)
        if self._on_unlock:
            self._on_unlock(tools)
        return tools

    def request_tools(self, pack: str) -> str:
        """Load a specialist tool pack by name (web, files, code, desktop, browser, database, messaging, memory)."""
        tools = self.activate(pack)
        if tools:
            return f"Activated {pack} tools: {', '.join(tool.__name__ for tool in tools)}"
        if str(pack or "").strip().lower() in self._activated:
            return f"The {pack} tool pack is already active."
        if len(self._activated) >= 2:
            return "The two-tool-pack limit for this turn has been reached."
        return f"No available tools were found for the {pack} pack."


__all__ = ["TOOL_PACKS", "ULTRA_PARALLEL_READ_TOOLS", "UltraToolPackRouter"]
