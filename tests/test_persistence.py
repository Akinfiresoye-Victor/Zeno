"""Regression tests for durable application state."""

from __future__ import annotations

from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from zeno import memory, permissions
from zeno.engine.storage import StorageManager


class TestPersistence(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.root = Path(self.temp_dir.name)

    def tearDown(self) -> None:
        self.temp_dir.cleanup()

    def test_memory_save_and_clear_are_persisted(self) -> None:
        memory_path = self.root / "memory.md"
        with patch.object(memory, "MEMORY_FILE_PATH", memory_path):
            self.assertTrue(memory.save_memory("# Existing\n\nA saved preference.", force=True))
            self.assertIn("A saved preference.", memory.load_memory())

            self.assertTrue(memory.clear_memory())
            self.assertEqual(memory.load_memory(), memory.DEFAULT_MEMORY_TEMPLATE)

    def test_memory_synthesis_does_not_claim_failed_writes_succeeded(self) -> None:
        memory_path = self.root / "memory.md"
        with (
            patch.object(memory, "MEMORY_FILE_PATH", memory_path),
            patch.object(memory.os, "getenv", return_value=""),
            patch.object(memory, "update_or_append_fact"),
            patch.object(memory, "save_memory", return_value=False),
        ):
            result = memory.synthesize_memory_with_ai("Remember this preference.", auto_save=True)

        self.assertFalse(result["saved"])
        self.assertEqual(result["status"], "error")

    def test_permission_save_is_durable(self) -> None:
        permission_path = self.root / "permissions.json"
        with patch.object(permissions, "PERMISSIONS_PATH", permission_path):
            self.assertTrue(permissions.save_permissions({"file_read": True, "file_write": False}))
            self.assertEqual(
                permission_path.read_text(encoding="utf-8"),
                '{\n  "file_read": true,\n  "file_write": false\n}',
            )
            self.assertEqual(permissions.load_permissions(), {"file_read": True, "file_write": False})

    def test_conversations_and_runs_are_persisted_atomically(self) -> None:
        assistant_path = self.root / "assistant_chats.json"
        runs_path = self.root / "agent_runs.json"
        legacy_path = self.root / "chats.json"
        with (
            patch("zeno.engine.storage.ASSISTANT_CHATS_PATH", assistant_path),
            patch("zeno.engine.storage.AGENT_RUNS_PATH", runs_path),
            patch("zeno.engine.storage.CHATS_METADATA_PATH", legacy_path),
        ):
            storage = StorageManager()
            thread = storage.create_assistant_thread("Saved conversation", source="study")
            updated_thread = storage.update_assistant_thread(thread.id, {
                "title": "Saved study conversation",
                "messages": [{
                    "id": "message-1",
                    "role": "user",
                    "content": "Keep this conversation.",
                    "timestamp": "2026-01-01T00:00:00Z",
                }],
            })
            run = storage.enqueue_agent_run("Build an app", "App", str(self.root / "app"))

            saved_thread = storage._load_assistant_threads()[0]
            self.assertEqual(saved_thread.id, thread.id)
            self.assertEqual(saved_thread.source, "study")
            self.assertEqual(saved_thread.title, "Saved study conversation")
            self.assertIsNotNone(updated_thread)
            self.assertEqual(storage._load_agent_runs()[0].id, run.id)
            self.assertFalse(list(self.root.glob("*.tmp")))


if __name__ == "__main__":
    unittest.main()
