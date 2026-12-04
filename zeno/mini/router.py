"""
Two-stage Tool Pack Router for ThistleMini (Phase 4).
Stage 1: Fast rule-based routing (slash commands, keywords, context extensions, active app).
Stage 2: Optional single cheap LLM classification call when Stage 1 is inconclusive.
Zero-tool fast path for pure text tasks (summarize/explain/rewrite/translate).
"""

from __future__ import annotations

from dataclasses import dataclass
import logging
import os
import re
from typing import Any, Callable, Optional

from zeno.mini.packs import TOOL_PACKS, get_pack_tools, get_total_registry_size

logger = logging.getLogger("zeno.mini.router")

# Approximate schema overhead per tool in tokens
ESTIMATED_TOKENS_PER_TOOL = 140

_SLASH_PACKS: dict[str, list[str]] = {
    "/summarize": [],
    "/explain": [],
    "/fix": ["dev", "files"],
    "/find": ["files"],
    "/run": ["dev"],
    "/git": ["dev"],
    "/note": [],
    "/remind": [],
    "/search": ["web"],
    "/draft": [],
    "/clip": [],
}

_ZERO_TOOL_PREFIXES = (
    "rewrite",
    "rephrase",
    "translate",
    "summarize this",
    "summarize the selected",
    "explain this",
    "explain what",
    "proofread",
    "polish",
    "make shorter",
    "bullet points",
    "fix grammar",
)

_PACK_KEYWORDS: dict[str, tuple[str, ...]] = {
    "dev": (
        "git", "commit", "diff", "branch", "pytest", "test", "tests", "lint",
        "traceback", "exception", "stack trace", "bug", "error", "compile",
        "build", "npm", "pip", "python", "typescript", "code", "refactor",
    ),
    "files": (
        "file", "files", "folder", "directory", "dir", "path", "search files",
        "find file", "rename", "move", "delete", "create file", "write file",
        "read file", "explorer", "organize",
    ),
    "web": (
        "search", "web", "google", "url", "http", "https", "website", "fetch",
        "download", "weather", "wikipedia", "github", "youtube", "rss", "news",
        "latest", "current", "online", "docs",
    ),
    "docs": (
        "pdf", "docx", "word", "excel", "xlsx", "csv", "spreadsheet", "slides",
        "pptx", "presentation", "document", "report", "json", "regex",
    ),
    "screen": (
        "screenshot", "screen", "ocr", "what's on my screen", "capture", "image",
    ),
    "system": (
        "process", "processes", "cpu", "ram", "memory usage", "network", "ip",
        "open app", "launch", "convert", "hash", "base64", "days between",
    ),
    "memory": (
        "remember", "recall", "my profile", "my preferences", "tasks", "todo",
    ),
}

_EXT_PACKS: dict[str, str] = {
    ".py": "dev",
    ".ts": "dev",
    ".tsx": "dev",
    ".js": "dev",
    ".jsx": "dev",
    ".rs": "dev",
    ".go": "dev",
    ".pdf": "docs",
    ".docx": "docs",
    ".xlsx": "docs",
    ".csv": "docs",
    ".pptx": "docs",
    ".json": "docs",
    ".png": "screen",
    ".jpg": "screen",
    ".jpeg": "screen",
}


@dataclass
class RoutePlan:
    packs: list[str]
    tools: list[Callable[..., Any]]
    zero_tools: bool
    slash_command: str
    stage: str  # "zero", "rule", "llm", "core_fallback"
    tools_exposed: int
    tools_total: int
    tokens_saved_est: int


