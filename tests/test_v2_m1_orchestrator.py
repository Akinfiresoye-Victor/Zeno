"""
Unit tests for Milestone 1: Data models, transitions, persistence, checklist projection, resume logic.
"""

from __future__ import annotations

import json
from pathlib import Path
import tempfile
import unittest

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


class TestMilestone1Orchestrator(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.workspace_dir = Path(self.temp_dir.name)
        self.orch = V2Orchestrator(self.workspace_dir, goal="Test Project Goal")

    def tearDown(self):
        self.temp_dir.cleanup()

    def test_initial_state_is_intake(self):
        self.assertEqual(self.orch.current_phase, Phase.INTAKE)

    def test_legal_transitions_sequence(self):
        self.orch.transition(Phase.SPEC, reason="Intake complete")
        self.assertEqual(self.orch.current_phase, Phase.SPEC)

        self.orch.transition(Phase.BLUEPRINT, reason="Spec complete")
        self.assertEqual(self.orch.current_phase, Phase.BLUEPRINT)

        self.orch.transition(Phase.PLAN, reason="Blueprint approved")
        self.assertEqual(self.orch.current_phase, Phase.PLAN)

        self.orch.transition(Phase.PER_UNIT, reason="Plan approved")
        self.assertEqual(self.orch.current_phase, Phase.PER_UNIT)

        self.orch.transition(Phase.INTEGRATION, reason="All units done")
        self.assertEqual(self.orch.current_phase, Phase.INTEGRATION)

        self.orch.transition(Phase.GOAL_AUDIT, reason="Integration done")
        self.assertEqual(self.orch.current_phase, Phase.GOAL_AUDIT)

        self.orch.transition(Phase.DONE, reason="Audit signed")
        self.assertEqual(self.orch.current_phase, Phase.DONE)

        # Check run_log.jsonl
        log_lines = self.orch.run_log_file.read_text(encoding="utf-8").strip().splitlines()
        self.assertEqual(len(log_lines), 7)
        first_entry = json.loads(log_lines[0])
        self.assertEqual(first_entry["from_phase"], "INTAKE")
        self.assertEqual(first_entry["to_phase"], "SPEC")

    def test_illegal_transition_raises(self):
        with self.assertRaises(IllegalTransition):
            self.orch.transition(Phase.DONE, reason="Skip to done")
        self.assertEqual(self.orch.current_phase, Phase.INTAKE)

        with self.assertRaises(IllegalTransition):
            self.orch.transition(Phase.PER_UNIT, reason="Skip planning")
        self.assertEqual(self.orch.current_phase, Phase.INTAKE)

    def test_spec_atomic_persistence(self):
        spec = Spec(
            goal="Build a CLI tool",
            project_type="cli_tool",
            requirements=[
                Requirement(
                    id="R1",
                    text="Parse args",
                    priority=RequirementPriority.MUST,
                    acceptance_criteria=["--help displays usage"],
                )
            ],
            user_journeys=[
                UserJourney(id="J1", title="Run tool", steps=["run with -h"], expected_outcome="help text")
            ],
            assumptions=["Python 3.14"],
            out_of_scope=["GUI"],
        )
        self.orch.save_spec(spec)
        self.assertTrue(self.orch.spec_file.exists())

        # Load back in a fresh orchestrator
        fresh = V2Orchestrator(self.workspace_dir)
        loaded = fresh.load_spec()
        self.assertIsNotNone(loaded)
        self.assertEqual(loaded.goal, "Build a CLI tool")
        self.assertEqual(len(loaded.requirements), 1)
        self.assertEqual(loaded.requirements[0].id, "R1")

    def test_blueprint_atomic_persistence(self):
        bp = Blueprint(
            files=[FileSpec(path="cli.py", responsibility="CLI entry", layer="app", max_loc=100)],
            interfaces=[InterfaceContract(file="cli.py", name="main", return_type="int")],
            entry_point="cli.py",
        )
        self.orch.save_blueprint(bp)
        fresh = V2Orchestrator(self.workspace_dir)
        loaded = fresh.load_blueprint()
        self.assertIsNotNone(loaded)
        self.assertEqual(loaded.entry_point, "cli.py")
        self.assertEqual(len(loaded.files), 1)

    def test_plan_save_projects_checklist_json(self):
        plan = Plan(
            units=[
                WorkUnit(
                    id="unit-1",
                    title="Walking Skeleton",
                    goal="Setup entry point and basic CLI argument parser",
                    covers=["R1"],
                    files_allowed=["cli.py"],
                    acceptance=["CLI returns 0 on --help"],
                    kind=WorkUnitKind.SKELETON,
                    status=WorkUnitStatus.DONE,
                ),
                WorkUnit(
                    id="unit-2",
                    title="Implement Core Logic",
                    goal="Implement core operations",
                    depends_on=["unit-1"],
                    covers=["R1"],
                    files_allowed=["logic.py"],
                    acceptance=["Tests pass"],
                    kind=WorkUnitKind.FEATURE,
                    status=WorkUnitStatus.BUILDING,
                ),
            ]
        )
        self.orch.save_plan(plan)
        self.assertTrue(self.orch.plan_file.exists())
        self.assertTrue(self.orch.checklist_file.exists())

        # Verify checklist.json structure for UI compatibility
        with open(self.orch.checklist_file, "r", encoding="utf-8") as f:
            cdata = json.load(f)

        self.assertIn("steps", cdata)
        self.assertEqual(len(cdata["steps"]), 2)
        s1 = cdata["steps"][0]
        self.assertEqual(s1["id"], "unit-1")
        self.assertEqual(s1["status"], "verified")
        self.assertEqual(s1["dependencies"], [])
        self.assertEqual(s1["depends_on"], [])
        self.assertIn("files_created", s1["evidence"])

        s2 = cdata["steps"][1]
        self.assertEqual(s2["id"], "unit-2")
        self.assertEqual(s2["status"], "running")
        self.assertEqual(s2["dependencies"], ["unit-1"])

    def test_resume_logic_resets_inflight_units(self):
        plan = Plan(
            units=[
                WorkUnit(
                    id="unit-1",
                    title="Unit 1",
                    goal="Goal 1",
                    status=WorkUnitStatus.DONE,
                ),
                WorkUnit(
                    id="unit-2",
                    title="Unit 2",
                    goal="Goal 2",
                    depends_on=["unit-1"],
                    status=WorkUnitStatus.BUILDING,  # In-flight during simulated crash
                ),
                WorkUnit(
                    id="unit-3",
                    title="Unit 3",
                    goal="Goal 3",
                    depends_on=["unit-2"],
                    status=WorkUnitStatus.PENDING,
                ),
            ]
        )
        self.orch.save_plan(plan)

        # Fresh orchestrator restarts
        new_orch = V2Orchestrator(self.workspace_dir)
        resumed_phase = new_orch.resume()

        self.assertEqual(resumed_phase, Phase.PER_UNIT)
        reloaded_plan = new_orch.load_plan()
        self.assertEqual(reloaded_plan.units[0].status, WorkUnitStatus.DONE)
        self.assertEqual(reloaded_plan.units[1].status, WorkUnitStatus.PENDING)  # Reset!
        self.assertEqual(reloaded_plan.units[2].status, WorkUnitStatus.PENDING)

    def test_resume_when_all_units_done(self):
        plan = Plan(
            units=[
                WorkUnit(
                    id="unit-1",
                    title="Unit 1",
                    goal="Goal 1",
                    status=WorkUnitStatus.DONE,
                ),
            ]
        )
        self.orch.save_plan(plan)
        new_orch = V2Orchestrator(self.workspace_dir)
        resumed = new_orch.resume()
        self.assertEqual(resumed, Phase.INTEGRATION)


if __name__ == "__main__":
    unittest.main()
