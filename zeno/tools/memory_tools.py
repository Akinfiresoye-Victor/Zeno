"""
User memory acquisition, search, and recall tools for Zeno.
Category: memory_tools
Provides memory_read, memory_search, memory_write, and memory_edit for
autonomous agents and conversational copilot to recall and update persistent
preferences organized into domain lobes (personal, work, projects, preferences, instructions).
"""

from __future__ import annotations

import json
from typing import Any, Optional

from zeno.memory import (
    append_memory,
    edit_memory_fact,
    load_lobe,
    load_memory,
    save_memory,
    search_memory_lobes,
)


def memory_read(lobe: str = "") -> str:
    """
    Read persistent user memory to recall user preferences, identity, past details,
    active projects, career context, or custom instructions.

    Args:
        lobe: Optional domain lobe to read: 'personal', 'work', 'projects',
              'preferences', 'instructions', or empty/all for unified memory.

    Returns:
        str: The content of the requested lobe or full unified memory.
    """
    clean_lobe = (lobe or "").strip().lower()
    if clean_lobe and clean_lobe not in ["all", "unified", "everything"]:
        return load_lobe(clean_lobe)
    return load_memory()


def memory_search(query: str, lobe: str = "") -> str:
    """
    Search across memory lobes for specific facts, project names, technical stacks,
    dates, or instructions.

    Args:
        query: Keywords or phrases to search for (e.g. 'Solana', 'Elizade', 'Rust', 'alarm').
        lobe: Optional specific lobe to restrict the search to ('personal', 'work',
              'projects', 'preferences', 'instructions').

    Returns:
        str: Formatted list of matching memory facts with their source lobe and line number.
    """
    clean_query = (query or "").strip()
    if not clean_query:
        return "Please provide a search query."

    matches = search_memory_lobes(query=clean_query, lobe_id=lobe if lobe else None)
    if not matches:
        scope = f" in lobe '{lobe}'" if lobe else " across all memory lobes"
        return f"No memories found matching '{query}'{scope}."

    lines = [f"Found {len(matches)} matching memory entries:"]
    for m in matches:
        lines.append(f"- [{m['lobe_name']} / {m['filename']}:{m['line_number']}]: {m['text']}")

    return "\n".join(lines)


def memory_write(fact: str, category: str = "General") -> str:
    """
    Save an important fact, habit, project, or preference about the user into persistent memory.

    Args:
        fact: The specific user detail, preference, project, or habit to remember.
        category: Target lobe or section: 'personal', 'work', 'projects', 'preferences',
                  'instructions', or 'General' for automatic lobe routing.

    Returns:
        str: Confirmation message.
    """
    success = append_memory(fact=fact, category=category)
    if success:
        return f"Successfully saved memory under '{category}': {fact}"
    return f"Failed to save memory: {fact}"


def memory_edit(search_term: str, replacement: str, lobe: str = "") -> str:
    """
    Edit or update an existing fact or preference in persistent user memory.

    Args:
        search_term: The outdated fact or phrase to find.
        replacement: The new replacement fact or phrase.
        lobe: Optional specific lobe to target.

    Returns:
        str: Result message.
    """
    ok, msg = edit_memory_fact(
        search_term=search_term,
        replacement=replacement,
        lobe_id=lobe if lobe else None,
    )
    return msg


# Aliases for backwards compatibility
def save_user_memory(fact: str, category: str = "General") -> str:
    return memory_write(fact=fact, category=category)


def read_user_memory(lobe: str = "") -> str:
    return memory_read(lobe=lobe)
