from __future__ import annotations

import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

from zeno.projects.store import ProjectStore
from zeno.projects.ingestion import ProjectIngestor, chunk_text, is_sensitive, should_exclude, text_chunks
from zeno.projects.retrieval import ProjectRetrieval
from zeno.projects.context import build_project_context
from zeno.projects.api import ProjectsApi


class ProjectsApiHarness(ProjectsApi):
    def __init__(self, store: ProjectStore, storage=None) -> None:
        self._projects_store_instance = store
        self.storage = storage


class FakeThread:
    def __init__(self, thread_id: str) -> None:
        self.id = thread_id
        self.title = "Project conversation"
        self.project_id = None

    def to_dict(self) -> dict[str, object]:
        return {"id": self.id, "title": self.title, "project_id": self.project_id}


class FakeChatStorage:
    def __init__(self, thread: FakeThread) -> None:
        self.assistant_threads = [thread]
        self.save_count = 0

    def get_assistant_thread(self, thread_id: str) -> FakeThread | None:
        return next((thread for thread in self.assistant_threads if thread.id == thread_id), None)

    def save_assistant_threads(self) -> None:
        self.save_count += 1


def test_project_crud_duplicate_export_import() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        store = ProjectStore(tmp)
        project = store.create_project({"name": "Test Project", "description": "A test"})
        assert store.get_project(project["id"])["name"] == "Test Project"
        updated = store.update_project(project["id"], {
            "project_id": "not-a-project-column",
            "name": "Updated Project",
            "unknown_bridge_field": "ignored",
        })
        assert updated and updated["name"] == "Updated Project"
        assert updated["id"] == project["id"]
        bridge_updated = ProjectsApiHarness(store).projects_update({
            "project_id": project["id"],
            "name": "Bridge Updated",
        })
        assert bridge_updated["name"] == "Bridge Updated"
        duplicate = store.duplicate_project(project["id"])
        assert duplicate and duplicate["name"].endswith("Copy")
        zip_path = str(Path(tmp) / "roundtrip.zip")
        assert store.export_project(project["id"], zip_path).endswith(".zip")
        imported = store.import_project(zip_path)
        assert imported["name"] == "Bridge Updated"
        assert store.delete_project(imported["id"])


def test_project_database_allows_writes_while_a_reader_is_open() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        store = ProjectStore(tmp)
        with store._connect() as reader:
            reader.execute("BEGIN")
            reader.execute("SELECT id FROM projects").fetchall()
            with ThreadPoolExecutor(max_workers=1) as pool:
                project = pool.submit(store.create_project, {"name": "Concurrent write"}).result(timeout=5)
        assert store.get_project(project["id"])["name"] == "Concurrent write"


def test_project_delete_refuses_active_ingestion_and_removes_project_data() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        store = ProjectStore(tmp)
        project = store.create_project({"name": "Delete safely"})
        folder = store.root / project["id"]
        job = store.create_job(project["id"], "files")
        store.update_job(job["id"], status="running")

        try:
            store.delete_project(project["id"])
            assert False, "active ingestion should prevent project deletion"
        except ValueError as exc:
            assert "indexing to finish" in str(exc)
        assert store.get_project(project["id"])
        store.update_job(job["id"], status="completed")

        assert store.delete_project(project["id"])
        assert not folder.exists()
        assert store.get_project(project["id"]) is None
        assert store.delete_project(project["id"]) is False


def test_project_delete_rejects_empty_and_traversal_ids() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        store = ProjectStore(tmp)
        for project_id in ("", str(Path("..") / "outside")):
            with pytest.raises(ValueError, match="Invalid project ID"):
                store.delete_project(project_id)


