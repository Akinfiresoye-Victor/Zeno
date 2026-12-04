"""
Smart Tool Router & Catalog Metadata for Zeno Desktop AI Assistant.

Prevents LLM tool-selection overload and hallucination when 100+ tools are registered:
1. Keeps a compact core toolset always loaded.
2. Scores and selects only the most relevant domain tools per turn, scaled by thinking tier.
3. Always includes user-pinned tools (e.g., selected via `*tool` in chat).
4. Exposes `discover_tools(query)` so the agent can dynamically unlock niche tools mid-loop.
"""

from __future__ import annotations

import inspect
import re
from typing import Any, Callable, Optional

# Core tools always available so the agent can handle everyday tasks immediately.
CORE_TOOL_NAMES: tuple[str, ...] = (
    "list_directory",
    "read_file",
    "write_file",
    "search_files",
    "web_search",
    "fetch_webpage_content",
    "run_python",
    "system_info",
    "memory_read",
    "remember",
    "recall",
)

# Domain keyword boosts to map natural user phrasing to relevant toolkits.
_DOMAIN_SYNONYMS: dict[str, tuple[str, ...]] = {
    "Utility": (
        "date", "days", "calendar", "convert", "unit", "km", "miles", "kg", "lbs",
        "celsius", "fahrenheit", "random", "password", "hash", "sha256", "md5",
        "base64", "encode", "decode", "regex", "pattern", "word count", "words",
        "json", "jq", "calculate",
    ),
    "Web & Research": (
        "http", "api", "request", "post", "get", "url", "link", "links", "download",
        "wikipedia", "wiki", "weather", "forecast", "temperature", "currency",
        "exchange", "rate", "usd", "eur", "rss", "feed", "youtube", "transcript",
        "video", "github", "repo", "dns", "ip", "ping", "website", "uptime", "search",
    ),
    "Files & Docs": (
        "file", "files", "folder", "directory", "pdf", "docx", "word", "document",
        "spreadsheet", "excel", "xlsx", "csv", "move", "rename", "delete", "remove",
        "presentation", "pptx", "slides", "organize", "explorer", "append",
    ),
    "Desktop Control": (
        "screenshot", "screen", "capture", "monitor", "window", "ocr", "image text",
        "mouse", "click", "move mouse", "type", "keyboard", "key", "hotkey",
        "shortcut", "scroll", "clipboard", "paste", "copy", "speak", "voice",
        "tts", "notification", "notify", "alert", "open app", "launch",
    ),
    "Image & Charts": (
        "image", "photo", "picture", "png", "jpg", "resize", "dimensions",
        "chart", "graph", "plot", "bar", "line", "pie", "qr", "qrcode",
    ),
    "Browser Automation": (
        "browser", "playwright", "webpage", "click", "fill", "form", "scrape",
        "headless", "dom", "selector", "css",
    ),
    "System & Git": (
        "shell", "terminal", "cmd", "powershell", "bash", "command", "git",
        "commit", "diff", "status", "branch", "test", "pytest", "lint", "ruff",
        "security", "process", "processes", "network", "server", "job", "pip",
    ),
    "Database": (
        "sql", "sqlite", "database", "db", "table", "tables", "schema", "column",
        "query", "insert", "update", "select",
    ),
    "Messaging": (
        "email", "smtp", "inbox", "imap", "mail", "slack", "discord", "telegram",
        "message", "send", "webhook",
    ),
    "Memory & Tasks": (
        "remember", "recall", "forget", "memory", "memories", "task", "tasks",
        "todo", "to-do", "checklist", "complete", "profile",
    ),
}

_TIER_BUDGETS: dict[str, int] = {
    "Basic": 22,
    "Medium": 34,
    "Expert": 46,
}

_STOPWORDS = {
    "the", "and", "for", "with", "that", "this", "from", "your", "have", "will",
    "can", "you", "are", "was", "were", "what", "when", "where", "how", "why",
    "into", "onto", "about", "using", "use", "please", "could", "would", "should",
    "make", "give", "tell", "show", "need", "want", "just", "like", "some",
}


def _tokenize(text: str) -> set[str]:
    tokens = re.findall(r"[a-z0-9_]+", (text or "").lower())
    return {t for t in tokens if len(t) >= 2 and t not in _STOPWORDS}


