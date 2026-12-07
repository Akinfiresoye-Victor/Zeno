from __future__ import annotations

import tempfile
import time
import unittest
from pathlib import Path

from zeno import perf_mode
from zeno.projects.context import build_project_context
from zeno.projects.store import ProjectStore
from zeno.persistence import atomic_write_text
from zeno.ultra.background import DebouncedTaskRunner, PriorityBackgroundQueue
from zeno.ultra.pipeline import (
    TokenCoalescer,
    cached_query_embedding,
    clear_embedding_cache,
    compose_prompt_sections,
    run_ordered_parallel,
    ultra_or_fallback,
)
from zeno.ultra.provider_clients import clear_thread_clients
from zeno.ultra.tool_packs import UltraToolPackRouter
from zeno.ultra.timing import TurnTiming


class TestUltraPipeline(unittest.TestCase):
    def tearDown(self) -> None:
        perf_mode.set_mode("high")
        clear_embedding_cache()

    def test_prompt_has_stable_prefix_and_dynamic_tail(self) -> None:
        static = ["Base system prompt", "Fixed tool schemas", "Project instructions"]
        first = compose_prompt_sections(static, ["Today: Monday", "question one"])
        second = compose_prompt_sections(static, ["Today: Tuesday", "question two"])

        self.assertEqual(first.static_prefix, second.static_prefix)
        self.assertEqual(first.prefix_hash, second.prefix_hash)
        self.assertEqual(first.dynamic_suffix, "Today: Monday\n\nquestion one")
        self.assertLess(first.static_prefix.index("Project instructions"), len(first.static_prefix))
        self.assertNotIn("Monday", first.static_prefix)

    def test_tool_packs_are_bounded_and_requestable(self) -> None:
        def web_search(query: str) -> str:
            return query

        def run_python(code: str) -> str:
            return code

        def read_file(path: str) -> str:
            return path

        router = UltraToolPackRouter([web_search, run_python, read_file])
        self.assertEqual(router.select_initial_packs("Hello, how are you?"), [])
        initial = router.select_initial_packs("Search online and inspect this file")
        self.assertEqual(initial, ["web", "files"])
        self.assertLessEqual(len(initial), 2)
        for pack in initial:
            router.activate(pack)
        self.assertIn("two-tool-pack limit", router.request_tools("code"))
        self.assertEqual(len(router.activated_packs), 2)

        fallback_router = UltraToolPackRouter([web_search, run_python])
        fallback_router.activate("web")
        self.assertIn("Activated code tools", fallback_router.request_tools("code"))
        self.assertEqual(fallback_router.activated_packs, ("web", "code"))
        self.assertEqual([tool.__name__ for tool in fallback_router.tools_for("web")], ["web_search"])

    def test_parallel_reads_keep_input_order(self) -> None:
        def read(item: tuple[int, float]) -> int:
            value, delay = item
            time.sleep(delay)
            return value

        self.assertEqual(
            run_ordered_parallel(read, [(1, 0.04), (2, 0.01), (3, 0.02)], max_workers=3),
            [1, 2, 3],
        )

    def test_token_coalescer_never_drops_the_final_flush(self) -> None:
        batches: list[str] = []
        coalescer = TokenCoalescer(batches.append, interval_seconds=0.03)
        coalescer.push("first ")
        coalescer.push("final")
        coalescer.close()
        self.assertEqual("".join(batches), "first final")

    def test_debounced_atomic_persistence_flushes_latest_snapshot(self) -> None:
        runner = DebouncedTaskRunner(delay_seconds=0.2)
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "threads.json"
            runner.schedule("threads", lambda: atomic_write_text(target, "old"))
            runner.schedule("threads", lambda: atomic_write_text(target, "latest"))
            self.assertTrue(runner.flush())
            self.assertEqual(target.read_text(encoding="utf-8"), "latest")

    def test_background_queue_pauses_and_resumes_for_streams(self) -> None:
        queue = PriorityBackgroundQueue()
        completed: list[bool] = []
        queue.pause()
        queue.submit(lambda: completed.append(True))
        time.sleep(0.04)
        self.assertEqual(completed, [])
        queue.resume()
        self.assertTrue(queue.flush())
        self.assertEqual(completed, [True])

    def test_feature_exception_falls_back_and_high_mode_skips_optimization(self) -> None:
        perf_mode.set_mode("ultra")
        self.assertEqual(
            ultra_or_fallback("prompt_cache", lambda: (_ for _ in ()).throw(RuntimeError("failed")), lambda: "original"),
            "original",
        )
        perf_mode.set_mode("high")
        calls: list[str] = []
        result = ultra_or_fallback(
            "prompt_cache",
            lambda: calls.append("optimized") or "optimized",
            lambda: calls.append("original") or "original",
        )
        self.assertEqual(result, "original")
        self.assertEqual(calls, ["original"])

    def test_query_embedding_cache_reuses_computed_vector(self) -> None:
        calls = []

        def calculate() -> list[float]:
            calls.append(True)
            return [0.25, 0.5]

        self.assertEqual(cached_query_embedding("model", "query", calculate), (0.25, 0.5))
        self.assertEqual(cached_query_embedding("model", "query", calculate), (0.25, 0.5))
        self.assertEqual(calls, [True])

    def test_provider_client_cleanup_handles_an_empty_cache(self) -> None:
        clear_thread_clients()

    def test_timing_overlay_emits_stage_and_turn_metrics(self) -> None:
        emitted: list[dict] = []
        timer = TurnTiming(overlay=True, emit=emitted.append)
        timer.start_stage("prompt_build")
        time.sleep(0.002)
        timer.end_stage("prompt_build")
        timer.mark_first_token()
        timer.set("tools_sent", 3)
        metrics = timer.finish({"inputTokens": 128})

        self.assertIsNotNone(metrics)
        self.assertEqual(len(emitted), 1)
        self.assertEqual(emitted[0]["prompt_tokens"], 128)
        self.assertEqual(emitted[0]["tools_sent"], 3)
        self.assertGreater(emitted[0]["prompt_build_ms"], 0)
        self.assertIsNotNone(emitted[0]["time_to_first_token_ms"])

    def test_inactive_timing_has_no_clock_cost(self) -> None:
        from unittest.mock import patch
        from zeno.ultra import timing

        with patch.object(timing.time, "perf_counter", side_effect=AssertionError("clock should be idle")):
            timer = TurnTiming()
            timer.start_stage("prompt_build")
            timer.end_stage("prompt_build")
            timer.mark_first_token()
            self.assertIsNone(timer.finish())

    def test_project_context_separates_static_instructions_from_current_date(self) -> None:
        perf_mode.set_mode("ultra")
        with tempfile.TemporaryDirectory() as directory:
            store = ProjectStore(directory)
            project = store.create_project({
                "name": "Prompt stability",
                "instructions": "Current project date: {{today}}",
                "knowledge_mode": "full",
                "use_global_memory": False,
            })
            context = build_project_context(project["id"], "Question", {}, store)
            self.assertIn("Current project date: the current date", context["static_prompt_addendum"])
            self.assertNotIn("Current project date: 20", context["static_prompt_addendum"])
            self.assertIn("[Current date:", context["dynamic_prompt_addendum"])

    def test_project_database_tuning_is_disabled_in_high_mode(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            store = ProjectStore(directory)
            perf_mode.set_mode("high")
            with store._connect() as connection:
                self.assertEqual(connection.execute("PRAGMA journal_mode").fetchone()[0], "delete")
            perf_mode.set_mode("ultra")
            with store._connect() as connection:
                self.assertEqual(connection.execute("PRAGMA journal_mode").fetchone()[0], "wal")


if __name__ == "__main__":
    unittest.main()
