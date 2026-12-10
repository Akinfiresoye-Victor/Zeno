"""
Tiered local-model orchestration for ZenoThistle's Ollama integration.

Implements Ollambo's optimization techniques spread across Zeno's 4 performance
tiers (`low`, `medium`, `high`, `ultra`) so even `low` is fast, stable, and
genuinely useful without starving system memory:
- Bucketed, sticky `num_ctx` sizing (prevents silent model reloads)
- Heuristic + sticky prompt routing (chat / code / hybrid) with zero extra calls
- Content-aware token estimation with per-model EMA calibration
- Hysteresis context compaction (75% -> 50%/45%) with extractive recap
- Cache-friendly prompt ordering & message sanitization
- Proactive warm-up & old-model unload (`keep_alive=0`) on model switch
- Truncation continuation (`done_reason == "length"`) with overlap dedup
- Per-request timing metrics & `/api/ps` VRAM offload inspection
"""

from __future__ import annotations

import json
import logging
import re
import urllib.request
from typing import Any, Optional

logger = logging.getLogger("zeno.ollama.orchestrator")

CONTEXT_BUCKETS: tuple[int, ...] = (2048, 4096, 8192, 12288, 16384, 24576, 32768)

_CODE_FENCE_RE = re.compile(r"```|\b(def|class|import|from|function|const|let|var|return|async|await)\b")
_FILE_EXT_RE = re.compile(r"\b[\w./\\-]+\.(?:py|ts|tsx|js|jsx|json|css|html|rs|go|java|cpp|c|sh|sql|md)\b", re.IGNORECASE)
_STACK_TRACE_RE = re.compile(r"(Traceback \(most recent call last\)|Error:|Exception:|at line \d+|:\d+:\d+)", re.IGNORECASE)
_CODE_VERBS_RE = re.compile(
    r"\b(implement|refactor|fix|debug|write a (?:function|script|class|test)|add a test|compile|build|patch|lint|typecheck)\b",
    re.IGNORECASE,
)
_CHAT_VERBS_RE = re.compile(
    r"\b(explain|why|compare|summarize|summarise|brainstorm|what is|how does|overview|pros and cons)\b",
    re.IGNORECASE,
)
_PRONOUN_FOLLOWUP_RE = re.compile(
    r"\b(it|that|this|those|them|continue|again|more|same|next|now)\b",
    re.IGNORECASE,
)
_CONSTRAINT_RE = re.compile(
    r"\b(must|never|always|don't|do not|only|use |avoid|keep |offline|without)\b",
    re.IGNORECASE,
)
_CODE_BLOCK_STRIP_RE = re.compile(r"```(\w*)\n[\s\S]*?```", re.MULTILINE)


def pick_num_ctx_bucket(
    desired_ctx: int,
    specs: Optional[dict[str, Any]] = None,
    model_info: Optional[dict[str, Any]] = None,
    mode_cap: int = 32768,
) -> int:
    """Round down to a stable `num_ctx` bucket that fits within memory & mode_cap."""
    cap = min(int(desired_ctx), int(mode_cap))
    if model_info:
        reported_limit = int(model_info.get("context_length") or 0)
        if reported_limit > 0:
            cap = min(cap, reported_limit)

    specs = specs or {}
    ram_total_gb = float(specs.get("ram_total_gb") or 8.0)
    vram_gb = float(specs.get("gpu_vram_gb") or 0.0)
    has_gpu = bool(specs.get("has_dedicated_gpu"))
    avail_gb = float(specs.get("ram_available_gb") or max(2.0, ram_total_gb * 0.55))

    model_size_gb = float((model_info or {}).get("size_gb") or 0.0)
    # Approximate KV cache + compute headroom in GB per 1K context tokens
    # (~0.125 GB per 1K tokens for 7-8B f16; smaller models use less).
    kv_gb_per_1k = 0.08 if model_size_gb <= 2.5 else (0.13 if model_size_gb <= 6.0 else 0.20)
    memory_budget_gb = vram_gb if (has_gpu and vram_gb >= model_size_gb + 0.5) else avail_gb
    os_headroom_gb = 0.4 if (has_gpu and vram_gb >= model_size_gb + 0.5) else max(1.2, ram_total_gb * 0.12)

    chosen = CONTEXT_BUCKETS[0]
    for b in CONTEXT_BUCKETS:
        if b > cap:
            break
        if model_size_gb > 0:
            est_total = model_size_gb + (b / 1024.0) * kv_gb_per_1k + os_headroom_gb
            if est_total > memory_budget_gb and b > 2048:
                continue
        chosen = b
    return chosen


