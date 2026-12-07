from __future__ import annotations

import os
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from install import (
    find_existing_install,
    preserve_project_data,
    preserve_user_data,
    replace_install,
    resolve_install_dir,
    scan_existing_installs,
)


class InstallerUpdateTests(unittest.TestCase):
    def test_explicit_parent_resolves_to_standard_app_folder(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            parent = Path(temp_dir)
            self.assertEqual(
                resolve_install_dir(parent, parent / "ZenoThistle"),
                parent / "ZenoThistle",
            )

    def test_explicit_app_folder_is_reused(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            app_dir = Path(temp_dir) / "ZenoThistle"
            self.assertEqual(
                resolve_install_dir(app_dir, Path(temp_dir) / "default"),
                app_dir,
            )

    def test_default_install_uses_detected_existing_folder(self) -> None:
        existing = Path("C:/existing/ZenoThistle")
        with patch("install.find_existing_install", return_value=existing):
            self.assertEqual(resolve_install_dir(None, Path("C:/default/ZenoThistle")), existing)

    def test_default_install_falls_back_when_scan_finds_nothing(self) -> None:
        default = Path("C:/default/ZenoThistle")
        with patch("install.find_existing_install", return_value=None):
            self.assertEqual(resolve_install_dir(None, default), default)

    def test_existing_install_scan_selects_the_only_match(self) -> None:
        existing = Path("C:/custom/ZenoThistle")
        with (
            patch("install.scan_existing_installs", return_value=[existing]),
            patch("install.read_desktop_shortcut_target", return_value=None),
        ):
            self.assertEqual(find_existing_install(Path("C:/default/ZenoThistle")), existing)

    def test_existing_install_scan_returns_none_when_no_match_exists(self) -> None:
        with (
            patch("install.scan_existing_installs", return_value=[]),
            patch("install.read_desktop_shortcut_target", return_value=None),
        ):
            self.assertIsNone(find_existing_install(Path("C:/default/ZenoThistle")))

    def test_scans_nested_install_and_skips_dependency_folders(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            installed_app = root / "Desktop" / "Applications" / "ZenoThistle"
            installed_app.mkdir(parents=True)
            (installed_app / "ZenoThistle.exe").touch()
            dependency_copy = root / "project" / "node_modules" / "ZenoThistle"
            dependency_copy.mkdir(parents=True)
            (dependency_copy / "ZenoThistle.exe").touch()

            self.assertEqual(scan_existing_installs([root]), [installed_app])

    def test_preserves_user_files_from_legacy_runtime_layout(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            old_app = root / "old"
            new_app = root / "staged"
            old_data = old_app / "zeno"
            new_data = new_app / "_internal" / "zeno"

            (old_data / "memory_lobes").mkdir(parents=True)
            (old_data / "config").mkdir()
            (old_data / "screenshots").mkdir()
            (new_data / "resources").mkdir(parents=True)
            (old_data / "assistant_chats.json").write_text("chat history", encoding="utf-8")
            (old_data / ".env").write_text("GEMINI_API_KEY=test", encoding="utf-8")
            (old_data / "memory_lobes" / "user.md").write_text("memory", encoding="utf-8")
            (old_data / "config" / "agent_safety.json").write_text("{}", encoding="utf-8")
            (old_data / "screenshots" / "capture.png").write_bytes(b"image")
            (new_data / "resources" / "strings.json").write_text("new resources", encoding="utf-8")

            copied = preserve_user_data(old_app, new_app)

            self.assertEqual(copied, 5)
            self.assertEqual((new_data / "assistant_chats.json").read_text(encoding="utf-8"), "chat history")
            self.assertEqual((new_data / ".env").read_text(encoding="utf-8"), "GEMINI_API_KEY=test")
            self.assertEqual((new_data / "memory_lobes" / "user.md").read_text(encoding="utf-8"), "memory")
            self.assertEqual((new_data / "config" / "agent_safety.json").read_text(encoding="utf-8"), "{}")
            self.assertEqual((new_data / "screenshots" / "capture.png").read_bytes(), b"image")
            self.assertEqual(
                (new_data / "resources" / "strings.json").read_text(encoding="utf-8"),
                "new resources",
            )

    def test_preserves_legacy_projects_in_user_data_during_update(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            old_app = root / "old"
            legacy_projects = old_app / "_internal" / "zeno" / "projects"
            project_id = "project-123"
            (legacy_projects / project_id).mkdir(parents=True)
            (legacy_projects / project_id / "notes.md").write_text("study notes", encoding="utf-8")
            connection = sqlite3.connect(legacy_projects / "projects.db")
            try:
                connection.execute("CREATE TABLE projects (id TEXT PRIMARY KEY)")
                connection.execute("INSERT INTO projects (id) VALUES (?)", (project_id,))
                connection.commit()
            finally:
                connection.close()

            with patch.dict(os.environ, {"APPDATA": str(root / "AppData")}):
                copied = preserve_project_data(old_app)

            persistent = root / "AppData" / "ZenoThistle" / "projects"
            self.assertEqual(copied, 2)
            self.assertTrue((persistent / "projects.db").is_file())
            self.assertEqual(
                (persistent / project_id / "notes.md").read_text(encoding="utf-8"),
                "study notes",
            )

    def test_failed_swap_restores_previous_install(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            app_dir = root / "ZenoThistle"
            app_dir.mkdir()
            (app_dir / "existing.txt").write_text("keep me", encoding="utf-8")
            staging_root = root / "staging"
            staging_root.mkdir()

            with self.assertRaises(FileNotFoundError):
                replace_install(staging_root / "missing-build", app_dir, staging_root)

            self.assertEqual((app_dir / "existing.txt").read_text(encoding="utf-8"), "keep me")


if __name__ == "__main__":
    unittest.main()
