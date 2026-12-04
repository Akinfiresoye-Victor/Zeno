"""
Unit tests for Milestone 2: Ledger, Snapshots, Context Pack, Planner Linter, and Coverage.
"""

from __future__ import annotations

import json
from pathlib import Path
import tempfile
import unittest

from zeno.engine.context_pack import build_context_pack
from zeno.engine.coverage import CoverageTracker
from zeno.engine.ledger import ProjectLedger, analyze_python_file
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
    WorkUnitStatus,
)
from zeno.engine.planner import lint_plan, topological_sort
from zeno.engine.snapshots import SnapshotManager


class TestMilestone2CoreServices(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.workspace_dir = Path(self.temp_dir.name)

    def tearDown(self):
        self.temp_dir.cleanup()

    # --- 1. LEDGER TESTS ---
    def test_ledger_ast_analysis(self):
        code = (
            "import os\n"
            "from math import sqrt\n\n"
            "class Calculator:\n"
            "    def add(self, a: int, b: int) -> int:\n"
            "        '''Add two numbers.'''\n"
            "        return a + b\n\n"
            "def calculate_total(items: list[int]) -> int:\n"
            "    return sum(items)\n"
        )
        sample_file = self.workspace_dir / "calc.py"
        sample_file.write_text(code, encoding="utf-8")

        info = analyze_python_file(sample_file)
        self.assertTrue(info["syntax_valid"])
        self.assertEqual(len(info["classes"]), 1)
        self.assertEqual(info["classes"][0]["name"], "Calculator")
        self.assertEqual(len(info["classes"][0]["methods"]), 1)
        self.assertEqual(info["classes"][0]["methods"][0]["name"], "add")
        self.assertEqual(len(info["functions"]), 1)
        self.assertEqual(info["functions"][0]["name"], "calculate_total")

        # Test ProjectLedger regenerate
        ledger = ProjectLedger(self.workspace_dir)
        manifest = ledger.regenerate()
        self.assertIn("calc.py", manifest["files"])

        sigs = ledger.get_public_signatures(["calc.py"])
        self.assertIn("class Calculator:", sigs)
        self.assertIn("def calculate_total", sigs)

    # --- 2. SNAPSHOTS TESTS ---
    def test_snapshot_create_and_restore(self):
        sm = SnapshotManager(self.workspace_dir)
        test_file = self.workspace_dir / "app.py"
        test_file.write_text("v1 = 100", encoding="utf-8")

        snap_id = sm.create_snapshot("unit_1_done")
        self.assertTrue(len(sm.snapshots) > 0)
        if sm.use_git:
            self.assertIsNone(sm.snapshots[-1]["zip_path"])

        # Mutate file
        test_file.write_text("v2 = 200 (corrupted)", encoding="utf-8")

        # Restore single unit file
        restored = sm.restore_unit_files(["app.py"])
        self.assertTrue(restored)
        self.assertEqual(test_file.read_text(encoding="utf-8"), "v1 = 100")

        # Create new file and test full rollback
        new_file = self.workspace_dir / "extra.py"
        new_file.write_text("extra", encoding="utf-8")
        test_file.write_text("v3 = 300", encoding="utf-8")

        sm.rollback_to_snapshot(snap_id)
        self.assertEqual(test_file.read_text(encoding="utf-8"), "v1 = 100")

    # --- 3. CONTEXT PACK TESTS ---
    def test_context_pack_stateless_and_budgeting(self):
        spec = Spec(
            goal="Build a high performance 2D physics engine",
            project_type="generic",
            requirements=[Requirement(id="R1", text="Vector math")],
        )
        bp = Blueprint(
            files=[FileSpec(path="physics.py", responsibility="Physics math", layer="logic")],
            interfaces=[InterfaceContract(file="physics.py", name="Vector2D", kind="class")],
        )
        unit = WorkUnit(
            id="unit-1",
            title="Vector Math Implementation",
            goal="Implement Vector2D class with addition and dot product.",
            covers=["R1"],
            files_allowed=["physics.py"],
            contracts_provided=["Vector2D"],
            acceptance=["Vectors can be added and scaled"],
            kind=WorkUnitKind.SKELETON,
        )
        ledger = ProjectLedger(self.workspace_dir)

        # Create allowed file
        (self.workspace_dir / "physics.py").write_text("# initial stub\n", encoding="utf-8")

        pack = build_context_pack(
            unit=unit,
            blueprint=bp,
            spec=spec,
            ledger=ledger,
            workspace_dir=self.workspace_dir,
            playbook={"pitfalls": ["Avoid float precision drift"]},
            failure_context="AssertionError: expected 2, got 1",
        )
        self.assertIn("You are Zeno Bud (Builder Agent)", pack)
        self.assertIn("Allowed Files To Create / Modify: physics.py", pack)
        self.assertIn("Avoid float precision drift", pack)
        self.assertIn("Vector2D", pack)
        self.assertIn("AssertionError: expected 2, got 1", pack)

    def test_context_pack_enforces_hard_token_budget(self):
        source = self.workspace_dir / "large.py"
        source.write_text("value = 1\n" * 20000, encoding="utf-8")
        unit = WorkUnit(id="unit-budget", title="Bound context", files_allowed=["large.py"])

        pack = build_context_pack(
            unit=unit,
            blueprint=Blueprint(files=[FileSpec(path="large.py", responsibility="Large source")]),
            spec=Spec(goal="Bound the prompt"),
            ledger=ProjectLedger(self.workspace_dir),
            workspace_dir=self.workspace_dir,
            max_tokens=1200,
        )

        self.assertLessEqual(len(pack), 1200 * 4)
        self.assertIn("Unit ID: unit-budget", pack)
        self.assertIn("Workspace Sandbox", pack)
        self.assertIn("Section truncated", pack)

    # --- 4. PLANNER LINTER TESTS ---
    def test_planner_linter_rejects_shallow_plan(self):
        # 10 MUST requirements -> floor is max(ceil(10/2), 4) = 5 units
        must_reqs = [Requirement(id=f"R{i}", text=f"Req {i}", priority=RequirementPriority.MUST) for i in range(1, 11)]
        spec = Spec(goal="Big Project", project_type="generic", requirements=must_reqs)

        # Only 2 units -> should fail unit count floor
        shallow_plan = Plan(
            units=[
                WorkUnit(
                    id="unit-1",
                    title="Skeleton",
                    goal="Initial skeleton",
                    covers=["R1", "R2", "R3", "R4", "R5"],
                    files_allowed=["main.py"],
                    acceptance=["Runs"],
                    kind=WorkUnitKind.SKELETON,
                ),
                WorkUnit(
                    id="unit-2",
                    title="Do Everything Else",
                    goal="Implement all remaining features",
                    depends_on=["unit-1"],
                    covers=["R6", "R7", "R8", "R9", "R10"],
                    files_allowed=["app.py"],
                    acceptance=["Works"],
                    kind=WorkUnitKind.FEATURE,
                ),
            ]
        )

        is_valid, errors = lint_plan(shallow_plan, spec, playbook_min_units=4)
        self.assertFalse(is_valid)
        self.assertTrue(any("below the minimum required floor" in e for e in errors))

    def test_planner_linter_detects_cycle(self):
        spec = Spec(
            goal="Simple",
            project_type="generic",
            requirements=[Requirement(id="R1", text="R1")],
        )
        cycle_plan = Plan(
            units=[
                WorkUnit(
                    id="unit-1",
                    title="U1",
                    goal="G1",
                    depends_on=["unit-2"],  # Cycle!
                    covers=["R1"],
                    files_allowed=["u1.py"],
                    acceptance=["A1"],
                    kind=WorkUnitKind.SKELETON,
                ),
                WorkUnit(
                    id="unit-2",
                    title="U2",
                    goal="G2",
                    depends_on=["unit-1"],  # Cycle!
                    covers=["R1"],
                    files_allowed=["u2.py"],
                    acceptance=["A2"],
                    kind=WorkUnitKind.FEATURE,
                ),
            ]
        )
        is_valid, errors = lint_plan(cycle_plan, spec, playbook_min_units=2)
        self.assertFalse(is_valid)
        self.assertTrue(any("Cycle detected" in e or "DAG" in e for e in errors))

    def test_planner_linter_rejects_paths_outside_blueprint_scope(self):
        spec = Spec(
            goal="Scoped project",
            requirements=[Requirement(id="R1", text="Core")],
        )
        plan = Plan(units=[
            WorkUnit(
                id="unit-1",
                kind=WorkUnitKind.SKELETON,
                files_allowed=["../outside.py"],
                covers=["R1"],
                acceptance=["Application starts"],
            )
        ])

        valid, errors = lint_plan(
            plan,
            spec,
            playbook_min_units=1,
            allowed_files={"main.py"},
        )

        self.assertFalse(valid)
        self.assertTrue(any("outside the workspace" in error for error in errors))
        self.assertTrue(any("undeclared file" in error for error in errors))

    def test_planner_linter_passes_valid_plan(self):
        spec = Spec(
            goal="Simple",
            project_type="generic",
            requirements=[
                Requirement(id="R1", text="Core R1", priority=RequirementPriority.MUST),
                Requirement(id="R2", text="Core R2", priority=RequirementPriority.MUST),
            ],
        )
        valid_plan = Plan(
            units=[
                WorkUnit(
                    id="unit-1",
                    title="Walking Skeleton",
                    goal="Initialize main entry point",
                    covers=["R1"],
                    files_allowed=["main.py"],
                    acceptance=["Exit code 0"],
                    kind=WorkUnitKind.SKELETON,
                ),
                WorkUnit(
                    id="unit-2",
                    title="Implement Core R2",
                    goal="Implement feature R2",
                    depends_on=["unit-1"],
                    covers=["R2"],
                    files_allowed=["core.py"],
                    acceptance=["Tests pass"],
                    kind=WorkUnitKind.FEATURE,
                ),
            ]
        )
        is_valid, errors = lint_plan(valid_plan, spec, playbook_min_units=2)
        self.assertTrue(is_valid, msg=f"Errors: {errors}")

    def test_planner_linter_requires_skeleton_dependency_for_later_units(self):
        spec = Spec(
            goal="Simple",
            project_type="generic",
            requirements=[Requirement(id="R1", text="Core", priority=RequirementPriority.MUST)],
        )
        plan = Plan(
            units=[
                WorkUnit(
                    id="unit-1",
                    title="Walking Skeleton",
                    goal="Create entry point",
                    covers=["R1"],
                    files_allowed=["main.py"],
                    acceptance=["Runs"],
                    kind=WorkUnitKind.SKELETON,
                ),
                WorkUnit(
                    id="unit-2",
                    title="Feature",
                    goal="Add feature",
                    files_allowed=["feature.py"],
                    acceptance=["Works"],
                ),
            ]
        )

        valid, errors = lint_plan(plan, spec, playbook_min_units=2)

        self.assertFalse(valid)
        self.assertTrue(any("must depend directly or transitively on walking skeleton" in error for error in errors))

    # --- 5. COVERAGE TESTS ---
    def test_coverage_matrix_audit_rules(self):
        spec = Spec(
            goal="Audit App",
            project_type="generic",
            requirements=[
                Requirement(id="R1", text="Login", priority=RequirementPriority.MUST),
                Requirement(id="R2", text="Dashboard", priority=RequirementPriority.MUST),
                Requirement(id="R3", text="Export CSV", priority=RequirementPriority.COULD),
            ],
            user_journeys=[
                UserJourney(id="J1", title="User can log in", steps=["fill form"], expected_outcome="OK")
            ],
        )
        plan = Plan(
            units=[
                WorkUnit(id="unit-1", title="U1", goal="G1", covers=["R1"], files_allowed=["a.py"], acceptance=["ok"], kind=WorkUnitKind.SKELETON),
                WorkUnit(id="unit-2", title="U2", goal="G2", depends_on=["unit-1"], covers=["R2"], files_allowed=["b.py"], acceptance=["ok"]),
            ]
        )

        cov = CoverageTracker(self.workspace_dir)
        cov.initialize(spec, plan)

        # Before tests: Audit MUST fail
        passed, gaps = cov.audit_completion(spec)
        self.assertFalse(passed)
        self.assertEqual(len(gaps), 3)  # R1 missing, R2 missing, J1 missing

        # Pass R1 test
        cov.record_test_run(test_id="test_login", passed=True, covers_requirements=["R1"])
        passed, gaps = cov.audit_completion(spec)
        self.assertFalse(passed)

        # Pass R2 test
        cov.record_test_run(test_id="test_dash", passed=True, covers_requirements=["R2"])
        # Still failing because J1 is untested
        passed, gaps = cov.audit_completion(spec)
        self.assertFalse(passed)
        self.assertTrue(any("J1" in g for g in gaps))

        # Pass J1
        cov.record_journey_run(journey_id="J1", passed=True, notes="Verified")
        passed, gaps = cov.audit_completion(spec)
        self.assertTrue(passed, msg=f"Unexpected gaps: {gaps}")


if __name__ == "__main__":
    unittest.main()