def classify_prompt_route(prompt: str, last_route: str = "chat") -> str:
    """
    Zero-cost heuristic + sticky prompt router.
    Returns 'chat', 'code', or 'hybrid'.
    """
    text = (prompt or "").strip()
    if not text:
        return last_route if last_route in ("chat", "code", "hybrid") else "chat"

    code_score = 0
    chat_score = 0

    if _CODE_FENCE_RE.search(text):
        code_score += 3
    if _FILE_EXT_RE.search(text):
        code_score += 2
    if _STACK_TRACE_RE.search(text):
        code_score += 2
    if _CODE_VERBS_RE.search(text):
        code_score += 2
    if _CHAT_VERBS_RE.search(text):
        chat_score += 2

    words = text.split()
    # Sticky follow-ups ("now add error handling", "why did that fail?")
    if len(words) <= 7 and code_score == 0 and chat_score == 0 and _PRONOUN_FOLLOWUP_RE.search(text):
        return last_route if last_route in ("chat", "code", "hybrid") else "chat"

    if code_score >= 2 and chat_score >= 2:
        return "hybrid"
    if code_score >= chat_score + 2:
        return "code"
    if chat_score >= code_score + 2:
        return "chat"
    if code_score == 0 and chat_score == 0:
        return last_route if last_route in ("chat", "code", "hybrid") else "chat"
    return "hybrid" if (code_score > 0 and chat_score > 0) else ("code" if code_score > chat_score else "chat")


def get_task_generation_options(route: str, base_options: dict[str, Any]) -> dict[str, Any]:
    """Tune temperature and repeat_penalty per route while keeping `num_ctx` sticky."""
    opts = dict(base_options)
    base_temp = float(opts.get("temperature", 0.7))
    base_rep = float(opts.get("repeat_penalty", 1.05))
    if route == "code":
        opts["temperature"] = round(min(base_temp, 0.2), 2)
        opts["repeat_penalty"] = round(min(base_rep, 1.03), 2)
    elif route == "hybrid":
        opts["temperature"] = round(min(base_temp, 0.35), 2)
        opts["repeat_penalty"] = round(min(base_rep, 1.05), 2)
    else:
        opts["temperature"] = round(base_temp, 2)
        opts["repeat_penalty"] = round(max(base_rep, 1.08), 2)
    return opts


def estimate_tokens(text: str, ratio: float = 1.0) -> int:
    """Content-aware token estimator calibrated by per-model EMA ratio."""
    if not text:
        return 0
    n = len(text)
    non_ascii = sum(1 for ch in text[:512] if ord(ch) > 127)
    sample_len = min(n, 512)
    if sample_len > 0 and (non_ascii / sample_len) > 0.30:
        chars_per_tok = 1.8
    elif "```" in text or text.count("{") + text.count(";") + text.count("def ") >= 3:
        chars_per_tok = 3.0
    else:
        chars_per_tok = 4.0
    est = (n / chars_per_tok) * max(0.5, min(2.0, ratio))
    return max(1, int(round(est)))


def update_token_ratio(prev_ratio: float, estimated_tokens: int, actual_prompt_tokens: int) -> float:
    """Update per-model EMA ratio when server reports prompt_eval_count."""
    if estimated_tokens <= 0 or actual_prompt_tokens <= 0:
        return prev_ratio
    observed = actual_prompt_tokens / float(estimated_tokens)
    observed = max(0.5, min(2.0, observed))
    return round(0.2 * observed + 0.8 * prev_ratio, 4)


