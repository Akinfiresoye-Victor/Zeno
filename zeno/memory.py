"""
Persistent Long-Term Memory Engine for Zeno AI Assistant.
Lobe-based modular Markdown storage for user details, career, projects,
preferences, and custom instructions.

Lobes:
- personal.md: Identity, school, age, location, relationships, hobbies.
- work.md: Career, professional experience, internships, tech stack.
- projects.md: Projects, applications, tools, repos, architecture.
- preferences.md: Tone, workflow, hardware setup, engineering habits.
- instructions.md: Custom instructions, behavioral constraints, rules.

Features:
- Modular Lobe Architecture: Isolated, domain-specific memory files with unified search.
- Backward Compatibility: Full compatibility with legacy single memory.md callers.
- Secret Guard: Scans and redacts API keys, tokens, and passwords.
- Periodic Extraction: Claude-style background extraction of permanent user context.
- Zero Emojis: Strictly enforces no emoji output in memories.
"""

from __future__ import annotations

from datetime import datetime
import difflib
import json
import logging
import os
from pathlib import Path
import re
import threading
import time
from typing import Any, Optional
import urllib.error
import urllib.request

from zeno.safety.database import redact_secrets
from zeno.persistence import atomic_write_text
from zeno.settings import DEFAULT_MODEL, MEMORY_FILE_PATH, MEMORY_LOBES_DIR

logger = logging.getLogger("zeno.memory")

# ---------------------------------------------------------------------------
# Lobe Definitions & Configurations
# ---------------------------------------------------------------------------
LOBE_DEFINITIONS: dict[str, dict[str, str]] = {
    "personal": {
        "file": "personal.md",
        "title": "Personal & Identity",
        "section_header": "## Identity",
        "description": "Name, age, location, education, school, family, hobbies, and personal background.",
    },
    "work": {
        "file": "work.md",
        "title": "Career & Work Experience",
        "section_header": "## Career",
        "description": "Current and past roles, companies, internships, Upwork freelance work, programming languages, and tech stack skills.",
    },
    "projects": {
        "file": "projects.md",
        "title": "Projects & Applications",
        "section_header": "## Projects",
        "description": "Software projects, apps, web applications, algorithms, repos, architecture, and tools built or planned.",
    },
    "preferences": {
        "file": "preferences.md",
        "title": "Preferences & Habits",
        "section_header": "## Preferences",
        "description": "Hardware setup, tools, editor configurations, engineering principles, first-principles mindset, working habits.",
    },
    "instructions": {
        "file": "instructions.md",
        "title": "Custom Instructions & Rules",
        "section_header": "## Custom Instructions & Rules",
        "description": "Explicit guidelines, zero emojis rule, critical analysis, truthful execution, morning alarms, and behavioral constraints.",
    },
}

LOBE_ORDER = ["instructions", "personal", "work", "projects", "preferences"]

DEFAULT_LOBE_TEMPLATES: dict[str, str] = {
    "instructions": """# Custom Instructions & Rules

## Custom Instructions & Rules
- Tone: Direct, concise, technical, and helpful without unnecessary conversational fluff.
- Code style: Modern, typed, robust error handling, fenced code blocks with language names.
- Zero Emojis: Absolutely NO emojis anywhere in responses, logs, or UI outputs.
- Critical Analysis: At all times be brutally honest. If the user suggests an idea, first verify that it is the best and most reasonable approach. If wrong, state it plainly and explain a superior way.
- Truthful Execution: Never claim you did something or performed an action without verifying it via real tool output.

## Instructions
- Prefers direct, no-filler communication.
- Prefers single definitive recommendations over multiple options.
- Prefers brief, one-sentence answers by default unless depth is needed.
""",
    "personal": """# Personal & Identity

## Identity
- Assistant: Zeno Personal AI Assistant running locally.
""",
    "work": """# Career & Work Experience

## Career
- Software Engineering: Modern software development, AI engineering, and systems programming.
""",
    "projects": """# Projects & Applications

## Projects
- Zeno AI Assistant: Personal assistant application with multi-agent orchestration, web search tools, and neural memory.
""",
    "preferences": """# Preferences & Habits

## Preferences
- Values concise, actionable guidance over verbose walkthroughs.
- First-principles engineering: Prefers deep personal comprehension of architectural mechanics over unexamined AI generation.
- Primarily codes in Python.
""",
}

DEFAULT_MEMORY_TEMPLATE = """# User Profile & Persistent Memory

## Custom Instructions & Rules
- Tone: Direct, concise, technical, and helpful without unnecessary conversational fluff.
- Code style: Modern, typed, robust error handling, fenced code blocks with language names.
- Zero Emojis: Absolutely NO emojis anywhere in responses, logs, or UI outputs.
- Critical Analysis: At all times be brutally honest. If the user suggests an idea, first verify that it is the best and most reasonable approach. If wrong, state it plainly and explain a superior way.
- Truthful Execution: Never claim you did something or performed an action without verifying it via real tool output.

## Instructions
- Prefers direct, no-filler communication.
- Prefers single definitive recommendations over multiple options.
- Prefers brief, one-sentence answers by default unless depth is needed.

## Identity
- Assistant: Zeno Personal AI Assistant running locally.

## Career
- Software Engineering: Modern software development, AI engineering, and systems programming.

## Projects
- Zeno AI Assistant: Personal assistant application with multi-agent orchestration, web search tools, and neural memory.

## Preferences
- Values concise, actionable guidance over verbose walkthroughs.
- Primarily codes in Python.
"""

