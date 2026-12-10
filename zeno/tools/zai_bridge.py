"""
Bridge between Zeno Desktop AI Assistant and the editable `zai-tools` (`agent_tools`) package.
Wraps each LangChain StructuredTool's underlying Python function with:
- Workspace path synchronization (`agent_tools.WORKSPACE` -> Zeno's active workspace)
- GUI-safe approval hook replacing `input()` in `agent_tools._approve`
- Clean metadata for Zeno's tool registry, permission categories, and Tools UI tab
"""

from __future__ import annotations

import functools
import logging
import threading
from pathlib import Path
from typing import Any, Callable, Optional

logger = logging.getLogger("zeno.tools.zai_bridge")

# Exact-name overlaps already provided by Zeno's native tools, plus stdin-blocking ask_human.
SKIPPED_ZAI_TOOLS: set[str] = {
    "download_file",
    "append_file",
    "open_url",
    "system_info",
    "run_python",
    "ask_human",
}

_approval_lock = threading.local()


def set_zai_approval_callback(cb: Optional[Callable[[str, str], bool]]) -> None:
    """Bind a per-thread GUI confirmation callback for Zai tools that call `_approve`."""
    _approval_lock.callback = cb


def _gui_safe_approve(description: str) -> bool:
    """Replacement for `agent_tools._approve` that never blocks on stdin `input()`."""
    cb = getattr(_approval_lock, "callback", None)
    if callable(cb):
        try:
            return bool(cb("Zeno Tool Approval", description))
        except Exception as exc:
            logger.warning("Zai approval callback failed: %s", exc)
            return False
    # ZenoAgent already enforces category permissions and Orchid safety checks before tool execution.
    return True


def _sync_zai_workspace(agent_tools_mod: Any) -> None:
    """Point `agent_tools.WORKSPACE` at Zeno's active project/workspace directory."""
    try:
        from zeno.tools.file_tools import get_active_project_dir
        from zeno.settings import DEFAULT_WORKSPACE_DIR

        target = get_active_project_dir() or DEFAULT_WORKSPACE_DIR
        if target is not None:
            resolved = Path(target).expanduser().resolve()
            resolved.mkdir(parents=True, exist_ok=True)
            agent_tools_mod.WORKSPACE = resolved
    except Exception as exc:
        logger.debug("Could not sync Zai workspace: %s", exc)


def _wrap_zai_tool(agent_tools_mod: Any, raw_func: Callable[..., Any]) -> Callable[..., Any]:
    """Wrap a Zai tool function preserving its exact name, docstring, and typed signature."""

    @functools.wraps(raw_func)
    def wrapper(*args: Any, **kwargs: Any) -> Any:
        _sync_zai_workspace(agent_tools_mod)
        return raw_func(*args, **kwargs)

    return wrapper


# Toolkit group -> (UI display label, default Zeno permission category)
_TOOLKIT_CONFIG: list[tuple[str, str, str]] = [
    ("UTILITY_TOOLS", "Utility", "system_read"),
    ("WEB_TOOLS", "Web & Research", "web_search"),
    ("FILE_TOOLS", "Files & Docs", "file_read"),
    ("DESKTOP_TOOLS", "Desktop Control", "desktop_control"),
    ("IMAGE_TOOLS", "Image & Charts", "file_write"),
    ("BROWSER_TOOLS", "Browser Automation", "web_search"),
    ("SYSTEM_TOOLS", "System & Git", "dev_tools"),
    ("DATABASE_TOOLS", "Database", "file_read"),
    ("MESSAGING_TOOLS", "Messaging", "messaging"),
    ("MEMORY_TOOLS", "Memory & Tasks", "file_write"),
]

# Fine-grained permission overrides for specific Zai tools
_PERMISSION_OVERRIDES: dict[str, str] = {
    "delete_file": "file_write",
    "move_file": "file_write",
    "take_screenshot": "screen_capture",
    "read_text_from_image": "screen_capture",
    "get_screen_size": "screen_capture",
    "clipboard_read": "clipboard",
    "clipboard_write": "clipboard",
    "open_in_default_app": "app_launch",
    "image_info": "file_read",
    "execute_sql_write": "dev_tools",
    "recall": "file_read",
    "list_tasks": "file_read",
}

ZAI_TOOLS: list[Callable[..., Any]] = []
ZAI_TOOL_CATEGORIES: dict[str, str] = {}
ZAI_TOOL_UI_GROUPS: dict[str, str] = {}
ZAI_TOOL_DESCRIPTIONS: dict[str, str] = {}


def _load_zai_tools() -> None:
    import sys

    try:
        import agent_tools  # type: ignore
    except ImportError as exc:
        meipass = getattr(sys, "_MEIPASS", None)
        if meipass and str(meipass) not in sys.path:
            sys.path.insert(0, str(meipass))
            try:
                import agent_tools  # type: ignore
            except ImportError as exc2:
                logger.warning("zai-tools (`agent_tools`) is not installed: %s", exc2)
                return
        else:
            logger.warning("zai-tools (`agent_tools`) is not installed: %s", exc)
            return

    # Replace stdin input() gate with GUI-safe approval hook
    try:
        agent_tools._approve = _gui_safe_approve
    except Exception as exc:
        logger.warning("Could not patch agent_tools._approve: %s", exc)

    seen: set[str] = set()
    for attr_name, ui_group, default_perm in _TOOLKIT_CONFIG:
        group_tools = getattr(agent_tools, attr_name, None)
        if not isinstance(group_tools, list):
            continue
        for st_tool in group_tools:
            name = getattr(st_tool, "name", None)
            raw_func = getattr(st_tool, "func", None)
            if not name or not callable(raw_func):
                continue
            if name in SKIPPED_ZAI_TOOLS or name in seen:
                continue
            seen.add(name)

            wrapped = _wrap_zai_tool(agent_tools, raw_func)
            desc = (getattr(st_tool, "description", "") or getattr(raw_func, "__doc__", "") or "").strip()
            ZAI_TOOLS.append(wrapped)
            ZAI_TOOL_CATEGORIES[name] = _PERMISSION_OVERRIDES.get(name, default_perm)
            ZAI_TOOL_UI_GROUPS[name] = ui_group
            ZAI_TOOL_DESCRIPTIONS[name] = desc

    logger.info("Loaded %d Zai tools across %d toolkits.", len(ZAI_TOOLS), len(_TOOLKIT_CONFIG))


_load_zai_tools()
