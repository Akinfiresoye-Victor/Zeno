"""
Comprehensive unit tests for ThistleMini (Phases 1-8).
"""

from __future__ import annotations

from datetime import datetime
from pathlib import Path
import tempfile
import threading
import unittest

from zeno.mini.app import SingleInstanceLock
from zeno.mini.context import guess_workspace_from_title
from zeno.mini.engine import try_deterministic_slash
from zeno.mini.errands import ErrandManager
from zeno.mini.hotkeys import parse_hotkey
from zeno.mini.mascot_tray import render_tray_icon
from zeno.mini.packs import get_pack_tools, get_total_registry_size, make_request_tools_fn
from zeno.mini.router import route_errand_tools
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
            self.assertTrue(lock.acquire(on_summon=summoned.set))
            self.assertTrue(lock.notify_running_instance())
            self.assertTrue(summoned.wait(timeout=1.5))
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
