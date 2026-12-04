"""
Unit tests for Zeno's Lobe-based Memory Engine and Periodic Dialogue Extraction.
"""

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from zeno import memory
from zeno.memory import (
    LOBE_DEFINITIONS,
    LOBE_ORDER,
    ensure_memory_lobes,
    extract_and_save_dialogue_memory,
    get_memory_lobes,
    is_dialogue_substantive_for_memory,
    load_lobe,
    load_memory,
    save_lobe,
    save_memory,
    search_memory_lobes,
    update_or_append_fact,
)
from zeno.tools.memory_tools import memory_read, memory_search, memory_write


class TestMemoryLobes(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.root = Path(self.temp_dir.name)
        self.lobes_dir = self.root / "memory_lobes"
        self.memory_file = self.root / "memory.md"

    def tearDown(self) -> None:
        self.temp_dir.cleanup()

    def test_ensure_memory_lobes_initializes_all_lobes(self) -> None:
        with (
            patch.object(memory, "MEMORY_LOBES_DIR", self.lobes_dir),
            patch.object(memory, "MEMORY_FILE_PATH", self.memory_file),
        ):
            ensure_memory_lobes()
            self.assertTrue(self.lobes_dir.exists())
            for lobe_id in LOBE_ORDER:
                filename = LOBE_DEFINITIONS[lobe_id]["file"]
                self.assertTrue((self.lobes_dir / filename).exists())

    def test_load_and_save_individual_lobe(self) -> None:
        with (
            patch.object(memory, "MEMORY_LOBES_DIR", self.lobes_dir),
            patch.object(memory, "MEMORY_FILE_PATH", self.memory_file),
        ):
            ensure_memory_lobes()
            test_content = "# Projects & Applications\n\n## Projects\n- [2026-11-08] - Built high-speed caching engine.\n"
            saved = save_lobe("projects", test_content, force=True)
            self.assertTrue(saved)

            loaded = load_lobe("projects")
            self.assertIn("Built high-speed caching engine", loaded)

    def test_search_memory_lobes_finds_specific_lobe(self) -> None:
        with (
            patch.object(memory, "MEMORY_LOBES_DIR", self.lobes_dir),
            patch.object(memory, "MEMORY_FILE_PATH", self.memory_file),
        ):
            ensure_memory_lobes()
            save_lobe("personal", "# Personal & Identity\n\n## Identity\n- Studies at Elizade University in Nigeria.\n", force=True)
            save_lobe("work", "# Career\n\n## Career\n- Expert in Rust and Django backend systems.\n", force=True)

            # Search specific lobe
            results = search_memory_lobes("Elizade", lobe_id="personal")
            self.assertEqual(len(results), 1)
            self.assertEqual(results[0]["lobe"], "personal")
            self.assertIn("Elizade", results[0]["text"])

            # Search across all lobes
            all_results = search_memory_lobes("Rust")
            self.assertGreaterEqual(len(all_results), 1)
            self.assertEqual(all_results[0]["lobe"], "work")

    def test_substantive_message_filter_ignores_trivial_banter(self) -> None:
        # Trivial messages should be rejected
        self.assertFalse(is_dialogue_substantive_for_memory("hi"))
        self.assertFalse(is_dialogue_substantive_for_memory("ok"))
        self.assertFalse(is_dialogue_substantive_for_memory("cool thanks"))
        self.assertFalse(is_dialogue_substantive_for_memory("yes"))
        self.assertFalse(is_dialogue_substantive_for_memory("what time is it?"))

        # Substantive messages with personal/project facts should be accepted
        self.assertTrue(is_dialogue_substantive_for_memory("I'm learning Rust for systems programming"))
        self.assertTrue(is_dialogue_substantive_for_memory("I am working on a new offline vector database project"))
        self.assertTrue(is_dialogue_substantive_for_memory("Remember that I prefer direct answers and single recommendations"))

    def test_dialogue_extraction_saves_project_into_projects_lobe(self) -> None:
        with (
            patch.object(memory, "MEMORY_LOBES_DIR", self.lobes_dir),
            patch.object(memory, "MEMORY_FILE_PATH", self.memory_file),
        ):
            ensure_memory_lobes()
            messages = [
                {"role": "user", "content": "I am working on a new crypto trading bot called SolSignal."},
                {"role": "assistant", "content": "That sounds like a great project. How can I help you build SolSignal?"},
            ]

            res = extract_and_save_dialogue_memory(messages=messages, api_key="")
            self.assertTrue(res.get("saved"))

            # Check that projects lobe received the fact
            projects_mem = load_lobe("projects")
            self.assertIn("SolSignal", projects_mem)

    def test_memory_tools_search_and_read(self) -> None:
        with (
            patch.object(memory, "MEMORY_LOBES_DIR", self.lobes_dir),
            patch.object(memory, "MEMORY_FILE_PATH", self.memory_file),
        ):
            ensure_memory_lobes()
            save_lobe("preferences", "# Preferences\n\n## Preferences\n- Prefers first-principles engineering over vibe coding.\n", force=True)

            read_res = memory_read("preferences")
            self.assertIn("first-principles", read_res)

            search_res = memory_search("first-principles")
            self.assertIn("Found", search_res)
            self.assertIn("first-principles", search_res)


if __name__ == "__main__":
    unittest.main()

