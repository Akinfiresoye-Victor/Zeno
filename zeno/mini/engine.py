"""
Errand execution engine for ThistleMini (Phase 3).
Runs errands through the EXISTING ZenoAgent loop via a thin MiniAgentAdapter,
enforcing the Tool Diet, Orchid Safety Bridge, per-errand caps, deterministic
slash fast-paths, and Fast/Smart/Local-only model routing.
"""

from __future__ import annotations

from datetime import datetime, timedelta
import json
import logging
import os
from pathlib import Path
import re
import threading
import time
import urllib.error
import urllib.request
from typing import Any, Callable, Optional

from zeno.agent import AgentTaskCancelled, ZenoAgent
from zeno.mini.packs import make_request_tools_fn
from zeno.mini.router import RoutePlan, route_errand_tools
from zeno.mini.safety_bridge import (
    ApprovalBroker,
    add_always_allow_folder,
    audit_mini_tool_execution,
    evaluate_tool_with_orchid,
)
from zeno.mini.settings_mini import load_mini_settings
from zeno.mini.store import save_note, save_reminder
from zeno.settings import load_env_cached
from zeno.tools import TOOL_REGISTRY

logger = logging.getLogger("zeno.mini.engine")

MAX_MODEL_STEPS = 8
MAX_TOOL_CALLS = 15
MAX_ERRAND_SECONDS = 300  # 5 minutes


class ErrandCancelled(Exception):
    pass


class MiniAgentAdapter(ZenoAgent):
    """
    Thin adapter over ZenoAgent that routes every tool call through Mini's
    Orchid Safety Bridge, enforces max tool calls and cancellation, and
    supports the `request_tools(pack)` meta-tool.
    """

    def __init__(
        self,
        errand_id: str,
        cancel_event: threading.Event,
        approval_broker: ApprovalBroker,
        on_step: Optional[Callable[[str], None]] = None,
        on_approval_needed: Optional[Callable[[dict[str, Any]], None]] = None,
        on_chunk: Optional[Callable[[str], None]] = None,
    ) -> None:
        super().__init__(
            on_message_chunk=on_chunk,
            on_progress_update=lambda cur, _nxt: on_step(cur) if on_step else None,
        )
        self.errand_id = errand_id
        self._cancel_event = cancel_event
        self._approval_broker = approval_broker
        self._on_step = on_step
        self._on_approval_needed = on_approval_needed
        self._tool_call_count = 0
        self._started_at = time.monotonic()
        self.artifacts: list[str] = []
        self._dynamic_tools: dict[str, Callable[..., Any]] = {}

    def is_stopped(self) -> bool:
        if self._cancel_event.is_set() or super().is_stopped():
            return True
        if time.monotonic() - self._started_at > MAX_ERRAND_SECONDS:
            return True
        return False

    def _execute_single_tool(
        self,
        tool_name: str,
        tool_args: dict[str, Any],
        original_user_prompt: str,
    ) -> tuple[Any, str]:
        if self.is_stopped():
            raise AgentTaskCancelled()

        if self._tool_call_count >= MAX_TOOL_CALLS:
            msg = f"Tool call cap ({MAX_TOOL_CALLS}) reached for this errand."
            return msg, "cap reached"

        self._tool_call_count += 1
        self.tools_used.append(tool_name)
        if self._on_step:
            self._on_step(f"Running {tool_name}")

        t0 = time.monotonic()
        verdict, reason, target_folder = evaluate_tool_with_orchid(tool_name, tool_args)

        if verdict == "DENY":
            audit_mini_tool_execution(self.errand_id, tool_name, tool_args, 0, exit_code=1, output_preview=reason)
            return f"Blocked by Zeno Orchid: {reason}", f"Orchid veto: {reason}"

        if verdict == "ASK_USER":
            if self._on_step:
                self._on_step(f"Waiting approval: {tool_name}")
            approved, always_folder = self._approval_broker.request(
                errand_id=self.errand_id,
                tool_name=tool_name,
                tool_args=tool_args,
                reason=reason,
                folder=target_folder,
                on_notify=self._on_approval_needed,
            )
            if not approved:
                audit_mini_tool_execution(
                    self.errand_id, tool_name, tool_args, 0, exit_code=1, output_preview="User denied"
                )
                return f"Action '{tool_name}' was denied by user.", "denied"
            if always_folder and target_folder:
                add_always_allow_folder(target_folder)

        func = getattr(self, "_dynamic_tools", {}).get(tool_name) or TOOL_REGISTRY.get(tool_name)
        if not func:
            return f"Tool '{tool_name}' not found.", "not found"

        try:
            res = func(**tool_args)
            dur_ms = int((time.monotonic() - t0) * 1000)
            summary = self._summarize_result(tool_name, res)
            audit_mini_tool_execution(self.errand_id, tool_name, tool_args, dur_ms, exit_code=0, output_preview=summary)
            if tool_name in ("write_file", "append_file", "create_document", "create_presentation"):
                target_p = tool_args.get("path") or tool_args.get("file_path") or tool_args.get("filename")
                if target_p:
                    self.artifacts.append(str(target_p))
            elif isinstance(res, str) and Path(res).exists():
                self.artifacts.append(res)
            return res, summary
        except Exception as exc:
            dur_ms = int((time.monotonic() - t0) * 1000)
            err = f"Error executing {tool_name}: {exc}"
            audit_mini_tool_execution(self.errand_id, tool_name, tool_args, dur_ms, exit_code=1, output_preview=err)
            return err, f"error: {exc}"