def test_folder_upload_job_reports_progress() -> None:
    import time

    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        store = ProjectStore(root / "store")
        project = store.create_project({"name": "Folder upload"})
        folder = root / "source"
        folder.mkdir()
        (folder / "a.txt").write_text("alpha content", encoding="utf-8")
        (folder / "b.txt").write_text("beta content", encoding="utf-8")
        response = ProjectsApiHarness(store).projects_add_folder({
            "project_id": project["id"], "path": str(folder), "mode": "copy",
        })
        assert response["ok"] and response["job_id"]
        deadline = time.time() + 15
        job = store.get_job(response["job_id"])
        while job and job["status"] not in ("completed", "error") and time.time() < deadline:
            time.sleep(0.05)
            job = store.get_job(response["job_id"])
        assert job and job["status"] == "completed", job
        assert job["completed"] == 2
        assert len(store.list_knowledge(project["id"])) >= 3


def test_project_chat_link_tags_and_lists_thread() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        store = ProjectStore(tmp)
        project = store.create_project({"name": "Isolated chats"})
        thread = FakeThread("thread-123")
        storage = FakeChatStorage(thread)
        api = ProjectsApiHarness(store, storage)

        assert api.projects_thread_link({"project_id": project["id"], "thread_id": thread.id})["ok"]
        assert thread.project_id == project["id"]
        assert storage.save_count == 1
        assert api.projects_threads({"project_id": project["id"]}) == [thread.to_dict()]


def test_ignore_and_sensitive_rules() -> None:
    assert should_exclude(Path("node_modules"))
    assert should_exclude(Path(".git"))
    assert is_sensitive(Path(".env"))
    assert is_sensitive(Path("credentials.json"))
    assert not is_sensitive(Path("main.py"))


def test_python_ast_chunks_have_line_numbers() -> None:
    text = '"""Example."""\n\nclass Demo:\n    """Demo class."""\n\n    def method(self):\n        return 1\n\n\ndef helper():\n    return 2\n'
    chunks = chunk_text(text, "demo.py")
    assert chunks
    assert all(chunk["start_line"] >= 1 and chunk["end_line"] >= chunk["start_line"] for chunk in chunks)
    combined = "\n".join(str(chunk["text"]) for chunk in chunks)
    assert "class Demo" in combined
    assert "def helper" in combined


def test_large_single_lines_and_python_symbols_are_split_with_line_ranges() -> None:
    long_line = "a" * 7000 + "important-marker" + "b" * 7000
    chunks = text_chunks(long_line, "large.log")
    assert len(chunks) > 1
    assert all(len(str(chunk["text"])) <= 3200 for chunk in chunks)
    assert all(chunk["start_line"] == chunk["end_line"] == 1 for chunk in chunks)
    assert any("important-marker" in str(chunk["text"]) for chunk in chunks)

    source = "def oversized():\n" + "\n".join(f"    value_{i} = {i}" for i in range(600))
    symbol_chunks = chunk_text(source, "large.py")
    assert len(symbol_chunks) > 1
    assert all(len(str(chunk["text"])) <= 3200 for chunk in symbol_chunks)
    assert all(chunk["start_line"] <= chunk["end_line"] for chunk in symbol_chunks)
    assert any("[Continued oversized]" in str(chunk["text"]) for chunk in symbol_chunks[1:])


def test_files_over_five_megabytes_index_and_hash_full_content(monkeypatch) -> None:
    from zeno.projects import ingestion

    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        store = ProjectStore(root / "store")
        project = store.create_project({"name": "Large file"})
        source = root / "large.txt"
        size = 5 * 1024 * 1024 + 128
        source.write_bytes(b"a" * size)
        captured_lengths: list[int] = []

        def fake_chunk(text: str, path: str) -> list[dict[str, object]]:
            captured_lengths.append(len(text))
            return [{
                "path": path, "start_line": 1, "end_line": 1,
                "text": "indexed test chunk", "token_estimate": 4,
            }]

        monkeypatch.setattr(ingestion, "chunk_text", fake_chunk)
        ingestor = ProjectIngestor(store)
        first = ingestor.ingest_file(project["id"], str(source))
        assert first["ok"] and captured_lengths[-1] == size

        with source.open("r+b") as large_file:
            large_file.seek(-1, 2)
            large_file.write(b"b")
        second = ingestor.ingest_file(project["id"], str(source))
        assert second["ok"] and not second["unchanged"]
        assert captured_lengths[-1] == size
        preview = ingestor.preview_folder(str(root))
        assert preview["ok"]
        assert any(Path(str(item["path"])) == source for item in preview["files"])


