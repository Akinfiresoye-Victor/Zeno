from __future__ import annotations

from pathlib import Path
import os
import tempfile
import unittest
from unittest.mock import Mock, patch

from zeno.engine.models import Plan, WorkUnit, WorkUnitStatus
from zeno.engine.api_handlers import ZenoEngineHandlers
from zeno.engine.orchestrator import V2Orchestrator
from zeno.engine.storage import StorageManager
from zeno.engine.triage import UnitEscalationLadder
from zeno.engine.v2_execution import _find_prior_unit_to_repair, _invalidate_unit_and_dependents
from zeno.engine.workspace import ProjectWorkspace


class TestAgentRunRecovery(unittest.TestCase):
    def test_deleting_run_can_remove_only_its_workspace_folder(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            workspace_root = root / "workspace"
            project = workspace_root / "saved-project"
            project.mkdir(parents=True)
            (project / "generated.py").write_text("print('generated')", encoding="utf-8")
            with (
                patch.dict(os.environ, {"ZENO_WORKSPACE": str(workspace_root)}),
                patch("zeno.engine.storage.AGENT_RUNS_PATH", root / "agent_runs.json"),
                patch("zeno.engine.storage.ASSISTANT_CHATS_PATH", root / "assistant_chats.json"),
                patch("zeno.engine.storage.CHATS_METADATA_PATH", root / "chats.json"),
            ):
                storage = StorageManager()
                run = storage.enqueue_agent_run("Build an app", "Saved app", str(project))
                handlers = ZenoEngineHandlers(storage, Mock())

                result = handlers.delete_agent_run({"run_id": run.id, "delete_files": True})

                self.assertTrue(result["ok"])
                self.assertFalse(project.exists())
                self.assertEqual(storage._load_agent_runs(), [])

    def test_delete_run_refuses_project_folder_outside_workspace(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            workspace_root = root / "workspace"
            outside_project = root / "outside-project"
            outside_project.mkdir()
            with (
                patch.dict(os.environ, {"ZENO_WORKSPACE": str(workspace_root)}),
                patch("zeno.engine.storage.AGENT_RUNS_PATH", root / "agent_runs.json"),
                patch("zeno.engine.storage.ASSISTANT_CHATS_PATH", root / "assistant_chats.json"),
                patch("zeno.engine.storage.CHATS_METADATA_PATH", root / "chats.json"),
            ):
                storage = StorageManager()
                run = storage.enqueue_agent_run("Build an app", "Outside app", str(outside_project))
                handlers = ZenoEngineHandlers(storage, Mock())

                result = handlers.delete_agent_run({"run_id": run.id, "delete_files": True})

                self.assertFalse(result["ok"])
                self.assertTrue(outside_project.exists())
                self.assertIsNotNone(storage.get_agent_run(run.id))

    def test_unhandled_v2_exception_is_persisted_as_recoverable_unit_failure(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            workspace = root / "workspace"
            project = workspace / "project"
            project.mkdir(parents=True)
            with (
                patch("zeno.engine.storage.AGENT_RUNS_PATH", root / "agent_runs.json"),
                patch("zeno.engine.storage.ASSISTANT_CHATS_PATH", root / "assistant_chats.json"),
                patch("zeno.engine.storage.CHATS_METADATA_PATH", root / "chats.json"),
                patch("zeno.settings.USE_V2_ORCHESTRATOR", True),
                patch.object(ProjectWorkspace, "from_existing_dir", return_value=ProjectWorkspace.from_existing_dir(project)),
                patch.object(ProjectWorkspace, "ensure_virtualenv", return_value=(True, "ready")),
                patch(
                    "zeno.engine.v2_execution.v2_execute_agent_step",
                    side_effect=RuntimeError("unexpected builder error"),
                ),
            ):
                storage = StorageManager()
                run = storage.enqueue_agent_run("Build an app", "Saved app", str(project))
                orchestrator = V2Orchestrator(project)
                plan = Plan(units=[WorkUnit(id="unit-1", title="Build", status=WorkUnitStatus.BUILDING)])
                orchestrator.save_plan(plan)
                handlers = ZenoEngineHandlers(storage, Mock())

                result = handlers.execute_agent_step(
                    {"run_id": run.id, "step_id": "unit-1", "project_folder": str(project)},
                    Mock(),
                )

                recovered_plan = V2Orchestrator(project).load_plan()
                recovered_run = storage.get_agent_run(run.id)
                self.assertEqual(result["error"], "UNEXPECTED_EXECUTION_ERROR")
                self.assertTrue(result["canResume"])
                self.assertEqual(recovered_plan.units[0].status, WorkUnitStatus.PENDING)
                self.assertEqual(recovered_plan.units[0].attempts, 1)
                self.assertIsNotNone(recovered_plan.units[0].failure_signature)
                self.assertEqual(recovered_run.status, "paused")

    def test_deleting_run_persists_removal_without_deleting_workspace(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            workspace = root / "saved-project"
            workspace.mkdir()
            runs_file = root / "agent_runs.json"
            assistant_file = root / "assistant_chats.json"
            legacy_file = root / "chats.json"
            with (
                patch("zeno.engine.storage.AGENT_RUNS_PATH", runs_file),
                patch("zeno.engine.storage.ASSISTANT_CHATS_PATH", assistant_file),
                patch("zeno.engine.storage.CHATS_METADATA_PATH", legacy_file),
            ):
                storage = StorageManager()
                run = storage.enqueue_agent_run("Build an app", "Saved app", str(workspace))

                self.assertTrue(storage.delete_agent_run(run.id))
                self.assertEqual(storage._load_agent_runs(), [])
                self.assertTrue(workspace.is_dir())
                self.assertFalse(storage.delete_agent_run(run.id))

    def test_failure_in_completed_prerequisite_reopens_only_its_dependents(self) -> None:
        unrelated = WorkUnit(
            id="unit-independent",
            title="Independent",
            files_allowed=["independent.py"],
            status=WorkUnitStatus.DONE,
            verification_token={"summary": "valid"},
        )
        root = WorkUnit(
            id="unit-root",
            title="Core",
            files_allowed=["src/core.py"],
            status=WorkUnitStatus.DONE,
            attempts=2,
            verification_token={"summary": "valid"},
        )
        middle = WorkUnit(
            id="unit-middle",
            title="Feature",
            depends_on=["unit-root"],
            files_allowed=["src/feature.py"],
            status=WorkUnitStatus.DONE,
            attempts=1,
            verification_token={"summary": "valid"},
        )
        current = WorkUnit(
            id="unit-current",
            title="Integration",
            depends_on=["unit-middle"],
            files_allowed=["src/integration.py"],
            status=WorkUnitStatus.VERIFYING,
        )
        plan = Plan(units=[unrelated, root, middle, current])

        repair_unit = _find_prior_unit_to_repair(
            plan,
            current,
            'AssertionError in File "src/core.py", line 28',
        )
        self.assertIs(repair_unit, root)

        _invalidate_unit_and_dependents(plan, repair_unit)

        self.assertEqual(root.status, WorkUnitStatus.PENDING)
        self.assertEqual(middle.status, WorkUnitStatus.PENDING)
        self.assertEqual(current.status, WorkUnitStatus.PENDING)
        self.assertEqual((root.attempts, middle.attempts), (0, 0))
        self.assertIsNone(root.verification_token)
        self.assertIsNone(middle.verification_token)
        self.assertEqual(unrelated.status, WorkUnitStatus.DONE)
        self.assertEqual(unrelated.verification_token, {"summary": "valid"})

    def test_only_completed_ancestors_are_considered_for_automatic_repair(self) -> None:
        pending = WorkUnit(
            id="unit-pending",
            title="Not verified yet",
            files_allowed=["pending.py"],
            status=WorkUnitStatus.PENDING,
        )
        current = WorkUnit(
            id="unit-current",
            title="Current",
            depends_on=["unit-pending"],
            files_allowed=["current.py"],
            status=WorkUnitStatus.VERIFYING,
        )
        plan = Plan(units=[pending, current])

        self.assertIsNone(
            _find_prior_unit_to_repair(plan, current, 'Failure in "pending.py"')
        )

    def test_escalation_ladder_remembers_repeated_failure_across_attempts(self) -> None:
        unit = WorkUnit(id="unit-retry", title="Retry", attempts=1, failure_signature="same-failure")

        rung, action = UnitEscalationLadder(unit).record_attempt_failure("same-failure")

        self.assertGreaterEqual(rung, 3)
        self.assertIn(action, ("restart_different_approach", "split_unit", "mark_blocked"))

    def test_final_audit_can_repair_a_referenced_completed_unit(self) -> None:
        completed = WorkUnit(
            id="unit-completed",
            title="Completed feature",
            files_allowed=["src/feature.py"],
            status=WorkUnitStatus.DONE,
        )
        final = WorkUnit(
            id="unit-final",
            title="Final work",
            files_allowed=["src/final.py"],
            status=WorkUnitStatus.DONE,
        )
        plan = Plan(units=[completed, final])

        repair_unit = _find_prior_unit_to_repair(
            plan,
            final,
            'Final journey assertion failed in "src/feature.py"',
            include_all_units=True,
        )

        self.assertIs(repair_unit, completed)

    def test_v2_jump_back_invalidates_only_plan_dependents(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            orchestrator = V2Orchestrator(temp_dir)
            target = WorkUnit(
                id="unit-target",
                title="Target",
                files_allowed=["target.py"],
                status=WorkUnitStatus.DONE,
                attempts=3,
                verification_token={"summary": "valid"},
            )
            dependent = WorkUnit(
                id="unit-dependent",
                title="Dependent",
                depends_on=["unit-target"],
                files_allowed=["dependent.py"],
                status=WorkUnitStatus.DONE,
                verification_token={"summary": "valid"},
            )
            independent = WorkUnit(
                id="unit-independent",
                title="Independent",
                files_allowed=["independent.py"],
                status=WorkUnitStatus.DONE,
                verification_token={"summary": "valid"},
            )
            orchestrator.save_plan(Plan(units=[target, dependent, independent]))
            handlers = ZenoEngineHandlers(Mock(), Mock())

            result = handlers.jump_back_step({
                "project_folder": temp_dir,
                "from_step_id": "unit-dependent",
                "to_step_id": "unit-target",
                "reason": "Recheck the shared module",
            })

            self.assertTrue(result["ok"])
            self.assertEqual(result["invalidated_steps"], ["unit-dependent"])
            updated_plan = orchestrator.load_plan()
            self.assertEqual(updated_plan.units[0].status, WorkUnitStatus.PENDING)
            self.assertEqual(updated_plan.units[1].status, WorkUnitStatus.PENDING)
            self.assertEqual(updated_plan.units[2].status, WorkUnitStatus.DONE)
            self.assertEqual(updated_plan.units[0].attempts, 0)
            self.assertIsNone(updated_plan.units[0].verification_token)


if __name__ == "__main__":
    unittest.main()