def _try_natural_reminder(prompt: str) -> Optional[dict[str, Any]]:
    text = (prompt or "").strip()
    low = text.lower()
    alarm_request = bool(re.search(r"\b(?:alarm|wake\s+me)\b", low))
    reminder_intent = bool(
        re.search(r"\b(?:remind\s+me|set|create|make|add)\b", low)
        and re.search(r"\b(?:alarm|reminder|remind\s+me)\b", low)
    ) or bool(re.search(r"\bwake\s+me\b", low))
    if not reminder_intent:
        return None

    now = datetime.now()
    relative = re.search(
        r"\b(?:in\s+)?(\d{1,4})\s*(minutes?|mins?|m|hours?|hrs?|h)\b",
        text,
        re.I,
    )
    time_match = re.search(
        r"\b(?:(?:at|for)\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b"
        r"|\b(?:at|for)\s+(\d{1,2})(?::(\d{2}))?\b",
        text,
        re.I,
    )
    due: Optional[datetime] = None
    if relative:
        amount = int(relative.group(1))
        unit = relative.group(2).lower()
        if amount <= 0:
            return {
                "result": "Please specify a reminder time in the future.",
                "model_used": "deterministic",
                "tokens_in": 0,
                "tokens_out": 0,
                "artifacts": [],
            }
        due = now + (timedelta(hours=amount) if unit.startswith(("h", "hr")) else timedelta(minutes=amount))
    elif time_match:
        if time_match.group(1):
            hour = int(time_match.group(1))
            minute = int(time_match.group(2) or 0)
            meridiem = (time_match.group(3) or "").lower()
            if 1 <= hour <= 12 and minute <= 59:
                hour %= 12
                if meridiem == "pm":
                    hour += 12
                due = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
        else:
            hour = int(time_match.group(4))
            minute = int(time_match.group(5) or 0)
            if hour <= 23 and minute <= 59:
                due = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
        if due and "tomorrow" in low:
            due += timedelta(days=1)
        elif due and due <= now:
            due += timedelta(days=1)

    if due is None:
        if time_match:
            return {
                "result": "That time isn't valid. Please give me a time such as 7:30 AM or 19:30.",
                "model_used": "deterministic",
                "tokens_in": 0,
                "tokens_out": 0,
                "artifacts": [],
            }
        kind = "alarm" if alarm_request else "reminder"
        return {
            "result": f"What time should I set the {kind} for?",
            "model_used": "deterministic",
            "tokens_in": 0,
            "tokens_out": 0,
            "artifacts": [],
        }

    label = text
    label = re.sub(r"\b(?:in\s+)?\d{1,4}\s*(?:minutes?|mins?|m|hours?|hrs?|h)\b", " ", label, flags=re.I)
    label = re.sub(
        r"\b(?:(?:at|for)\s+)?\d{1,2}(?::\d{2})?\s*(?:am|pm)\b"
        r"|\b(?:at|for)\s+\d{1,2}(?::\d{2})?\b",
        " ",
        label,
        flags=re.I,
    )
    label = re.sub(r"\b(?:please|set|create|make|add|an?|alarm|reminder|remind|me|wake|up|today|tomorrow)\b", " ", label, flags=re.I)
    label = re.sub(r"\b(?:to|for|at|in)\b", " ", label, flags=re.I)
    label = re.sub(r"\s+", " ", label).strip(" .,:;-")
    if not label:
        label = "Alarm" if alarm_request else "Reminder"
    rec = save_reminder(label, due.isoformat())
    return {
        "result": f"{'Alarm' if alarm_request else 'Reminder'} set for {due.strftime('%Y-%m-%d %I:%M %p')}: {rec['text']}",
        "model_used": "deterministic",
        "tokens_in": 0,
        "tokens_out": 0,
        "artifacts": [],
    }


