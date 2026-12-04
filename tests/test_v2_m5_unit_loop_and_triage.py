"""
Unit tests for Milestone 5: Per-Unit Loop, Context Packs, Allow-List Guard, Triage, and Escalation Ladder.
"""

from __future__ import annotations

from pathlib import Path
import tempfile
import unittest

from zeno.agents.orchid import ZenoOrchid
from zeno.engine.models import Plan, WorkUnit, WorkUnitKind, WorkUnitStatus
from zeno.agents.roles import BugReport
from zeno.engine.v2_execution import _format_bug_report_failure, get_unfinished_dependencies
from zeno.engine.triage import (
    UnitEscalationLadder,
    classify_failure_type,
    compute_failure_signature,
)


class TestMilestone5UnitLoopAndTriage(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.workspace_dir = Path(self.temp_dir.name)
        self.orchid = ZenoOrchid(project_dir=self.workspace_dir)

    def tearDown(self):
        self.temp_dir.cleanup()

    # --- 1. FAILURE SIGNATURE NORMALIZATION TESTS ---
    def test_failure_signature_normalization(self):
        # Two errors on different machines with different paths and line numbers
        err1 = (
            "Traceback (most recent call last):\n"
            '  File "C:\\Users\\User\\Desktop\\app\\physics.py", line 42, in <module>\n'
            "    obj = 0x000001B9A1E0\n"
            "TypeError: unsupported operand type"
        )
        err2 = (
            "Traceback (most recent call last):\n"
            '  File "/home/runner/work/repo/physics.py", line 189, in <module>\n'
            "    obj = 0x7ffd9820c\n"
            "TypeError: unsupported operand type"
        )

        sig1 = compute_failure_signature("gate_3", err1, "physics.py")
        sig2 = compute_failure_signature("gate_3", err2, "physics.py")
        self.assertEqual(sig1, sig2, "Failure signatures must match after path, line number, and hex normalization")

    def test_terminal_failure_details_are_preserved_for_builder_repair(self):
        error = BugReport(
            step_id="unit-1",
            title="Acceptance test failed",
            severity="HIGH",
            error_trace="Traceback (most recent call last):\nAssertionError: expected 2, got 1",
            reproduction_steps=["python -m unittest tests.test_unit_1"],
            stderr="",
        )

        formatted = _format_bug_report_failure(error)

        self.assertIn("Acceptance test failed", formatted)
        self.assertIn("AssertionError: expected 2, got 1", formatted)
        self.assertLessEqual(len(formatted), 4000)

    def test_terminal_failure_details_are_bounded(self):
        error = BugReport(
            step_id="unit-1",
            title="Command failed",
            severity="HIGH",
            error_trace="x" * 10000,
            reproduction_steps=[],
        )

        formatted = _format_bug_report_failure(error)

        self.assertEqual(len(formatted), 4000)
        self.assertIn("[Earlier output truncated]", formatted)
        self.assertTrue(formatted.endswith("x" * 100))

    # --- 2. ESCALATION LADDER AND STAGNATION TESTS ---
    def test_escalation_ladder_progression_and_stagnation(self):
        unit = WorkUnit(
            id="unit-1",
            title="Physics Engine",
            goal="Implement Vector math",
            files_allowed=["physics.py"],
            acceptance=["Vectors work"],
            kind=WorkUnitKind.SKELETON,
        )
        ladder = UnitEscalationLadder(unit)

        # Attempt 1 (first failure) -> Rung 1: targeted_fix
        rung, action = ladder.record_attempt_failure("sig_alpha")
        self.assertEqual(rung, 1)
        self.assertEqual(action, "targeted_fix")

        # Attempt 2: Same error signature "sig_alpha" -> STAGNATION RULE TRIGGERS!
        # Skips rung 2 and jumps to rung 3: restart_different_approach
        rung, action = ladder.record_attempt_failure("sig_alpha")
        self.assertGreaterEqual(rung, 3)
        self.assertIn(action, ["restart_different_approach", "split_unit"])

    def test_escalation_ladder_sequential(self):
        unit = WorkUnit(
            id="unit-1",
            title="Physics Engine",
            goal="Implement Vector math",
            files_allowed=["physics.py"],
            acceptance=["Vectors work"],
            kind=WorkUnitKind.SKELETON,
        )
        ladder = UnitEscalationLadder(unit)

        # Sequential distinct errors
        r1, a1 = ladder.record_attempt_failure("sig_1")
        self.assertEqual(r1, 1)
        self.assertEqual(a1, "targeted_fix")

        r2, a2 = ladder.record_attempt_failure("sig_2")
        self.assertEqual(r2, 2)
        self.assertEqual(a2, "expanded_context")

        r3, a3 = ladder.record_attempt_failure("sig_3")
        self.assertEqual(r3, 3)
        self.assertEqual(a3, "restart_different_approach")

        r4, a4 = ladder.record_attempt_failure("sig_4")
        self.assertEqual(r4, 4)
        self.assertEqual(a4, "split_unit")

        r5, a5 = ladder.record_attempt_failure("sig_5")
        self.assertEqual(r5, 5)
        self.assertEqual(a5, "mark_blocked")

    # --- 3. CLASSIFY FAILURE TYPE ---
    def test_classify_failure_categories(self):
        self.assertEqual(
            classify_failure_type("Import Error", "ModuleNotFoundError: No module named 'requests'", 1),
            "environment",
        )
        self.assertEqual(
            classify_failure_type("Missing Method", "Layer violation in physics.py: import tkinter", 1),
            "contract_flaw",
        )
        self.assertEqual(
            classify_failure_type("Syntax Error", "SyntaxError: invalid syntax", 1),
            "code_bug",
        )

    # --- 4. ORCHID ALLOW-LIST GUARD TESTS ---
    def test_orchid_allow_list_veto_enforcement(self):
        self.orchid.active_files_allowed = ["physics.py", "tests/test_unit_1.py"]

        # 1. Write inside files_allowed -> ALLOW
        verdict, reason = self.orchid.review_proposed_action(
            tool_name="write_file",
            tool_args={"path": str(self.workspace_dir / "physics.py")},
        )
        self.assertEqual(verdict, "ALLOW")

        # 2. Write OUTSIDE files_allowed -> Orchid Veto (BLOCK)
        verdict, reason = self.orchid.review_proposed_action(
            tool_name="write_file",
            tool_args={"path": str(self.workspace_dir / "unauthorized_file.py")},
        )
        self.assertEqual(verdict, "BLOCK")
        self.assertIn("Target file is outside the unit's files_allowed", reason)

        # 3. Write outside sandbox boundary entirely -> Orchid Veto (BLOCK)
        verdict, reason = self.orchid.review_proposed_action(
            tool_name="write_file",
            tool_args={"path": "C:\\Windows\\System32\\bad.txt"},
        )
        self.assertEqual(verdict, "BLOCK")
        self.assertIn("Attempted write outside project sandbox", reason)

    def test_unit_is_blocked_until_all_dependencies_are_verified(self):
        dependency = WorkUnit(
            id="unit-1",
            files_allowed=["main.py"],
            status=WorkUnitStatus.PENDING,
        )
        next_unit = WorkUnit(
            id="unit-2",
            depends_on=["unit-1"],
            files_allowed=["feature.py"],
        )
        plan = Plan(units=[dependency, next_unit])

        self.assertEqual(get_unfinished_dependencies(next_unit, plan), ["unit-1"])
        dependency.status = WorkUnitStatus.DONE
        self.assertEqual(get_unfinished_dependencies(next_unit, plan), [])


if __name__ == "__main__":
    unittest.main()
