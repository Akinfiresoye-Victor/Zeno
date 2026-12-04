"""
Internationalization and localized string loader for Zeno.
All user-facing strings are stored in resources/strings.json for easy translation.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

_STRINGS: dict[str, str] = {}
_FALLBACK_STRINGS: dict[str, str] = {
    "app_title": "Zeno",
    "welcome_message": "Zeno is ready. Type a message to start.",
    "new_chat": "New chat",
    "search_placeholder": "Search chats...",
    "hide_sidebar": "Hide",
    "show_sidebar": "Show",
    "send_button": "Send",
    "stop_button": "Stop",
    "input_placeholder": "Ask Zeno anything or request a task...",
    "status_ready": "Ready",
    "status_thinking": "Thinking...",
    "status_limit_reached": "Reached the maximum of {max_steps} tool actions.",
    "status_stopped": "Task cancelled by user.",
    "tokens_label": "Tokens: {input_tokens} in / {output_tokens} out",
    "settings_title": "Settings",
    "settings_back": "Back",
    "settings_model_label": "Active Model",
    "settings_api_keys_section": "API Keys and Providers",
    "settings_permissions_section": "Tool Permissions",
    "settings_autoswitch_label": "Auto-switch models when rate limited or quota exhausted",
    "settings_gemini_key_label": "Gemini API Key",
    "settings_openrouter_key_label": "OpenRouter API Key",
    "settings_claude_key_label": "Anthropic Claude API Key",
    "settings_openai_key_label": "OpenAI API Key",
    "settings_save_button": "Save Settings",
    "settings_saved_notice": "Settings saved to .env and permissions.json",
    "api_key_missing": "API key missing. Open the .env file and add your key after GEMINI_API_KEY=",
    "permission_dialog_title": "Permission Request: {category}",
    "permission_allow": "Allow",
    "permission_deny": "Deny",
    "permission_denied_message": "Permission denied for {category}. Turn it on in Settings.",
    "confirm_destructive_title": "Confirm Overwrite",
    "confirm_destructive_prompt": "File already exists: {path}. Do you want to overwrite it?",
    "confirm_yes": "Overwrite",
    "confirm_no": "Cancel",
    "destructive_cancelled": "Action cancelled: file overwrite was not confirmed.",
    "category_system_read": "Allows reading battery, CPU, RAM, disk, uptime, and OS details.",
    "category_screen_capture": "Allows taking screenshots of your displays.",
    "category_clipboard": "Allows reading and writing to the system clipboard.",
    "category_file_read": "Allows reading files and listing directories in Documents, Downloads, and Desktop.",
    "category_file_write": "Allows creating and writing files in Documents, Downloads, and Desktop.",
    "category_app_launch": "Warning: Allows launching external applications from the allowlist.",
    "category_python_exec": "Warning: Allows executing arbitrary Python code in an isolated subprocess.",
    "category_web_search": "Allows searching the web for coding references, packages, and technical documentation.",
    "category_dev_tools": "Allows running development tools suite (pip, dev servers, git, test runner, background jobs, isolated sandboxes).",
    "category_desktop_control": "Allows controlling mouse, keyboard, text-to-speech, and desktop notifications.",
    "category_messaging": "Allows sending or reading messages via configured email, Slack, Discord, or Telegram.",
    "tool_used_prefix": "Used: {tool_name}, {summary}",
    "copy_code": "Copy",
    "copied_code": "Copied",
    "user_label": "You",
    "assistant_label": "Zeno",
    "model_switched_notice": "Switched model to {model} due to rate limit or quota exhaustion on previous provider.",
}


def _load_strings() -> None:
    global _STRINGS
    strings_file = Path(__file__).parent / "resources" / "strings.json"
    if strings_file.exists():
        try:
            with open(strings_file, "r", encoding="utf-8") as f:
                _STRINGS = json.load(f)
                return
        except Exception:
            pass
    _STRINGS = dict(_FALLBACK_STRINGS)


_load_strings()


def t(key: str, **kwargs: Any) -> str:
    """Return localized string for the given key formatted with kwargs."""
    template = _STRINGS.get(key, _FALLBACK_STRINGS.get(key, key))
    if kwargs:
        try:
            return template.format(**kwargs)
        except Exception:
            return template
    return template