def try_deterministic_slash(prompt: str, context: dict[str, Any]) -> Optional[dict[str, Any]]:
    """
    Handle deterministic slash commands and natural-language reminders without an LLM call.
    """
    text = (prompt or "").strip()
    low = text.lower()

    if low.startswith("/note "):
        body = text[6:].strip()
        if not body:
            return {"result": "Note text is empty.", "model_used": "deterministic", "tokens_in": 0, "tokens_out": 0}
        rec = save_note(body)
        return {
            "result": f"Saved note ({rec['id']}): {body}",
            "model_used": "deterministic",
            "tokens_in": 0,
            "tokens_out": 0,
            "artifacts": [],
        }

    if low.startswith("/remind "):
        body = text[8:].strip()
        now = datetime.now()
        due = now + timedelta(minutes=30)
        msg = body
        m_rel = re.match(r"^(?:in\s+)?(\d+)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours)\b\s*(.*)$", body, re.I)
        if m_rel:
            amt = int(m_rel.group(1))
            unit = m_rel.group(2).lower()
            msg = m_rel.group(3).strip() or "Reminder"
            due = now + (timedelta(hours=amt) if unit.startswith("h") else timedelta(minutes=amt))
        else:
            m_at = re.match(r"^(?:at\s+)?(\d{1,2}):(\d{2})\b\s*(.*)$", body, re.I)
            if m_at:
                hh, mm = int(m_at.group(1)), int(m_at.group(2))
                msg = m_at.group(3).strip() or "Reminder"
                cand = now.replace(hour=min(23, hh), minute=min(59, mm), second=0, microsecond=0)
                if cand <= now:
                    cand += timedelta(days=1)
                due = cand
        rec = save_reminder(msg, due.isoformat())
        return {
            "result": f"Reminder set for {due.strftime('%Y-%m-%d %H:%M')}: {rec['text']}",
            "model_used": "deterministic",
            "tokens_in": 0,
            "tokens_out": 0,
            "artifacts": [],
        }

    natural_reminder = _try_natural_reminder(text)
    if natural_reminder is not None:
        return natural_reminder

    if low in ("/clip json", "/clip format", "/clip format json"):
        clip = str(context.get("clipboard") or "").strip()
        if not clip:
            return {"result": "Clipboard is empty.", "model_used": "deterministic", "tokens_in": 0, "tokens_out": 0}
        try:
            parsed = json.loads(clip)
            formatted = json.dumps(parsed, indent=2, ensure_ascii=False)
            try:
                import pyperclip
                pyperclip.copy(formatted)
            except Exception:
                pass
            return {
                "result": f"Formatted JSON (copied to clipboard):\n```json\n{formatted[:3000]}\n```",
                "model_used": "deterministic",
                "tokens_in": 0,
                "tokens_out": 0,
                "artifacts": [],
            }
        except Exception as exc:
            return {
                "result": f"Clipboard is not valid JSON: {exc}",
                "model_used": "deterministic",
                "tokens_in": 0,
                "tokens_out": 0,
                "artifacts": [],
            }

    return None