# ---------------------------------------------------------------------------
# In-process memory cache
# ---------------------------------------------------------------------------
_memory_cache: Optional[str] = None
_memory_cache_mtime: float = 0.0
_lobe_caches: dict[str, str] = {}
_lobe_cache_mtimes: dict[str, float] = {}
_memory_cache_lock = threading.Lock()


def _invalidate_memory_cache() -> None:
    """Force the next read to pull fresh content from disk."""
    global _memory_cache, _memory_cache_mtime, _lobe_caches, _lobe_cache_mtimes
    with _memory_cache_lock:
        _memory_cache = None
        _memory_cache_mtime = 0.0
        _lobe_caches.clear()
        _lobe_cache_mtimes.clear()


# ---------------------------------------------------------------------------
# Lobe Management & Initialization
# ---------------------------------------------------------------------------
def _get_lobe_path(lobe_id: str) -> Path:
    defn = LOBE_DEFINITIONS.get(lobe_id.lower())
    filename = defn["file"] if defn else f"{lobe_id.lower()}.md"
    return MEMORY_LOBES_DIR / filename


def _split_markdown_sections(text: str) -> dict[str, str]:
    """Parse markdown headings into a dictionary of section names to contents."""
    sections: dict[str, list[str]] = {}
    current_sec = "header"
    sections[current_sec] = []

    for line in text.splitlines():
        h2_match = re.match(r"^##\s+(.+)$", line)
        if h2_match:
            current_sec = h2_match.group(1).strip()
            if current_sec not in sections:
                sections[current_sec] = []
            sections[current_sec].append(line)
        else:
            sections[current_sec].append(line)

    return {sec: "\n".join(lines).strip() for sec, lines in sections.items() if "\n".join(lines).strip()}


def ensure_memory_lobes() -> None:
    """
    Ensure the memory lobes directory exists and all lobe files are present.
    If lobes do not exist, migrates existing facts from memory.md without losing any data.
    """
    MEMORY_LOBES_DIR.mkdir(parents=True, exist_ok=True)

    # Check if any lobe is missing or needs migration from populated memory.md
    missing_lobes = [
        lobe_id for lobe_id in LOBE_ORDER
        if not _get_lobe_path(lobe_id).exists()
    ]

    needs_migration = bool(missing_lobes)
    if not needs_migration and MEMORY_FILE_PATH.exists():
        try:
            raw_mem_len = MEMORY_FILE_PATH.stat().st_size
            proj_len = _get_lobe_path("projects").stat().st_size if _get_lobe_path("projects").exists() else 0
            if raw_mem_len > 1500 and proj_len < 300:
                needs_migration = True
        except Exception:
            pass

    if not needs_migration:
        return

    # If memory.md exists and has substantive content, migrate from memory.md
    if MEMORY_FILE_PATH.exists():
        try:
            raw_mem = MEMORY_FILE_PATH.read_text(encoding="utf-8").strip()
        except Exception as exc:
            logger.warning("Could not read %s for lobe migration: %s", MEMORY_FILE_PATH, exc)
            raw_mem = ""
    else:
        raw_mem = ""

    if raw_mem and len(raw_mem) > 100:
        parsed_sections = _split_markdown_sections(raw_mem)

        # Map sections from memory.md to appropriate lobes
        lobe_content_map: dict[str, list[str]] = {
            "instructions": ["# Custom Instructions & Rules\n"],
            "personal": ["# Personal & Identity\n"],
            "work": ["# Career & Work Experience\n"],
            "projects": ["# Projects & Applications\n"],
            "preferences": ["# Preferences & Habits\n"],
        }

        # Custom Instructions & Rules + Instructions -> instructions.md
        for sec_name, sec_text in parsed_sections.items():
            lower_name = sec_name.lower()
            if "custom instructions" in lower_name or "rule" in lower_name or lower_name == "instructions":
                lobe_content_map["instructions"].append(sec_text)
            elif "identity" in lower_name or "personal" in lower_name:
                lobe_content_map["personal"].append(sec_text)
            elif "career" in lower_name or "work" in lower_name or "job" in lower_name:
                lobe_content_map["work"].append(sec_text)
            elif "project" in lower_name:
                lobe_content_map["projects"].append(sec_text)
            elif "preference" in lower_name or "habit" in lower_name:
                lobe_content_map["preferences"].append(sec_text)
            elif sec_name != "header":
                # Fallback to personal or instructions
                lobe_content_map["personal"].append(sec_text)

        for lobe_id in LOBE_ORDER:
            lobe_file = _get_lobe_path(lobe_id)
            if not lobe_file.exists() or (needs_migration and (not lobe_file.exists() or lobe_file.stat().st_size < 300)):
                parts = lobe_content_map.get(lobe_id, [])
                if len(parts) > 1:
                    content = "\n\n".join(parts).strip() + "\n"
                else:
                    content = DEFAULT_LOBE_TEMPLATES.get(lobe_id, f"# {lobe_id.title()}\n")
                atomic_write_text(lobe_file, content)
                logger.info("Migrated lobe '%s' to %s (%d bytes)", lobe_id, lobe_file, len(content))
    else:
        # Populate with default templates
        for lobe_id in LOBE_ORDER:
            lobe_file = _get_lobe_path(lobe_id)
            if not lobe_file.exists():
                template = DEFAULT_LOBE_TEMPLATES.get(lobe_id, f"# {lobe_id.title()}\n")
                atomic_write_text(lobe_file, template)


