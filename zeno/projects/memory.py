from __future__ import annotations

import json
import logging
import os
import re
from typing import Any

from .store import ProjectStore

logger = logging.getLogger("zeno.projects.memory")


def extract_and_save_project_memory(
    project_id: str,
    user_message: str,
    assistant_reply: str,
    api_key: str = "",
    model: str = "",
    store: ProjectStore | None = None,
) -> dict[str, Any]:
    """Extract durable project facts from the latest exchange without storing them globally."""
    store = store or ProjectStore()
    user_text = user_message.strip()[:1800]
    reply_text = assistant_reply.strip()[:1800]
    if not user_text:
        return {"saved": False, "reason": "empty_exchange"}

    facts: list[str] = []
    key = api_key.strip() or os.getenv("GEMINI_API_KEY", "").strip()
    if key and key != "your_key_here":
        try:
            from google import genai
            from google.genai import types
            from zeno.settings import DEFAULT_MODEL

            prompt = (
                "Extract only durable facts about this project's goals, requirements, decisions, "
                "architecture, constraints, or progress that will help continue work in a new chat. "
                "Ignore generic discussion, temporary errors, personal facts, and information already "
                "obvious from the code. Return only a JSON array of short strings; return [] if there "
                "is nothing worth retaining. Do not include secrets or credentials.\n\n"
                f"User: {user_text}\nAssistant: {reply_text}"
            )
            response = genai.Client(api_key=key).models.generate_content(
                model=model if model.startswith("gemini-") else DEFAULT_MODEL,
                contents=prompt,
                config=types.GenerateContentConfig(max_output_tokens=256, temperature=0.1),
            )
            raw = (response.text or "").strip()
            match = re.search(r"\[[\s\S]*\]", raw)
            if match:
                parsed = json.loads(match.group(0))
                if isinstance(parsed, list):
                    facts = [str(item) for item in parsed if isinstance(item, str)]
        except Exception:
            logger.debug("Project memory extraction failed", exc_info=True)

    if not facts and re.search(
        r"(?i)\b(?:remember|save this|keep in mind|project decision|we decided)\b", user_text
    ):
        fact = re.sub(
            r"(?i)^\s*(?:please\s+)?(?:remember that|save this|keep in mind that)\s*",
            "",
            user_text,
        ).strip()
        if fact:
            facts.append(fact[:500])

    if not facts:
        return {"saved": False, "reason": "no_project_facts"}
    memory = store.append_auto_memory(project_id, facts)
    return {"saved": True, "count": len(facts), "memory": memory}