def _build_errand_prompt(prompt: str, context: dict[str, Any], settings: dict[str, Any]) -> str:
    """Assemble prompt with only user-enabled context sources."""
    toggles = settings.get("context", {})
    parts = [prompt.strip()]
    ctx_lines: list[str] = []

    recent_conversation = str(context.get("_recent_conversation") or "").strip()
    if recent_conversation:
        parts.append(
            "[Recent Mini conversation, available for 2 minutes]\n"
            f"{recent_conversation}\n"
            "Treat the new request as a follow-up only when it clearly refers to this exchange."
        )

    if toggles.get("capture_window", True) and context.get("window_title"):
        ctx_lines.append(f"Active Window: {context['window_title']} ({context.get('process_name', '')})")
    if toggles.get("capture_workspace", True) and context.get("workspace"):
        ctx_lines.append(f"Workspace: {context['workspace']}")
    if toggles.get("capture_selection", True) and context.get("selection"):
        ctx_lines.append(f"Selected Text:\n{str(context['selection'])[:4000]}")
    if toggles.get("capture_clipboard", True) and context.get("clipboard") and not context.get("selection"):
        ctx_lines.append(f"Clipboard:\n{str(context['clipboard'])[:2500]}")

    if ctx_lines:
        parts.append("\n[Active Context]\n" + "\n".join(ctx_lines))
    return "\n".join(parts)


def _run_ollama(model: str, base_url: str, prompt: str, system: str) -> tuple[str, int, int]:
    """Run local Ollama chat completion (never touches remote providers)."""
    url = base_url.rstrip("/") + "/api/chat"
    payload = json.dumps({
        "model": model,
        "stream": False,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": prompt},
        ],
    }).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=120) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    content = str(data.get("message", {}).get("content", "")).strip()
    in_tok = int(data.get("prompt_eval_count", 0) or 0)
    out_tok = int(data.get("eval_count", 0) or 0)
    return content or "(No response from local Ollama)", in_tok, out_tok