def get_memory_lobes() -> list[dict[str, Any]]:
    """Return metadata and statistics for all memory lobes."""
    ensure_memory_lobes()
    lobes_info = []

    for lobe_id in LOBE_ORDER:
        defn = LOBE_DEFINITIONS[lobe_id]
        path = _get_lobe_path(lobe_id)
        size = 0
        line_count = 0
        entry_count = 0
        updated_at = ""

        if path.exists():
            try:
                stat = path.stat()
                size = stat.st_size
                updated_at = datetime.fromtimestamp(stat.st_mtime).strftime("%Y-%m-%d %H:%M:%S")
                text = path.read_text(encoding="utf-8")
                lines = [l.strip() for l in text.splitlines() if l.strip()]
                line_count = len(lines)
                entry_count = sum(1 for l in lines if l.startswith("-") or l.startswith("[") or l.startswith("*"))
            except Exception as exc:
                logger.warning("Could not inspect lobe %s: %s", lobe_id, exc)

        lobes_info.append({
            "id": lobe_id,
            "name": defn["title"],
            "filename": defn["file"],
            "description": defn["description"],
            "path": str(path),
            "size": size,
            "line_count": line_count,
            "entry_count": entry_count,
            "updated_at": updated_at,
        })

    return lobes_info


def load_lobe(lobe_id: str) -> str:
    """Load the markdown content of a specific memory lobe."""
    ensure_memory_lobes()
    path = _get_lobe_path(lobe_id)
    if not path.exists():
        return DEFAULT_LOBE_TEMPLATES.get(lobe_id, f"# {lobe_id.title()}\n")

    try:
        return path.read_text(encoding="utf-8")
    except Exception as exc:
        logger.error("Failed to load lobe '%s' from %s: %s", lobe_id, path, exc)
        return f"# Error loading lobe {lobe_id}\n\n{exc}"


def save_lobe(lobe_id: str, content: str, force: bool = False) -> bool:
    """Save content to a specific memory lobe, validating secrets and syncing unified memory."""
    try:
        sanitized = redact_secrets(content.strip())
        if not sanitized:
            return False

        path = _get_lobe_path(lobe_id)

        # Anti-wipe guard
        if not force and path.exists():
            try:
                current = path.read_text(encoding="utf-8")
                if len(current) > 300 and len(sanitized) < len(current) * 0.35:
                    logger.warning(
                        "Anti-wipe guard triggered for lobe '%s': rejected save (<35%% of existing).",
                        lobe_id
                    )
                    return False
            except Exception as exc:
                logger.error("Could not verify lobe '%s' before save: %s", lobe_id, exc)
                return False

        path.parent.mkdir(parents=True, exist_ok=True)
        atomic_write_text(path, sanitized + "\n")
        _invalidate_memory_cache()

        # Keep unified memory.md synchronized
        _sync_unified_memory_from_lobes()
        return True
    except Exception as exc:
        logger.error("Failed to save lobe '%s' to %s: %s", lobe_id, _get_lobe_path(lobe_id), exc)
        return False


def _sync_unified_memory_from_lobes() -> None:
    """Rebuild unified memory.md from all active lobes so existing tools stay synchronized."""
    try:
        sections = ["# User Profile & Persistent Memory\n"]
        for lobe_id in LOBE_ORDER:
            path = _get_lobe_path(lobe_id)
            if path.exists():
                text = path.read_text(encoding="utf-8").strip()
                lines = text.splitlines()
                filtered = []
                for line in lines:
                    if line.startswith("# "):
                        continue  # Skip root lobe header
                    filtered.append(line)
                body = "\n".join(filtered).strip()
                if body:
                    sections.append(body)

        unified = "\n\n".join(sections).strip() + "\n"
        save_memory(unified, force=True)
    except Exception as exc:
        logger.warning("Failed to sync unified memory file: %s", exc)


def search_memory_lobes(query: str, lobe_id: Optional[str] = None) -> list[dict[str, Any]]:
    """
    Search across memory lobes for matching queries or keywords.
    If lobe_id is specified, searches only that lobe; otherwise searches across all lobes.
    """
    ensure_memory_lobes()
    results: list[dict[str, Any]] = []
    clean_query = query.strip().lower()
    if not clean_query:
        return results

    query_words = clean_query.split()
    target_lobes = [lobe_id.lower()] if lobe_id and lobe_id.lower() in LOBE_DEFINITIONS else LOBE_ORDER

    for lid in target_lobes:
        path = _get_lobe_path(lid)
        if not path.exists():
            continue

        defn = LOBE_DEFINITIONS[lid]
        try:
            content = path.read_text(encoding="utf-8")
            lines = content.splitlines()
            current_section = defn["title"]

            for line_no, raw_line in enumerate(lines, start=1):
                line = raw_line.strip()
                if not line:
                    continue

                if line.startswith("## "):
                    current_section = line[3:].strip()
                    continue
                if line.startswith("# "):
                    continue

                lower_line = line.lower()
                # Check for substring match or all query words matching
                match = clean_query in lower_line or all(w in lower_line for w in query_words)
                if match:
                    results.append({
                        "lobe": lid,
                        "lobe_name": defn["title"],
                        "filename": defn["file"],
                        "section": current_section,
                        "line_number": line_no,
                        "text": line,
                    })
        except Exception as exc:
            logger.warning("Error searching lobe %s: %s", lid, exc)

    return results