def test_fts_search_and_containment() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        store = ProjectStore(tmp)
        project = store.create_project({"name": "Search"})
        ingestor = ProjectIngestor(store)
        source = Path(tmp) / "source.py"
        source.write_text("def alpha():\n    return 'needle'\n", encoding="utf-8")
        result = ingestor.ingest_file(project["id"], str(source))
        assert result["ok"]
        hits = ProjectRetrieval(store).search(project["id"], "needle", k=6)
        assert hits
        assert all("source.py" in str(hit["path"]) for hit in hits)
        try:
            ProjectRetrieval(store).read(project["id"], "../outside.txt")
            assert False, "path containment should fail"
        except ValueError:
            pass


def test_mode_selection_and_prompt_order(monkeypatch) -> None:
    from zeno import memory as global_memory

    with tempfile.TemporaryDirectory() as tmp:
        store = ProjectStore(tmp)
        project = store.create_project({
            "name": "Context",
            "instructions": "Follow project rules",
            "knowledge_mode": "full",
        })
        store.write_memory(project["id"], "P" * 10000)
        monkeypatch.setattr(global_memory, "format_memory_for_prompt", lambda: "G" * 10000)
        context = build_project_context(project["id"], "What are the rules?", {"context_window": 1000}, store)
        assert context["mode"] == "FULL"
        prompt = context["system_prompt_addendum"]
        assert prompt.index("PROJECT INSTRUCTIONS") < prompt.index("PROJECT MEMORY")
        assert prompt.index("PROJECT MEMORY") < prompt.index("GENERAL MEMORY")
        project_memory = prompt.split("[PROJECT MEMORY — 70% OF MEMORY CONTEXT]\n", 1)[1].split(
            "\n\n[GENERAL MEMORY", 1
        )[0]
        general_memory = prompt.split("[GENERAL MEMORY — 30% OF MEMORY CONTEXT]\n", 1)[1].split(
            "\n\n", 1
        )[0]
        assert len(project_memory) > len(general_memory)
        assert 0.65 <= len(project_memory) / (len(project_memory) + len(general_memory)) <= 0.75


def test_project_auto_memory_is_persisted_and_used_in_new_context(monkeypatch) -> None:
    from zeno.projects.memory import extract_and_save_project_memory
    from zeno import memory as global_memory

    monkeypatch.setenv("GEMINI_API_KEY", "")
    monkeypatch.setattr(global_memory, "format_memory_for_prompt", lambda: "general context")
    with tempfile.TemporaryDirectory() as tmp:
        store = ProjectStore(tmp)
        project = store.create_project({"name": "Remember decisions"})
        result = extract_and_save_project_memory(
            project["id"],
            "Remember that the API must remain backward compatible.",
            "Understood; I will preserve backward compatibility.",
            store=store,
        )
        assert result["saved"]
        assert "API must remain backward compatible" in store.read_auto_memory(project["id"])
        store.record_recent_exchange(
            project["id"],
            "The release target is next Friday.",
            "I will keep the release target in mind.",
        )
        context = build_project_context(project["id"], "Continue", {"context_window": 1000}, store)
        assert "[PROJECT AUTO-MEMORY]" in context["system_prompt_addendum"]
        assert "API must remain backward compatible" in context["system_prompt_addendum"]
        assert "[LATEST PROJECT EXCHANGE]" in context["system_prompt_addendum"]
        same_chat = build_project_context(
            project["id"], "Follow up", {"context_window": 1000, "include_recent": False}, store
        )
        assert "[LATEST PROJECT EXCHANGE]" not in same_chat["system_prompt_addendum"]


