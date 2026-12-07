from __future__ import annotations

from pathlib import Path
from typing import Any

from .store import ProjectStore
from .retrieval import ProjectRetrieval
from .ingestion import estimate_tokens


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
    parts.append("PROJECT CONTEXT")
    instructions = str(project.get("instructions") or "").replace("{{project_name}}", str(project.get("name") or "")).replace("{{today}}", __import__("datetime").datetime.now().strftime("%Y-%m-%d"))
    if instructions:
        parts.append("[PROJECT INSTRUCTIONS]\n" + instructions)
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

    recent_source = store.read_recent_context(project_id) if model_info.get("include_recent", True) else ""
    recent_budget = min(256, project_budget // 4) if recent_source else 0
    durable_project_budget = project_budget - recent_budget
    project_memory = fit_memory(store.read_memory(project_id), durable_project_budget)
    remaining_project_budget = max(0, durable_project_budget - estimate_tokens(project_memory))
    auto_memory = fit_memory(store.read_auto_memory(project_id), remaining_project_budget)
    recent_context = fit_memory(recent_source, recent_budget)
    if project_memory:
        parts.append("[PROJECT MEMORY — 70% OF MEMORY CONTEXT]\n" + project_memory)
    if auto_memory:
        if not project_memory:
            parts.append("[PROJECT MEMORY — 70% OF MEMORY CONTEXT]")
        parts.append("[PROJECT AUTO-MEMORY]\n" + auto_memory)
    if recent_context:
        if not project_memory and not auto_memory:
            parts.append("[PROJECT MEMORY — 70% OF MEMORY CONTEXT]")
        parts.append("[LATEST PROJECT EXCHANGE]\n" + recent_context)
    if project.get("use_global_memory", True):
        try:
            from zeno.memory import format_memory_for_prompt
            global_memory = fit_memory(format_memory_for_prompt(), global_budget)
            if global_memory:
                parts.append("[GENERAL MEMORY — 30% OF MEMORY CONTEXT]\n" + global_memory)
        except Exception as exc:
            import logging
            logging.getLogger("zeno.projects.context").warning("Could not load general memory for project context: %s", exc)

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
        remaining_knowledge_budget = max(0, knowledge_budget - estimate_tokens(manifest_text))
        retrieval = ProjectRetrieval(store)
        hits = retrieval.search(project_id, user_message, k=6)
        chunks = "\n\n".join(
            f"[SOURCE {h['path']}:{h['start_line']}-{h['end_line']}]\n{h['text']}"
            for h in hits
        )
        if chunks and remaining_knowledge_budget:
            parts.append(
                "[AUTO-RETRIEVED KNOWLEDGE]\n"
                + fit_memory(chunks, remaining_knowledge_budget)
            )
        from .tools import project_grep, project_list, project_read, project_search
        extra_tools = [project_search, project_read, project_list, project_grep]

    parts.append("Cite project sources as file path plus line range, for example path/to/file.py:12-18.")
    if knowledge:
        parts.append(
            "[PROJECT SOURCE POLICY]\n"
            "Use the supplied project knowledge as the primary source for project questions without "
            "waiting for the user to request it. Ground factual answers in the matching source "
            "passages and cite their file paths and line ranges. If the retrieved passages are "
            "insufficient, search the indexed project sources before asking the user to locate files; "
            "do not enumerate directories unless a file cannot otherwise be identified."
        )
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
    }