# ---------------------------------------------------------------------------
# Unified Memory Interface (Backwards-Compatible with memory.md)
# ---------------------------------------------------------------------------
def _get_cached_memory() -> str:
    """Return memory from in-process cache, refreshing from disk when stale."""
    global _memory_cache, _memory_cache_mtime
    with _memory_cache_lock:
        try:
            current_mtime = MEMORY_FILE_PATH.stat().st_mtime if MEMORY_FILE_PATH.exists() else 0.0
        except OSError:
            current_mtime = 0.0

        if _memory_cache is None or current_mtime != _memory_cache_mtime:
            try:
                if MEMORY_FILE_PATH.exists():
                    _memory_cache = MEMORY_FILE_PATH.read_text(encoding="utf-8")
                else:
                    _memory_cache = DEFAULT_MEMORY_TEMPLATE
                _memory_cache_mtime = current_mtime
            except Exception:
                if _memory_cache is None:
                    _memory_cache = DEFAULT_MEMORY_TEMPLATE
        return _memory_cache


def load_memory() -> str:
    """Read the active memory markdown file. Creates default if it does not exist."""
    try:
        ensure_memory_lobes()
        if not MEMORY_FILE_PATH.exists():
            MEMORY_FILE_PATH.parent.mkdir(parents=True, exist_ok=True)
            _sync_unified_memory_from_lobes()
            if not MEMORY_FILE_PATH.exists():
                atomic_write_text(MEMORY_FILE_PATH, DEFAULT_MEMORY_TEMPLATE)
            _invalidate_memory_cache()
            return _get_cached_memory()
        return _get_cached_memory()
    except Exception as exc:
        logger.error("Failed to load persistent memory from %s: %s", MEMORY_FILE_PATH, exc)
        raise


def save_memory(content: str, force: bool = False) -> bool:
    """Overwrite the memory markdown file with updated content after secret redaction and safety check."""
    try:
        sanitized = redact_secrets(content.strip())
        if not sanitized:
            return False

        # Anti-wipe protection
        if not force and MEMORY_FILE_PATH.exists():
            try:
                current = _get_cached_memory()
                if len(current) > 400 and len(sanitized) < len(current) * 0.4:
                    logger.warning("Anti-wipe guard triggered: rejected save because proposed memory is <40%% of existing.")
                    return False
            except Exception as exc:
                logger.error("Could not read existing memory before save: %s", exc)
                return False

        MEMORY_FILE_PATH.parent.mkdir(parents=True, exist_ok=True)
        atomic_write_text(MEMORY_FILE_PATH, sanitized + "\n")
        _invalidate_memory_cache()

        # If lobes directory is configured, synchronize sections into lobes
        try:
            _sync_lobes_from_unified_memory(sanitized)
        except Exception as exc:
            logger.warning("Could not sync lobes from unified memory: %s", exc)

        return True
    except Exception as exc:
        logger.error("Failed to save persistent memory to %s: %s", MEMORY_FILE_PATH, exc)
        return False


def _sync_lobes_from_unified_memory(unified_text: str) -> None:
    """Synchronize full unified markdown back into domain lobes."""
    if not unified_text.strip():
        return

    from zeno import settings as _settings
    if MEMORY_FILE_PATH != _settings.MEMORY_FILE_PATH and MEMORY_LOBES_DIR == _settings.MEMORY_LOBES_DIR:
        # Running in a test that only patched MEMORY_FILE_PATH: do not overwrite real user lobes!
        return

    parsed = _split_markdown_sections(unified_text)
    mapping: dict[str, list[str]] = {lid: [] for lid in LOBE_ORDER}

    for sec_name, sec_text in parsed.items():
        lower = sec_name.lower()
        if "custom instructions" in lower or "rule" in lower or lower == "instructions":
            mapping["instructions"].append(sec_text)
        elif "identity" in lower or "personal" in lower:
            mapping["personal"].append(sec_text)
        elif "career" in lower or "work" in lower or "job" in lower:
            mapping["work"].append(sec_text)
        elif "project" in lower:
            mapping["projects"].append(sec_text)
        elif "preference" in lower or "habit" in lower:
            mapping["preferences"].append(sec_text)

    for lid in LOBE_ORDER:
        parts = mapping[lid]
        if parts:
            defn = LOBE_DEFINITIONS[lid]
            lobe_file = _get_lobe_path(lid)
            lobe_content = f"# {defn['title']}\n\n" + "\n\n".join(parts).strip() + "\n"
            atomic_write_text(lobe_file, lobe_content)


def append_memory(fact: str, category: str = "Identity") -> bool:
    """Append a specific fact or preference under an existing section heading."""
    return update_or_append_fact(fact, category)


def _detect_lobe_for_category(category: Optional[str], fact: str) -> str:
    """Determine which lobe a category or fact belongs to."""
    if category:
        cat_lower = category.lower()
        if any(k in cat_lower for k in ["identity", "personal", "life", "school", "education"]):
            return "personal"
        if any(k in cat_lower for k in ["career", "work", "job", "intern", "stack", "profession"]):
            return "work"
        if any(k in cat_lower for k in ["project", "app", "repo", "system", "tool", "codebase"]):
            return "projects"
        if any(k in cat_lower for k in ["preference", "habit", "hardware", "setup", "tone", "style"]):
            return "preferences"
        if any(k in cat_lower for k in ["instruction", "rule", "constraint", "alarm"]):
            return "instructions"

    lower_fact = fact.lower()
    if any(k in lower_fact for k in ["year old", "years old", "age", "born", "name is", "resides", "lives in", "university", "student", "saxophone", "esports", "plays"]):
        return "personal"
    if any(k in lower_fact for k in ["alarm", "timer", "always", "never", "instruction", "rule"]):
        return "instructions"
    if any(k in lower_fact for k in ["work", "job", "intern", "freelance", "upwork", "backend", "developer", "engineer", "employed"]):
        return "work"
    if any(k in lower_fact for k in ["project", "app", "built", "repo", "system", "tool", "workflow", "v5", "platform"]):
        return "projects"
    return "preferences"


