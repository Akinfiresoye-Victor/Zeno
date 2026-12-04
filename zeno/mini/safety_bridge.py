"""
Orchid Safety Bridge for ThistleMini (Phase 5).
Routes EVERY tool call through Zeno's existing Orchid security engine:
- OrchidSecurityKernel (rules.py)
- parse_and_validate_command (command_guard.py)
- validate_approved_path (path_validator.py)
- audit_action_with_observer (observer.py)
- record_action_log -> safety.db (database.py)

Enforces Mini autonomy levels ('ask', 'assist', 'auto') and per-folder
'Always allow' approvals without modifying safety.db schema.
"""

from __future__ import annotations

import logging
from pathlib import Path
import threading
import uuid
from typing import Any, Callable, Optional

from zeno.mini.settings_mini import load_mini_settings, save_mini_settings
from zeno.safety.command_guard import parse_and_validate_command
from zeno.safety.database import init_safety_database, record_action_log, redact_secrets
from zeno.safety.observer import audit_action_with_observer
from zeno.safety.path_validator import validate_approved_path
from zeno.safety.rules import OrchidSecurityKernel
from zeno.tools import TOOL_CATEGORIES

logger = logging.getLogger("zeno.mini.safety_bridge")

READ_ONLY_CATEGORIES = {"system_read", "file_read", "web_search", "clipboard"}
WRITE_OR_EXEC_CATEGORIES = {
    "file_write", "dev_tools", "python_exec", "app_launch",
    "desktop_control", "screen_capture", "messaging",
}
READ_ONLY_TOOLS = {
    "read_file", "list_directory", "search_files", "search_in_files",
    "read_pdf", "read_docx", "read_spreadsheet", "web_search",
    "fetch_webpage_content", "read_clipboard", "system_info",
    "list_running_processes", "get_network_status", "git_status",
    "git_diff", "git_info", "memory_read", "memory_search",
    "read_user_memory", "recall", "list_tasks", "request_tools",
}


