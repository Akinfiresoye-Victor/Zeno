"""
Audit logging for Zeno tool executions.
Appends clean, sanitized single-line log entries to actions.log.
Secrets, environment keys, and sensitive tokens are strictly scrubbed.

Performance: writes are buffered and flushed in a background thread every
_FLUSH_INTERVAL_SECONDS seconds (or when _BUFFER_MAX_LINES is reached),
so hot tool-call loops don't pay a file-open/close cost on every action.
"""

from __future__ import annotations

import atexit
from collections import deque
from datetime import datetime
import json
import re
import threading
import time
from typing import Any

from zeno.settings import ACTIONS_LOG_PATH

# Sensitive patterns to redact
_SENSITIVE_PATTERNS = [
    re.compile(r"GEMINI_API_KEY\s*=\s*[^\s]+", re.IGNORECASE),
    re.compile(r"AIza[0-9A-Za-z-_]{35}"),
    re.compile(r"sk-[a-zA-Z0-9_-]{20,}"),
    re.compile(r"key-[a-zA-Z0-9_-]{20,}"),
    re.compile(r"(api[_-]?key|secret|token|password)[\"']?\s*[:=]\s*[\"']?[^,\s\"']+", re.IGNORECASE),
]

# ---------------------------------------------------------------------------
# Buffered writer internals
# ---------------------------------------------------------------------------
_BUFFER_MAX_LINES = 20          # Flush after accumulating this many lines
_FLUSH_INTERVAL_SECONDS = 5.0   # Or flush every N seconds, whichever comes first

_buffer: deque[str] = deque()
_buffer_lock = threading.Lock()
_flush_event = threading.Event()
_writer_running = True


def _flush_buffer() -> None:
    """Write all buffered lines to disk atomically."""
    with _buffer_lock:
        if not _buffer:
            return
        lines = list(_buffer)
        _buffer.clear()

    try:
        with open(ACTIONS_LOG_PATH, "a", encoding="utf-8") as f:
            f.writelines(lines)
    except Exception:
        # Logging failure must never crash the app — silently swallow.
        pass


def _writer_thread() -> None:
    """Background daemon that flushes the log buffer periodically."""
    global _writer_running
    while _writer_running:
        # Sleep for the interval OR until an explicit flush signal arrives
        _flush_event.wait(timeout=_FLUSH_INTERVAL_SECONDS)
        _flush_event.clear()
        _flush_buffer()


# Start the background writer once at import time
_bg_thread = threading.Thread(target=_writer_thread, name="zeno-audit-writer", daemon=True)
_bg_thread.start()


def _shutdown_flush() -> None:
    """Ensure all buffered lines reach disk when the process exits."""
    global _writer_running
    _writer_running = False
    _flush_event.set()
    _flush_buffer()


atexit.register(_shutdown_flush)


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------

def sanitize_text(text: str) -> str:
    """Scrub potential API keys and secrets from string."""
    if not isinstance(text, str):
        text = str(text)
    sanitized = text
    for pattern in _SENSITIVE_PATTERNS:
        sanitized = pattern.sub("[REDACTED]", sanitized)
    return sanitized


def sanitize_value(val: Any) -> Any:
    """Recursively sanitize objects, dictionaries, or lists."""
    if isinstance(val, str):
        return sanitize_text(val)
    if isinstance(val, dict):
        cleaned: dict[str, Any] = {}
        for k, v in val.items():
            lower_k = str(k).lower()
            if any(s in lower_k for s in ["key", "secret", "token", "password", "auth"]):
                cleaned[k] = "[REDACTED]"
            else:
                cleaned[k] = sanitize_value(v)
        return cleaned
    if isinstance(val, (list, tuple)):
        return [sanitize_value(item) for item in val]
    return val


def log_tool_action(tool_name: str, args: dict[str, Any] | None, result_summary: str) -> None:
    """
    Enqueue a single-line audit record for async writing to actions.log.
    Format: YYYY-MM-DD HH:MM:SS | tool_name | arguments | summary
    """
    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    sanitized_args = sanitize_value(args or {})

    try:
        args_str = json.dumps(sanitized_args, ensure_ascii=True, separators=(",", ":"))
    except Exception:
        args_str = str(sanitized_args)

    if len(args_str) > 200:
        args_str = args_str[:197] + "..."

    clean_summary = sanitize_text(result_summary.replace("\n", " ").strip())
    if len(clean_summary) > 200:
        clean_summary = clean_summary[:197] + "..."

    line = f"{timestamp} | {tool_name} | {args_str} | {clean_summary}\n"

    with _buffer_lock:
        _buffer.append(line)
        should_flush = len(_buffer) >= _BUFFER_MAX_LINES

    if should_flush:
        _flush_event.set()
