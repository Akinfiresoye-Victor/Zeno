"""
Tool registry and schema exports for Zeno Desktop AI Assistant.
Every tool is a fully typed Python function with clear docstring and category mapping.
"""

from __future__ import annotations

from typing import Any, Callable

from zeno.tools.app_tools import open_app, open_url
from zeno.tools.clipboard_tools import read_clipboard, write_clipboard
from zeno.tools.document_tools import create_document, create_presentation
from zeno.tools.file_tools import (
    append_file,
    list_directory,
    read_file,
    search_files,
    write_file,
)
from zeno.tools.process_tools import get_network_status, list_running_processes
from zeno.tools.python_tools import run_python
from zeno.tools.screen_tools import capture_screen, list_screen_targets
from zeno.tools.system_tools import system_info
from zeno.tools.web_tools import fetch_webpage_content, web_search
from zeno.tools.workspace_tools import create_folder, create_project_workspace, organize_documents
from zeno.tools.memory_tools import (
    memory_edit,
    memory_read,
    memory_search,
    memory_write,
    read_user_memory,
    save_user_memory,
)
from zeno.tools.download_tools import download_file, open_in_explorer, read_file_as_base64
from zeno.tools.dev_tools import (
    job_submit,
    job_status,
    job_cancel,
    report_write,
    shell_run,
    git_status,
    git_diff,
    git_commit,
    run_tests,
    lint_run,
    security_scan,
    server_start,
    server_stop,
    server_logs,
    watch_start,
    watch_stop,
    schedule_task,
    sandbox_run,
    pip_install,
    process_kill,
)
from zeno.tools.zai_bridge import ZAI_TOOLS, ZAI_TOOL_CATEGORIES

# Complete list of callable tools exposed to the agent
ALL_TOOLS: list[Callable[..., Any]] = [
    system_info,
    capture_screen,
    list_screen_targets,
    read_clipboard,
    write_clipboard,
    list_directory,
    read_file,
    append_file,
    write_file,
    search_files,
    create_document,
    create_presentation,
    create_folder,
    create_project_workspace,
    organize_documents,
    open_url,
    open_app,
    run_python,
    web_search,
    fetch_webpage_content,
    list_running_processes,
    get_network_status,
    save_user_memory,
    read_user_memory,
    memory_read,
    memory_search,
    memory_write,
    memory_edit,
    # Download, Explorer & In-App Viewer Tools
    download_file,
    open_in_explorer,
    read_file_as_base64,
    # Development & Autonomous Safety Tools Suite
    job_submit,
    job_status,
    job_cancel,
    process_kill,
    report_write,
    shell_run,
    git_status,
    git_diff,
    git_commit,
    run_tests,
    lint_run,
    security_scan,
    server_start,
    server_stop,
    server_logs,
    watch_start,
    watch_stop,
    schedule_task,
    sandbox_run,
    pip_install,
    *ZAI_TOOLS,
]

AGENTIC_TOOL_NAMES = {
    "list_directory",
    "read_file",
    "append_file",
    "write_file",
    "search_files",
    "create_folder",
    "create_document",
    "create_presentation",
    "capture_screen",
    "list_screen_targets",
    "create_project_workspace",
    "web_search",
    "fetch_webpage_content",
    "run_python",
    "download_file",
    "open_in_explorer",
    "read_file_as_base64",
    "job_submit",
    "job_status",
    "job_cancel",
    "process_kill",
    "report_write",
    "shell_run",
    "git_status",
    "git_diff",
    "git_commit",
    "run_tests",
    "lint_run",
    "security_scan",
    "server_start",
    "server_stop",
    "server_logs",
    "watch_start",
    "watch_stop",
    "schedule_task",
    "sandbox_run",
    "pip_install",
}

# Keep the Agent Workspace tool catalog focused on task execution.
AGENTIC_TOOLS: list[Callable[..., Any]] = [
    tool for tool in ALL_TOOLS if tool.__name__ in AGENTIC_TOOL_NAMES
]

# The chat agent can research and create files without exposing shell or
# development-environment controls from the Agent Workspace.
CHAT_AGENT_TOOL_NAMES = {
    "list_directory",
    "read_file",
    "search_files",
    "write_file",
    "append_file",
    "create_folder",
    "create_document",
    "create_presentation",
    "web_search",
    "fetch_webpage_content",
}
CHAT_AGENT_TOOLS: list[Callable[..., Any]] = [
    tool for tool in ALL_TOOLS if tool.__name__ in CHAT_AGENT_TOOL_NAMES
]