class ApprovalBroker:
    """Manages pending inline approval requests between worker threads and the UI."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._pending: dict[str, dict[str, Any]] = {}
        self._events: dict[str, threading.Event] = {}
        self._decisions: dict[str, tuple[bool, bool]] = {}  # id -> (approved, always_folder)

    def request(
        self,
        errand_id: str,
        tool_name: str,
        tool_args: dict[str, Any],
        reason: str,
        folder: str = "",
        on_notify: Optional[Callable[[dict[str, Any]], None]] = None,
        timeout: float = 180.0,
    ) -> tuple[bool, bool]:
        """Block the worker thread until user approves/denies or timeout."""
        aid = f"mappr-{uuid.uuid4().hex[:8]}"
        ev = threading.Event()
        payload = {
            "approval_id": aid,
            "errand_id": errand_id,
            "tool_name": tool_name,
            "summary": f"{tool_name}: {reason}",
            "folder": folder,
            "args_preview": redact_secrets(str(tool_args))[:240],
        }
        with self._lock:
            self._pending[aid] = payload
            self._events[aid] = ev

        if on_notify:
            try:
                on_notify(payload)
            except Exception:
                pass

        signaled = ev.wait(timeout=timeout)
        with self._lock:
            self._pending.pop(aid, None)
            self._events.pop(aid, None)
            decision = self._decisions.pop(aid, (False, False))
        if not signaled:
            return False, False
        return decision

    def resolve(self, approval_id: str, approved: bool, always_allow_folder: bool = False) -> bool:
        with self._lock:
            ev = self._events.get(approval_id)
            if ev is None:
                return False
            self._decisions[approval_id] = (bool(approved), bool(always_allow_folder))
            ev.set()
            return True

    def cancel_all(self) -> None:
        with self._lock:
            for aid, ev in list(self._events.items()):
                self._decisions[aid] = (False, False)
                ev.set()

    def list_pending(self) -> list[dict[str, Any]]:
        with self._lock:
            return list(self._pending.values())


def _extract_target_path(tool_args: dict[str, Any]) -> str:
    for key in ("path", "file_path", "directory", "folder", "target", "filename", "cwd"):
        val = tool_args.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip()
    return ""


def _is_folder_always_allowed(target_path: str, allowed_folders: list[str]) -> bool:
    if not target_path or not allowed_folders:
        return False
    try:
        resolved = Path(target_path).expanduser().resolve()
        for folder in allowed_folders:
            f_path = Path(folder).expanduser().resolve()
            if resolved == f_path or f_path in resolved.parents:
                return True
    except Exception:
        pass
    return False


def evaluate_tool_with_orchid(
    tool_name: str,
    tool_args: dict[str, Any],
    autonomy: Optional[str] = None,
) -> tuple[str, str, str]:
    """
    Evaluate a tool call against Orchid security rules and Mini autonomy.
    Returns: (verdict, reason, target_folder)
    verdict is one of: 'ALLOW', 'DENY', 'ASK_USER'
    """
    init_safety_database()
    settings = load_mini_settings()
    level = autonomy or str(settings.get("autonomy", "assist"))

    # 1. Path validation via Orchid path_validator
    target_path = _extract_target_path(tool_args)
    target_folder = ""
    if target_path:
        try:
            p = Path(target_path).expanduser().resolve()
            target_folder = str(p if p.is_dir() else p.parent)
        except Exception:
            target_folder = ""
        is_valid, _, path_reason = validate_approved_path(target_path)
        if not is_valid:
            return "DENY", path_reason, target_folder

    # 2. Command validation via Orchid command_guard & OrchidSecurityKernel
    if tool_name in ("shell_run", "run_shell", "sandbox_run", "job_submit"):
        cmd = str(tool_args.get("command") or tool_args.get("cmd") or "")
        kernel_eval = OrchidSecurityKernel.evaluate_command(cmd)
        if kernel_eval.verdict == "DENY":
            return "DENY", kernel_eval.reason, target_folder
        ok_cmd, _, cmd_reason = parse_and_validate_command(cmd)
        if not ok_cmd:
            return "DENY", cmd_reason, target_folder

    # 3. Observer real-time audit
    try:
        verdict, veto_reason = audit_action_with_observer(tool_name=tool_name, tool_args=tool_args)
        if verdict == "BLOCK":
            return "DENY", veto_reason, target_folder
    except Exception as exc:
        logger.warning("Orchid observer check error: %s", exc)

    # 4. Autonomy policy
    if tool_name == "request_tools":
        return "ALLOW", "Meta-tool pack expansion", target_folder

    is_read_only = tool_name in READ_ONLY_TOOLS or (
        TOOL_CATEGORIES.get(tool_name, "system_read") in READ_ONLY_CATEGORIES
        and tool_name not in ("write_clipboard", "clipboard_write")
    )

    if level == "auto":
        return "ALLOW", "Auto autonomy (Orchid-approved)", target_folder

    if level == "assist":
        if is_read_only:
            return "ALLOW", "Assist autonomy permits read-only tools", target_folder
        if target_path and _is_folder_always_allowed(target_path, settings.get("always_allow_folders", [])):
            return "ALLOW", "Folder is in Always Allow list", target_folder
        return "ASK_USER", f"Confirm {tool_name} under Assist mode", target_folder

    # level == "ask"
    if target_path and _is_folder_always_allowed(target_path, settings.get("always_allow_folders", [])):
        return "ALLOW", "Folder is in Always Allow list", target_folder
    return "ASK_USER", f"Confirm {tool_name} under Ask mode", target_folder


def audit_mini_tool_execution(
    errand_id: str,
    tool_name: str,
    tool_args: dict[str, Any],
    duration_ms: int,
    exit_code: int = 0,
    output_preview: str = "",
) -> None:
    """Log tool execution to safety.db via existing record_action_log API."""
    try:
        init_safety_database()
        record_action_log(
            tool_name=f"mini:{tool_name}",
            arguments=tool_args,
            working_directory=".",
            duration_ms=duration_ms,
            exit_code=exit_code,
            output_preview=redact_secrets(output_preview)[:1000],
            job_id=errand_id,
        )
    except Exception as exc:
        logger.debug("Failed to record mini action log: %s", exc)


def add_always_allow_folder(folder: str) -> None:
    if not folder:
        return
    settings = load_mini_settings()
    folders: list[str] = list(settings.get("always_allow_folders", []))
    norm = str(Path(folder).resolve())
    if norm not in folders:
        folders.append(norm)
        save_mini_settings({"always_allow_folders": folders})
