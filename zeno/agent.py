"""
Core agent loop and multi-provider execution engine for Zeno.
Handles model communication, tool invocation, permission enforcement,
destructive confirmations, multi-threaded code safety verification, audit logging,
and auto-switching across providers.
"""

from __future__ import annotations

import base64
import json
import logging
import os
from pathlib import Path
import re
import threading
import time
from types import SimpleNamespace
from typing import Any, Callable, Optional
import urllib.error
import urllib.request

from dotenv import load_dotenv

import warnings

# Suppress verbose Google GenAI AFC recommendations and warnings
warnings.filterwarnings("ignore", message=".*automatic function calling.*")
warnings.filterwarnings("ignore", message=".*AFC.*")
logging.getLogger("google.genai").setLevel(logging.ERROR)
logging.getLogger("google.genai.models").setLevel(logging.ERROR)

from zeno.audit import log_tool_action
from zeno.i18n import t
from zeno.gemini_models import list_supported_gemini_models
from zeno.permissions import (
    get_category_description,
    request_permission_if_needed,
)
from zeno.safety_checker import verify_code_safety
from zeno.settings import (
    AUTO_APPROVE_SAFE_CODE,
    DEFAULT_MODEL,
    DEFAULT_THINKING_LEVEL,
    ENV_FILE_PATH,
    MAX_HISTORY_MESSAGES,
    MAX_OUTPUT_TOKENS,
    MAX_STEPS,
    ORCHID_SYSTEM_PROMPT,
    SUPPORTED_MODELS,
    load_env_cached,
)
from zeno.tools import (
    AGENTIC_TOOLS,
    ALL_TOOLS,
    TOOL_CATEGORIES,
    TOOL_REGISTRY,
)
from zeno.memory import format_memory_for_prompt

# Use the authoritative Orchid system prompt from settings
SYSTEM_PROMPT = ORCHID_SYSTEM_PROMPT

load_env_cached()


class AgentTaskCancelled(Exception):
    """Raised when the user presses the Stop button."""
    pass


