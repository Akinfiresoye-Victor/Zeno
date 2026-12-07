"""Bounded in-memory cache for repeated Ultra attachment extraction."""

from __future__ import annotations

from collections import OrderedDict
import hashlib
import logging
import os
import threading
from typing import Callable

from zeno.ultra.flags import enabled

logger = logging.getLogger("zeno.ultra.attachments")
_cache: OrderedDict[str, tuple[str, int]] = OrderedDict()
_cache_bytes = 0
_cache_lock = threading.Lock()
_DEFAULT_CACHE_LIMIT = 256 * 1024 * 1024


def _cache_limit() -> int:
    try:
        return max(0, int(os.environ.get("ZENO_ULTRA_CACHE_MAX_BYTES", _DEFAULT_CACHE_LIMIT)))
    except (TypeError, ValueError):
        logger.warning("Invalid ZENO_ULTRA_CACHE_MAX_BYTES; using the 256 MiB default.")
        return _DEFAULT_CACHE_LIMIT


def _attachment_key(attachment: dict[str, object], max_chars: int) -> str:
    source = attachment.get("content") or attachment.get("base64") or ""
    if not isinstance(source, (str, bytes)):
        source = str(source)
    raw = source.encode("utf-8") if isinstance(source, str) else source
    digest = hashlib.sha256(raw).hexdigest()
    metadata = "\0".join(
        str(attachment.get(field) or "")
        for field in ("path", "name", "type", "size", "mtime")
    )
    return hashlib.sha256(f"{metadata}\0{max_chars}\0{digest}".encode("utf-8")).hexdigest()


def extract_with_cache(
    attachment: dict[str, object],
    max_chars: int,
    extractor: Callable[[], str],
) -> str:
    """Reuse extracted text only in Ultra and fall back to the original extractor on cache errors."""
    if not enabled("attachment_cache"):
        return extractor()

    try:
        key = _attachment_key(attachment, max_chars)
        with _cache_lock:
            cached = _cache.get(key)
            if cached is not None:
                _cache.move_to_end(key)
                return cached[0]

        text = extractor()
        text_bytes = len(text.encode("utf-8"))
        limit = _cache_limit()
        if text_bytes <= limit:
            global _cache_bytes
            with _cache_lock:
                previous = _cache.pop(key, None)
                if previous is not None:
                    _cache_bytes -= previous[1]
                _cache[key] = (text, text_bytes)
                _cache_bytes += text_bytes
                while _cache_bytes > limit and _cache:
                    _, (_, evicted_bytes) = _cache.popitem(last=False)
                    _cache_bytes -= evicted_bytes
        return text
    except Exception:
        logger.exception("Ultra attachment cache failed; using uncached extraction.")
        return extractor()


def clear_cache() -> None:
    """Clear the cache; intended for tests and explicit cache maintenance."""
    global _cache_bytes
    with _cache_lock:
        _cache.clear()
        _cache_bytes = 0