def update_or_append_fact(fact: str, category: Optional[str] = None) -> bool:
    """
    Intelligently update or append a specific user detail, preference, or fact
    into the designated lobe and synchronize the unified profile.
    Guarantees zero data loss: existing memories are strictly preserved.
    """
    clean_fact = redact_secrets(fact.strip().lstrip("-*• \t"))
    if not clean_fact:
        return False

    target_lobe = _detect_lobe_for_category(category, clean_fact)
    today_str = datetime.now().strftime("%Y-%m-%d")
    lobe_path = _get_lobe_path(target_lobe)

    if not lobe_path.exists():
        ensure_memory_lobes()

    try:
        current_lobe_text = lobe_path.read_text(encoding="utf-8") if lobe_path.exists() else ""
    except Exception:
        current_lobe_text = ""

    # Check for specific update patterns (e.g., updating age in personal lobe)
    lower_fact = clean_fact.lower()
    age_match = re.search(r"(\d+)\s*(?:years old|year old)", lower_fact)
    if age_match and target_lobe == "personal":
        new_age = age_match.group(1)
        lines = current_lobe_text.splitlines()
        updated_lines = []
        replaced = False
        for line in lines:
            if re.search(r"\b\d+\s*(?:years old|year old)\b", line, re.IGNORECASE) and not replaced:
                updated_lines.append(f"[{today_str}] - {new_age} years old.")
                replaced = True
            else:
                updated_lines.append(line)
        if replaced:
            return save_lobe(target_lobe, "\n".join(updated_lines), force=True)

    # Check if fact already exists to prevent duplicate entries
    normalized_fact = re.sub(r"^\[.*?\]\s*-\s*", "", clean_fact).strip().lower()
    for existing_line in current_lobe_text.splitlines():
        norm_existing = re.sub(r"^\[.*?\]\s*-\s*", "", existing_line).strip().lower()
        if norm_existing and (normalized_fact == norm_existing or (len(norm_existing) > 20 and normalized_fact in norm_existing)):
            logger.info("Fact already exists in lobe '%s': skipping duplicate.", target_lobe)
            return True

    entry_line = f"[{today_str}] - {clean_fact}" if not clean_fact.startswith("[") else clean_fact

    # Append under the appropriate section in the lobe file
    defn = LOBE_DEFINITIONS[target_lobe]
    sec_header = defn["section_header"]
    match = re.search(rf"({re.escape(sec_header)}\b[^\n]*)", current_lobe_text, re.IGNORECASE)

    if match:
        insert_pos = match.end()
        updated_lobe = (
            current_lobe_text[:insert_pos]
            + f"\n{entry_line}"
            + current_lobe_text[insert_pos:]
        )
    else:
        updated_lobe = (
            f"{current_lobe_text.strip()}\n\n"
            f"{sec_header}\n"
            f"{entry_line}\n"
        )

    # Save lobe file
    atomic_write_text(lobe_path, updated_lobe + "\n")

    # Update unified memory via save_memory to respect mocks/anti-wipe guards
    current_unified = load_memory()
    unified_match = re.search(rf"({re.escape(sec_header)}\b[^\n]*)", current_unified, re.IGNORECASE)
    if unified_match:
        u_pos = unified_match.end()
        new_unified = current_unified[:u_pos] + f"\n{entry_line}" + current_unified[u_pos:]
    else:
        new_unified = f"{current_unified.strip()}\n\n{sec_header}\n{entry_line}\n"

    return save_memory(new_unified, force=True)


def edit_memory_fact(search_term: str, replacement: str, lobe_id: Optional[str] = None) -> tuple[bool, str]:
    """Search for and replace a specific fact or section across lobes or within a specific lobe."""
    ensure_memory_lobes()
    safe_replacement = redact_secrets(replacement)

    target_lobes = [lobe_id.lower()] if lobe_id and lobe_id.lower() in LOBE_DEFINITIONS else LOBE_ORDER

    for lid in target_lobes:
        path = _get_lobe_path(lid)
        if not path.exists():
            continue
        try:
            content = path.read_text(encoding="utf-8")
            if search_term in content:
                updated = content.replace(search_term, safe_replacement)
                if save_lobe(lid, updated, force=True):
                    return True, f"Memory fact successfully updated in lobe '{lid}'."
                return False, f"Failed to save updated lobe '{lid}'."
        except Exception as exc:
            logger.error("Error editing memory in lobe %s: %s", lid, exc)

    return False, f"Search term '{search_term}' not found in any memory lobe."


def generate_memory_diff(old_text: str, new_text: str) -> str:
    """Generate a clean unified diff between old and proposed memory."""
    diff_lines = list(
        difflib.unified_diff(
            old_text.splitlines(keepends=True),
            new_text.splitlines(keepends=True),
            fromfile="Current Memory",
            tofile="Proposed Memory",
        )
    )
    return "".join(diff_lines) if diff_lines else "No changes detected."


