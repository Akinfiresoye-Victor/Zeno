"""
Tool Diet Pack Classifier for ThistleMini (Phase 4).
Maps existing Zeno tools into compact, task-focused packs without modifying
any tool module. Tools not listed in any pack are never exposed to Mini.
"""

from __future__ import annotations

from typing import Any, Callable, Optional

from zeno.tools import ALL_TOOLS

# Core pack: at most 10 safe everyday tools
CORE_PACK: tuple[str, ...] = (
    "read_file",
    "search_files",
    "list_directory",
    "web_search",
    "fetch_webpage_content",
    "read_clipboard",
    "write_clipboard",
    "open_app",
    "open_url",
    "system_info",
)

FILES_PACK: tuple[str, ...] = (
    "read_file",
    "write_file",
    "append_file",
    "list_directory",
    "search_files",
    "search_in_files",
    "create_folder",
    "move_file",
    "delete_file",
    "open_in_explorer",
    "organize_documents",
)

DEV_PACK: tuple[str, ...] = (
    "read_file",
    "write_file",
    "search_files",
    "search_in_files",
    "git_status",
    "git_diff",
    "git_commit",
    "git_info",
    "run_tests",
    "lint_run",
    "shell_run",
    "run_python",
    "security_scan",
)

WEB_PACK: tuple[str, ...] = (
    "web_search",
    "fetch_webpage_content",
    "http_request",
    "extract_links",
    "wikipedia_summary",
    "get_weather",
    "exchange_rate",
    "read_rss",
    "youtube_transcript",
    "github_search",
    "check_website_up",
    "download_file",
)

SCREEN_PACK: tuple[str, ...] = (
    "capture_screen",
    "list_screen_targets",
    "take_screenshot",
    "read_text_from_image",
    "get_screen_size",
    "image_info",
)

DOCS_PACK: tuple[str, ...] = (
    "read_file",
    "read_pdf",
    "read_docx",
    "read_spreadsheet",
    "create_document",
    "create_presentation",
    "word_count",
    "json_query",
    "regex_extract",
)

SYSTEM_PACK: tuple[str, ...] = (
    "system_info",
    "list_running_processes",
    "get_network_status",
    "open_app",
    "open_in_default_app",
    "desktop_notification",
    "add_days",
    "days_between",
    "convert_units",
    "hash_text",
    "base64_convert",
)

MEMORY_PACK: tuple[str, ...] = (
    "read_user_memory",
    "memory_read",
    "memory_search",
    "recall",
    "list_tasks",
)

TOOL_PACKS: dict[str, tuple[str, ...]] = {
    "core": CORE_PACK,
    "files": FILES_PACK,
    "dev": DEV_PACK,
    "web": WEB_PACK,
    "screen": SCREEN_PACK,
    "docs": DOCS_PACK,
    "system": SYSTEM_PACK,
    "memory": MEMORY_PACK,
}

# Build fast lookup from ALL_TOOLS
_TOOL_BY_NAME: dict[str, Callable[..., Any]] = {fn.__name__: fn for fn in ALL_TOOLS}


def get_total_registry_size() -> int:
    return len(ALL_TOOLS)


def get_pack_tools(pack_names: list[str]) -> list[Callable[..., Any]]:
    """Return deduplicated callable tool functions for the requested packs."""
    seen: set[str] = set()
    result: list[Callable[..., Any]] = []
    for pack in pack_names:
        for name in TOOL_PACKS.get(pack, ()):
            if name not in seen and name in _TOOL_BY_NAME:
                seen.add(name)
                result.append(_TOOL_BY_NAME[name])
    return result


def make_request_tools_fn(
    on_expand: Callable[[str, list[Callable[..., Any]]], tuple[bool, str]],
    max_expansions: int = 2,
) -> Callable[[str], str]:
    """
    Create the meta-tool `request_tools(pack)` allowing the model to request
    one additional pack mid-errand, capped at `max_expansions`.
    """
    state = {"count": 0}

    def request_tools(pack: str) -> str:
        """Request an additional tool pack (core, files, dev, web, screen, docs, system, memory)."""
        clean = (pack or "").strip().lower()
        if clean not in TOOL_PACKS:
            return f"Unknown pack '{pack}'. Available: {', '.join(sorted(TOOL_PACKS.keys()))}"
        if state["count"] >= max_expansions:
            return f"Tool expansion limit ({max_expansions}) reached for this errand."
        tools = get_pack_tools([clean])
        added, msg = on_expand(clean, tools)
        if added:
            state["count"] += 1
        return msg

    return request_tools
