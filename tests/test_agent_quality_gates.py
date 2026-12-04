"""Regression tests for agent verification, workspace boundaries, and hidden launches."""

from __future__ import annotations

from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from zeno.agents.gladiolus import ZenoGladiolus
from zeno.agents.orchid import ZenoOrchid
from zeno.engine.models import Blueprint, FileSpec, Plan, WorkUnit, WorkUnitKind
from zeno.engine.validators import validate_blueprint
from zeno.engine.v2_execution import _validate_plan_file_scope
from zeno.tools import AGENTIC_TOOLS, ALL_TOOLS


class TestAgentQualityGates(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.workspace = Path(self.temp_dir.name) / "project"
        self.workspace.mkdir()

    def tearDown(self) -> None:
        self.temp_dir.cleanup()

    def test_orchid_blocks_sibling_path_sharing_workspace_prefix(self) -> None:
        orchid = ZenoOrchid(project_dir=self.workspace)
        sibling_target = self.workspace.parent / f"{self.workspace.name}-outside" / "escape.py"

        verdict, reason = orchid.review_proposed_action(
            "write_file",
            {"path": str(sibling_target)},
        )

        self.assertEqual(verdict, "BLOCK")
        self.assertIn("outside project sandbox", reason)

    def test_orchid_allow_list_requires_exact_relative_path(self) -> None:
        orchid = ZenoOrchid(project_dir=self.workspace)
        orchid.active_files_allowed = ["src/main.py"]
        nested_target = self.workspace / "other" / "src" / "main.py"

        verdict, reason = orchid.review_proposed_action(
            "write_file",
            {"path": str(nested_target)},
        )

        self.assertEqual(verdict, "BLOCK")
        self.assertIn("outside the unit's files_allowed", reason)

    def test_blueprint_rejects_sibling_workspace_prefix(self) -> None:
        sibling_file = self.workspace.parent / f"{self.workspace.name}-outside" / "main.py"
        blueprint = Blueprint(
            files=[FileSpec(path=str(sibling_file), responsibility="Entry point", layer="app")],
            entry_point=str(sibling_file),
        )

        valid, errors = validate_blueprint(blueprint, self.workspace, {"project_type": "generic"})

        self.assertFalse(valid)
        self.assertTrue(any("outside workspace sandbox" in error for error in errors))

    def test_execution_rejects_plan_files_not_in_blueprint(self) -> None:
        plan = Plan(units=[WorkUnit(id="unit-1", files_allowed=["../outside.py"])])
        blueprint = Blueprint(files=[FileSpec(path="main.py", responsibility="Entry point")])

        error = _validate_plan_file_scope(plan, blueprint, self.workspace)

        self.assertIn("outside the workspace", error)

    def test_context_pack_refuses_to_read_outside_workspace(self) -> None:
        from zeno.engine.context_pack import build_context_pack
        from zeno.engine.ledger import ProjectLedger
        from zeno.engine.models import Spec

        with self.assertRaises(PermissionError):
            build_context_pack(
                unit=WorkUnit(id="unit-1", files_allowed=["../secret.txt"]),
                blueprint=Blueprint(),
                spec=Spec(goal="Build"),
                ledger=ProjectLedger(self.workspace),
                workspace_dir=self.workspace,
            )

    def test_gladiolus_detects_multiline_empty_function_stub(self) -> None:
        (self.workspace / "app.py").write_text(
            "def unfinished():\n    pass\n",
            encoding="utf-8",
        )

        result = ZenoGladiolus(self.workspace)._scan_for_placeholders()

        self.assertIsNotNone(result)
        self.assertIn("only a pass or ellipsis stub", result["line_content"])

    def test_agentic_tool_catalog_is_smaller_and_preserves_build_tools(self) -> None:
        tool_names = {tool.__name__ for tool in AGENTIC_TOOLS}

        self.assertLess(len(AGENTIC_TOOLS), len(ALL_TOOLS))
        self.assertTrue({"read_file", "write_file", "shell_run", "run_tests", "capture_screen"} <= tool_names)

    def test_orchid_fails_closed_when_semantic_review_is_unavailable(self) -> None:
        orchid = ZenoOrchid(project_dir=self.workspace)
        unit = WorkUnit(id="unit-1", title="App")

        review = orchid.review_unit_diff(
            unit,
            spec=None,
            diff_text="",
            llm_fn=lambda _prompt: (_ for _ in ()).throw(RuntimeError("review service offline")),
        )

        self.assertTrue(review["has_blockers"])
        self.assertTrue(review["unavailable"])
        self.assertIn("review service offline", review["findings"][0]["message"])

    def test_orchid_semantic_review_parses_valid_json(self) -> None:
        orchid = ZenoOrchid(project_dir=self.workspace)

        review = orchid.review_unit_diff(
            WorkUnit(id="unit-1", title="App", goal="Create a usable app"),
            spec=None,
            diff_text="Added the app entry point.",
            llm_fn=lambda _prompt: '{"has_blockers": false, "findings": []}',
        )

        self.assertNotIn("unavailable", review)
        self.assertFalse(review["has_blockers"])

    def test_gladiolus_fails_if_declared_acceptance_test_is_missing(self) -> None:
        (self.workspace / "app.py").write_text("value = 1\n", encoding="utf-8")
        unit = WorkUnit(
            id="unit-1",
            title="App",
            files_allowed=["app.py"],
            test_files=["tests/test_missing.py"],
            acceptance=["app exposes a value"],
            kind=WorkUnitKind.SKELETON,
        )
        gladiolus = ZenoGladiolus(self.workspace)

        passed, token, bug_report, logs = gladiolus.run_v2_unit_verification(
            unit=unit,
            blueprint=Blueprint(
                files=[FileSpec(path="app.py", responsibility="App", layer="app")],
                entry_point="app.py",
                selftest_command="",
            ),
            playbook={"visual": False},
        )

        self.assertFalse(passed)
        self.assertIsNone(token)
        self.assertEqual(bug_report.title, "Missing acceptance test: tests/test_missing.py")
        self.assertTrue(any("Declared test" in line for line in logs))

    @patch("zeno.tools.app_tools.subprocess.Popen")
    @patch("zeno.tools.app_tools.get_windows_subprocess_kwargs", return_value={"creationflags": 0x08000000})
    @patch("zeno.tools.app_tools.platform.system", return_value="Windows")
    def test_windows_allowlisted_apps_use_hidden_process_creation(
        self,
        _platform_system,
        hidden_process_kwargs,
        popen,
    ) -> None:
        from zeno.tools.app_tools import open_app

        with patch("zeno.tools.app_tools.APP_ALLOWLIST", {"code"}):
            open_app("code")

        args, kwargs = popen.call_args
        self.assertEqual(args[0], ["cmd.exe", "/c", "code.cmd"])
        self.assertFalse(kwargs["shell"])
        self.assertEqual(kwargs["creationflags"], 0x08000000)
        hidden_process_kwargs.assert_called_once_with()


if __name__ == "__main__":
    unittest.main()