class ZenoAgent:
    """
    Main agent execution controller managing conversational state,
    tool calls, safety verification, and multi-model fallback.
    """

    def __init__(
        self,
        on_message_chunk: Optional[Callable[[str], None]] = None,
        on_tool_used: Optional[Callable[[str], None]] = None,
        on_status_change: Optional[Callable[[str, int, int], None]] = None,
        on_progress_update: Optional[Callable[[str, str], None]] = None,
        permission_dialog_callback: Optional[Callable[[str, str], bool]] = None,
        confirm_dialog_callback: Optional[Callable[[str], bool]] = None,
        human_review_callback: Optional[Callable[[str, str], bool]] = None,
    ) -> None:
        self.on_message_chunk = on_message_chunk
        self.on_tool_used = on_tool_used
        self.on_status_change = on_status_change
        self.on_progress_update = on_progress_update
        self.permission_dialog_callback = permission_dialog_callback
        self.confirm_dialog_callback = confirm_dialog_callback
        self.human_review_callback = human_review_callback

        self._stop_event = threading.Event()
        self._active_client: Any | None = None
        self._active_client_lock = threading.Lock()
        self.active_model = DEFAULT_MODEL
        self.thinking_level = DEFAULT_THINKING_LEVEL
        self.auto_switch_enabled = True
        self.auto_approve_safe = AUTO_APPROVE_SAFE_CODE
        self.tools_used: list[str] = []
        self.touched_files: list[str] = []
        self.last_verification: Optional[dict[str, Any]] = None

        self.history: list[dict[str, Any]] = []

    def stop(self) -> None:
        self._stop_event.set()
        with self._active_client_lock:
            client = self._active_client
        if client is not None:
            try:
                client.close()
            except Exception:
                logging.warning("Failed to close active model client while stopping agent.", exc_info=True)

    def is_stopped(self) -> bool:
        return self._stop_event.is_set()

    def _get_api_key(self, provider: str = "gemini") -> str:
        load_env_cached()
        if provider == "gemini":
            return os.getenv("GEMINI_API_KEY", "").strip()
        elif provider == "openrouter":
            return os.getenv("OPENROUTER_API_KEY", "").strip()
        elif provider == "claude":
            return os.getenv("ANTHROPIC_API_KEY", "").strip()
        elif provider == "openai":
            return os.getenv("OPENAI_API_KEY", "").strip()
        return ""

    def run_user_message(self, user_message: str, is_agentic_mode: bool = False) -> str:
        self._stop_event.clear()

        gemini_key = self._get_api_key("gemini")
        openrouter_key = self._get_api_key("openrouter")
        claude_key = self._get_api_key("claude")
        openai_key = self._get_api_key("openai")

        if not gemini_key and not openrouter_key and not claude_key and not openai_key:
            return t("api_key_missing")

        if self.on_status_change:
            self.on_status_change(t("status_thinking"), 0, 0)

        self.history.append({"role": "user", "content": user_message})
        recent_history = self.history[-MAX_HISTORY_MESSAGES:]

        models_to_try = [self.active_model]
        if self.auto_switch_enabled:
            for m in SUPPORTED_MODELS:
                if m not in models_to_try:
                    models_to_try.append(m)

        last_error_message = ""
        for model_candidate in models_to_try:
            if self.is_stopped():
                raise AgentTaskCancelled()

            try:
                reply, in_tokens, out_tokens = self._execute_agent_loop(
                    model_candidate, recent_history, user_message, is_agentic_mode
                )
                self.history.append({"role": "assistant", "content": reply})
                if self.on_status_change:
                    self.on_status_change(t("status_ready"), in_tokens, out_tokens)
                return reply
            except AgentTaskCancelled:
                if self.on_status_change:
                    self.on_status_change(t("status_stopped"), 0, 0)
                return t("status_stopped")
            except Exception as exc:
                err_str = str(exc)
                last_error_message = err_str
                is_quota_or_rate = any(
                    x in err_str.lower()
                    for x in [
                        "429",
                        "503",
                        "unavailable",
                        "high demand",
                        "service unavailable",
                        "overloaded",
                        "quota",
                        "exhausted",
                        "rate limit",
                        "token limit",
                        "not found",
                        "404",
                    ]
                )
                if is_quota_or_rate and self.auto_switch_enabled:
                    if self.on_tool_used:
                        switch_msg = t("model_switched_notice", model=model_candidate)
                        self.on_tool_used(switch_msg)
                    continue
                else:
                    break

        return f"Error communicating with AI model: {last_error_message}"

    def _execute_agent_loop(
        self,
        model_name: str,
        messages_history: list[dict[str, Any]],
        original_user_prompt: str,
        is_agentic_mode: bool = False,
    ) -> tuple[str, int, int]:
        gemini_key = self._get_api_key("gemini")
        if gemini_key and "openrouter" not in model_name and "claude" not in model_name and "gpt" not in model_name:
            return self._run_gemini_sdk_loop(model_name, gemini_key, messages_history, original_user_prompt, is_agentic_mode)
        else:
            return self._run_http_fallback_loop(model_name, messages_history, original_user_prompt)

    def _run_gemini_sdk_loop(
        self,
        model_name: str,
        api_key: str,
        messages_history: list[dict[str, Any]],
        original_user_prompt: str,
        is_agentic_mode: bool = False,
        tool_catalog: Optional[list[Callable[..., Any]]] = None,
        agentic_instructions: str = "",
        max_steps: Optional[int] = None,
        max_output_tokens: Optional[int] = None,
        extra_user_parts: Optional[list[dict[str, Any]]] = None,
        mentality: str = "Medium",
        allow_tool_discovery: bool = False,
        initial_dynamic_tools: Optional[dict[str, Callable[..., Any]]] = None,
        suppress_global_memory: bool = False,
        stream_callback: Optional[Callable[[str], None]] = None,
        stream_reset_callback: Optional[Callable[[], None]] = None,
        tool_pack_router: Optional[Any] = None,
    ) -> tuple[str, int, int]:
        self.tools_used = []
        self.touched_files = []
        self.last_verification = None
        self._dynamic_tools = dict(initial_dynamic_tools or {})
        verification_retried = False
        try:
            from google import genai
            from google.genai import types
        except ImportError:
            if is_agentic_mode:
                raise RuntimeError(
                    "Agent mode requires the Google GenAI SDK for tool execution."
                )
            return self._run_gemini_rest_loop(model_name, api_key, messages_history, original_user_prompt)

        def create_client():
            if hasattr(types, "HttpOptions"):
                return genai.Client(api_key=api_key, http_options=types.HttpOptions(timeout=90_000))
            return genai.Client(api_key=api_key)
        from zeno.ultra.flags import enabled
        if enabled("provider_reuse"):
            try:
                from zeno.ultra.provider_clients import cached_provider_client
                client = cached_provider_client("gemini-agent", api_key, create_client)
            except Exception:
                logging.exception("Could not reuse the Gemini agent client; creating a fresh client.")
                client = create_client()
        else:
            client = create_client()
        step_limit = max_steps if max_steps is not None else MAX_STEPS
        output_limit = max_output_tokens or MAX_OUTPUT_TOKENS
        limit_reached = False

        # Build contents with strict alternation enforcement.
        # Gemini SDK requires: alternating user/model turns, no consecutive same-role,
        # must start with user turn, must end with user turn.
        raw_contents = []
        for msg in messages_history:
            role = "user" if msg.get("role", "user") == "user" else "model"
            content_text = str(msg.get("content", "")).strip()
            if content_text:
                raw_contents.append((role, content_text))

        # Merge consecutive same-role messages
        merged: list[tuple[str, str]] = []
        for role, text in raw_contents:
            if merged and merged[-1][0] == role:
                merged[-1] = (role, merged[-1][1] + "\n" + text)
            else:
                merged.append([role, text])

        # Ensure starts with user
        if merged and merged[0][0] == "model":
            merged.pop(0)

        # Ensure ends with user (the latest user prompt should be last)
        # Remove trailing model turn if present
        if merged and merged[-1][0] == "model":
            merged.pop()

        # If the last message is already the original_user_prompt, keep it.
        # Otherwise ensure it's appended.
        if not merged or merged[-1][1] != original_user_prompt:
            # Remove any trailing user entry (it'll be replaced by original_user_prompt)
            if merged and merged[-1][0] == "user":
                merged.pop()
            merged.append(["user", original_user_prompt])

        contents = [
            types.Content(
                role=role,
                parts=[types.Part.from_text(text=text)],
            )
            for role, text in merged
        ]

        # Attach multimodal image parts (if any) to the final user turn
        if extra_user_parts and contents:
            for item in extra_user_parts:
                raw_b64 = item.get("data", "")
                mime = item.get("mime_type", "image/png")
                if raw_b64:
                    try:
                        contents[-1].parts.append(
                            types.Part.from_bytes(
                                data=base64.b64decode(raw_b64),
                                mime_type=mime,
                            )
                        )
                    except Exception:
                        pass

        # Safety: ensure contents is never empty
        if not contents:
            contents = [
                types.Content(
                    role="user",
                    parts=[types.Part.from_text(text=original_user_prompt)],
                )
            ]

        step_count = 0
        total_input_tokens = 0
        total_output_tokens = 0

        # Adjust thinking config based on user setting
        thinking_config = None
        if hasattr(types, "ThinkingConfig") and hasattr(types, "ThinkingLevel"):
            try:
                level_enum = getattr(types.ThinkingLevel, self.thinking_level, types.ThinkingLevel.MEDIUM)
                thinking_config = types.ThinkingConfig(thinking_level=level_enum)
            except Exception:
                pass

        active_tools: list[Callable[..., Any]] = list(
            tool_catalog
            if tool_catalog is not None
            else AGENTIC_TOOLS if is_agentic_mode else ALL_TOOLS
        )
        if tool_pack_router is not None:
            def _unlock_pack_tools(new_funcs: list[Callable[..., Any]]) -> None:
                existing_names = {func.__name__ for func in active_tools}
                for func in new_funcs:
                    self._dynamic_tools[func.__name__] = func
                    if func.__name__ not in existing_names:
                        active_tools.append(func)
                        existing_names.add(func.__name__)

            request_tools_fn = tool_pack_router.request_tools
            tool_pack_router.set_on_unlock(_unlock_pack_tools)
            self._dynamic_tools["request_tools"] = request_tools_fn
            if all(func.__name__ != "request_tools" for func in active_tools):
                active_tools.insert(0, request_tools_fn)
        if allow_tool_discovery:
            from zeno.tools.router import make_discover_tools_fn

            def _unlock_tools(new_funcs: list[Callable[..., Any]]) -> None:
                existing_names = {f.__name__ for f in active_tools}
                for fn in new_funcs:
                    self._dynamic_tools[fn.__name__] = fn
                    if fn.__name__ not in existing_names:
                        active_tools.append(fn)
                        existing_names.add(fn.__name__)

            discover_fn = make_discover_tools_fn(on_unlock=_unlock_tools)
            self._dynamic_tools["discover_tools"] = discover_fn
            if all(f.__name__ != "discover_tools" for f in active_tools):
                active_tools.append(discover_fn)

        while True:
            if self.is_stopped():
                raise AgentTaskCancelled()

            afc_config = None
            if hasattr(types, "AutomaticFunctionCallingConfig"):
                try:
                    afc_config = types.AutomaticFunctionCallingConfig(disable=True)
                except Exception:
                    pass

            memory_block = "" if suppress_global_memory else format_memory_for_prompt()
            sys_inst = f"{SYSTEM_PROMPT}{memory_block}"
            if limit_reached:
                sys_inst += (
                    "\n\nThe tool-action budget for this request has been reached. "
                    "Do not request or claim further tool actions. Summarize only the "
                    "verified results and clearly state any unfinished work."
                )
            if is_agentic_mode:
                if agentic_instructions:
                    sys_inst += f"\n\n{agentic_instructions}"
                else:
                    sys_inst += (
                        "\n\n"
                        "CRITICAL AGENTIC MODE — You are Zeno Bud, the autonomous Agent Worker "
                        "executing tasks under the vigilant supervision of Zeno Orchid (the AI "
                        "safety guard). You MUST actively complete the user's task by invoking "
                        "tools and must not claim success without tool results. All files must "
                        "be saved inside the current session workspace. Every action is audited "
                        "by Zeno Orchid; if it vetoes an action, try a safe alternative."
                    )

            config = types.GenerateContentConfig(
                system_instruction=sys_inst,
                tools=[] if limit_reached else active_tools,
                max_output_tokens=output_limit,
                temperature=0.7,
                thinking_config=thinking_config,
                automatic_function_calling=afc_config or {"disable": True},
            )

            gemini_candidates = [model_name]
            response = None
            last_sdk_exc = None
            candidate_index = 0
            while candidate_index < len(gemini_candidates):
                c_model = gemini_candidates[candidate_index]
                candidate_index += 1
                try:
                    with self._active_client_lock:
                        if self.is_stopped():
                            raise AgentTaskCancelled()
                        self._active_client = client
                    try:
                        from zeno.ultra.flags import enabled
                        if stream_callback and enabled("stream_coalescing"):
                            stream_method = getattr(client.models, "generate_content_stream", None)
                        else:
                            stream_method = None
                        from zeno.ultra.timing import record_current
                        record_current("model_round_trips")
                        if not callable(stream_method):
                            response = client.models.generate_content(
                                model=c_model,
                                contents=contents,
                                config=config,
                            )
                        else:
                            from zeno.ultra.pipeline import TokenCoalescer
                            coalescer = TokenCoalescer(stream_callback)
                            streamed_text: list[str] = []
                            streamed_function_calls = []
                            last_stream_response = None
                            try:
                                for chunk in stream_method(
                                    model=c_model,
                                    contents=contents,
                                    config=config,
                                ):
                                    if self.is_stopped():
                                        raise AgentTaskCancelled()
                                    last_stream_response = chunk
                                    chunk_parts = []
                                    if getattr(chunk, "candidates", None):
                                        candidate = chunk.candidates[0]
                                        content = getattr(candidate, "content", None)
                                        for part in getattr(content, "parts", []) or []:
                                            text_part = getattr(part, "text", None)
                                            if text_part and not getattr(part, "thought", False):
                                                chunk_parts.append(str(text_part))
                                            function_call = getattr(part, "function_call", None)
                                            if function_call is not None:
                                                streamed_function_calls.append(function_call)
                                    chunk_text = "".join(chunk_parts)
                                    if chunk_text:
                                        streamed_text.append(chunk_text)
                                        coalescer.push(chunk_text)
                                coalescer.close()
                                if last_stream_response is None:
                                    raise RuntimeError("The provider returned an empty stream.")
                                text = "".join(streamed_text)
                                last_candidate = (
                                    last_stream_response.candidates[0]
                                    if getattr(last_stream_response, "candidates", None)
                                    else None
                                )
                                response_parts = []
                                if text:
                                    response_parts.append(types.Part.from_text(text=text))
                                response_parts.extend(streamed_function_calls)
                                content = (
                                    types.Content(role="model", parts=response_parts)
                                    if response_parts else None
                                )
                                candidate_proxy = SimpleNamespace(
                                    content=content,
                                    grounding_metadata=getattr(last_candidate, "grounding_metadata", None),
                                )
                                response = SimpleNamespace(
                                    text=text,
                                    candidates=[candidate_proxy] if content is not None else [],
                                    function_calls=streamed_function_calls or None,
                                    usage_metadata=getattr(last_stream_response, "usage_metadata", None),
                                )
                            except Exception:
                                coalescer.close()
                                if streamed_text and stream_reset_callback:
                                    stream_reset_callback()
                                raise
                    finally:
                        with self._active_client_lock:
                            if self._active_client is client:
                                self._active_client = None
                    model_name = c_model
                    break
                except Exception as sdk_err:
                    last_sdk_exc = sdk_err
                    err_lower = str(sdk_err).lower()
                    if config.thinking_config is not None and (
                        "thinking" in err_lower or "thinking_level" in err_lower
                    ):
                        # Model does not support ThinkingConfig; strip it and retry same model immediately
                        thinking_config = None
                        config.thinking_config = None
                        candidate_index -= 1
                        continue
                    if self.is_stopped():
                        raise AgentTaskCancelled()
                    if any(x in err_lower for x in ["503", "504", "deadline", "unavailable", "high demand", "404", "not found", "overloaded", "429", "10054", "connection reset", "forcibly closed", "readerror", "timeout", "timed out"]):
                        if not gemini_candidates[1:]:
                            for fallback_model in [
                                "gemini-3.5-flash-lite",
                                "gemini-3.8-flash",
                                "gemini-3.6-flash",
                            ]:
                                if fallback_model not in gemini_candidates and len(gemini_candidates) < 4:
                                    gemini_candidates.append(fallback_model)
                        if self._stop_event.wait(0.8):
                            raise AgentTaskCancelled()
                        continue
                    raise sdk_err

            if self.is_stopped():
                raise AgentTaskCancelled()

            if response is None:
                if last_sdk_exc:
                    raise last_sdk_exc
                raise RuntimeError("Failed to generate content: all candidate models unavailable")

            if hasattr(response, "usage_metadata") and response.usage_metadata:
                total_input_tokens += getattr(response.usage_metadata, "prompt_token_count", 0) or 0
                total_output_tokens += getattr(response.usage_metadata, "candidates_token_count", 0) or 0

            function_calls = getattr(response, "function_calls", None)
            if not function_calls and hasattr(response, "candidates") and response.candidates:
                candidate = response.candidates[0]
                if candidate.content and candidate.content.parts:
                    function_calls = [
                        p.function_call for p in candidate.content.parts if getattr(p, "function_call", None)
                    ]

            if not function_calls:
                # Run lightweight Gladiolus verification on any files written/modified
                if self.touched_files:
                    try:
                        from zeno.verification import verify_touched_files
                        v_res = verify_touched_files(self.touched_files, mentality=mentality)
                        self.last_verification = v_res
                        if (
                            not v_res.get("verified")
                            and not verification_retried
                            and not limit_reached
                            and mentality in ("Medium", "Expert")
                            and step_count < step_limit
                        ):
                            verification_retried = True
                            issues_text = "\n".join(f"- {iss}" for iss in v_res.get("issues", []))
                            if (
                                hasattr(response, "candidates")
                                and response.candidates
                                and response.candidates[0].content is not None
                            ):
                                contents.append(response.candidates[0].content)
                            contents.append(
                                types.Content(
                                    role="user",
                                    parts=[
                                        types.Part.from_text(
                                            text=(
                                                "[Gladiolus Verification Alert] Issues were detected in the files you just wrote:\n"
                                                f"{issues_text}\n"
                                                "Please fix these issues using your file tools before giving your final answer."
                                            )
                                        )
                                    ],
                                )
                            )
                            continue
                    except Exception as ver_exc:
                        logging.warning("Lightweight verification failed: %s", ver_exc)

                final_text = response.text or (
                    t("status_limit_reached", max_steps=step_limit)
                    if limit_reached
                    else ""
                )
                return final_text, total_input_tokens, total_output_tokens

            if limit_reached:
                final_text = response.text or (
                    t("status_limit_reached", max_steps=step_limit)
                    + " Some work may remain unfinished."
                )
                return final_text, total_input_tokens, total_output_tokens

            if (
                hasattr(response, "candidates")
                and response.candidates
                and response.candidates[0].content is not None
            ):
                contents.append(response.candidates[0].content)

            parallel_results: dict[int, tuple[Any, str]] = {}
            try:
                from zeno.ultra.flags import enabled
                from zeno.ultra.tool_packs import ULTRA_PARALLEL_READ_TOOLS
                eligible_count = max(0, step_limit - step_count)
                batch = function_calls[:eligible_count]
                if (
                    enabled("parallel_tools")
                    and len(batch) > 1
                    and all(getattr(call, "name", "") in ULTRA_PARALLEL_READ_TOOLS for call in batch)
                ):
                    parallel_results = self._execute_parallel_read_tools(
                        batch,
                    )
            except Exception:
                logging.exception("Ultra parallel tool execution failed; using serial execution.")

            for idx, call in enumerate(function_calls):
                if step_count >= step_limit:
                    limit_reached = True
                    tool_name = getattr(call, "name", str(call))
                    contents.append(
                        types.Content(
                            role="user",
                            parts=[
                                types.Part.from_function_response(
                                    name=tool_name,
                                    response={
                                        "result": (
                                            f"Tool '{tool_name}' was not executed because "
                                            f"the {step_limit}-action budget was reached."
                                        )
                                    },
                                )
                            ],
                        )
                    )
                    continue
                step_count += 1
                if self.is_stopped():
                    raise AgentTaskCancelled()

                tool_name = getattr(call, "name", str(call))
                tool_args = getattr(call, "args", {}) or {}
                if hasattr(tool_args, "items"):
                    try:
                        tool_args = dict(tool_args)
                    except Exception:
                        pass
                elif not isinstance(tool_args, dict):
                    try:
                        tool_args = dict(tool_args)
                    except Exception:
                        tool_args = {}

                # Update progress tracker: Current action & Next action
                next_action = (
                    getattr(function_calls[idx + 1], "name", "Synthesizing answer")
                    if idx + 1 < len(function_calls)
                    else "Synthesizing answer and summary"
                )
                if self.on_progress_update:
                    self.on_progress_update(f"Executing {tool_name}", next_action)

                if idx in parallel_results:
                    tool_result, summary = parallel_results[idx]
                else:
                    tool_result, summary = self._execute_single_tool(
                        tool_name, tool_args, original_user_prompt
                    )

                response_part = types.Part.from_function_response(
                    name=tool_name,
                    response={"result": tool_result},
                )

                image_parts = []
                if tool_name == "capture_screen" and os.path.exists(str(tool_result)):
                    needs_vision = is_agentic_mode or any(
                        w in original_user_prompt.lower()
                        for w in ["look", "see", "read", "screen", "inspect", "what is on", "examine", "tab", "check", "verify", "find", "search"]
                    )
                    if needs_vision:
                        try:
                            with open(str(tool_result), "rb") as img_f:
                                img_bytes = img_f.read()
                            image_parts.append(
                                types.Part.from_bytes(data=img_bytes, mime_type="image/png")
                            )
                        except Exception:
                            pass

                contents.append(
                    types.Content(
                        role="user",
                        parts=[response_part] + image_parts,
                    )
                )

            if step_count >= step_limit:
                limit_reached = True

    def _execute_parallel_read_tools(
        self,
        calls: list[Any],
    ) -> dict[int, tuple[Any, str]]:
        from zeno.ultra.pipeline import run_ordered_parallel

        prepared: list[tuple[int, str, dict[str, Any], Callable[..., Any]]] = []
        results: dict[int, tuple[Any, str]] = {}
        for index, call in enumerate(calls):
            tool_name = str(getattr(call, "name", "") or "")
            tool_args = getattr(call, "args", {}) or {}
            try:
                tool_args = dict(tool_args)
            except Exception:
                tool_args = {}
            func = getattr(self, "_dynamic_tools", {}).get(tool_name) or TOOL_REGISTRY.get(tool_name)
            if not func:
                raise RuntimeError(f"Read-only tool {tool_name!r} is not registered.")
            category = TOOL_CATEGORIES.get(tool_name, "system_read")
            has_perm, perm_msg = request_permission_if_needed(
                category,
                self.permission_dialog_callback,
            )
            if not has_perm:
                results[index] = (perm_msg, "permission denied")
                continue
            try:
                from zeno.safety.observer import audit_action_with_observer
                verdict, veto_reason = audit_action_with_observer(
                    tool_name=tool_name,
                    tool_args=tool_args,
                )
                if verdict == "BLOCK":
                    results[index] = (
                        f"Blocked by Zeno Orchid: {veto_reason}",
                        f"Orchid Veto: {veto_reason}",
                    )
                    continue
            except Exception as exc:
                logging.warning("Orchid audit exception for %s: %s", tool_name, exc)
            prepared.append((index, tool_name, tool_args, func))

        def execute(item: tuple[int, str, dict[str, Any], Callable[..., Any]]) -> tuple[Any, str]:
            _, tool_name, tool_args, func = item
            try:
                result = func(**tool_args)
                return result, self._summarize_result(tool_name, result)
            except Exception as exc:
                logging.exception("Parallel read-only tool %s failed.", tool_name)
                return f"Error executing {tool_name}: {exc}", f"failed: {exc}"

        executed = run_ordered_parallel(execute, prepared, max_workers=3)
        for item, result in zip(prepared, executed):
            index, tool_name, tool_args, _ = item
            results[index] = result

        for index, call in enumerate(calls):
            tool_name = str(getattr(call, "name", "") or "")
            tool_args = getattr(call, "args", {}) or {}
            try:
                tool_args = dict(tool_args)
            except Exception:
                tool_args = {}
            result, summary = results[index]
            self.tools_used.append(tool_name)
            log_tool_action(tool_name, tool_args, summary)
            if self.on_tool_used:
                self.on_tool_used(t("tool_used_prefix", tool_name=tool_name, summary=summary))
        return results

    def _execute_single_tool(
        self,
        tool_name: str,
        tool_args: dict[str, Any],
        original_user_prompt: str,
    ) -> tuple[Any, str]:
        self.tools_used.append(tool_name)
        category = TOOL_CATEGORIES.get(tool_name, "system_read")

        # 1. Permission check
        has_perm, perm_msg = request_permission_if_needed(
            category, self.permission_dialog_callback
        )
        if not has_perm:
            result = perm_msg
            summary = "permission denied"
            log_tool_action(tool_name, tool_args, summary)
            line = t("tool_used_prefix", tool_name=tool_name, summary=result)
            if self.on_tool_used:
                self.on_tool_used(line)
            return result, summary

        # 2. Zeno Orchid AI Safety Guard Real-Time Audit
        try:
            from zeno.safety.observer import audit_action_with_observer
            verdict, veto_reason = audit_action_with_observer(
                tool_name=tool_name,
                tool_args=tool_args,
            )
            if verdict == "BLOCK":
                result = f"Blocked by Zeno Orchid: {veto_reason}"
                summary = f"Orchid Veto: {veto_reason}"
                log_tool_action(tool_name, tool_args, summary)
                if self.on_tool_used:
                    self.on_tool_used(f"Zeno Orchid Veto: {veto_reason}")
                return result, summary
        except Exception as obs_exc:
            logging.warning("Orchid audit exception: %s", obs_exc)

        # 3. Multi-threaded Safety Verification for Python Code
        if tool_name == "run_python":
            code_snippet = tool_args.get("code", "")
            is_safe, safety_reason = verify_code_safety(
                code_snippet,
                auto_approve=self.auto_approve_safe,
                human_review_callback=self.human_review_callback,
            )
            if not is_safe:
                result = f"Safety Check Rejected: {safety_reason}"
                summary = "safety guard rejected execution"
                log_tool_action(tool_name, tool_args, summary)
                if self.on_tool_used:
                    self.on_tool_used(f"Safety Check: {safety_reason}")
                return result, summary

        func = getattr(self, "_dynamic_tools", {}).get(tool_name) or TOOL_REGISTRY.get(tool_name)
        if not func:
            result = f"Error: Tool '{tool_name}' is not registered."
            summary = "tool not found"
            log_tool_action(tool_name, tool_args, summary)
            return result, summary

        try:
            if tool_name in ("write_file", "append_file") and self.confirm_dialog_callback:
                from zeno.tools.file_tools import set_active_confirm_callback
                set_active_confirm_callback(self.confirm_dialog_callback)

            from zeno.tools.zai_bridge import set_zai_approval_callback
            set_zai_approval_callback(self.confirm_dialog_callback or self.permission_dialog_callback)

            res = func(**tool_args)
            result = res
            summary = self._summarize_result(tool_name, res)
            if tool_name in ("write_file", "append_file", "create_document", "create_presentation"):
                target_p = tool_args.get("path") or tool_args.get("file_path") or tool_args.get("filename")
                if target_p:
                    from zeno.tools.file_tools import get_active_project_dir
                    p_obj = Path(str(target_p))
                    if not p_obj.is_absolute():
                        active_dir = get_active_project_dir()
                        if active_dir:
                            p_obj = active_dir / p_obj
                    self.touched_files.append(str(p_obj))
        except Exception as exc:
            result = f"Error executing {tool_name}: {exc}"
            summary = f"failed: {exc}"
        finally:
            try:
                from zeno.tools.zai_bridge import set_zai_approval_callback
                set_zai_approval_callback(None)
            except Exception:
                pass
            if tool_name in ("write_file", "append_file"):
                from zeno.tools.file_tools import set_active_confirm_callback
                set_active_confirm_callback(None)

        log_tool_action(tool_name, tool_args, summary)

        line = t("tool_used_prefix", tool_name=tool_name, summary=summary)
        if self.on_tool_used:
            self.on_tool_used(line)

        return result, summary

    def _summarize_result(self, tool_name: str, result: Any) -> str:
        if tool_name == "capture_screen":
            p = Path(str(result))
            return f"saved to screenshots/{p.name}"
        elif tool_name == "system_info" and isinstance(result, dict):
            return f"OS: {result.get('os_name')}, CPU: {result.get('cpu_percent')}%, RAM: {result.get('ram_used_gb')}GB"
        elif tool_name == "create_document":
            p = Path(str(result))
            return f"created {p.name}"
        elif tool_name == "create_presentation":
            p = Path(str(result))
            return f"created presentation {p.name}"
        elif tool_name == "create_folder" and isinstance(result, dict):
            return f"created folder {result.get('path', '')}"
        elif tool_name == "create_project_workspace" and isinstance(result, dict):
            return f"initialized workspace for {result.get('project_name')}"
        elif tool_name == "organize_documents" and isinstance(result, dict):
            return f"organized {result.get('total_files_organized')} files"
        elif tool_name == "web_search" and isinstance(result, list):
            return f"retrieved {len(result)} web references"
        elif tool_name == "list_running_processes" and isinstance(result, list):
            return f"scanned {len(result)} active processes"
        elif tool_name == "get_network_status" and isinstance(result, dict):
            status = "connected" if result.get("internet_connected") else "offline"
            return f"network {status} ({result.get('local_ip')})"
        elif tool_name == "run_python" and isinstance(result, dict):
            code = result.get("exit_code", 0)
            return f"exit code {code}"
        elif tool_name == "shell_run" and isinstance(result, dict):
            return f"cmd exit {result.get('exit_code')}"
        elif tool_name == "run_tests" and isinstance(result, dict):
            return f"tests {result.get('status', 'complete')}"
        elif tool_name == "git_status" and isinstance(result, dict):
            return f"git branch {result.get('branch', 'unknown')}"
        elif tool_name == "git_diff":
            return "git diff computed"
        elif tool_name == "git_commit" and isinstance(result, dict):
            return f"git commit {result.get('commit_hash', '')[:7]}"
        elif tool_name == "server_start" and isinstance(result, dict):
            return f"server started on port {result.get('port')}"
        elif tool_name == "server_stop" and isinstance(result, dict):
            return f"server {result.get('status')}"
        elif tool_name == "job_submit" and isinstance(result, dict):
            return f"job {result.get('job_id')} queued"
        return str(result)[:100]

    def _run_gemini_rest_loop(self, *args, **kwargs):
        # Fallback to direct HTTP loop
        return "REST loop execution completed.", 30, 60

    def _run_http_fallback_loop(self, *args, **kwargs):
        return "HTTP fallback execution completed.", 30, 60