# Unified Jarvis Chat toolset: combines research, files, system, screen, python, dev & memory tools.
JARVIS_TOOL_NAMES = {
    "system_info",
    "list_running_processes",
    "get_network_status",
    "capture_screen",
    "list_screen_targets",
    "read_clipboard",
    "write_clipboard",
    "list_directory",
    "read_file",
    "write_file",
    "append_file",
    "search_files",
    "create_folder",
    "create_document",
    "create_presentation",
    "organize_documents",
    "open_url",
    "open_app",
    "open_in_explorer",
    "download_file",
    "run_python",
    "shell_run",
    "run_tests",
    "lint_run",
    "git_status",
    "git_diff",
    "web_search",
    "fetch_webpage_content",
    "memory_read",
    "memory_search",
    "memory_write",
    "memory_edit",
    "read_user_memory",
    "save_user_memory",
}
JARVIS_TOOLS: list[Callable[..., Any]] = [
    tool for tool in ALL_TOOLS if tool.__name__ in JARVIS_TOOL_NAMES
] + list(ZAI_TOOLS)

# Tool category mapping for permission checks
TOOL_CATEGORIES: dict[str, str] = {
    "system_info": "system_read",
    "list_running_processes": "system_read",
    "get_network_status": "system_read",
    "save_user_memory": "file_write",
    "read_user_memory": "file_read",
    "memory_read": "file_read",
    "memory_search": "file_read",
    "memory_write": "file_write",
    "memory_edit": "file_write",
    "capture_screen": "screen_capture",
    "list_screen_targets": "screen_capture",
    "read_clipboard": "clipboard",
    "write_clipboard": "clipboard",
    "list_directory": "file_read",
    "read_file": "file_read",
    "search_files": "file_read",
    "write_file": "file_write",
    "append_file": "file_write",
    "create_document": "file_write",
    "create_presentation": "file_write",
    "create_folder": "file_write",
    "create_project_workspace": "file_write",
    "organize_documents": "file_write",
    "open_url": "app_launch",
    "open_app": "app_launch",
    "run_python": "python_exec",
    "web_search": "web_search",
    "fetch_webpage_content": "web_search",
    "download_file": "file_write",
    "open_in_explorer": "app_launch",
    "read_file_as_base64": "file_read",
    # Dev tools mapped to single grouped permission category: dev_tools
    "job_submit": "dev_tools",
    "job_status": "dev_tools",
    "job_cancel": "dev_tools",
    "process_kill": "dev_tools",
    "report_write": "dev_tools",
    "shell_run": "dev_tools",
    "git_status": "dev_tools",
    "git_diff": "dev_tools",
    "git_commit": "dev_tools",
    "run_tests": "dev_tools",
    "lint_run": "dev_tools",
    "security_scan": "dev_tools",
    "server_start": "dev_tools",
    "server_stop": "dev_tools",
    "server_logs": "dev_tools",
    "watch_start": "dev_tools",
    "watch_stop": "dev_tools",
    "schedule_task": "dev_tools",
    "sandbox_run": "dev_tools",
    "pip_install": "dev_tools",
    **ZAI_TOOL_CATEGORIES,
}

# Dictionary lookup by function name
TOOL_REGISTRY: dict[str, Callable[..., Any]] = {
    func.__name__: func for func in ALL_TOOLS
}

__all__ = [
    "ALL_TOOLS",
    "AGENTIC_TOOLS",
    "CHAT_AGENT_TOOLS",
    "JARVIS_TOOLS",
    "TOOL_CATEGORIES",
    "TOOL_REGISTRY",
    "system_info",
    "capture_screen",
    "list_screen_targets",
    "read_clipboard",
    "write_clipboard",
    "list_directory",
    "read_file",
    "append_file",
    "write_file",
    "search_files",
    "create_folder",
    "create_document",
    "create_presentation",
    "create_project_workspace",
    "organize_documents",
    "open_url",
    "open_app",
    "run_python",
    "web_search",
    "fetch_webpage_content",
    "list_running_processes",
    "get_network_status",
    "download_file",
    "open_in_explorer",
    "read_file_as_base64",
]
