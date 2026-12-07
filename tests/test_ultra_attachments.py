from __future__ import annotations

import time
from pathlib import Path

import pytest

from zeno import perf_mode
from zeno.ultra import attachment_retrieval as attachments


@pytest.fixture(autouse=True)
def clear_attachment_sessions():
    attachments.clear_sessions()
    perf_mode.set_mode("ultra")
    yield
    attachments.clear_sessions()
    perf_mode.set_mode("high")


def test_folder_manifest_honors_gitignore_and_sensitive_rules(tmp_path: Path) -> None:
    (tmp_path / ".gitignore").write_text("ignored.txt\nprivate/\n", encoding="utf-8")
    (tmp_path / "kept.txt").write_text("keep", encoding="utf-8")
    (tmp_path / "ignored.txt").write_text("ignore", encoding="utf-8")
    (tmp_path / ".env.local").write_text("secret", encoding="utf-8")
    (tmp_path / "server.pem").write_text("secret", encoding="utf-8")
    (tmp_path / "private").mkdir()
    (tmp_path / "private" / "hidden.txt").write_text("ignore", encoding="utf-8")
    (tmp_path / "node_modules").mkdir()
    (tmp_path / "node_modules" / "package.txt").write_text("ignore", encoding="utf-8")

    manifest = attachments.build_folder_manifest(tmp_path)

    paths = {entry["relative_path"] for entry in manifest["files"]}
    assert "kept.txt" in paths
    assert "ignored.txt" not in paths
    assert "private/hidden.txt" not in paths
    assert "node_modules/package.txt" not in paths
    assert any(".env.local (sensitive file)" in item for item in manifest["skipped"])
    assert any("server.pem (sensitive file)" in item for item in manifest["skipped"])


def test_folder_manifest_reports_file_and_size_caps(tmp_path: Path) -> None:
    (tmp_path / "a.txt").write_text("1234", encoding="utf-8")
    (tmp_path / "b.txt").write_text("5678", encoding="utf-8")

    file_limited = attachments.build_folder_manifest(tmp_path, max_files=1)
    size_limited = attachments.build_folder_manifest(tmp_path, max_total_bytes=4)

    assert file_limited["file_count"] == 1
    assert "1-file" in file_limited["cap_message"]
    assert size_limited["total_bytes"] == 4
    assert "total attachment limit" in size_limited["cap_message"]


def test_folder_manifest_does_not_read_source_contents(tmp_path: Path, monkeypatch) -> None:
    (tmp_path / "source.txt").write_text("only metadata is read", encoding="utf-8")
    monkeypatch.setattr(attachments, "_read_gitignore", lambda _path: [])
    monkeypatch.setattr(
        Path,
        "read_text",
        lambda *_args, **_kwargs: (_ for _ in ()).throw(AssertionError("source content was read")),
    )

    manifest = attachments.build_folder_manifest(tmp_path)

    assert manifest["file_count"] == 1


def test_parallel_reads_keep_manifest_order() -> None:
    entries = [
        {"path": "first.txt", "relative_path": "first.txt"},
        {"path": "second.txt", "relative_path": "second.txt"},
        {"path": "third.txt", "relative_path": "third.txt"},
    ]

    def delayed_reader(path: Path) -> str:
        time.sleep({"first.txt": 0.03, "second.txt": 0.02, "third.txt": 0.01}[path.name])
        return path.name

    result = attachments.read_files_parallel(entries, delayed_reader, max_workers=3)

    assert [text for _, text in result] == ["first.txt", "second.txt", "third.txt"]


def test_small_and_large_attachments_choose_expected_prompt_mode() -> None:
    small = {"name": "small.txt", "type": "text/plain", "content": "short note"}
    small_turn = attachments.prepare_turn("small-thread", "summarize", [small])
    assert small_turn is not None
    assert small_turn["mode"] == "small"
    assert small_turn["attachments"] == [small]
    assert small_turn["tools"] == {}

    large = {
        "name": "large.txt",
        "type": "text/plain",
        "content": "quantum " * 12000,
    }
    large_turn = attachments.prepare_turn("large-thread", "quantum", [large])
    assert large_turn is not None
    assert large_turn["mode"] == "retrieval"
    assert "attachment_search" in large_turn["tools"]
    assert "attachment_read" in large_turn["tools"]
    assert len(large_turn["context"]) < len(large["content"])


def test_large_folder_search_loads_relevant_file_and_tools_are_thread_scoped(
    tmp_path: Path,
    monkeypatch,
) -> None:
    (tmp_path / "bulk.txt").write_text("general data " * 12000, encoding="utf-8")
    target_text = "Constellation analysis: nebulae form from collapsing gas clouds.\n"
    (tmp_path / "constellation_notes.txt").write_text(target_text, encoding="utf-8")
    extracted_paths: list[str] = []
    original_extract_text = attachments.extract_text

    def track_extract(path: Path) -> str:
        extracted_paths.append(path.name)
        return original_extract_text(path)

    monkeypatch.setattr(attachments, "extract_text", track_extract)
    folder = attachments.prepare_folder(tmp_path)
    attachment = {
        "name": "folder",
        "type": "application/x-zeno-folder",
        "folder_session_id": folder["session_id"],
    }

    turn = attachments.prepare_turn("folder-thread", "constellation nebulae", [attachment])

    assert turn is not None
    assert turn["mode"] == "retrieval"
    assert "constellation_notes.txt" in turn["context"]
    assert "Constellation analysis" in turn["context"]
    assert extracted_paths == ["constellation_notes.txt"]
    assert set(turn["tools"]) == {"attachment_search", "attachment_read"}
    assert turn["tools"]["attachment_read"](
        "constellation_notes.txt", 1, 1
    )["text"] == target_text.strip()
    assert attachments.prepare_turn("folder-thread", "follow-up", [])["tools"]


def test_attachment_tools_are_absent_for_small_or_unattached_turns() -> None:
    small = attachments.prepare_turn(
        "tools-thread",
        "question",
        [{"name": "small.txt", "type": "text/plain", "content": "tiny"}],
    )
    later_without_large_attachment = attachments.prepare_turn("empty-thread", "question", [])

    assert small is not None and small["tools"] == {}
    assert later_without_large_attachment is not None
    assert later_without_large_attachment["tools"] == {}


def test_ultra_index_errors_fall_back_to_original_attachment_path(monkeypatch) -> None:
    monkeypatch.setattr(attachments, "chunk_text", lambda *_args, **_kwargs: (_ for _ in ()).throw(RuntimeError("index error")))

    result = attachments.prepare_turn(
        "fallback-thread",
        "question",
        [{"name": "fallback.txt", "type": "text/plain", "content": "small content"}],
    )

    assert result is None


def test_high_mode_keeps_original_attachment_path() -> None:
    perf_mode.set_mode("high")

    result = attachments.prepare_turn(
        "high-thread",
        "question",
        [{"name": "high.txt", "type": "text/plain", "content": "high mode"}],
    )

    assert result is None
