"""Small Ultra-only primitives for stable prompts and bounded concurrency."""

from __future__ import annotations

from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
import hashlib
import logging
import threading
import time
from typing import Any, Callable, Iterable, Sequence, TypeVar

from zeno.ultra.flags import enabled

logger = logging.getLogger("zeno.ultra.pipeline")
T = TypeVar("T")
R = TypeVar("R")
_EMBEDDING_CACHE_LIMIT = 256
_embedding_cache: OrderedDict[tuple[str, str], tuple[float, ...]] = OrderedDict()
_embedding_lock = threading.Lock()


@dataclass(frozen=True)
class PromptSections:
    static_prefix: str
    dynamic_suffix: str
    prefix_hash: str


def compose_prompt_sections(
    static_sections: Iterable[str],
    dynamic_sections: Iterable[str],
) -> PromptSections:
    """Keep immutable prompt content together and changing context at the end."""
    static_prefix = "\n\n".join(section.strip() for section in static_sections if section and section.strip())
    dynamic_suffix = "\n\n".join(section.strip() for section in dynamic_sections if section and section.strip())
    prefix_hash = hashlib.sha256(static_prefix.encode("utf-8")).hexdigest()
    return PromptSections(static_prefix, dynamic_suffix, prefix_hash)


def run_ordered_parallel(
    function: Callable[[T], R],
    items: Sequence[T],
    *,
    max_workers: int = 3,
) -> list[R]:
    """Run independent read-only work concurrently and retain input order."""
    if not items:
        return []
    with ThreadPoolExecutor(
        max_workers=min(3, max(1, max_workers), len(items)),
        thread_name_prefix="zeno-ultra-read",
    ) as pool:
        return list(pool.map(function, items))


def ultra_or_fallback(
    feature: str,
    optimized: Callable[[], R],
    original: Callable[[], R],
) -> R:
    """Use one guarded optimization, logging and falling back on every error."""
    if enabled(feature):
        try:
            return optimized()
        except Exception:
            logger.exception("Ultra feature %s failed; using the original path.", feature)
    return original()


class TokenCoalescer:
    """Batch streamed text into timed UI updates and preserve a final flush."""

    def __init__(self, callback: Callable[[str], None], interval_seconds: float = 0.04) -> None:
        self._callback = callback
        self._interval = max(0.03, min(0.05, interval_seconds))
        self._lock = threading.Lock()
        self._buffer: list[str] = []
        self._timer: threading.Timer | None = None
        self._last_flush = time.monotonic()

    def push(self, text: str) -> None:
        if not text:
            return
        with self._lock:
            self._buffer.append(text)
            elapsed = time.monotonic() - self._last_flush
            if elapsed >= self._interval:
                flush_now = True
            else:
                flush_now = False
                if self._timer is None:
                    self._timer = threading.Timer(self._interval - elapsed, self.flush)
                    self._timer.daemon = True
                    self._timer.start()
        if flush_now:
            self.flush()

    def flush(self) -> None:
        with self._lock:
            if self._timer is not None:
                self._timer.cancel()
                self._timer = None
            if not self._buffer:
                return
            text = "".join(self._buffer)
            self._buffer.clear()
            self._last_flush = time.monotonic()
        try:
            self._callback(text)
        except Exception:
            logger.exception("Could not deliver a coalesced stream update.")
            with self._lock:
                self._buffer.insert(0, text)

    def close(self) -> None:
        self.flush()
        with self._lock:
            if self._timer is not None:
                self._timer.cancel()
                self._timer = None


def cached_query_embedding(
    model: str,
    query: str,
    compute: Callable[[], Sequence[float]],
) -> tuple[float, ...]:
    """Cache query embeddings without retaining provider clients or credentials."""
    key = (model, query.strip())
    with _embedding_lock:
        cached = _embedding_cache.get(key)
        if cached is not None:
            _embedding_cache.move_to_end(key)
            return cached
    vector = tuple(float(value) for value in compute())
    with _embedding_lock:
        _embedding_cache[key] = vector
        _embedding_cache.move_to_end(key)
        while len(_embedding_cache) > _EMBEDDING_CACHE_LIMIT:
            _embedding_cache.popitem(last=False)
    return vector


def clear_embedding_cache() -> None:
    with _embedding_lock:
        _embedding_cache.clear()


def log_provider_cache_usage(provider: str, cached_tokens: int, prompt_tokens: int) -> None:
    hit = cached_tokens > 0
    try:
        from zeno.ultra.timing import record_current_cache
        record_current_cache(hit)
    except Exception:
        logger.exception("Could not record provider cache status.")
    logger.info(
        "Prompt cache %s: provider=%s cached_tokens=%d prompt_tokens=%d",
        "hit" if hit else "miss",
        provider,
        cached_tokens,
        prompt_tokens,
    )


__all__ = [
    "PromptSections",
    "TokenCoalescer",
    "cached_query_embedding",
    "clear_embedding_cache",
    "compose_prompt_sections",
    "log_provider_cache_usage",
    "run_ordered_parallel",
    "ultra_or_fallback",
]