def _infer_zeno_ui_group(name: str, permission: str) -> str:
    if name in ("web_search", "fetch_webpage_content", "download_file"):
        return "Web & Research"
    if name in ("capture_screen", "list_screen_targets", "read_clipboard", "write_clipboard", "open_app", "open_url"):
        return "Desktop Control"
    if name in (
        "list_directory", "read_file", "write_file", "append_file", "search_files",
        "create_document", "create_presentation", "create_folder", "create_project_workspace",
        "organize_documents", "open_in_explorer", "read_file_as_base64",
    ):
        return "Files & Docs"
    if "memory" in name:
        return "Memory & Tasks"
    if permission == "dev_tools" or name in ("run_python", "system_info", "list_running_processes", "get_network_status"):
        return "System & Git"
    return "System & Git"


def get_tool_catalog_metadata() -> list[dict[str, Any]]:
    """Return structured metadata for every registered tool (for Tools tab & * autocomplete)."""
    from zeno.tools import ALL_TOOLS, TOOL_CATEGORIES
    from zeno.tools.zai_bridge import ZAI_TOOL_DESCRIPTIONS, ZAI_TOOL_UI_GROUPS

    items: list[dict[str, Any]] = []
    for func in ALL_TOOLS:
        name = func.__name__
        perm = TOOL_CATEGORIES.get(name, "system_read")
        is_zai = name in ZAI_TOOL_UI_GROUPS
        ui_group = ZAI_TOOL_UI_GROUPS.get(name) or _infer_zeno_ui_group(name, perm)
        raw_doc = ZAI_TOOL_DESCRIPTIONS.get(name) or (func.__doc__ or "")
        clean_doc = " ".join(line.strip() for line in raw_doc.strip().splitlines() if line.strip())
        # Keep concise first 1-2 sentences if overly long
        if len(clean_doc) > 320:
            clean_doc = clean_doc[:317].rstrip() + "..."

        params: list[str] = []
        try:
            sig = inspect.signature(func)
            for p_name, param in sig.parameters.items():
                if param.default is inspect.Parameter.empty:
                    params.append(p_name)
                else:
                    params.append(f"{p_name}?")
        except Exception:
            pass

        items.append(
            {
                "name": name,
                "description": clean_doc or f"Execute {name}.",
                "category": ui_group,
                "permission": perm,
                "source": "zai" if is_zai else "zeno",
                "parameters": params,
            }
        )

    items.sort(key=lambda x: (x["category"], x["name"]))
    return items


def search_tool_catalog(query: str, limit: int = 12) -> list[dict[str, Any]]:
    """Search all registered tools by name, category, and description."""
    catalog = get_tool_catalog_metadata()
    q = (query or "").strip().lower()
    if not q:
        return catalog[:limit]

    q_tokens = _tokenize(q)
    scored: list[tuple[float, dict[str, Any]]] = []
    for item in catalog:
        name_l = item["name"].lower()
        desc_l = item["description"].lower()
        cat_l = item["category"].lower()
        score = 0.0
        if q == name_l:
            score += 100.0
        elif q in name_l:
            score += 40.0
        if q in desc_l:
            score += 18.0
        if q in cat_l:
            score += 12.0
        for tok in q_tokens:
            if tok in name_l:
                score += 15.0
            if tok in desc_l:
                score += 5.0
            if tok in cat_l:
                score += 4.0
        if score > 0:
            scored.append((score, item))

    scored.sort(key=lambda pair: (-pair[0], pair[1]["name"]))
    return [pair[1] for pair in scored[:limit]]