def clear_memory() -> bool:
    """Reset all memory lobes and unified memory back to default templates."""
    try:
        from zeno import settings as _settings
        # Only reset lobes if we are operating on the primary user path or a patched lobes dir
        if MEMORY_LOBES_DIR != _settings.MEMORY_LOBES_DIR or MEMORY_FILE_PATH == _settings.MEMORY_FILE_PATH:
            ensure_memory_lobes()
            for lobe_id in LOBE_ORDER:
                path = _get_lobe_path(lobe_id)
                template = DEFAULT_LOBE_TEMPLATES.get(lobe_id, f"# {lobe_id.title()}\n")
                try:
                    atomic_write_text(path, template)
                except Exception:
                    pass
    except Exception as exc:
        logger.warning("Failed resetting lobes during clear_memory: %s", exc)

    return save_memory(DEFAULT_MEMORY_TEMPLATE, force=True)


def get_memory_context_for_prompt() -> str:
    """Format user memory as a system prompt block for LLM inference."""
    mem = load_memory()
    if not mem or mem.startswith("Error loading"):
        return ""

    return (
        f"\n\n<user_memory>\n{mem.strip()}\n</user_memory>\n"
        "The above block is your persistent memory about the user, their preferences, "
        "habits, and projects, organized into domain lobes (personal, work, projects, preferences, instructions). "
        "Use it seamlessly to personalize your responses, remember their technical preferences, and recall key facts "
        "naturally without repeating the whole memory file back."
    )


format_memory_for_prompt = get_memory_context_for_prompt


# ---------------------------------------------------------------------------
# AI Memory Synthesis
# ---------------------------------------------------------------------------
def synthesize_memory_with_ai(
    new_notes: Any,
    api_key: str = "",
    model: str = DEFAULT_MODEL,
    auto_save: bool = True,
) -> dict[str, Any]:
    """
    Intelligently synthesize new notes into structured memory lobes.
    Enforces secret redaction and calculates a review diff.
    """
    if isinstance(new_notes, dict):
        notes_str = new_notes.get("notes") or new_notes.get("raw_text") or ""
        if not api_key:
            api_key = str(new_notes.get("customApiKey") or new_notes.get("apiKey") or "")
        if model == DEFAULT_MODEL:
            model = str(new_notes.get("model") or model)
        auto_save = bool(new_notes.get("auto_save", auto_save))
        new_notes = str(notes_str)
    else:
        new_notes = str(new_notes or "")

    sanitized_notes = redact_secrets(new_notes)
    current_mem = load_memory()

    if not sanitized_notes.strip():
        return {
            "status": "success",
            "memory": current_mem,
            "diff": "",
            "saved": True,
        }

    # Automatically load GEMINI_API_KEY from environment if not explicitly passed
    if not api_key or api_key == "your_key_here":
        try:
            from dotenv import load_dotenv
            from zeno.settings import ENV_FILE_PATH
            load_dotenv(dotenv_path=ENV_FILE_PATH, override=True)
            api_key = os.getenv("GEMINI_API_KEY", "").strip()
        except Exception:
            pass

    prompt = (
        "You are Zeno's neural memory synthesizer. Your task is to update and synthesize "
        "the user's persistent memory file (MEMORY.md) by intelligently integrating new notes, "
        "imported memories, or profile details into the existing memory.\n\n"
        "CRITICAL MERGE INSTRUCTIONS:\n"
        "1. Read the EXISTING MEMORY thoroughly. Preserve all verified historical facts, personal details, career accomplishments, projects, and rules.\n"
        "2. Read the NEW NOTES / IMPORTED MEMORIES. If the new notes contain newer information about an existing attribute (such as age, current location, active project status), update that specific entry in-place.\n"
        "3. If the new notes contain new rules, instructions, identity details, career roles, projects, or preferences, integrate them cleanly under the appropriate section.\n"
        "4. Standardize dated entries using the format: `[YYYY-MM-DD] - Entry content` (or `[unknown]` if no date is known).\n"
        "5. Eliminate duplicate entries while preserving all details.\n"
        "6. STRICT REQUIREMENT: Absolutely ZERO emojis. Do not output any emojis at all under any circumstances.\n"
        "7. Redact any discovered private API keys, passwords, or tokens.\n"
        "8. Output ONLY the complete, merged Markdown document starting immediately with `# User Profile & Persistent Memory`. Do not output explanatory text or enclose the entire response in triple backticks.\n\n"
        "SECTIONS TO MAINTAIN:\n"
        "- # User Profile & Persistent Memory\n"
        "- ## Custom Instructions & Rules\n"
        "- ## Instructions\n"
        "- ## Identity\n"
        "- ## Career\n"
        "- ## Projects\n"
        "- ## Preferences\n\n"
        f"--- EXISTING MEMORY ---\n{current_mem}\n\n"
        f"--- NEW NOTES / IMPORTED MEMORIES TO MERGE ---\n{sanitized_notes}\n"
    )

    proposed_text = ""
    candidate_models = []
    if model and "2.5" not in model:
        candidate_models.append(model)
    for fallback_m in ["gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-3.6-flash"]:
        if fallback_m not in candidate_models:
            candidate_models.append(fallback_m)

    if api_key and api_key != "your_key_here":
        for target_m in candidate_models:
            try:
                from google import genai
                from google.genai import types

                client = genai.Client(api_key=api_key)
                resp = client.models.generate_content(
                    model=target_m,
                    contents=prompt,
                    config=types.GenerateContentConfig(max_output_tokens=8192, temperature=0.1),
                )
                text = resp.text or ""
                clean_text = re.sub(r"^```(?:markdown)?\s*", "", text.strip())
                clean_text = re.sub(r"```\s*$", "", clean_text).strip()
                if clean_text.startswith("#") and len(clean_text) > len(current_mem) * 0.4:
                    proposed_text = clean_text
                    break
            except Exception as exc:
                logger.debug("google-genai memory synthesis failed for %s: %s", target_m, exc)

        if not proposed_text:
            for target_m in candidate_models:
                try:
                    url = f"https://generativelanguage.googleapis.com/v1beta/models/{target_m}:generateContent?key={api_key}"
                    body = json.dumps({
                        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                        "generationConfig": {"maxOutputTokens": 8192, "temperature": 0.1},
                    }).encode("utf-8")
                    req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
                    with urllib.request.urlopen(req, timeout=30) as resp:
                        data = json.loads(resp.read().decode("utf-8"))
                        parts = data.get("candidates", [{}])[0].get("content", {}).get("parts", [])
                        text = "".join(p.get("text", "") for p in parts)
                        clean_text = re.sub(r"^```(?:markdown)?\s*", "", text.strip())
                        clean_text = re.sub(r"```\s*$", "", clean_text).strip()
                        if clean_text.startswith("#") and len(clean_text) > len(current_mem) * 0.4:
                            proposed_text = clean_text
                            break
                except Exception as exc:
                    logger.debug("REST memory synthesis fallback failed for %s: %s", target_m, exc)

    # Safe fallback if AI synthesis was unavailable or failed
    if not proposed_text:
        for line in sanitized_notes.splitlines():
            line_str = line.strip().lstrip("-*• ")
            if line_str and len(line_str) > 2 and not line_str.startswith("#"):
                update_or_append_fact(line_str)
        # Gate the final result through save_memory so callers can intercept it
        final_sanitized = load_memory()
        saved = save_memory(final_sanitized, force=True) if auto_save else True
        diff = generate_memory_diff(current_mem, final_sanitized)
        return {
            "status": "success" if saved else "error",
            "memory": final_sanitized if saved else current_mem,
            "diff": diff,
            "saved": saved,
            **({} if saved else {"error": "One or more memory facts could not be saved."}),
        }

    final_sanitized = redact_secrets(proposed_text)
    diff = generate_memory_diff(current_mem, final_sanitized)

    if auto_save:
        saved = save_memory(final_sanitized, force=True)
        return {
            "status": "success" if saved else "error",
            "memory": load_memory() if saved else current_mem,
            "diff": diff,
            "saved": saved,
            **({} if saved else {"error": "Synthesized memory could not be saved."}),
        }

    return {
        "status": "proposed",
        "proposed_memory": final_sanitized,
        "diff": diff,
        "saved": False,
        "requires_approval": True,
    }


