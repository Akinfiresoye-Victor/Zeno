"""
Comprehensive unit tests for ThistleMini (Phases 1-8).
"""

from __future__ import annotations

from datetime import datetime
from pathlib import Path
import tempfile
import threading
import unittest
import urllib.error
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from zeno.agent import AgentTaskCancelled
from zeno.mini.app import SingleInstanceLock, ThistleMiniApp
from zeno.mini.context import guess_workspace_from_title
from zeno.mini.engine import MiniAgentAdapter, _build_errand_prompt, execute_errand, try_deterministic_slash
from zeno.mini.errands import ErrandManager
from zeno.mini.hotkeys import parse_hotkey
from zeno.mini.host_bridge import _wait_for_mini_ready
from zeno.mini.mascot_tray import render_tray_icon
from zeno.mini.packs import get_pack_tools, get_total_registry_size, make_request_tools_fn
from zeno.mini.router import RoutePlan, route_errand_tools
from zeno.mini.routines import render_template, should_schedule_fire
from zeno.mini.safety_bridge import ApprovalBroker, evaluate_tool_with_orchid
from zeno.mini.store import (
    close_mini_db,
    create_errand_record,
    get_errand,
    init_mini_db,
    mark_interrupted_errands,
    update_errand_record,
    write_handoff_record,
)


class TestHotkeys(unittest.TestCase):
    def test_valid_hotkey_normalization(self) -> None:
        ok, mods, vk, norm, err = parse_hotkey("shift + ctrl + space")
        self.assertTrue(ok, err)
        self.assertEqual(norm, "Ctrl+Shift+Space")
        self.assertEqual(vk, 0x20)
        self.assertGreater(mods, 0)

    def test_rejects_missing_modifier(self) -> None:
        ok, _, _, _, err = parse_hotkey("Space")
        self.assertFalse(ok)
        self.assertIn("modifier", err.lower())