def _summarize_old_turns_extractive(turns: list[dict[str, Any]], max_chars: int = 900) -> str:
    """
    Build a compact extractive recap of older turns:
    preserves constraints, file paths, identifiers, and short outcomes,
    while replacing inlined code blocks with a compact pointer.
    """
    facts: list[str] = []
    for msg in turns:
        role = "User" if msg.get("role") == "user" else "Assistant"
        raw = str(msg.get("content") or "").strip()
        if not raw:
            continue
        # Replace code blocks with compact pointers instead of inlining code
        cleaned = _CODE_BLOCK_STRIP_RE.sub(
            lambda m: f"[{m.group(1) or 'code'} block omitted]",
            raw,
        )
        lines = [ln.strip() for ln in cleaned.splitlines() if ln.strip()]
        picked: list[str] = []
        for ln in lines:
            if _CONSTRAINT_RE.search(ln) or _FILE_EXT_RE.search(ln) or _STACK_TRACE_RE.search(ln):
                picked.append(ln[:160])
            if len(picked) >= 2:
                break
        if not picked and lines:
            picked.append(lines[0][:140])
        if picked:
            facts.append(f"- {role}: {' | '.join(picked)}")

    recap = "\n".join(facts)
    if len(recap) > max_chars:
        recap = recap[: max_chars - 3].rstrip() + "..."
    return recap


def compact_messages_with_hysteresis(
    messages: list[dict[str, Any]],
    num_ctx: int,
    num_predict: int,
    trigger_ratio: float = 0.75,
    target_ratio: float = 0.50,
    keep_recent: int = 4,
    token_ratio: float = 1.0,
) -> tuple[list[dict[str, Any]], bool, str]:
    """
    Sanitize messages to {role, content} (+ images on last user msg) and apply
    hysteresis compaction (trigger at 75%, compact down to ~45-50%) so Ollama's
    KV prefix cache stays warm across turns.
    """
    sanitized: list[dict[str, Any]] = []
    for idx, m in enumerate(messages):
        role = str(m.get("role") or "user")
        content = str(m.get("content") or "")
        entry: dict[str, Any] = {"role": role, "content": content}
        if idx == len(messages) - 1 and m.get("images"):
            entry["images"] = m["images"]
        sanitized.append(entry)

    reserved_output = min(int(num_predict), int(0.25 * num_ctx))
    safety_margin = max(64, int(0.03 * num_ctx))
    usable = max(512, num_ctx - reserved_output - safety_margin)

    def _msg_tokens(msgs: list[dict[str, Any]]) -> int:
        return sum(estimate_tokens(str(x.get("content") or ""), token_ratio) + 6 for x in msgs)

    total_est = _msg_tokens(sanitized)
    if total_est < int(trigger_ratio * usable):
        return sanitized, False, ""

    system_msgs = [m for m in sanitized if m["role"] == "system"]
    dialogue = [m for m in sanitized if m["role"] != "system"]
    if len(dialogue) <= keep_recent + 1:
        return sanitized, False, ""

    # Keep newest `keep_recent` messages + latest user message
    split_idx = max(1, len(dialogue) - keep_recent)
    older = dialogue[:split_idx]
    recent = dialogue[split_idx:]

    recap_cap_chars = max(320, min(1800, int(0.08 * num_ctx * 3.5)))
    recap_text = _summarize_old_turns_extractive(older, max_chars=recap_cap_chars)
    recap_msg = (
        [{"role": "system", "content": f"Earlier conversation summary:\n{recap_text}"}]
        if recap_text
        else []
    )

    compacted = system_msgs + recap_msg + recent
    # If still above target_ratio * usable, trim oldest non-final recent turns
    target_tokens = int(target_ratio * usable)
    while len(recent) > 1 and _msg_tokens(compacted) > target_tokens:
        recent.pop(0)
        compacted = system_msgs + recap_msg + recent

    return compacted, True, recap_text


