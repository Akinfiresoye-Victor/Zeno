"""
Unit tests for Milestone 3: Playbooks, Project Classification, and Orchid Spec/Blueprint/Plan phases with lint-and-retry loops.
"""

from __future__ import annotations

import json
from pathlib import Path
import tempfile
import unittest

from zeno.agents.orchid import ZenoOrchid
from zeno.engine.models import (
    Blueprint,
    FileSpec,
    InterfaceContract,
    Plan,
    Requirement,
    RequirementPriority,
    Spec,
    UserJourney,
    WorkUnit,
    WorkUnitKind,
)
from zeno.engine.playbooks import classify_project_type, get_playbook
from zeno.safety.observer import compute_plan_mentality


class FakeLLM:
    """Scripted LLM test double that returns sequential responses."""

    def __init__(self, responses: list[str]):
        self.responses = list(responses)
        self.prompts_received: list[str] = []

    def __call__(self, prompt: str) -> str:
        self.prompts_received.append(prompt)
        if not self.responses:
            raise RuntimeError("FakeLLM ran out of scripted responses")
        return self.responses.pop(0)


class TestMilestone3OrchestrationPhases(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.workspace_dir = Path(self.temp_dir.name)
        self.orchid = ZenoOrchid(project_dir=self.workspace_dir)

    def tearDown(self):
        self.temp_dir.cleanup()

    # --- 1. PLAYBOOK & CLASSIFICATION TESTS ---
    def test_classify_project_type(self):
        self.assertEqual(classify_project_type("build a 2D car racing game in tkinter"), "tkinter_game")
        self.assertEqual(classify_project_type("build a REST API for a todo app with SQLite"), "rest_api")
        self.assertEqual(classify_project_type("write a CLI tool that renames files by a pattern"), "cli_tool")

    def test_tkinter_game_playbook_specifications(self):
        pb = get_playbook("tkinter_game")
        self.assertTrue(pb["visual"])
        self.assertGreaterEqual(pb["min_units"], 12)
        self.assertGreaterEqual(pb["min_must_requirements"], 6)

        pitfalls_text = " ".join(pb["pitfalls"])
        self.assertIn("Never import tkinter in logic", pitfalls_text)
        self.assertIn("root.after", pitfalls_text)
        self.assertIn("create_polygon", pitfalls_text)
        self.assertIn("--selftest N", pitfalls_text)

    # --- 2. SPEC GENERATION WITH LINT-AND-RETRY ---
    def test_orchid_analyze_spec_retry_on_invalid_must_count(self):
        pb = get_playbook("tkinter_game")

        # Round 1 returns only 2 MUST reqs (fails min_must requirement of 6)
        invalid_spec = Spec(
            goal="Car game",
            project_type="tkinter_game",
            requirements=[
                Requirement(id="R1", text="Car moves", priority=RequirementPriority.MUST, acceptance_criteria=["moves"]),
                Requirement(id="R2", text="Car steers", priority=RequirementPriority.MUST, acceptance_criteria=["steers"]),
            ],
            user_journeys=[UserJourney(id="J1", title="Play", steps=["drive"], expected_outcome="win")],
        )

        # Round 2 returns 6 MUST reqs (valid)
        valid_reqs = [
            Requirement(id=f"R{i}", text=f"Requirement {i}", priority=RequirementPriority.MUST, acceptance_criteria=[f"Check {i}"])
            for i in range(1, 7)
        ]
        valid_spec = Spec(
            goal="Car game",
            project_type="tkinter_game",
            requirements=valid_reqs,
            user_journeys=[UserJourney(id="J1", title="Play", steps=["drive"], expected_outcome="win")],
        )

        fake_llm = FakeLLM([
            invalid_spec.model_dump_json(),
            valid_spec.model_dump_json(),
        ])

        spec = self.orchid.analyze_spec("Build car game", pb, fake_llm, max_rounds=3)
        self.assertEqual(len(spec.requirements), 6)
        self.assertEqual(len(fake_llm.prompts_received), 2)
        # Verify the second prompt contained feedback about the error
        self.assertIn("FAILED VALIDATION", fake_llm.prompts_received[1])

    # --- 3. BLUEPRINT GENERATION WITH LINT-AND-RETRY ---
    def test_orchid_design_blueprint_retry_on_layer_violation(self):
        pb = get_playbook("tkinter_game")
        spec = Spec(goal="Game", project_type="tkinter_game")

        # Round 1 has logic layer depending on render
        bad_bp = Blueprint(
            files=[
                FileSpec(path="physics.py", responsibility="Physics", layer="logic"),
                FileSpec(path="renderer.py", responsibility="Render", layer="render"),
                FileSpec(path="main.py", responsibility="App", layer="app"),
            ],
            interfaces=[InterfaceContract(file="physics.py", name="update")],
            dependency_rules={"logic": ["render"]},  # Violation!
            entry_point="main.py",
        )

        # Round 2 corrects the dependency rule
        good_bp = Blueprint(
            files=[
                FileSpec(path="physics.py", responsibility="Physics", layer="logic"),
                FileSpec(path="renderer.py", responsibility="Render", layer="render"),
                FileSpec(path="main.py", responsibility="App", layer="app"),
            ],
            interfaces=[InterfaceContract(file="physics.py", name="update")],
            dependency_rules={"logic": [], "render": ["logic"], "app": ["logic", "render"]},
            entry_point="main.py",
        )

        fake_llm = FakeLLM([
            bad_bp.model_dump_json(),
            good_bp.model_dump_json(),
        ])

        bp = self.orchid.design_blueprint(spec, pb, fake_llm, max_rounds=3)
        self.assertEqual(bp.entry_point, "main.py")
        self.assertEqual(len(fake_llm.prompts_received), 2)
        self.assertIn("FAILED VALIDATION", fake_llm.prompts_received[1])

    # --- 4. PLAN GENERATION WITH LINT-AND-RETRY ---
    def test_orchid_generate_plan_retry_on_missing_skeleton(self):
        pb = {"min_units": 2, "project_type": "generic"}
        spec = Spec(
            goal="Game",
            project_type="generic",
            requirements=[
                Requirement(id="R1", text="R1", priority=RequirementPriority.MUST),
                Requirement(id="R2", text="R2", priority=RequirementPriority.MUST),
            ],
        )
        bp = Blueprint(files=[FileSpec(path="main.py", responsibility="Entry", layer="app")])

        # Round 1: Unit 1 is NOT skeleton (kind='feature')
        bad_plan = Plan(
            units=[
                WorkUnit(id="unit-1", title="U1", goal="G1", covers=["R1"], files_allowed=["main.py"], acceptance=["ok"], kind=WorkUnitKind.FEATURE),
                WorkUnit(id="unit-2", title="U2", goal="G2", depends_on=["unit-1"], covers=["R2"], files_allowed=["main.py"], acceptance=["ok"], kind=WorkUnitKind.FEATURE),
            ]
        )

        # Round 2: Unit 1 IS skeleton
        good_plan = Plan(
            units=[
                WorkUnit(id="unit-1", title="Walking Skeleton", goal="Skeleton", covers=["R1"], files_allowed=["main.py"], acceptance=["ok"], kind=WorkUnitKind.SKELETON),
                WorkUnit(id="unit-2", title="Feature", goal="Feature", depends_on=["unit-1"], covers=["R2"], files_allowed=["main.py"], acceptance=["ok"], kind=WorkUnitKind.FEATURE),
            ]
        )

        fake_llm = FakeLLM([
            bad_plan.model_dump_json(),
            good_plan.model_dump_json(),
        ])

        plan = self.orchid.generate_plan(spec, bp, pb, fake_llm, max_rounds=3)
        self.assertEqual(plan.units[0].kind, WorkUnitKind.SKELETON)
        self.assertEqual(len(fake_llm.prompts_received), 2)
        self.assertIn("FAILED LINTING", fake_llm.prompts_received[1])

    # --- 5. COMPUTE PLAN MENTALITY ---
    def test_compute_plan_mentality_post_planning(self):
        # 12 units -> Expert
        units_12 = [WorkUnit(id=f"u-{i}", title=f"U {i}", goal="G", covers=["R1"], files_allowed=["a.py"], acceptance=["ok"]) for i in range(12)]
        plan_12 = Plan(units=units_12)
        res = compute_plan_mentality(plan_12)
        self.assertEqual(res["mentality"], "Expert")

        # 7 units -> Medium
        units_7 = [WorkUnit(id=f"u-{i}", title=f"U {i}", goal="G", covers=["R1"], files_allowed=["a.py"], acceptance=["ok"]) for i in range(7)]
        plan_7 = Plan(units=units_7)
        res = compute_plan_mentality(plan_7)
        self.assertEqual(res["mentality"], "Medium")

        # 3 units -> Basic
        units_3 = [WorkUnit(id=f"u-{i}", title=f"U {i}", goal="G", covers=["R1"], files_allowed=["a.py"], acceptance=["ok"]) for i in range(3)]
        plan_3 = Plan(units=units_3)
        res = compute_plan_mentality(plan_3)
        self.assertEqual(res["mentality"], "Basic")


if __name__ == "__main__":
    unittest.main()
