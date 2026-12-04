from __future__ import annotations

import json
from pathlib import Path
import tempfile
import unittest
from urllib.error import URLError
from unittest.mock import patch

from zeno.agents.gladiolus import ZenoGladiolus
from zeno.agents.orchid import ZenoOrchid
from zeno.engine.context_pack import build_context_pack
from zeno.engine.ledger import ProjectLedger
from zeno.engine.models import (
    Blueprint,
    FileSpec,
    Plan,
    Requirement,
    RequirementPriority,
    Spec,
    WorkUnit,
    WorkUnitKind,
)
from zeno.engine.planner import lint_plan
from zeno.engine.playbooks import classify_project_type, get_playbook
from zeno.engine.validators import validate_blueprint
from zeno.engine.v2_execution import _default_work_product_paths
from zeno.tools import AGENTIC_TOOLS
from zeno.tools.document_tools import create_document, create_presentation
from zeno.tools.file_tools import set_active_project_dir
from zeno.tools.web_tools import web_search
from zeno.tools.workspace_tools import create_folder


class TestWorkProductAgent(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.workspace = Path(self.temp_dir.name) / "workspace"
        self.workspace.mkdir()
        set_active_project_dir(self.workspace)

    def tearDown(self) -> None:
        set_active_project_dir(None)
        self.temp_dir.cleanup()

    def test_workspace_classifies_research_and_education_requests(self) -> None:
        self.assertEqual(
            classify_project_type("Research renewable energy and create a PDF report"),
            "work_product",
        )
        self.assertEqual(
            classify_project_type("Make a new folder called Biology Notes"),
            "work_product",
        )
        self.assertEqual(classify_project_type("Build a pygame game"), "pygame_game")

    def test_artifact_blueprint_and_plan_do_not_require_a_code_entrypoint(self) -> None:
        playbook = get_playbook("work_product")
        spec = Spec(
            goal="Create a researched PDF",
            project_type="work_product",
            requirements=[
                Requirement(id="R1", text="Create a PDF", priority=RequirementPriority.MUST),
                Requirement(id="R2", text="Cite sources", priority=RequirementPriority.MUST),
            ],
        )
        blueprint = Blueprint(
            files=[FileSpec(path="output/research.pdf", responsibility="Research report")],
            entry_point="",
        )
        valid_blueprint, errors = validate_blueprint(blueprint, self.workspace, playbook)
        self.assertTrue(valid_blueprint, errors)

        plan = Plan(units=[
            WorkUnit(
                id="unit-1",
                title="Create research report",
                files_allowed=["output/research.pdf"],
                covers=["R1", "R2"],
                acceptance=["The PDF exists and is valid."],
                kind=WorkUnitKind.POLISH,
            )
        ])
        valid_plan, plan_errors = lint_plan(
            plan,
            spec,
            playbook_min_units=playbook["min_units"],
            allowed_files={"output/research.pdf"},
            require_skeleton=False,
        )
        self.assertTrue(valid_plan, plan_errors)

    def test_orchid_plans_a_single_non_code_deliverable_unit(self) -> None:
        playbook = get_playbook("work_product")
        orchid = ZenoOrchid(project_dir=self.workspace)
        prompts: list[str] = []
        responses = iter([
            json.dumps({
                "goal": "Research climate impacts and create a PDF",
                "project_type": "work_product",
                "requirements": [
                    {"id": "R1", "text": "Create requested PDF", "priority": "MUST", "acceptance_criteria": ["PDF exists"]},
                    {"id": "R2", "text": "Ground research", "priority": "MUST", "acceptance_criteria": ["Cite sources"]},
                ],
                "user_journeys": [],
            }),
            json.dumps({
                "files": [{"path": "output/research.pdf", "responsibility": "Cited research brief", "layer": "logic"}],
                "interfaces": [],
                "entry_point": "",
            }),
            json.dumps({
                "units": [{
                    "id": "unit-1",
                    "title": "Research and create PDF",
                    "goal": "Research the topic and create the cited report",
                    "kind": "polish",
                    "depends_on": [],
                    "covers": ["R1", "R2"],
                    "files_allowed": ["output/research.pdf"],
                    "acceptance": ["Output is a readable, valid PDF with source URLs."],
                    "est_loc": 40,
                }],
            }),
        ])

        def fake_llm(prompt: str) -> str:
            prompts.append(prompt)
            return next(responses)

        spec = orchid.analyze_spec("Research climate impacts and create a PDF", playbook, fake_llm)
        blueprint = orchid.design_blueprint(spec, playbook, fake_llm)
        plan = orchid.generate_plan(spec, blueprint, playbook, fake_llm)

        self.assertEqual(len(plan.units), 1)
        self.assertEqual(plan.units[0].files_allowed, ["output/research.pdf"])
        self.assertEqual(blueprint.entry_point, "")
        self.assertIn("Do not add user journeys", prompts[0])
        self.assertIn("non-code deliverable", prompts[2])

    def test_context_pack_guides_research_and_document_creation(self) -> None:
        unit = WorkUnit(
            id="unit-1",
            title="Create presentation",
            goal="Research and create cited slides",
            files_allowed=["output/research.pptx"],
            acceptance=["Presentation exists and is readable."],
            kind=WorkUnitKind.POLISH,
        )
        prompt = build_context_pack(
            unit=unit,
            blueprint=Blueprint(files=[
                FileSpec(path="output/research.pptx", responsibility="Presentation")
            ], entry_point=""),
            spec=Spec(goal="Research and create a presentation", project_type="work_product"),
            ledger=ProjectLedger(self.workspace),
            workspace_dir=self.workspace,
            playbook=get_playbook("work_product"),
        )
        self.assertIn("create_presentation", prompt)
        self.assertIn("web_search", prompt)
        self.assertIn("direct URLs", prompt)
        self.assertIn("do not create a code skeleton", prompt.lower())

    def test_agentic_catalog_includes_research_and_work_product_tools(self) -> None:
        tool_names = {tool.__name__ for tool in AGENTIC_TOOLS}
        self.assertTrue({
            "web_search",
            "fetch_webpage_content",
            "create_folder",
            "create_document",
            "create_presentation",
        } <= tool_names)

    @patch("zeno.tools.web_tools.urllib.request.urlopen", side_effect=URLError("offline"))
    def test_offline_web_search_does_not_return_a_fake_source(self, _urlopen) -> None:
        self.assertEqual(web_search("current education statistics"), [])

    def test_create_folder_is_contained_in_active_workspace(self) -> None:
        result = create_folder("output/class_notes")
        target = self.workspace / "output" / "class_notes"
        self.assertTrue(target.is_dir())
        self.assertEqual(result["status"], "created")
        self.assertEqual(create_folder("output/class_notes")["status"], "ready")
        suffixed_directory = self.workspace / "output" / "collection.pdf"
        suffixed_directory.mkdir()
        self.assertIsNone(ZenoGladiolus._validate_artifact_file(suffixed_directory))
        with self.assertRaises(PermissionError):
            create_folder(str(self.workspace.parent / "outside"))

    def test_create_pdf_and_presentation_outputs_valid_files(self) -> None:
        pdf_path = Path(create_document(
            title="Research Brief",
            content="# Findings\n\n- Supported by evidence\n\nSources: https://example.edu/source",
            file_type="pdf",
            folder="output",
            output_path="output/research.pdf",
        ))
        pptx_path = Path(create_presentation(
            title="Learning Research",
            slides=[
                {"title": "Key finding", "bullets": "A concise evidence-backed point\nSource: https://example.edu/source"},
            ],
            folder="output",
            output_path="output/research.pptx",
        ))

        self.assertTrue(pdf_path.is_file())
        self.assertTrue(pptx_path.is_file())
        self.assertIsNone(ZenoGladiolus._validate_artifact_file(pdf_path))
        self.assertIsNone(ZenoGladiolus._validate_artifact_file(pptx_path))

    def test_fallback_outputs_match_requested_formats(self) -> None:
        paths = _default_work_product_paths(
            "Research local climate impacts and create a PDF and PowerPoint presentation"
        )
        self.assertIn("output/research.pdf", paths)
        self.assertIn("output/research_presentation.pptx", paths)
        self.assertEqual(
            _default_work_product_paths("Create a folder named Biology Notes"),
            ["output/Biology_Notes"],
        )


if __name__ == "__main__":
    unittest.main()
