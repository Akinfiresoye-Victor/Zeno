"""Debounced background work used only by guarded Ultra paths."""

from __future__ import annotations

import logging
import heapq
import itertools
import threading
import time
from typing import Callable

logger = logging.getLogger("zeno.ultra.background")


class DebouncedTaskRunner:
    def __init__(self, delay_seconds: float = 0.5) -> None:
        self._delay = max(0.0, delay_seconds)
        self._condition = threading.Condition()
        self._tasks: dict[str, tuple[float, Callable[[], None]]] = {}
        self._running = False
        self._flushing = False
        self._thread = threading.Thread(
            target=self._run,
            name="zeno-ultra-debounced-work",
            daemon=True,
        )
        self._thread.start()

    def schedule(self, key: str, task: Callable[[], None]) -> None:
        with self._condition:
            self._tasks[key] = (time.monotonic() + self._delay, task)
            self._condition.notify_all()

    def _run(self) -> None:
        while True:
            with self._condition:
                while self._flushing or not self._tasks:
                    self._condition.wait()
                key, (deadline, task) = min(
                    self._tasks.items(),
                    key=lambda item: item[1][0],
                )
                wait_seconds = deadline - time.monotonic()
                if wait_seconds > 0:
                    self._condition.wait(wait_seconds)
                    continue
                self._tasks.pop(key, None)
                self._running = True
            try:
                task()
            except Exception:
                logger.exception("Debounced background task %s failed.", key)
            finally:
                with self._condition:
                    self._running = False
                    self._condition.notify_all()

    def flush(self, timeout_seconds: float = 5.0) -> bool:
        deadline = time.monotonic() + max(0.0, timeout_seconds)
        with self._condition:
            self._flushing = True
            while self._running:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    self._flushing = False
                    self._condition.notify_all()
                    return False
                self._condition.wait(remaining)
            pending = list(self._tasks.items())
            self._tasks.clear()
        try:
            for index, (key, (_, task)) in enumerate(pending):
                try:
                    task()
                except Exception:
                    logger.exception("Could not flush debounced task %s.", key)
                    with self._condition:
                        for pending_key, (_, pending_task) in pending[index:]:
                            self._tasks[pending_key] = (time.monotonic(), pending_task)
                    return False
            return True
        finally:
            with self._condition:
                self._flushing = False
                self._condition.notify_all()


class PriorityBackgroundQueue:
    def __init__(self) -> None:
        self._condition = threading.Condition()
        self._tasks: list[tuple[int, int, Callable[[], None]]] = []
        self._sequence = itertools.count()
        self._paused = False
        self._running = 0
        self._thread = threading.Thread(
            target=self._run,
            name="zeno-ultra-background-queue",
            daemon=True,
        )
        self._thread.start()

    def submit(self, task: Callable[[], None], priority: int = 50) -> None:
        with self._condition:
            heapq.heappush(self._tasks, (priority, next(self._sequence), task))
            self._condition.notify_all()

    def pause(self) -> None:
        with self._condition:
            self._paused = True

    def resume(self) -> None:
        with self._condition:
            self._paused = False
            self._condition.notify_all()

    def _run(self) -> None:
        while True:
            with self._condition:
                while self._paused or not self._tasks:
                    self._condition.wait()
                _, _, task = heapq.heappop(self._tasks)
                self._running += 1
            try:
                task()
            except Exception:
                logger.exception("Low-priority Ultra background task failed.")
            finally:
                with self._condition:
                    self._running -= 1
                    self._condition.notify_all()

    def flush(self, timeout_seconds: float = 10.0) -> bool:
        deadline = time.monotonic() + max(0.0, timeout_seconds)
        with self._condition:
            was_paused = self._paused
            self._paused = False
            self._condition.notify_all()
            while self._tasks or self._running:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    self._paused = was_paused
                    return False
                self._condition.wait(remaining)
            self._paused = was_paused
            return True


__all__ = ["DebouncedTaskRunner", "PriorityBackgroundQueue"]
