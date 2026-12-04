"""
Unit tests for Milestone 4: Gladiolus Test Authoring with Red-First Check, Gates 7-11, and File-Hash-Bound Verification Tokens.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
import tempfile
import unittest

from zeno.agents.gladiolus import ZenoGladiolus
from zeno.agents.roles import VerificationToken
from zeno.engine.models import (
    Blueprint,
    FileSpec,
    InterfaceContract,
    Spec,
    WorkUnit,
    WorkUnitKind,
)


class FakeLLM:
    def __init__(self, responses: list[str]):
        self.responses = list(responses)

    def __call__(self, prompt: str) -> str:
        if not self.responses:
            raise RuntimeError("FakeLLM ran out of scripted responses")
        return self.responses.pop(0)


class TestMilestone4GladiolusGates(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.workspace_dir = Path(self.temp_dir.name)
        self.gladiolus = ZenoGladiolus(project_dir=self.workspace_dir)

    def tearDown(self):
        self.temp_dir.cleanup()

    # --- 1. RED-FIRST ACCEPTANCE TEST AUTHORING ---
    def test_red_first_check_rejects_vacuous_test_and_accepts_failing_test(self):
        unit = WorkUnit(
            id="unit-1",
            title="Calculator Logic",
            goal="Add add(a, b) function",
            files_allowed=["calc.py"],
            acceptance=["add(2, 3) == 5"],
            kind=WorkUnitKind.SKELETON,
        )
        bp = Blueprint(
            files=[FileSpec(path="calc.py", responsibility="Math", layer="logic")],
            interfaces=[InterfaceContract(file="calc.py", name="add")],
        )
        spec = Spec(goal="Calc", project_type="generic")

        # Response 1: A vacuous test that doesn't import calc or assert anything (passes 0 == 0!)
        vacuous_test = (
            "import unittest\n\n"
            "class TestCalc(unittest.TestCase):\n"
            "    def test_vacuous(self):\n"
            "        self.assertEqual(1, 1)\n"
        )

        # Response 2: A real red test that tries to import calc.add and fails because calc.py doesn't exist yet!
        real_red_test = (
            "import unittest\n\n"
            "class TestCalc(unittest.TestCase):\n"
            "    def test_add(self):\n"
            "        from calc import add\n"
            "        self.assertEqual(add(2, 3), 5)\n"
        )

        fake_llm = FakeLLM([vacuous_test, real_red_test])

        ok, test_files, logs = self.gladiolus.write_acceptance_tests(unit, bp, spec, fake_llm, max_rewrite_rounds=3)
        self.assertTrue(ok)
        self.assertEqual(len(test_files), 1)
        self.assertTrue(any("Vacuous test detected" in l for l in logs))
        self.assertTrue(any("Red-first check PASSED" in l for l in logs))

    def test_red_first_rejects_tests_that_remain_vacuous_after_retries(self):
        unit = WorkUnit(
            id="unit-1",
            title="Calculator",
            goal="Implement add",
            files_allowed=["calc.py"],
            acceptance=["add(2, 3) returns 5"],
            kind=WorkUnitKind.SKELETON,
        )
        bp = Blueprint(files=[FileSpec(path="calc.py", responsibility="Math", layer="logic")])
        spec = Spec(goal="Calculator", project_type="generic")
        vacuous_test = (
            "import unittest\n\n"
            "class TestCalc(unittest.TestCase):\n"
            "    def test_vacuous(self):\n"
            "        self.assertEqual(1, 1)\n"
        )

        ok, test_files, logs = self.gladiolus.write_acceptance_tests(
            unit,
            bp,
            spec,
            FakeLLM([vacuous_test, vacuous_test, vacuous_test]),
        )

        self.assertFalse(ok)
        self.assertEqual(test_files, [])
        self.assertTrue(any("Could not produce a valid red-first" in line for line in logs))

    # --- 2. GATES 7-11 MULTI-GATE VERIFICATION ---
    def test_gate_9_contract_missing_triggers_bug_report(self):
        unit = WorkUnit(
            id="unit-1",
            title="Math Operations",
            goal="Provide multiply function",
            files_allowed=["math_ops.py"],
            acceptance=["multiply(3, 4) == 12"],
            kind=WorkUnitKind.SKELETON,
        )
        bp = Blueprint(
            files=[FileSpec(path="math_ops.py", responsibility="Math", layer="logic")],
            interfaces=[InterfaceContract(file="math_ops.py", name="multiply")],
        )
        self._write_passing_acceptance_test()
        unit.test_files = ["tests/test_unit.py"]

        # Create math_ops.py without multiply function
        (self.workspace_dir / "math_ops.py").write_text("def subtract(a, b): return a - b\n", encoding="utf-8")

        passed, token, bug_report, logs = self.gladiolus.run_v2_unit_verification(
            unit=unit,
            blueprint=bp,
            playbook={"visual": False},
        )
        self.assertFalse(passed)
        self.assertIsNone(token)
        self.assertIsNotNone(bug_report)
        self.assertIn("Contract missing", bug_report.title)

    def test_gate_9_layer_violation_triggers_bug_report(self):
        unit = WorkUnit(
            id="unit-1",
            title="Game Physics",
            goal="Physics simulation",
            files_allowed=["physics.py"],
            acceptance=["Simulate physics"],
            kind=WorkUnitKind.SKELETON,
        )
        bp = Blueprint(
            files=[FileSpec(path="physics.py", responsibility="Physics", layer="logic")],
            interfaces=[InterfaceContract(file="physics.py", name="update")],
        )
        self._write_passing_acceptance_test()
        unit.test_files = ["tests/test_unit.py"]

        # Illegally import tkinter into pure logic layer file
        (self.workspace_dir / "physics.py").write_text(
            "import tkinter\n\ndef update(dt):\n    return dt\n",
            encoding="utf-8",
        )

        passed, token, bug_report, logs = self.gladiolus.run_v2_unit_verification(
            unit=unit,
            blueprint=bp,
            playbook={"visual": False},
        )
        self.assertFalse(passed)
        self.assertIn("Layer violation", bug_report.title)

    def _write_passing_acceptance_test(self):
        tests_dir = self.workspace_dir / "tests"
        tests_dir.mkdir(exist_ok=True)
        (tests_dir / "__init__.py").write_text("", encoding="utf-8")
        (tests_dir / "test_unit.py").write_text(
            "import unittest\n\n"
            "class TestUnit(unittest.TestCase):\n"
            "    def test_smoke(self):\n"
            "        self.assertTrue(True)\n",
            encoding="utf-8",
        )

    def test_placeholder_scanner_detects_multiline_pass_stub(self):
        source = self.workspace_dir / "stub.py"
        source.write_text("def unfinished():\n    pass\n", encoding="utf-8")

        result = self.gladiolus._scan_for_placeholders()

        self.assertIsNotNone(result)
        self.assertEqual(result["line_num"], 1)
        self.assertIn("only a pass or ellipsis stub", result["line_content"])

    def test_all_gates_pass_and_mints_file_hash_bound_token(self):
        unit = WorkUnit(
            id="unit-1",
            title="Clean Math",
            goal="Provide add function",
            files_allowed=["clean_math.py"],
            test_files=["tests/test_unit_1.py"],
            acceptance=["add(1, 2) == 3"],
            kind=WorkUnitKind.SKELETON,
        )
        bp = Blueprint(
            files=[FileSpec(path="clean_math.py", responsibility="Math", layer="logic")],
            interfaces=[InterfaceContract(file="clean_math.py", name="add")],
        )

        # Create target file
        math_file = self.workspace_dir / "clean_math.py"
        math_file.write_text("def add(a: int, b: int) -> int:\n    return a + b\n", encoding="utf-8")

        # Create passing test
        tests_dir = self.workspace_dir / "tests"
        tests_dir.mkdir(parents=True, exist_ok=True)
        (tests_dir / "__init__.py").write_text("", encoding="utf-8")
        test_file = tests_dir / "test_unit_1.py"
        test_file.write_text(
            "import unittest\nfrom clean_math import add\n\n"
            "class TestM(unittest.TestCase):\n"
            "    def test_add(self):\n"
            "        self.assertEqual(add(1, 2), 3)\n",
            encoding="utf-8",
        )

        passed, token, bug_report, logs = self.gladiolus.run_v2_unit_verification(
            unit=unit,
            blueprint=bp,
            playbook={"visual": False},
        )
        self.assertTrue(passed, msg=f"Verification failed: {logs}")
        self.assertIsNotNone(token)
        self.assertIsNone(bug_report)

        # 3. TEST TOKEN VALIDATION BOUND TO FILE HASHES
        initial_hash = hashlib.sha256(math_file.read_bytes()).hexdigest()
        current_hashes = {"clean_math.py": initial_hash}

        # Token is valid with current hashes
        self.assertTrue(token.is_valid(current_hashes))

        # Modifying the file invalidates the token!
        math_file.write_text("def add(a, b): return a + b + 999\n", encoding="utf-8")
        tampered_hash = hashlib.sha256(math_file.read_bytes()).hexdigest()
        tampered_hashes = {"clean_math.py": tampered_hash}

        self.assertFalse(token.is_valid(tampered_hashes))


if __name__ == "__main__":
    unittest.main()
