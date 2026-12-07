"""Per-feature safety valves for Ultra-only optimizations."""

from __future__ import annotations

import os

ULTRA_FEATURES = (
    "attachment_preread",
    "attachment_cache",
    "folder_retrieval",
    "project_cache",
    "parallel_tools",
    "stream_coalescing",
    "background_jobs",
    "debounced_persistence",
    "provider_reuse",
    "timing_overlay",
    "prompt_cache",
    "tool_diet",
    "project_wal",
    "gemini_context_cache",
    "query_embedding_cache",
)


def enabled(feature: str) -> bool:
    """Return whether an individual feature is enabled, defaulting on in Ultra."""
    if feature not in ULTRA_FEATURES:
        return False
    from zeno.perf_mode import is_ultra

    if not is_ultra():
        return False
    value = os.environ.get(f"ZENO_ULTRA_{feature.upper()}")
    return value is None or value.strip().lower() not in {"0", "false", "no", "off"}