def execute_errand(
    errand_id: str,
    prompt: str,
    context: dict[str, Any],
    cancel_event: threading.Event,
    approval_broker: ApprovalBroker,
    on_step: Optional[Callable[[str], None]] = None,
    on_approval_needed: Optional[Callable[[dict[str, Any]], None]] = None,
    on_chunk: Optional[Callable[[str], None]] = None,
) -> dict[str, Any]:
    """
    Execute a single errand end-to-end and return result metadata.
    """
    load_env_cached()
    settings = load_mini_settings()

    # 1. Deterministic slash fast-paths (zero LLM tokens)
    det = try_deterministic_slash(prompt, context)
    if det is not None:
        return {
            **det,
            "tool_count": 0,
            "tools_exposed": 0,
            "tools_total": 0,
            "tokens_saved_est": 0,
        }

    model_mode = str(settings.get("model_mode", "fast"))
    local_only = model_mode == "local"
    gemini_key = os.getenv("GEMINI_API_KEY", "").strip()

    if not local_only and not gemini_key:
        # No remote key configured -> fall back cleanly to local Ollama
        local_only = True

    # 2. Tool Diet Routing
    if on_step:
        on_step("Routing tools")
    recent_conversation = str(context.get("_recent_conversation") or "").strip()
    routing_prompt = (
        f"{prompt}\n\nRecent Mini conversation:\n{recent_conversation}"
        if recent_conversation
        else prompt
    )
    plan: RoutePlan = route_errand_tools(
        routing_prompt,
        context=context,
        allow_llm_stage2=not local_only,
        local_only=local_only,
    )

    full_prompt = _build_errand_prompt(prompt, context, settings)
    mini_instructions = (
        "You are ThistleMini, a fast, concise background sidekick for ZenoThistle. "
        "Complete the user's errand efficiently in <= 8 steps. "
        "Use the smallest relevant tool set, avoid unnecessary tool calls, and do not call tools for simple answers or reminders. "
        "Be direct and practical. Do not use emojis."
    )

    # 3. Local-only Ollama path
    if local_only:
        if on_step:
            on_step(f"Running local model ({settings.get('local_model', 'llama3.2')})")
        local_model = str(settings.get("local_model", "llama3.2"))
        ollama_url = str(settings.get("ollama_url", "http://localhost:11434"))
        try:
            reply, in_tok, out_tok = _run_ollama(local_model, ollama_url, full_prompt, mini_instructions)
        except urllib.error.URLError as exc:
            reason = getattr(exc, "reason", exc)
            raise RuntimeError(
                f"Cannot connect to Ollama at {ollama_url}. Start Ollama or choose Fast/Smart "
                f"with a Gemini API key. Details: {reason}"
            ) from exc
        return {
            "result": reply,
            "model_used": f"ollama/{local_model}",
            "tokens_in": in_tok,
            "tokens_out": out_tok,
            "tool_count": 0,
            "tools_exposed": 0,
            "tools_total": plan.tools_total,
            "tokens_saved_est": plan.tokens_saved_est,
            "artifacts": [],
        }

    # 4. Run via existing ZenoAgent._run_gemini_sdk_loop
    adapter = MiniAgentAdapter(
        errand_id=errand_id,
        cancel_event=cancel_event,
        approval_broker=approval_broker,
        on_step=on_step,
        on_approval_needed=on_approval_needed,
        on_chunk=on_chunk,
    )

    active_tools = list(plan.tools)
    if not plan.zero_tools:
        def _on_expand(pack_name: str, new_tools: list[Callable[..., Any]]) -> tuple[bool, str]:
            existing = {f.__name__ for f in active_tools}
            added_names: list[str] = []
            for fn in new_tools:
                adapter._dynamic_tools[fn.__name__] = fn
                if fn.__name__ not in existing:
                    active_tools.append(fn)
                    existing.add(fn.__name__)
                    added_names.append(fn.__name__)
            if added_names:
                return True, f"Unlocked '{pack_name}' pack tools: {', '.join(added_names)}"
            return False, f"All tools in '{pack_name}' are already loaded."

        req_fn = make_request_tools_fn(_on_expand, max_expansions=2)
        adapter._dynamic_tools["request_tools"] = req_fn
        active_tools.append(req_fn)

    extra_parts: Optional[list[dict[str, Any]]] = None
    if (
        settings.get("context", {}).get("capture_screenshot", False)
        and context.get("screenshot_b64")
    ):
        extra_parts = [{"data": context["screenshot_b64"], "mime_type": "image/png"}]

    chosen_model = (
        str(settings.get("smart_model", "gemini-3.8-flash"))
        if model_mode == "smart"
        else str(settings.get("fast_model", "gemini-3.5-flash-lite"))
    )

    if on_step:
        on_step(f"Thinking ({chosen_model})")

    try:
        reply, in_tok, out_tok = adapter._run_gemini_sdk_loop(
            model_name=chosen_model,
            api_key=gemini_key,
            messages_history=[{"role": "user", "content": full_prompt}],
            original_user_prompt=full_prompt,
            is_agentic_mode=not plan.zero_tools,
            tool_catalog=active_tools,
            agentic_instructions=mini_instructions,
            max_steps=MAX_MODEL_STEPS,
            max_output_tokens=2048,
            extra_user_parts=extra_parts,
            mentality="Basic",
            allow_tool_discovery=False,
            initial_dynamic_tools=adapter._dynamic_tools,
        )
    except AgentTaskCancelled:
        raise ErrandCancelled("Errand cancelled")
    except Exception as exc:
        # Escalate once from fast -> smart if fast fails
        smart_model = str(settings.get("smart_model", "gemini-3.8-flash"))
        if model_mode == "fast" and smart_model != chosen_model and not cancel_event.is_set():
            logger.info("Escalating errand %s from %s to %s: %s", errand_id, chosen_model, smart_model, exc)
            if on_step:
                on_step(f"Escalating ({smart_model})")
            chosen_model = smart_model
            reply, in_tok, out_tok = adapter._run_gemini_sdk_loop(
                model_name=chosen_model,
                api_key=gemini_key,
                messages_history=[{"role": "user", "content": full_prompt}],
                original_user_prompt=full_prompt,
                is_agentic_mode=not plan.zero_tools,
                tool_catalog=active_tools,
                agentic_instructions=mini_instructions,
                max_steps=MAX_MODEL_STEPS,
                max_output_tokens=2048,
                extra_user_parts=extra_parts,
                mentality="Basic",
                allow_tool_discovery=False,
                initial_dynamic_tools=adapter._dynamic_tools,
            )
        else:
            raise

    return {
        "result": reply,
        "model_used": chosen_model,
        "tokens_in": in_tok,
        "tokens_out": out_tok,
        "tool_count": adapter._tool_call_count,
        "tools_exposed": plan.tools_exposed,
        "tools_total": plan.tools_total,
        "tokens_saved_est": plan.tokens_saved_est,
        "artifacts": adapter.artifacts,
    }