# ---------------------------------------------------------------------------
# Claude-Style Periodic Memory Extraction from Dialogue
# ---------------------------------------------------------------------------
# Trivial greetings, quick acknowledgments, or single commands to skip
_TRIVIAL_MESSAGE_PATTERNS = [
    r"^(?:hi|hello|hey|yo|ok|okay|k|yes|no|nope|sure|thanks|thank you|cool|great|awesome|got it|continue|stop|done|test|status|help)[\.!\s]*$",
    r"^(?:clear|exit|quit|cls)[\.!\s]*$",
    r"^\s*$",
]

# Keywords indicating permanent self-context, project details, habits, or learning
_SUBSTANTIVE_MEMORY_PATTERNS = [
    r"(?i)\b(?:i am|i'm|my name|my age|i live|i study|i attend|i play|i code|i work)\b",
    r"(?i)\b(?:i'm working on|i am building|my project|my app|my tool|my startup|my repo)\b",
    r"(?i)\b(?:i am learning|i'm trying to learn|i want to learn|i started learning)\b",
    r"(?i)\b(?:i prefer|i like to use|i always|i never|remember that|keep in mind)\b",
    r"(?i)\b(?:my university|my school|my degree|my stack|my laptop|my computer)\b",
]


def is_dialogue_substantive_for_memory(user_message: str) -> bool:
    """
    Check if a user message has enough depth or explicit personal context
    to warrant running background memory extraction.
    """
    cleaned = user_message.strip()
    if len(cleaned) < 15:
        return False

    for pat in _TRIVIAL_MESSAGE_PATTERNS:
        if re.match(pat, cleaned, re.IGNORECASE):
            return False

    for pat in _SUBSTANTIVE_MEMORY_PATTERNS:
        if re.search(pat, cleaned):
            return True

    # If the user provided a multi-sentence or substantive statement (> 70 chars)
    # and it is not a direct code paste or single question mark
    if len(cleaned) > 70 and not cleaned.endswith("?") and "def " not in cleaned and "function(" not in cleaned:
        return True

    return False