class TestSingleInstance(unittest.TestCase):
    def test_lock_and_summon_ipc(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            lock_path = Path(tmp) / "mini.lock"
            summoned = threading.Event()
            lock = SingleInstanceLock(lock_path=lock_path)
            with patch("zeno.mini.app.MUTEX_NAME", f"Local\\ThistleMini_Test_{id(self)}"):
                self.assertTrue(lock.acquire(on_summon=summoned.set))
                self.assertTrue(lock.notify_running_instance())
                self.assertTrue(summoned.wait(timeout=1.5))
                lock.release()

    def test_quit_ipc_requests_graceful_shutdown(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            lock_path = Path(tmp) / "mini.lock"
            shutdown = threading.Event()
            lock = SingleInstanceLock(lock_path=lock_path)
            with patch("zeno.mini.app.MUTEX_NAME", f"Local\\ThistleMini_Quit_{id(self)}"):
                self.assertTrue(lock.acquire(on_shutdown=shutdown.set))
                self.assertTrue(lock.stop_running_instance())
                self.assertTrue(shutdown.wait(timeout=1.5))
                lock.release()


class TestErrandStoreAndCaps(unittest.TestCase):
    def test_errand_lifecycle_and_recovery(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = str(Path(tmp) / "mini.db")
            init_mini_db(db_path=db)
            rec = create_errand_record("Check git", "typed", {"workspace": "C:/repo"}, db_path=db)
            eid = rec["id"]
            self.assertEqual(rec["status"], "queued")
            update_errand_record(eid, db_path=db, status="running", current_step="git_status")
            recovered = mark_interrupted_errands(db_path=db)
            self.assertEqual(recovered, 1)
            after = get_errand(eid, db_path=db)
            self.assertIsNotNone(after)
            self.assertEqual(after["status"], "interrupted")  # type: ignore[index]
            close_mini_db()

    def test_errand_cancel_and_handoff(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = str(Path(tmp) / "mini.db")
            init_mini_db(db_path=db)
            rec = create_errand_record("Long task", "typed", {}, db_path=db)
            broker = ApprovalBroker()
            mgr = ErrandManager(approval_broker=broker, db_path=db)
            self.assertTrue(mgr.cancel(rec["id"]))
            mgr.shutdown()
            handoff_path = write_handoff_record(rec)
            self.assertTrue(Path(handoff_path).exists())
            close_mini_db()


class TestToolDietRouter(unittest.TestCase):
    def test_zero_tools_for_pure_text(self) -> None:
        plan = route_errand_tools(
            "Rewrite this email politely",
            context={"selection": "Send me the file now."},
            allow_llm_stage2=False,
        )
        self.assertTrue(plan.zero_tools)
        self.assertEqual(plan.tools_exposed, 0)
        self.assertGreater(plan.tokens_saved_est, 0)

    def test_dev_pack_for_git_slash(self) -> None:
        plan = route_errand_tools("/git status", context={}, allow_llm_stage2=False)
        self.assertIn("dev", plan.packs)
        self.assertGreater(plan.tools_exposed, 0)
        self.assertLess(plan.tools_exposed, get_total_registry_size())

    def test_core_pack_at_most_10(self) -> None:
        core_tools = get_pack_tools(["core"])
        self.assertLessEqual(len(core_tools), 10)

    def test_request_tools_expansion_limit(self) -> None:
        calls: list[str] = []

        def on_expand(pack: str, _tools: list[object]) -> tuple[bool, str]:
            calls.append(pack)
            return True, f"Added {pack}"

        fn = make_request_tools_fn(on_expand, max_expansions=2)
        self.assertIn("Added", fn("files"))
        self.assertIn("Added", fn("web"))
        self.assertIn("limit", fn("dev").lower())
        self.assertEqual(len(calls), 2)


class TestMiniEngine(unittest.TestCase):
    @patch("zeno.mini.errands.get_usage_stats", return_value={"today_tokens_used": 0})
    @patch("zeno.mini.errands.load_mini_settings", return_value={"paused": False})
    @patch("zeno.mini.errands.create_errand_record", return_value={"id": "test-errand"})
    def test_recent_context_is_runtime_only(
        self,
        create_record: MagicMock,
        _load_settings: MagicMock,
        _usage: MagicMock,
    ) -> None:
        manager = ErrandManager(ApprovalBroker())
        try:
            with patch.object(manager._pool, "submit") as submit:
                manager.submit(
                    "Check that price",
                    context={"workspace": "C:\\repo"},
                    transient_context="Previous request: search Jiji for a laptop",
                )
            stored_context = create_record.call_args.args[2]
            runtime_context = submit.call_args.args[3]
            self.assertNotIn("_recent_conversation", stored_context)
            self.assertIn("Jiji", runtime_context["_recent_conversation"])
        finally:
            manager.shutdown()

    def test_recent_context_is_added_to_prompt_without_changing_request(self) -> None:
        prompt = _build_errand_prompt(
            "Check its price",
            {"_recent_conversation": "Previous request: search Jiji for a laptop"},
            {},
        )
        self.assertIn("Check its price", prompt)
        self.assertIn("Previous request: search Jiji for a laptop", prompt)

    def test_adapter_keeps_initial_dynamic_tools_for_agent_loop(self) -> None:
        adapter = MiniAgentAdapter("test", threading.Event(), ApprovalBroker())
        request_tools = lambda pack: pack
        client = MagicMock()
        client.models.generate_content.return_value = SimpleNamespace(
            text="Done",
            function_calls=None,
            usage_metadata=None,
            candidates=[],
        )

        with patch("google.genai.Client", return_value=client):
            adapter._run_gemini_sdk_loop(
                model_name="gemini-test",
                api_key="test",
                messages_history=[{"role": "user", "content": "hello"}],
                original_user_prompt="hello",
                tool_catalog=[],
                initial_dynamic_tools={"request_tools": request_tools},
            )

        self.assertIs(adapter._dynamic_tools["request_tools"], request_tools)

    def test_agent_loop_stops_before_processing_late_model_response(self) -> None:
        cancel_event = threading.Event()
        adapter = MiniAgentAdapter("test", cancel_event, ApprovalBroker())
        client = MagicMock()

        def finish_after_stop(**_kwargs: object) -> SimpleNamespace:
            cancel_event.set()
            return SimpleNamespace(
                text="Do not process this response",
                function_calls=None,
                usage_metadata=None,
                candidates=[],
            )

        client.models.generate_content.side_effect = finish_after_stop
        with patch("google.genai.Client", return_value=client):
            with self.assertRaises(AgentTaskCancelled):
                adapter._run_gemini_sdk_loop(
                    model_name="gemini-test",
                    api_key="test",
                    messages_history=[{"role": "user", "content": "hello"}],
                    original_user_prompt="hello",
                    tool_catalog=[],
                )

    def test_stop_closes_active_model_client(self) -> None:
        from zeno.agent import ZenoAgent

        agent = ZenoAgent()
        client = MagicMock()
        agent._active_client = client

        agent.stop()

        client.close.assert_called_once()

    @patch.dict("os.environ", {"GEMINI_API_KEY": ""})
    @patch("zeno.mini.engine.load_env_cached")
    @patch(
        "zeno.mini.engine.load_mini_settings",
        return_value={
            "model_mode": "local",
            "local_model": "test-model",
            "ollama_url": "http://localhost:11434",
            "context": {},
        },
    )
    @patch("zeno.mini.engine.route_errand_tools")
    @patch("zeno.mini.engine._run_ollama", return_value=("Done", 2, 3))
    def test_local_route_uses_route_plan_token_savings(
        self,
        _run_ollama: MagicMock,
        route_tools: MagicMock,
        _load_settings: MagicMock,
        _load_env: MagicMock,
    ) -> None:
        route_tools.return_value = RoutePlan(
            packs=[],
            tools=[],
            zero_tools=True,
            slash_command="",
            stage="zero",
            tools_exposed=0,
            tools_total=10,
            tokens_saved_est=123,
        )

        result = execute_errand(
            "test",
            "check this",
            {},
            threading.Event(),
            ApprovalBroker(),
        )

        self.assertEqual(result["tokens_saved_est"], 123)

    @patch.dict("os.environ", {"GEMINI_API_KEY": ""})
    @patch("zeno.mini.engine.load_env_cached")
    @patch(
        "zeno.mini.engine.load_mini_settings",
        return_value={
            "model_mode": "local",
            "local_model": "test-model",
            "ollama_url": "http://localhost:11434",
            "context": {},
        },
    )
    @patch("zeno.mini.engine.route_errand_tools")
    @patch(
        "zeno.mini.engine._run_ollama",
        side_effect=urllib.error.URLError(ConnectionRefusedError(10061, "Connection refused")),
    )
    def test_local_route_explains_ollama_connection_failure(
        self,
        _run_ollama: MagicMock,
        route_tools: MagicMock,
        _load_settings: MagicMock,
        _load_env: MagicMock,
    ) -> None:
        route_tools.return_value = RoutePlan(
            packs=[],
            tools=[],
            zero_tools=True,
            slash_command="",
            stage="zero",
            tools_exposed=0,
            tools_total=10,
            tokens_saved_est=123,
        )

        with self.assertRaisesRegex(RuntimeError, "Start Ollama or choose Fast/Smart"):
            execute_errand(
                "test",
                "check this",
                {},
                threading.Event(),
                ApprovalBroker(),
            )


class TestMiniStartupReadiness(unittest.TestCase):
    def test_waits_until_ipc_is_ready(self) -> None:
        with (
            patch("zeno.mini.host_bridge.is_mini_running", side_effect=[False, True]),
            patch("zeno.mini.host_bridge.time.sleep"),
        ):
            self.assertTrue(_wait_for_mini_ready(timeout_seconds=1))

    def test_reports_timeout_when_ipc_never_starts(self) -> None:
        with patch("zeno.mini.host_bridge.is_mini_running", return_value=False):
            self.assertFalse(_wait_for_mini_ready(timeout_seconds=0))

    def test_startup_setting_failure_is_reported_without_saving(self) -> None:
        from zeno.mini import host_bridge

        with (
            patch.object(host_bridge, "find_mini_executable", return_value=None),
            patch.object(host_bridge, "set_start_with_windows", return_value=(False, "Registry denied")),
            patch.object(host_bridge, "save_mini_settings") as save_settings,
        ):
            result = host_bridge.update_thistle_mini_settings({"start_with_windows": True})

        self.assertEqual(result, {"ok": False, "error": "Registry denied"})
        save_settings.assert_not_called()

    def test_restart_stops_then_launches_mini(self) -> None:
        from zeno.mini import host_bridge

        with (
            patch.object(host_bridge, "is_mini_running", side_effect=[True, True, False, False]),
            patch("zeno.mini.app.SingleInstanceLock.stop_running_instance", return_value=True),
            patch.object(host_bridge.time, "sleep"),
            patch.object(host_bridge, "launch_thistle_mini", return_value={"ok": True, "running": True}) as launch,
        ):
            result = host_bridge.restart_thistle_mini()

        self.assertTrue(result["ok"])
        launch.assert_called_once_with(summon=True)

    @patch("zeno.mini.engine.save_reminder", return_value={"id": "reminder", "text": "Alarm"})
    @patch("zeno.mini.engine.route_errand_tools")
    @patch("zeno.mini.engine.load_mini_settings", return_value={"context": {}})
    @patch("zeno.mini.engine.load_env_cached")
    def test_natural_reminder_never_enters_tool_routing(
        self,
        _load_env: MagicMock,
        _load_settings: MagicMock,
        route_tools: MagicMock,
        _save_reminder: MagicMock,
    ) -> None:
        result = execute_errand(
            "alarm",
            "Set an alarm for 7 AM",
            {},
            threading.Event(),
            ApprovalBroker(),
        )
        self.assertEqual(result["tool_count"], 0)
        route_tools.assert_not_called()


class TestSafetyContextDeterministic(unittest.TestCase):
    def test_orchid_blocks_destructive(self) -> None:
        verdict, _, _ = evaluate_tool_with_orchid("shell_run", {"command": "rm -rf /"}, autonomy="auto")
        self.assertEqual(verdict, "DENY")

    def test_assist_allows_reads_and_asks_writes(self) -> None:
        v_read, _, _ = evaluate_tool_with_orchid("read_file", {"path": "README.md"}, autonomy="assist")
        v_write, _, _ = evaluate_tool_with_orchid(
            "write_file",
            {"path": str(Path.home() / "Documents" / "test_mini_out.txt")},
            autonomy="assist",
        )
        self.assertEqual(v_read, "ALLOW")
        self.assertEqual(v_write, "ASK_USER")

    def test_deterministic_slash_note_and_remind(self) -> None:
        init_mini_db()
        res_note = try_deterministic_slash("/note Buy milk", {})
        self.assertIsNotNone(res_note)
        self.assertEqual(res_note["model_used"], "deterministic")  # type: ignore[index]
        res_rem = try_deterministic_slash("/remind in 15m Stand up", {})
        self.assertIsNotNone(res_rem)
        self.assertEqual(res_rem["model_used"], "deterministic")  # type: ignore[index]

    @patch("zeno.mini.engine.save_reminder", return_value={"id": "reminder", "text": "Alarm"})
    def test_natural_alarm_is_saved_without_tools(self, save: MagicMock) -> None:
        result = try_deterministic_slash("Set an alarm for 7:30 AM to wake me", {})
        self.assertIsNotNone(result)
        self.assertEqual(result["model_used"], "deterministic")  # type: ignore[index]
        self.assertIn("Alarm set for", result["result"])  # type: ignore[index]
        due = datetime.fromisoformat(save.call_args.args[1])
        self.assertEqual((due.hour, due.minute), (7, 30))

    @patch("zeno.mini.engine.save_reminder")
    def test_natural_alarm_without_time_asks_for_time_without_tools(self, save: MagicMock) -> None:
        result = try_deterministic_slash("Set an alarm", {})
        self.assertEqual(result["result"], "What time should I set the alarm for?")  # type: ignore[index]
        save.assert_not_called()

    @patch("zeno.mini.engine.save_reminder", return_value={"id": "reminder", "text": "drink water"})
    def test_natural_relative_reminder_keeps_the_requested_label(self, save: MagicMock) -> None:
        result = try_deterministic_slash("Remind me to drink water in 15 minutes", {})
        self.assertIn("Reminder set for", result["result"])  # type: ignore[index]
        self.assertEqual(save.call_args.args[0], "drink water")
        due = datetime.fromisoformat(save.call_args.args[1])
        self.assertGreater((due - datetime.now()).total_seconds(), 14 * 60)

    def test_recent_conversation_expires_after_two_minutes(self) -> None:
        app = ThistleMiniApp.__new__(ThistleMiniApp)
        app._recent_chat = ("Search Jiji", "Found three laptops", 100.0)
        app._recent_chat_lock = threading.Lock()
        with patch("zeno.mini.app.time.monotonic", return_value=219.0):
            self.assertIn("Found three laptops", app.recent_conversation_context() or "")
        with patch("zeno.mini.app.time.monotonic", return_value=221.0):
            self.assertIsNone(app.recent_conversation_context())

    def test_workspace_guess_from_title(self) -> None:
        ws = guess_workspace_from_title("app.py - zeno-ai-assistant - Visual Studio Code", "Code.exe")
        self.assertTrue(bool(ws))


class TestRoutinesAndMascotTray(unittest.TestCase):
    def test_schedule_and_template(self) -> None:
        now = datetime(2026, 12, 4, 9, 0)
        self.assertTrue(
            should_schedule_fire({"time": "09:00", "weekdays": [4], "interval_minutes": 0}, now, "", 300)
        )
        self.assertEqual(
            render_template("/summarize {file} ({date})", {"file": "a.pdf", "date": "2026-12-04"}),
            "/summarize a.pdf (2026-12-04)",
        )

    def test_tray_icon_renders_both_styles(self) -> None:
        for style in ("logo", "thistle"):
            for status in ("idle", "working", "approval", "done", "error", "paused"):
                img = render_tray_icon(status, style=style, size=32)  # type: ignore[arg-type]
                self.assertEqual(img.size, (32, 32))


if __name__ == "__main__":
    unittest.main()
