"""Opt-in timing records for Ultra development diagnostics."""

from __future__ import annotations

import logging
import os
import threading
import time
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Any, Callable

logger = logging.getLogger("zeno.ultra.timing")
_current_timing: ContextVar[TurnTiming | None] = ContextVar("zeno_ultra_timing", default=None)


@contextmanager
def bind_turn_timing(timing: TurnTiming):
    token = _current_timing.set(timing)
    try:
        yield
    finally:
        _current_timing.reset(token)


def current_turn_timing() -> TurnTiming | None:
    return _current_timing.get()


def record_current(name: str, amount: int = 1) -> None:
    timing = current_turn_timing()
    if timing is not None:
        timing.add(name, amount)


def record_current_cache(hit: bool) -> None:
    timing = current_turn_timing()
    if timing is not None:
        timing.cache_result(hit)


class TurnTiming:
    def __init__(
        self,
        *,
        overlay: bool = False,
        log: bool = False,
        emit: Callable[[dict[str, Any]], None] | None = None,
    ) -> None:
        self.active = overlay or log
        self.overlay = overlay
        self.log = log
        self._emit = emit
        self._lock = threading.Lock()
        self._started = time.perf_counter() if self.active else 0.0
        self._stages: dict[str, float] = {}
        self._stage_starts: dict[str, float] = {}
        self._values: dict[str, Any] = {
            "prompt_tokens": 0,
            "tools_sent": 0,
            "model_round_trips": 0,
            "cache": "miss",
        }
        self._first_token_ms: float | None = None
        self._finished = False

    def start_stage(self, name: str) -> None:
        if not self.active:
            return
        with self._lock:
            self._stage_starts[name] = time.perf_counter()

    def end_stage(self, name: str) -> None:
        if not self.active:
            return
        now = time.perf_counter()
        with self._lock:
            started = self._stage_starts.pop(name, None)
            if started is not None:
                self._stages[name] = self._stages.get(name, 0.0) + (now - started) * 1000

    def add_stage(self, name: str, milliseconds: float) -> None:
        if not self.active:
            return
        with self._lock:
            self._stages[name] = self._stages.get(name, 0.0) + max(0.0, float(milliseconds))

    def add(self, name: str, amount: int = 1) -> None:
        if not self.active:
            return
        with self._lock:
            self._values[name] = int(self._values.get(name, 0)) + amount

    def set(self, name: str, value: Any) -> None:
        if not self.active:
            return
        with self._lock:
            self._values[name] = value

    def mark_first_token(self) -> None:
        if not self.active:
            return
        with self._lock:
            if self._first_token_ms is None:
                self._first_token_ms = (time.perf_counter() - self._started) * 1000

    def cache_result(self, hit: bool) -> None:
        self.set("cache", "hit" if hit else "miss")

    def finish(self, response: dict[str, Any] | None = None) -> dict[str, Any] | None:
        if not self.active:
            return None
        response = response or {}
        self.end_stage("attach_extract")
        self.end_stage("prompt_build")
        self.end_stage("retrieval")
        try:
            prompt_tokens = int(response.get("inputTokens") or response.get("promptTokens") or 0)
        except (TypeError, ValueError):
            logger.warning("Ignoring invalid prompt-token count in Ultra timing response.")
            prompt_tokens = 0
        self.set("prompt_tokens", prompt_tokens)
        total_ms = (time.perf_counter() - self._started) * 1000
        with self._lock:
            if self._finished:
                return None
            self._finished = True
            values = dict(self._values)
            stages = dict(self._stages)
            first_token_ms = self._first_token_ms
        metrics = {
            "attach_extract_ms": round(stages.get("attach_extract", 0.0), 2),
            "prompt_build_ms": round(stages.get("prompt_build", 0.0), 2),
            "retrieval_ms": round(stages.get("retrieval", 0.0), 2),
            "time_to_first_token_ms": round(first_token_ms, 2) if first_token_ms is not None else None,
            "total_ms": round(total_ms, 2),
            **values,
        }
        if self.log:
            logger.info("Ultra turn timing: %s", metrics)
        if self.overlay and self._emit:
            try:
                self._emit(metrics)
            except Exception:
                logger.exception("Could not display Ultra turn timing.")
        return metrics


def create_turn_timing(
    *,
    overlay: bool = False,
    emit: Callable[[dict[str, Any]], None] | None = None,
) -> TurnTiming:
    """Create an inert timer unless the developer overlay or timing log is enabled."""
    log = os.environ.get("ZENO_ULTRA_TIMING_LOG", "").strip().lower() in {"1", "true", "yes", "on"}
    return TurnTiming(overlay=overlay, log=log, emit=emit)


__all__ = [
    "TurnTiming",
    "bind_turn_timing",
    "create_turn_timing",
    "current_turn_timing",
    "record_current",
    "record_current_cache",
]