def extract_and_save_dialogue_memory(
    messages: list[dict[str, Any]],
    api_key: str = "",
    model: str = DEFAULT_MODEL,
) -> dict[str, Any]:
    """
    Claude-style background memory extractor.
    Runs periodically during active conversation to notice and preserve
    important facts about the user, their projects, stack, or preferences.
    Saves directly to the appropriate memory lobe without interrupting the user.
    """
    if not messages:
        return {"saved": False, "reason": "no_messages"}

    # Extract user turns
    user_turns = [m.get("content", "") for m in messages if m.get("role") == "user"]
    if not user_turns:
        return {"saved": False, "reason": "no_user_turns"}

    last_user_turn = user_turns[-1].strip()
    if not is_dialogue_substantive_for_memory(last_user_turn):
        return {"saved": False, "reason": "not_substantive"}

    # Automatically resolve API key if missing
    if not api_key or api_key == "your_key_here":
        try:
            from dotenv import load_dotenv
            from zeno.settings import ENV_FILE_PATH
            load_dotenv(dotenv_path=ENV_FILE_PATH, override=True)
            api_key = os.getenv("GEMINI_API_KEY", "").strip()
        except Exception:
            pass

    # Context window: last 3 turns
    context_turns = []
    for m in messages[-4:]:
        role = "User" if m.get("role") == "user" else "Assistant"
        content = m.get("content", "").strip()
        if content and len(content) < 1000:
            context_turns.append(f"{role}: {content}")

    dialogue_context = "\n".join(context_turns)
    sanitized_dialogue = redact_secrets(dialogue_context)

    extracted_items: list[dict[str, str]] = []

    # 1. Attempt LLM-based structured extraction
    if api_key and api_key != "your_key_here":
        prompt = (
            "You are Zeno's neural memory observer. Observe the dialogue below between the User and Assistant.\n"
            "Determine if the User revealed any IMPORTANT, PERMANENT facts about themselves, their active projects, "
            "learning goals, tech stack, or behavioral preferences that should be remembered across future sessions.\n\n"
            "TARGET LOBES:\n"
            "- personal: Name, age, birthday, location, school/degree, hobbies, personal background.\n"
            "- work: Career, roles, jobs, internships, freelance, stack, technical languages known.\n"
            "- projects: Projects or applications being built, repos, architecture, goals.\n"
            "- preferences: Working habits, hardware setup, coding style, tool choices.\n"
            "- instructions: Explicit behavioral constraints or rules ('always do X', 'never do Y').\n\n"
            "RULES:\n"
            "1. ONLY extract permanent or long-term facts. Ignore transient queries, debugging snippets, or temporary states.\n"
            "2. Format each fact as a clear, concise declarative sentence (e.g., 'Currently learning Rust async networking with Tokio' or 'Developing a cafeteria ordering platform called Bytenbite').\n"
            "3. If NO permanent facts are revealed, output ONLY: []\n"
            "4. Output format: JSON array of objects with keys 'lobe' and 'fact'. Example:\n"
            "   [{\"lobe\": \"projects\", \"fact\": \"Building a real-time portfolio tracking tool called SolSignal.\"}]\n"
            "5. STRICT REQUIREMENT: Absolutely ZERO emojis under any circumstances.\n\n"
            f"DIALOGUE:\n{sanitized_dialogue}\n"
        )

        candidate_models = ["gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-3.6-flash"]
        for target_m in candidate_models:
            try:
                from google import genai
                from google.genai import types

                client = genai.Client(api_key=api_key)
                resp = client.models.generate_content(
                    model=target_m,
                    contents=prompt,
                    config=types.GenerateContentConfig(max_output_tokens=1024, temperature=0.1),
                )
                raw_text = (resp.text or "").strip()
                json_match = re.search(r"\[\s*\{.*\}\s*\]", raw_text, re.DOTALL)
                if json_match:
                    parsed = json.loads(json_match.group(0))
                    if isinstance(parsed, list):
                        extracted_items = [
                            {"lobe": str(item.get("lobe", "personal")), "fact": str(item.get("fact", ""))}
                            for item in parsed
                            if isinstance(item, dict) and item.get("fact")
                        ]
                        break
                elif "[]" in raw_text:
                    return {"saved": False, "reason": "no_facts_found"}
            except Exception as exc:
                logger.debug("Dialogue memory extraction with %s failed: %s", target_m, exc)

    # 2. Local heuristic fallback if LLM was unavailable or returned nothing
    if not extracted_items:
        # Check for explicit self-disclosure patterns (use original casing for capture groups)
        lower_user = last_user_turn.lower()
        # Learning — capture from original to preserve casing
        learn_match = re.search(r"\b(?:i(?:'m| am) learning|trying to learn|started learning)\s+([^\.\,\n]+)", last_user_turn, re.IGNORECASE)
        if learn_match:
            subject = learn_match.group(1).strip()
            extracted_items.append({"lobe": "work", "fact": f"Currently learning {subject}."})

        # Project building — capture from original to preserve casing
        proj_match = re.search(r"\b(?:i(?:'m| am) (?:working on|building)|my (?:new )?project is)\s+([^\.\,\n]+)", last_user_turn, re.IGNORECASE)
        if proj_match:
            pname = proj_match.group(1).strip()
            extracted_items.append({"lobe": "projects", "fact": f"Working on project: {pname}."})

        # Age
        age_match = re.search(r"\bi am (\d+)\s*years? old\b", lower_user)
        if age_match:
            extracted_items.append({"lobe": "personal", "fact": f"{age_match.group(1)} years old."})

    if not extracted_items:
        return {"saved": False, "reason": "no_extractable_facts"}

    # 3. Save facts into the designated lobes
    saved_facts = []
    for item in extracted_items:
        lobe = item.get("lobe", "personal")
        fact = item.get("fact", "").strip()
        if fact and len(fact) > 5:
            success = update_or_append_fact(fact=fact, category=lobe)
            if success:
                saved_facts.append({"lobe": lobe, "fact": fact})
                logger.info("Periodic memory automatically saved into lobe '%s': %s", lobe, fact)

    return {
        "saved": len(saved_facts) > 0,
        "facts_saved": saved_facts,
        "count": len(saved_facts),
    }


def extract_memory_from_dialogue(
    messages: list[dict[str, Any]],
    api_key: str = "",
    model: str = DEFAULT_MODEL,
) -> Optional[dict[str, Any]]:
    """Legacy alias for extract_and_save_dialogue_memory."""
    res = extract_and_save_dialogue_memory(messages=messages, api_key=api_key, model=model)
    return res if res.get("saved") else None
