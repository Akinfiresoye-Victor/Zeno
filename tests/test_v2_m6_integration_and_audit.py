"""
Unit tests for Milestone 6: Integration, Goal Audit, Completion Rule, and Escalation Report.
"""

from __future__ import annotations

import json
from pathlib import Path
import tempfile
import unittest

from zeno.agents.bud import ZenoBud
from zeno.agents.gladiolus import ZenoGladiolus
from zeno.agents.orchid import ZenoOrchid
from zeno.engine.coverage import CoverageTracker
from zeno.engine.escalation import generate_escalation_report
from zeno.engine.models import (
    Blueprint,
    FileSpec,
    Plan,
    Requirement,
    RequirementPriority,
    Spec,
    UserJourney,
    WorkUnit,
    WorkUnitKind,
    WorkUnitStatus,
)


class TestMilestone6IntegrationAndAudit(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.workspace_dir = Path(self.temp_dir.name)
        self.orchid = ZenoOrchid(project_dir=self.workspace_dir)
        self.gladiolus = ZenoGladiolus(project_dir=self.workspace_dir)
        self.bud = ZenoBud(project_dir=self.workspace_dir, orchid=self.orchid)

    def tearDown(self):
        self.temp_dir.cleanup()

    # --- 1. BUD HARD CONTRACTS: FORBIDDEN FROM VERIFYING OR COMPLETING ---
    def test_bud_cannot_verify_or_complete_anything(self):
        with self.assertRaises(PermissionError):
            self.bud.mark_step_verified("step-1")

        with self.assertRaises(PermissionError):
            self.bud.mark_project_complete()

    # --- 2. GLADIOLUS GOAL AUDIT AND COMPLETION TOKEN ---
    def test_gladiolus_completion_blocked_when_must_req_untested(self):
        spec = Spec(
            goal="Test Project",
            project_type="generic",
            requirements=[
                Requirement(id="R1", text="R1 core", priority=RequirementPriority.MUST),
                Requirement(id="R2", text="R2 core", priority=RequirementPriority.MUST),
            ],
            user_journeys=[
                UserJourney(id="J1", title="J1 journey", steps=["step1"], expected_outcome="ok")
            ],
        )
        plan = Plan(
            units=[
                WorkUnit(id="u-1", title="U1", goal="G1", covers=["R1"], files_allowed=["a.py"], acceptance=["ok"], kind=WorkUnitKind.SKELETON, status=WorkUnitStatus.DONE),
                WorkUnit(id="u-2", title="U2", goal="G2", covers=["R2"], files_allowed=["b.py"], acceptance=["ok"], status=WorkUnitStatus.DONE),
            ]
        )

        cov = CoverageTracker(self.workspace_dir)
        cov.initialize(spec, plan)

        # Only pass R1 test
        cov.record_test_run("test_r1", passed=True, covers_requirements=["R1"])

        # Completion MUST be blocked because R2 and J1 are not passing!
        success, token, logs = self.gladiolus.sign_project_completion(spec, plan, cov)
        self.assertFalse(success)
        self.assertIsNone(token)
        self.assertTrue(any("Goal audit failed" in l for l in logs))

        # Now pass R2 test and J1 journey
        cov.record_test_run("test_r2", passed=True, covers_requirements=["R2"])
        cov.record_journey_run("J1", passed=True, notes="Verified")

        # Now completion MUST succeed and mint signed completion token!
        success, token, logs = self.gladiolus.sign_project_completion(spec, plan, cov)
        self.assertTrue(success, msg=f"Completion failed: {logs}")
        self.assertIsNotNone(token)
        self.assertEqual(token.step_id, "PROJECT_COMPLETION")
        self.assertTrue(token.is_valid())

    # --- 3. PROGRESS WATCHDOG AND ESCALATION REPORT ---
    def test_escalation_report_generation(self):
        plan = Plan(
            units=[
                WorkUnit(id="u-1", title="U1", goal="G1", status=WorkUnitStatus.DONE),
                WorkUnit(id="u-2", title="U2", goal="G2", status=WorkUnitStatus.BLOCKED, failure_signature="sig_fail_2"),
                WorkUnit(id="u-3", title="U3", goal="G3", status=WorkUnitStatus.BLOCKED, failure_signature="sig_fail_3"),
                WorkUnit(id="u-4", title="U4", goal="G4", status=WorkUnitStatus.BLOCKED, failure_signature="sig_fail_4"),
            ]
        )
        cov = CoverageTracker(self.workspace_dir)

        report = generate_escalation_report(
            workspace_dir=self.workspace_dir,
            plan=plan,
            coverage=cov,
            halt_reason="Progress watchdog: 3 consecutive units ended BLOCKED.",
        )

        self.assertEqual(report["status"], "ESCALATED")
        self.assertEqual(report["max_consecutive_blocked"], 3)
        self.assertEqual(report["units_done_count"], 1)
        self.assertEqual(report["units_blocked_count"], 3)
        self.assertTrue((self.workspace_dir / ".zeno" / "escalation_report.json").exists())

    def test_integration_generates_and_runs_user_journey_tests(self):
        (self.workspace_dir / "calculator.py").write_text(
            "def add(left, right):\n    return left + right\n",
            encoding="utf-8",
        )
        spec = Spec(
            goal="Calculator",
            project_type="generic",
            user_journeys=[
                UserJourney(
                    id="J1",
                    title="Add two values",
                    steps=["Enter two values", "Submit the calculation"],
                    expected_outcome="The sum is shown",
                )
            ],
        )
        blueprint = Blueprint(
            files=[FileSpec(path="calculator.py", responsibility="Arithmetic", layer="logic")],
            entry_point="calculator.py",
            selftest_command="",
        )
        coverage = CoverageTracker(self.workspace_dir)
        coverage.initialize(spec, Plan())
        journey_test = (
            "import unittest\n"
            "from calculator import add\n\n"
            "class TestJourneys(unittest.TestCase):\n"
            "    def test_journey_j1(self):\n"
            "        self.assertEqual(add(2, 3), 5)\n"
        )

        passed, logs = self.gladiolus.verify_integration_and_journeys(
            spec=spec,
            blueprint=blueprint,
            playbook={"visual": False},
            llm_fn=lambda _prompt: journey_test,
            coverage=coverage,
        )

        self.assertTrue(passed, msg="\n".join(logs))
        self.assertEqual(coverage.journeys["J1"]["status"], "PASS")
        self.assertTrue(any("user journey tests passed" in line for line in logs))


if __name__ == "__main__":
    unittest.main()