def merge_continuation(partial: str, continuation: str) -> str:
    """Join a `done_reason == 'length'` continuation while removing up to 50-char overlap."""
    if not partial:
        return continuation or ""
    if not continuation:
        return partial
    max_overlap = min(50, len(partial), len(continuation))
    for k in range(max_overlap, 0, -1):
        if partial.endswith(continuation[:k]):
            return partial + continuation[k:]
    return partial + continuation


def compute_ollama_metrics(chunk: dict[str, Any], num_ctx: int) -> dict[str, Any]:
    """Extract timing & throughput telemetry from Ollama's final response chunk."""
    load_ns = int(chunk.get("load_duration") or 0)
    prompt_count = int(chunk.get("prompt_eval_count") or 0)
    prompt_ns = int(chunk.get("prompt_eval_duration") or 0)
    eval_count = int(chunk.get("eval_count") or 0)
    eval_ns = int(chunk.get("eval_duration") or 0)
    total_ns = int(chunk.get("total_duration") or 0)

    prefill_tps = round(prompt_count / (prompt_ns / 1e9), 1) if prompt_ns > 0 and prompt_count > 0 else 0.0
    decode_tps = round(eval_count / (eval_ns / 1e9), 1) if eval_ns > 0 and eval_count > 0 else 0.0
    context_use = round(prompt_count / float(num_ctx), 3) if num_ctx > 0 and prompt_count > 0 else 0.0

    return {
        "load_ms": round(load_ns / 1e6, 1),
        "total_ms": round(total_ns / 1e6, 1),
        "prompt_eval_count": prompt_count,
        "eval_count": eval_count,
        "prefill_tps": prefill_tps,
        "decode_tps": decode_tps,
        "context_use": context_use,
        "num_ctx": num_ctx,
        "done_reason": str(chunk.get("done_reason") or "stop"),
    }


def unload_ollama_model(model: str, host: str) -> bool:
    """Immediately unload a previously loaded Ollama model (`keep_alive=0`)."""
    clean = model[7:] if model.lower().startswith("ollama:") else model
    if not clean:
        return False
    url = f"{host.rstrip('/')}/api/chat"
    body = json.dumps({"model": clean, "messages": [], "keep_alive": 0, "stream": False}).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=5.0) as resp:
            resp.read()
        return True
    except Exception as exc:
        logger.debug("Could not unload Ollama model %s: %s", clean, exc)
        return False


def warmup_ollama_model(model: str, host: str, num_ctx: int, keep_alive: str = "3m") -> bool:
    """Proactively load an Ollama model with its sticky `num_ctx` before the first message."""
    clean = model[7:] if model.lower().startswith("ollama:") else model
    if not clean:
        return False
    url = f"{host.rstrip('/')}/api/chat"
    body = json.dumps(
        {
            "model": clean,
            "messages": [],
            "keep_alive": keep_alive,
            "stream": False,
            "options": {"num_ctx": int(num_ctx)},
        }
    ).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=30.0) as resp:
            resp.read()
        return True
    except Exception as exc:
        logger.debug("Could not warm up Ollama model %s: %s", clean, exc)
        return False


def get_running_model_vram_status(host: str, model: str) -> dict[str, Any]:
    """Query `/api/ps` to check whether the active model is 100% on GPU or partially spilled to CPU."""
    clean = model[7:] if model.lower().startswith("ollama:") else model
    url = f"{host.rstrip('/')}/api/ps"
    req = urllib.request.Request(url, headers={"Accept": "application/json"}, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=2.5) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="replace"))
        for item in data.get("models") or []:
            name = str(item.get("name") or item.get("model") or "")
            if name == clean or name.split(":")[0] == clean.split(":")[0]:
                size = int(item.get("size") or 0)
                vram = int(item.get("size_vram") or 0)
                pct = round((vram / float(size)) * 100.0, 1) if size > 0 else 0.0
                return {
                    "loaded": True,
                    "size_bytes": size,
                    "size_vram_bytes": vram,
                    "vram_percent": pct,
                    "partial_cpu_offload": size > 0 and 0 < vram < size,
                }
    except Exception:
        pass
    return {"loaded": False, "size_bytes": 0, "size_vram_bytes": 0, "vram_percent": 0.0, "partial_cpu_offload": False}