def route_errand_tools(
    prompt: str,
    context: Optional[dict[str, Any]] = None,
    allow_llm_stage2: bool = True,
    local_only: bool = False,
) -> RoutePlan:
    """Select 0 to 3 tool packs for an errand."""
    ctx = context or {}
    text = (prompt or "").strip()
    low = text.lower()
    total_tools = get_total_registry_size()

    # Check slash command
    slash_cmd = ""
    if low.startswith("/"):
        slash_cmd = low.split()[0]
        if slash_cmd in _SLASH_PACKS:
            packs = list(_SLASH_PACKS[slash_cmd])
            # Special case: /summarize or /explain with a URL or file path needs web/files
            if slash_cmd in ("/summarize", "/explain"):
                if re.search(r"https?://", low):
                    packs = ["web"]
                elif re.search(r"\.(pdf|docx|xlsx|csv)\b", low):
                    packs = ["docs"]
                elif re.search(r"[a-zA-Z]:\\|/\w+|\.\w{1,5}\b", text) and not ctx.get("selection"):
                    packs = ["files"]
            return _finalize_plan(packs, slash_cmd, "zero" if not packs else "rule", total_tools)

    # Zero-tool check: pure text transformation without file/URL indicators
    has_url = bool(re.search(r"https?://", low))
    has_file_ref = bool(re.search(r"([a-zA-Z]:\\|/\w+|\b\w+\.(py|ts|tsx|js|pdf|docx|txt|md|json|csv)\b)", text))
    if not has_url and not has_file_ref:
        if any(low.startswith(p) for p in _ZERO_TOOL_PREFIXES):
            return _finalize_plan([], "", "zero", total_tools)
        if ctx.get("selection") and any(
            w in low for w in ("rewrite", "translate", "summarize", "explain", "rephrase", "polish", "shorter")
        ):
            return _finalize_plan([], "", "zero", total_tools)

    # Stage 1: rule-based scoring across packs
    scores: dict[str, int] = {p: 0 for p in TOOL_PACKS}
    for pack, kws in _PACK_KEYWORDS.items():
        for kw in kws:
            if kw in low:
                scores[pack] += 2 if len(kw) > 4 else 1

    if has_url:
        scores["web"] += 3

    # Context clues: extensions in prompt or workspace/window title
    combined_ctx = " ".join([
        text,
        str(ctx.get("window_title", "")),
        str(ctx.get("process_name", "")),
        str(ctx.get("workspace", "")),
    ]).lower()
    for ext, pack in _EXT_PACKS.items():
        if ext in combined_ctx:
            scores[pack] += 2

    proc = str(ctx.get("process_name", "")).lower()
    if any(app in proc for app in ("code.exe", "pycharm", "devenv", "windowsterminal", "wt.exe", "powershell", "cmd.exe")):
        scores["dev"] += 1
    elif any(app in proc for app in ("chrome.exe", "msedge.exe", "firefox.exe", "brave.exe")):
        scores["web"] += 1
    elif "explorer.exe" in proc:
        scores["files"] += 1

    ranked = sorted(
        [(p, s) for p, s in scores.items() if s > 0],
        key=lambda x: x[1],
        reverse=True,
    )
    if ranked:
        chosen = [p for p, _ in ranked[:3]]
        return _finalize_plan(chosen, slash_cmd, "rule", total_tools)

    # Stage 2: cheap model classification if Stage 1 is inconclusive
    if allow_llm_stage2 and not local_only:
        llm_packs = _classify_with_cheap_model(text)
        if llm_packs is not None:
            return _finalize_plan(
                llm_packs[:3],
                slash_cmd,
                "zero" if not llm_packs else "llm",
                total_tools,
            )

    # Safe compact fallback
    return _finalize_plan(["core"], slash_cmd, "core_fallback", total_tools)


def _classify_with_cheap_model(prompt: str) -> Optional[list[str]]:
    """Single cheap Gemini Flash-Lite call to pick 0..3 packs."""
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        return None
    try:
        from google import genai
        from google.genai import types

        client = genai.Client(api_key=api_key, http_options=types.HttpOptions(timeout=8_000))
        sys_msg = (
            "Classify the user request into 0 to 3 tool packs from: "
            "none, core, files, dev, web, screen, docs, system, memory. "
            "Reply with comma-separated pack names only, or 'none' if no tools are needed."
        )
        resp = client.models.generate_content(
            model="gemini-3.5-flash-lite",
            contents=prompt[:400],
            config=types.GenerateContentConfig(
                system_instruction=sys_msg,
                max_output_tokens=32,
                temperature=0.0,
            ),
        )
        raw = (resp.text or "").strip().lower()
        if not raw or "none" in raw:
            return []
        packs = [p.strip() for p in re.split(r"[,\s]+", raw) if p.strip() in TOOL_PACKS]
        return packs[:3]
    except Exception as exc:
        logger.debug("Stage 2 pack classification skipped: %s", exc)
        return None


def _finalize_plan(
    packs: list[str],
    slash_command: str,
    stage: str,
    total_tools: int,
) -> RoutePlan:
    tools = get_pack_tools(packs) if packs else []
    exposed = len(tools)
    saved = max(0, (total_tools - exposed) * ESTIMATED_TOKENS_PER_TOOL)
    return RoutePlan(
        packs=packs,
        tools=tools,
        zero_tools=(exposed == 0),
        slash_command=slash_command,
        stage=stage,
        tools_exposed=exposed,
        tools_total=total_tools,
        tokens_saved_est=saved,
    )