def test_project_knowledge_injection_has_a_token_budget(monkeypatch) -> None:
    from zeno import memory as global_memory
    from zeno.projects.ingestion import estimate_tokens

    monkeypatch.setattr(global_memory, "format_memory_for_prompt", lambda: "")
    with tempfile.TemporaryDirectory() as tmp:
        store = ProjectStore(tmp)
        project = store.create_project({"name": "Bound context", "knowledge_mode": "full"})
        source = Path(tmp) / "large.txt"
        source.write_text("project knowledge " * 20000, encoding="utf-8")
        store.add_knowledge({
            "project_id": project["id"],
            "kind": "file",
            "name": source.name,
            "source_path": str(source),
            "stored_path": str(source),
            "token_estimate": 100000,
        })
        context = build_project_context(project["id"], "Review the files", {"context_window": 1000}, store)
        knowledge = context["system_prompt_addendum"].split("[PROJECT KNOWLEDGE]\n", 1)[1].split(
            "\n\nCite project sources", 1
        )[0]
        assert estimate_tokens(knowledge) <= context["knowledge_budget"] + 8


def test_project_retrieval_falls_back_to_partial_query_matches() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        store = ProjectStore(Path(tmp) / "store")
        project = store.create_project({"name": "Study sources", "knowledge_mode": "retrieval"})
        source = Path(tmp) / "graphs.md"
        source.write_text(
            "Graph search traverses connected nodes using breadth-first queues.",
            encoding="utf-8",
        )
        assert ProjectIngestor(store).ingest_file(project["id"], str(source))["ok"]

        context = build_project_context(
            project["id"],
            "Could you explain graph searching based on my lecture materials?",
            {"context_window": 1000},
            store,
        )

        assert "[AUTO-RETRIEVED KNOWLEDGE]" in context["system_prompt_addendum"]
        assert "breadth-first queues" in context["system_prompt_addendum"]
        assert "[PROJECT SOURCE POLICY]" in context["system_prompt_addendum"]


def test_default_project_store_migrates_install_local_data(monkeypatch) -> None:
    from zeno.projects import store as store_module

    with tempfile.TemporaryDirectory() as tmp:
        legacy_root = Path(tmp) / "install" / "zeno" / "projects"
        user_data_root = Path(tmp) / "appdata"
        legacy = ProjectStore(legacy_root)
        project = legacy.create_project({"name": "Keep me after update"})
        project_file = legacy.project_dir(project["id"]) / "notes.md"
        project_file.write_text("persistent notes", encoding="utf-8")
        monkeypatch.setattr(store_module, "BASE_DIR", legacy_root.parent)
        monkeypatch.setattr(store_module, "USER_DATA_DIR", user_data_root)

        migrated = ProjectStore()

        assert migrated.get_project(project["id"])["name"] == "Keep me after update"
        assert (migrated.project_dir(project["id"]) / "notes.md").read_text(encoding="utf-8") == "persistent notes"


def test_project_auto_memory_export_import_roundtrip() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        store = ProjectStore(tmp)
        project = store.create_project({"name": "Export memory"})
        store.append_auto_memory(project["id"], ["Keep the API stable"])
        archive = str(Path(tmp) / "memory-project.zip")
        store.export_project(project["id"], archive)
        imported = store.import_project(archive)
        assert "Keep the API stable" in store.read_auto_memory(imported["id"])


def test_incremental_reindex_skips_unchanged() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        store = ProjectStore(tmp)
        project = store.create_project({"name": "Incremental"})
        source = Path(tmp) / "notes.txt"
        source.write_text("first version", encoding="utf-8")
        ingestor = ProjectIngestor(store)
        first = ingestor.ingest_file(project["id"], str(source))
        second = ingestor.ingest_file(project["id"], str(source))
        assert first["ok"] and second["ok"]
        assert second["unchanged"] is True
