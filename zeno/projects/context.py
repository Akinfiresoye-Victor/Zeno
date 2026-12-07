from __future__ import annotations

from pathlib import Path
from typing import Any
import datetime
import logging

from .store import ProjectStore
from .retrieval import ProjectRetrieval
from .ingestion import estimate_tokens
from zeno.ultra.flags import enabled

logger = logging.getLogger("zeno.projects.context")


def build_project_context(project_id: str, user_message: str, model_info: dict[str, Any] | None = None,
                          store: ProjectStore | None = None) -> dict[str, Any]:
    store = store or ProjectStore()
    project = store.get_project(project_id)
    if not project:
        return {"system_prompt_addendum": "", "extra_tools": [], "workspace_override": None, "mode": "off"}
    model_info = model_info or {}
    context_window = int(model_info.get("context_window") or 128000)
    knowledge = store.list_knowledge(project_id)
    knowledge_tokens = sum(int(item.get("token_estimate") or 0) for item in knowledge)
    threshold = float(project.get("knowledge_mode_threshold") or 0.40)
    override = str(project.get("knowledge_mode") or "auto").lower()
    knowledge_budget = min(6000, max(256, int(context_window * 0.05)))
    full_threshold = min(knowledge_budget, int(context_window * threshold))
    mode = "FULL" if override == "full" else "RETRIEVAL" if override == "retrieval" else (
        "FULL" if knowledge_tokens <= full_threshold else "RETRIEVAL"
    )

    parts: list[str] = []
    static_parts: list[str] = ["PROJECT CONTEXT"]
    dynamic_parts: list[str] = []
    parts.append("PROJECT CONTEXT")
    instruction_template = str(project.get("instructions") or "").replace(
        "{{project_name}}", str(project.get("name") or "")
    )
    today = datetime.datetime.now().strftime("%Y-%m-%d")
    instructions = instruction_template.replace("{{today}}", today)
    if instructions:
        parts.append("[PROJECT INSTRUCTIONS]\n" + instructions)
        static_instructions = instruction_template.replace("{{today}}", "the current date")
        static_parts.append("[PROJECT INSTRUCTIONS]\n" + static_instructions)
        if "{{today}}" in instruction_template:
            dynamic_parts.append(f"[Current date: {today}]")
    memory_budget = min(8192, max(512, int(context_window * 0.08)))
    project_budget = int(memory_budget * 0.70)
    global_budget = memory_budget - project_budget

    def fit_memory(text: str, budget: int) -> str:
        if estimate_tokens(text) <= budget:
            return text
        low, high = 0, len(text)
        while low < high:
            middle = (low + high + 1) // 2
            if estimate_tokens(text[:middle]) <= budget:
                low = middle
            else:
                high = middle - 1
        return text[:low].rstrip()

    retrieval_hits: list[dict[str, Any]] = []
    readers: list[tuple[str, Any]] = [
        ("recent", lambda: store.read_recent_context(project_id))
        if model_info.get("include_recent", True)
        else ("recent", lambda: ""),
        ("project_memory", lambda: store.read_memory(project_id)),
        ("auto_memory", lambda: store.read_auto_memory(project_id)),
    ]
    if project.get("use_global_memory", True):
        def read_global_memory() -> str:
            try:
                from zeno.memory import format_memory_for_prompt
                return format_memory_for_prompt()
            except Exception as exc:
                logger.warning("Could not load general memory for project context: %s", exc)
                return ""
        readers.append(("global_memory", read_global_memory))
    if mode != "FULL":
        def read_project_retrieval() -> list[dict[str, Any]]:
            timing = model_info.get("_ultra_timing")
            if timing is not None:
                timing.start_stage("retrieval")
            try:
                return ProjectRetrieval(store).search(project_id, user_message, k=6)
            finally:
                if timing is not None:
                    timing.end_stage("retrieval")
        readers.append((
            "retrieval",
            read_project_retrieval,
        ))
    if enabled("project_cache"):
        from zeno.ultra.pipeline import run_ordered_parallel
        try:
            read_results = run_ordered_parallel(lambda index: readers[index][1](), list(range(len(readers))))
        except Exception:
            logger.exception("Parallel project context lookup failed; retrying sequentially.")
            read_results = [reader() for _, reader in readers]
    else:
        read_results = [reader() for _, reader in readers]
    source_values = dict(zip((name for name, _ in readers), read_results))
    recent_source = str(source_values.get("recent") or "")
    recent_budget = min(256, project_budget // 4) if recent_source else 0
    durable_project_budget = project_budget - recent_budget
    project_memory = fit_memory(str(source_values.get("project_memory") or ""), durable_project_budget)
    remaining_project_budget = max(0, durable_project_budget - estimate_tokens(project_memory))
    auto_memory = fit_memory(str(source_values.get("auto_memory") or ""), remaining_project_budget)
    recent_context = fit_memory(recent_source, recent_budget)
    if project_memory:
        parts.append("[PROJECT MEMORY — 70% OF MEMORY CONTEXT]\n" + project_memory)
        dynamic_parts.append("[PROJECT MEMORY — 70% OF MEMORY CONTEXT]\n" + project_memory)
    if auto_memory:
        if not project_memory:
            parts.append("[PROJECT MEMORY — 70% OF MEMORY CONTEXT]")
            dynamic_parts.append("[PROJECT MEMORY — 70% OF MEMORY CONTEXT]")
        parts.append("[PROJECT AUTO-MEMORY]\n" + auto_memory)
        dynamic_parts.append("[PROJECT AUTO-MEMORY]\n" + auto_memory)
    if recent_context:
        if not project_memory and not auto_memory:
            parts.append("[PROJECT MEMORY — 70% OF MEMORY CONTEXT]")
            dynamic_parts.append("[PROJECT MEMORY — 70% OF MEMORY CONTEXT]")
        parts.append("[LATEST PROJECT EXCHANGE]\n" + recent_context)
        dynamic_parts.append("[LATEST PROJECT EXCHANGE]\n" + recent_context)
    if project.get("use_global_memory", True):
        global_memory = fit_memory(str(source_values.get("global_memory") or ""), global_budget)
        if global_memory:
            parts.append("[GENERAL MEMORY — 30% OF MEMORY CONTEXT]\n" + global_memory)
            dynamic_parts.append("[GENERAL MEMORY — 30% OF MEMORY CONTEXT]\n" + global_memory)

    extra_tools: list[Any] = []
    if mode == "FULL":
        manifest: list[str] = []
        remaining_knowledge_budget = knowledge_budget
        for item in knowledge:
            if remaining_knowledge_budget <= 0:
                break
            path = str(item.get("stored_path") or item.get("source_path") or "")
            header = f"[KNOWLEDGE FILE: {path}]"
            header_tokens = estimate_tokens(header)
            remaining_knowledge_budget = max(0, remaining_knowledge_budget - header_tokens)
            if path and Path(path).exists():
                try:
                    text = Path(path).read_text(encoding="utf-8", errors="replace")
                    fitted = fit_memory(text, remaining_knowledge_budget)
                    if fitted:
                        manifest.extend((header, fitted))
                        remaining_knowledge_budget = max(
                            0, remaining_knowledge_budget - estimate_tokens(fitted)
                        )
                except Exception:
                    pass
        if manifest:
            parts.append("[PROJECT KNOWLEDGE]\n" + "\n".join(manifest))
            static_parts.append("[PROJECT KNOWLEDGE]\n" + "\n".join(manifest))
    else:
        manifest = [
            f"{item.get('name')} | {item.get('size') or 0} bytes | {item.get('source_path') or ''}"
            for item in knowledge[:80]
        ]
        if len(knowledge) > len(manifest):
            manifest.append(f"... and {len(knowledge) - len(manifest)} more indexed items")
        manifest_text = fit_memory("\n".join(manifest), min(800, knowledge_budget // 4))
        if manifest:
            parts.append("[PROJECT FILE TREE]\n" + manifest_text)
            static_parts.append("[PROJECT FILE TREE]\n" + manifest_text)
        remaining_knowledge_budget = max(0, knowledge_budget - estimate_tokens(manifest_text))
        retrieval_hits = list(source_values.get("retrieval") or [])
        chunks = "\n\n".join(
            f"[SOURCE {hit['path']}:{hit['start_line']}-{hit['end_line']}]\n{hit['text']}"
            for hit in retrieval_hits
        )
        if chunks and remaining_knowledge_budget:
            retrieved_section = "[AUTO-RETRIEVED KNOWLEDGE]\n" + fit_memory(chunks, remaining_knowledge_budget)
            parts.append(retrieved_section)
            dynamic_parts.append(retrieved_section)
        from .tools import project_grep, project_list, project_read, project_search
        extra_tools = [project_search, project_read, project_list, project_grep]

    citation_text = "Cite project sources as file path plus line range, for example path/to/file.py:12-18."
    parts.append(citation_text)
    static_parts.append(citation_text)
    if knowledge:
        source_policy = (
            "[PROJECT SOURCE POLICY]\n"
            "Use the supplied project knowledge as the primary source for project questions without "
            "waiting for the user to request it. Ground factual answers in the matching source "
            "passages and cite their file paths and line ranges. If the retrieved passages are "
            "insufficient, search the indexed project sources before asking the user to locate files; "
            "do not enumerate directories unless a file cannot otherwise be identified."
        )
        parts.append(source_policy)
        static_parts.append(source_policy)
    workspace_override = None
    if project.get("workspace_mode") == "sandbox":
        workspace_override = str(store.project_dir(project_id) / "workspace")
    elif project.get("workspace_mode") == "existing":
        workspace_override = str(project.get("workspace_path") or "")
    return {
        "system_prompt_addendum": "\n\n".join(parts),
        "extra_tools": extra_tools,
        "workspace_override": workspace_override,
        "mode": mode,
        "knowledge_tokens": knowledge_tokens,
        "knowledge_budget": knowledge_budget,
        "context_window": context_window,
        "static_prompt_addendum": "\n\n".join(static_parts),
        "dynamic_prompt_addendum": "\n\n".join(dynamic_parts),
    }
