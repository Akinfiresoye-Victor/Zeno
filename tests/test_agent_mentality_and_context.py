"""
Tests for Agent Mentality Classification, Dynamic Blueprints, and Project Context Bundling.
"""

import os
import shutil
import tempfile
import unittest
from pathlib import Path

from zeno.safety.observer import classify_task_mentality, plan_task_with_observer
from zeno.engine.api_handlers import ZenoEngineHandlers
from zeno.engine.storage import StorageManager
from zeno.engine.jobs import JobSupervisor


class TestAgentMentalityAndContext(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.mkdtemp()
        self.storage = StorageManager()
        self.handlers = ZenoEngineHandlers(self.storage, JobSupervisor.get_instance())

    def tearDown(self):
        shutil.rmtree(self.temp_dir, ignore_errors=True)

    def test_classify_task_mentality_basic(self):
        """2D car racing game in Tkinter should classify as Basic for speed."""
        res = classify_task_mentality("Build a 2D car racing game in Tkinter with sound effects")
        self.assertEqual(res["mentality"], "Basic")
        self.assertEqual(res["min_steps"], 2)
        self.assertEqual(res["max_steps"], 3)

    def test_classify_task_mentality_medium(self):
        """REST API with authentication should classify as Medium."""
        res = classify_task_mentality("Build a FastAPI REST API with JWT authentication and PostgreSQL")
        self.assertEqual(res["mentality"], "Medium")
        self.assertGreaterEqual(res["min_steps"], 3)
        self.assertLessEqual(res["max_steps"], 5)

    def test_classify_task_mentality_expert(self):
        """3D neural network or compiler should classify as Expert."""
        res = classify_task_mentality("Implement a 3D neural network for voxel segmentation and ray tracing")
        self.assertEqual(res["mentality"], "Expert")
        self.assertGreaterEqual(res["min_steps"], 5)

    def test_plan_with_override_mentality(self):
        """Explicit override mentality should take precedence."""
        plan = plan_task_with_observer("Simple script", override_mentality="Expert")
        self.assertEqual(plan["mentality"], "Expert")
        self.assertGreaterEqual(len(plan["steps"]), 5)

    def test_get_agent_project_context(self):
        """get_agent_project_context extracts code files and directory tree."""
        # Create a mock project folder with some files
        proj = Path(self.temp_dir) / "car-dash-game"
        proj.mkdir()
        (proj / "main.py").write_text("import tkinter as tk\nroot = tk.Tk()\nroot.mainloop()", encoding="utf-8")
        (proj / "utils.py").write_text("def helper(): return 42", encoding="utf-8")
        (proj / "large_bin.dat").write_bytes(b"\x00" * 100)

        # Enqueue run
        run = self.storage.enqueue_agent_run(
            task_prompt="Build 2D car game",
            title="car-dash-game",
            project_folder=str(proj),
            thinking_mentality="Basic",
        )

        ctx = self.handlers.get_agent_project_context({"run_id": run.id})
        self.assertTrue(ctx.get("ok"))
        self.assertEqual(ctx.get("project_name"), "car-dash-game")
        self.assertIn("main.py", [f["name"] for f in ctx.get("files", [])])
        self.assertIn("utils.py", [f["name"] for f in ctx.get("files", [])])
        self.assertIn("import tkinter", ctx.get("context_summary", ""))


if __name__ == "__main__":
    unittest.main()
