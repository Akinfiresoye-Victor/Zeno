"""
Comprehensive Test Suite for Zeno V2 Requirement-Driven Orchestrator.
Covers all 9 critical scenarios specified in Section 11 using the FakeLLM test double.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
import tempfile
import unittest

from zeno.agents.bud import ZenoBud
from zeno.agents.gladiolus import ZenoGladiolus
from zeno.agents.orchid import ZenoOrchid
from zeno.agents.roles import VerificationToken
from zeno.engine.coverage import CoverageTracker
from zeno.engine.models import (
    Blueprint,
    FileSpec,
    IllegalTransition,
    InterfaceContract,
    Phase,
    Plan,
    Requirement,
    RequirementPriority,
    Spec,
    UserJourney,
    WorkUnit,
    WorkUnitKind,
    WorkUnitStatus,
)
from zeno.engine.orchestrator import V2Orchestrator
from zeno.engine.planner import lint_plan
from zeno.engine.playbooks import get_playbook
from zeno.engine.triage import UnitEscalationLadder


class FakeLLM:
    """Scripted JSON double simulating LLM responses."""

    def __init__(self, responses: list[str]):
        self.responses = list(responses)
        self.prompts: list[str] = []

    def __call__(self, prompt: str) -> str:
        self.prompts.append(prompt)
        if not self.responses:
            raise RuntimeError("FakeLLM ran out of scripted responses")
        return self.responses.pop(0)


class TestV2OrchestratorComplete(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.workspace_dir = Path(self.temp_dir.name)
        self.orch = V2Orchestrator(self.workspace_dir, goal="Comprehensive V2 Test Project")
        self.orchid = ZenoOrchid(project_dir=self.workspace_dir)
        self.gladiolus = ZenoGladiolus(project_dir=self.workspace_dir)
        self.bud = ZenoBud(project_dir=self.workspace_dir, orchid=self.orchid)

    def tearDown(self):
        self.temp_dir.cleanup()

    # 1. Illegal transitions raise
    def test_illegal_transitions_raise(self):
        self.assertEqual(self.orch.current_phase, Phase.INTAKE)
        with self.assertRaises(IllegalTransition):
            self.orch.transition(Phase.PER_UNIT)
        with self.assertRaises(IllegalTransition):
            self.orch.transition(Phase.DONE)
        with self.assertRaises(IllegalTransition):
            self.orch.transition(Phase.GOAL_AUDIT)

    # 2. Linter rejects a 2-unit plan for 10 MUST requirements
    def test_linter_rejects_2_unit_plan_for_10_must_requirements(self):
        reqs = [
            Requirement(id=f"R{i}", text=f"Req {i}", priority=RequirementPriority.MUST, acceptance_criteria=[f"Check {i}"])
            for i in range(1, 11)
        ]
        spec = Spec(goal="Large app", project_type="generic", requirements=reqs)
        two_unit_plan = Plan(
            units=[
                WorkUnit(id="unit-1", title="U1", goal="G1", covers=["R1", "R2", "R3", "R4", "R5"], files_allowed=["a.py"], acceptance=["ok"], kind=WorkUnitKind.SKELETON),
                WorkUnit(id="unit-2", title="U2", goal="G2", depends_on=["unit-1"], covers=["R6", "R7", "R8", "R9", "R10"], files_allowed=["b.py"], acceptance=["ok"]),
            ]
        )
        is_valid, errors = lint_plan(two_unit_plan, spec, playbook_min_units=4)
        self.assertFalse(is_valid)
        self.assertTrue(any("below the minimum required floor" in e for e in errors))

    # 3. Ladder escalates in order
    def test_ladder_escalates_in_order(self):
        unit = WorkUnit(id="u-1", title="U1", goal="G1", files_allowed=["a.py"], acceptance=["ok"])
        ladder = UnitEscalationLadder(unit)

        r1, a1 = ladder.record_attempt_failure("sig_1")
        self.assertEqual((r1, a1), (1, "targeted_fix"))

        r2, a2 = ladder.record_attempt_failure("sig_2")
        self.assertEqual((r2, a2), (2, "expanded_context"))

        r3, a3 = ladder.record_attempt_failure("sig_3")
        self.assertEqual((r3, a3), (3, "restart_different_approach"))

        r4, a4 = ladder.record_attempt_failure("sig_4")
        self.assertEqual((r4, a4), (4, "split_unit"))

        r5, a5 = ladder.record_attempt_failure("sig_5")
        self.assertEqual((r5, a5), (5, "mark_blocked"))

    # 4. Stagnation skips rungs
    def test_stagnation_skips_rungs(self):
        unit = WorkUnit(id="u-1", title="U1", goal="G1", files_allowed=["a.py"], acceptance=["ok"])
        ladder = UnitEscalationLadder(unit)

        # Attempt 1: failure sig_A
        r1, _ = ladder.record_attempt_failure("sig_A")
        self.assertEqual(r1, 1)

        # Attempt 2: identical failure sig_A -> STAGNATION skips rung 2 directly to 3!
        r2, a2 = ladder.record_attempt_failure("sig_A")
        self.assertEqual(r2, 3)
        self.assertEqual(a2, "restart_different_approach")

    # 5. Resume after a simulated crash
    def test_resume_after_simulated_crash(self):
        plan = Plan(
            units=[
                WorkUnit(id="u-1", title="U1", goal="G1", status=WorkUnitStatus.DONE),
                WorkUnit(id="u-2", title="U2", goal="G2", depends_on=["u-1"], status=WorkUnitStatus.VERIFYING),
                WorkUnit(id="u-3", title="U3", goal="G3", depends_on=["u-2"], status=WorkUnitStatus.PENDING),
            ]
        )
        self.orch.save_plan(plan)

        # Crash happens, fresh orchestrator restarts
        fresh = V2Orchestrator(self.workspace_dir)
        phase = fresh.resume()
        self.assertEqual(phase, Phase.PER_UNIT)

        reloaded = fresh.load_plan()
        self.assertEqual(reloaded.units[1].status, WorkUnitStatus.PENDING)  # In-flight unit reset!

    # 6. Token invalid after a file edit
    def test_token_invalid_after_file_edit(self):
        f = self.workspace_dir / "target.py"
        f.write_text("initial code", encoding="utf-8")
        h1 = hashlib.sha256(f.read_bytes()).hexdigest()

        token = VerificationToken.create(
            step_id="u-1",
            passed=True,
            summary="Verified",
            file_hashes={"target.py": h1},
        )
        self.assertTrue(token.is_valid({"target.py": h1}))

        # Edit file -> hash changes
        f.write_text("tampered code", encoding="utf-8")
        h2 = hashlib.sha256(f.read_bytes()).hexdigest()
        self.assertFalse(token.is_valid({"target.py": h2}))

    # 7. Allow-list veto works
    def test_allow_list_veto_works(self):
        self.orchid.active_files_allowed = ["module_a.py"]
        verdict, msg = self.orchid.review_proposed_action(
            tool_name="write_file",
            tool_args={"path": str(self.workspace_dir / "module_b.py")},
        )
        self.assertEqual(verdict, "BLOCK")
        self.assertIn("Target file is outside the unit's files_allowed", msg)

    # 8. Completion is blocked when a MUST requirement has no passing test
    def test_completion_blocked_when_must_req_has_no_passing_test(self):
        spec = Spec(
            goal="App",
            project_type="generic",
            requirements=[Requirement(id="R1", text="R1 MUST", priority=RequirementPriority.MUST)],
        )
        plan = Plan(units=[WorkUnit(id="u-1", title="U1", goal="G1", covers=["R1"], files_allowed=["a.py"], acceptance=["ok"])])
        cov = CoverageTracker(self.workspace_dir)
        cov.initialize(spec, plan)

        # Before passing test
        ok, token, logs = self.gladiolus.sign_project_completion(spec, plan, cov)
        self.assertFalse(ok)
        self.assertIsNone(token)
        self.assertTrue(any("MUST Requirement 'R1'" in l for l in logs))

        # After passing test
        cov.record_test_run("test_r1", passed=True, covers_requirements=["R1"])
        ok, token, logs = self.gladiolus.sign_project_completion(spec, plan, cov)
        self.assertTrue(ok)
        self.assertIsNotNone(token)

    # 9. A vacuous test is rejected
    def test_vacuous_test_is_rejected(self):
        unit = WorkUnit(id="u-1", title="U1", goal="G1", files_allowed=["core.py"], acceptance=["ok"], kind=WorkUnitKind.SKELETON)
        bp = Blueprint(files=[FileSpec(path="core.py", responsibility="Core", layer="logic")])
        spec = Spec(goal="App", project_type="generic")

        vacuous_test = "import unittest\nclass T(unittest.TestCase):\n def test_v(self): self.assertEqual(1, 1)\n"
        real_red_test = "import unittest\nclass T(unittest.TestCase):\n def test_r(self): import core; self.assertTrue(hasattr(core, 'run'))\n"

        fake_llm = FakeLLM([vacuous_test, real_red_test])
        ok, test_files, logs = self.gladiolus.write_acceptance_tests(unit, bp, spec, fake_llm)
        self.assertTrue(ok)
        self.assertTrue(any("Vacuous test detected" in l for l in logs))
        self.assertTrue(any("Red-first check PASSED" in l for l in logs))


if __name__ == "__main__":
    unittest.main()