def select_tools_for_turn(
    user_message: str,
    history: list[dict[str, Any]] | None = None,
    thinking_level: str = "Medium",
    pinned_tools: list[str] | None = None,
    available_pool: list[Callable[..., Any]] | None = None,
    extra_tools: list[Callable[..., Any]] | None = None,
) -> tuple[list[Callable[..., Any]], list[str]]:
    """
    Select a focused, high-signal subset of tools for a single turn.
    Returns `(selected_callables, resolved_pinned_names)`.
    """
    from zeno.tools import ALL_TOOLS, TOOL_REGISTRY

    pool = available_pool if available_pool is not None else ALL_TOOLS
    pool_by_name: dict[str, Callable[..., Any]] = {f.__name__: f for f in pool}

    # Resolve pinned tools (from UI *picker and inline *tool_name mentions)
    pinned_set: list[str] = []
    for name in pinned_tools or []:
        clean = str(name).strip().lstrip("*")
        if clean in pool_by_name and clean not in pinned_set:
            pinned_set.append(clean)
        elif clean in TOOL_REGISTRY and clean not in pinned_set:
            pool_by_name[clean] = TOOL_REGISTRY[clean]
            pinned_set.append(clean)

    # Also detect inline *tool_name tokens if user typed them directly
    for match in re.findall(r"\*([a-zA-Z0-9_]{2,48})", user_message or ""):
        if match in pool_by_name and match not in pinned_set:
            pinned_set.append(match)
        elif match in TOOL_REGISTRY and match not in pinned_set:
            pool_by_name[match] = TOOL_REGISTRY[match]
            pinned_set.append(match)

    budget = _TIER_BUDGETS.get(thinking_level, 34)
    # Ensure pinned + core tools always fit
    selected: dict[str, Callable[..., Any]] = {}

    for name in pinned_set:
        if name in pool_by_name:
            selected[name] = pool_by_name[name]

    for func in extra_tools or []:
        selected[func.__name__] = func

    for name in CORE_TOOL_NAMES:
        if name in pool_by_name:
            selected[name] = pool_by_name[name]

    # Build weighted query text from current message + recent 2 turns
    recent_text = ""
    if history:
        tail = history[-3:-1] if len(history) > 1 else []
        recent_text = " ".join(str(m.get("content") or "")[:300] for m in tail if isinstance(m, dict))

    msg_lower = (user_message or "").lower()
    recent_lower = recent_text.lower()
    msg_tokens = _tokenize(msg_lower)
    recent_tokens = _tokenize(recent_lower)

    # Score domain categories
    group_boosts: dict[str, float] = {}
    for group_name, kws in _DOMAIN_SYNONYMS.items():
        score = 0.0
        for kw in kws:
            if kw in msg_lower:
                score += 6.0
            elif kw in recent_lower:
                score += 2.0
        if score > 0:
            group_boosts[group_name] = score

    metadata = {m["name"]: m for m in get_tool_catalog_metadata()}
    scored_candidates: list[tuple[float, str, Callable[..., Any]]] = []

    for name, func in pool_by_name.items():
        if name in selected:
            continue
        meta = metadata.get(name, {})
        cat = meta.get("category", "")
        desc_l = str(meta.get("description", func.__doc__ or "")).lower()
        name_l = name.lower()
        name_parts = set(name_l.split("_"))

        score = group_boosts.get(cat, 0.0)
        for tok in msg_tokens:
            if tok == name_l:
                score += 40.0
            elif tok in name_parts:
                score += 18.0
            elif tok in name_l:
                score += 10.0
            if tok in desc_l:
                score += 4.5
        for tok in recent_tokens:
            if tok in name_parts:
                score += 5.0
            elif tok in desc_l:
                score += 1.5

        scored_candidates.append((score, name, func))

    scored_candidates.sort(key=lambda item: (-item[0], item[1]))

    effective_budget = max(budget, len(selected) + 8)
    for score, name, func in scored_candidates:
        if len(selected) >= effective_budget:
            break
        if score > 0 or len(selected) < min(16, effective_budget):
            selected[name] = func

    return list(selected.values()), pinned_set


def make_discover_tools_fn(
    on_unlock: Optional[Callable[[list[Callable[..., Any]]], None]] = None,
) -> Callable[[str], str]:
    """
    Create a `discover_tools` meta-tool bound to the current agent loop.
    When called, it searches the full 115+ tool catalog and unlocks matching tools
    for the next step of the conversation loop.
    """

    def discover_tools(query: str) -> str:
        """Search Zeno's full tool catalog by capability or keyword and unlock matching tools for immediate use."""
        from zeno.tools import TOOL_REGISTRY

        matches = search_tool_catalog(query, limit=8)
        if not matches:
            return f"No additional tools matched '{query}'. Try broader keywords."

        unlocked_funcs: list[Callable[..., Any]] = []
        lines: list[str] = []
        for item in matches:
            fn = TOOL_REGISTRY.get(item["name"])
            if fn is not None:
                unlocked_funcs.append(fn)
            lines.append(f"- {item['name']} [{item['category']}]: {item['description']}")

        if on_unlock and unlocked_funcs:
            on_unlock(unlocked_funcs)

        return (
            "Unlocked the following tools for your next step:\n"
            + "\n".join(lines)
        )

    return discover_tools
