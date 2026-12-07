from __future__ import annotations

import threading
from pathlib import Path
from typing import Any

from zeno.settings import DEFAULT_WORKSPACE_DIR
from .store import ProjectStore
from .ingestion import ProjectIngestor
from .retrieval import ProjectRetrieval
from .context import build_project_context


class ProjectsApi:
    """Reusable, UI-independent projects API for Zeno desktop and future clients."""

    def _projects_store(self) -> ProjectStore:
        store = getattr(self, "_projects_store_instance", None)
        if store is None:
            store = ProjectStore()
            setattr(self, "_projects_store_instance", store)
        return store

    def projects_list(self, payload: Any = None, *args: Any, **kwargs: Any) -> list[dict[str, Any]]:
        p = payload if isinstance(payload, dict) else {}
        starred = p.get("starred")
        archived = p.get("archived")
        return self._projects_store().list_projects(
            starred=bool(starred) if starred is not None else None,
            archived=bool(archived) if archived is not None else False,
            search=str(p.get("search") or ""),
            sort=str(p.get("sort") or "recent"),
        )

    def projects_get(self, payload: Any = None, *args: Any, **kwargs: Any) -> dict[str, Any]:
        project_id = str((payload or {}).get("project_id") or payload or "")
        project = self._projects_store().get_project(project_id)
        return project or {"ok": False, "error": "Project not found"}

    def projects_create(self, payload: Any = None, *args: Any, **kwargs: Any) -> dict[str, Any]:
        return self._projects_store().create_project(payload if isinstance(payload, dict) else {})

    def projects_update(self, payload: Any = None, *args: Any, **kwargs: Any) -> dict[str, Any]:
        p = payload if isinstance(payload, dict) else {}
        result = self._projects_store().update_project(str(p.get("project_id") or ""), p)
        return result or {"ok": False, "error": "Project not found"}

    def projects_delete(self, payload: Any = None, *args: Any, **kwargs: Any) -> dict[str, Any]:
        p = payload if isinstance(payload, dict) else {}
        project_id = str(p.get("project_id") or "")
        return {"ok": self._projects_store().delete_project(project_id)}

    def projects_duplicate(self, payload: Any = None, *args: Any, **kwargs: Any) -> dict[str, Any]:
        p = payload if isinstance(payload, dict) else {}
        result = self._projects_store().duplicate_project(str(p.get("project_id") or ""))
        return result or {"ok": False, "error": "Project not found"}

    def projects_export(self, payload: Any = None, *args: Any, **kwargs: Any) -> dict[str, Any]:
        p = payload if isinstance(payload, dict) else {}
        destination = str(p.get("destination") or (
            DEFAULT_WORKSPACE_DIR / f"{p.get('project_id') or 'project'}.zip"
        ))
        try:
            path = self._projects_store().export_project(str(p.get("project_id") or ""), destination)
            return {"ok": True, "path": path}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def projects_import(self, payload: Any = None, *args: Any, **kwargs: Any) -> dict[str, Any]:
        p = payload if isinstance(payload, dict) else {}
        try:
            return {"ok": True, "project": self._projects_store().import_project(str(p.get("path") or ""))}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def projects_knowledge_list(self, payload: Any = None, *args: Any, **kwargs: Any) -> list[dict[str, Any]]:
        p = payload if isinstance(payload, dict) else {}
        return self._projects_store().list_knowledge(str(p.get("project_id") or ""))

    def projects_add_file(self, payload: Any = None, *args: Any, **kwargs: Any) -> dict[str, Any]:
        p = payload if isinstance(payload, dict) else {}
        ingestor = ProjectIngestor(self._projects_store())
        return ingestor.ingest_file(str(p.get("project_id") or ""), str(p.get("path") or ""), p.get("name"))

    def projects_add_files(self, payload: Any = None, *args: Any, **kwargs: Any) -> dict[str, Any]:
        p = payload if isinstance(payload, dict) else {}
        project_id = str(p.get("project_id") or "")
        paths = [str(path) for path in p.get("paths", []) if isinstance(path, str)]
        if not paths:
            return {"ok": False, "error": "No files were selected"}
        store = self._projects_store()
        job = store.create_job(project_id, "files", len(paths))

        def run() -> None:
            store.update_job(job["id"], status="running")
            try:
                ingestor = ProjectIngestor(store)
                for index, path in enumerate(paths, start=1):
                    store.update_job(job["id"], current=Path(path).name)
                    result = ingestor.ingest_file(project_id, path)
                    if not result.get("ok"):
                        raise OSError(str(result.get("error") or f"Could not index {path}"))
                    store.update_job(job["id"], completed=index)
                store.update_job(job["id"], status="completed", current="")
            except Exception as exc:
                store.update_job(job["id"], status="error", error=str(exc), current="")

        threading.Thread(target=run, daemon=True, name=f"project-files-{job['id'][:8]}").start()
        return {"ok": True, "job_id": job["id"]}

    def projects_add_folder(self, payload: Any = None, *args: Any, **kwargs: Any) -> dict[str, Any]:
        p = payload if isinstance(payload, dict) else {}
        store = self._projects_store()
        ingestor = ProjectIngestor(store)
        include = p.get("include_patterns") or []
        exclude = p.get("exclude_patterns") or []
        project_id = str(p.get("project_id") or "")
        source = str(p.get("path") or "")
        mode = str(p.get("mode") or "link")
        if not Path(source).expanduser().is_dir():
            return {"ok": False, "error": "Selected folder does not exist"}
        job = store.create_job(project_id, "folder_copy" if mode == "copy" else "folder_link")

        def report(completed: int, total: int, current: str) -> None:
            store.update_job(job["id"], status="running", completed=completed, total=total, current=current)

        def run() -> None:
            store.update_job(job["id"], status="running", current="Scanning folder")
            try:
                if mode == "copy":
                    result = ingestor.ingest_folder_copy(project_id, source, include, exclude, report)
                else:
                    preview = ingestor.preview_folder(source, include, exclude)
                    if not preview.get("ok"):
                        raise OSError(str(preview.get("error") or "Could not scan folder"))
                    store.update_job(job["id"], total=len(preview["files"]), current="Indexing files")
                    item = store.add_knowledge({
                        "project_id": project_id, "kind": "folder_link", "name": Path(source).name,
                        "source_path": source, "status": "indexing",
                        "include_patterns": include, "exclude_patterns": exclude,
                    })
                    result = ingestor.sync_linked_folder(project_id, str(item["id"]), report)
                    if not result.get("ok"):
                        store.update_knowledge(str(item["id"]), {"status": "error", "error": str(result.get("error") or "Sync failed")})
                    result["warnings"] = preview.get("warnings", [])
                if not result.get("ok"):
                    raise OSError(str(result.get("error") or "Folder ingestion failed"))
                store.update_job(job["id"], status="completed", completed=int(store.get_job(job["id"])["total"]), current="")
            except Exception as exc:
                store.update_job(job["id"], status="error", error=str(exc), current="")

        threading.Thread(target=run, daemon=True, name=f"project-folder-{job['id'][:8]}").start()
        return {"ok": True, "job_id": job["id"]}

    def projects_job(self, payload: Any = None, *args: Any, **kwargs: Any) -> dict[str, Any]:
        p = payload if isinstance(payload, dict) else {}
        job = self._projects_store().get_job(str(p.get("job_id") or ""))
        return job or {"ok": False, "error": "Ingestion job not found"}

    def projects_preview_folder(self, payload: Any = None, *args: Any, **kwargs: Any) -> dict[str, Any]:
        p = payload if isinstance(payload, dict) else {}
        return ProjectIngestor(self._projects_store()).preview_folder(
            str(p.get("path") or ""), p.get("include_patterns") or [], p.get("exclude_patterns") or []
        )

    def projects_add_snippet(self, payload: Any = None, *args: Any, **kwargs: Any) -> dict[str, Any]:
        p = payload if isinstance(payload, dict) else {}
        return ProjectIngestor(self._projects_store()).ingest_snippet(
            str(p.get("project_id") or ""), str(p.get("title") or "Snippet"), str(p.get("text") or "")
        )

    def projects_add_url(self, payload: Any = None, *args: Any, **kwargs: Any) -> dict[str, Any]:
        p = payload if isinstance(payload, dict) else {}
        return ProjectIngestor(self._projects_store()).ingest_url(
            str(p.get("project_id") or ""), str(p.get("url") or "")
        )

    def projects_remove_knowledge(self, payload: Any = None, *args: Any, **kwargs: Any) -> dict[str, Any]:
        p = payload if isinstance(payload, dict) else {}
        return {"ok": self._projects_store().remove_knowledge(str(p.get("item_id") or ""))}

    def projects_sync(self, payload: Any = None, *args: Any, **kwargs: Any) -> dict[str, Any]:
        p = payload if isinstance(payload, dict) else {}
        return ProjectIngestor(self._projects_store()).sync_linked_folder(
            str(p.get("project_id") or ""), str(p.get("item_id") or "")
        )

    def projects_search(self, payload: Any = None, *args: Any, **kwargs: Any) -> list[dict[str, Any]]:
        p = payload if isinstance(payload, dict) else {}
        return ProjectRetrieval(self._projects_store()).search(
            str(p.get("project_id") or ""), str(p.get("query") or ""), int(p.get("k") or 6)
        )

    def projects_read(self, payload: Any = None, *args: Any, **kwargs: Any) -> dict[str, Any]:
        p = payload if isinstance(payload, dict) else {}
        return ProjectRetrieval(self._projects_store()).read(
            str(p.get("project_id") or ""), str(p.get("path") or ""), p.get("line_range")
        )

    def projects_list_dir(self, payload: Any = None, *args: Any, **kwargs: Any) -> list[dict[str, Any]]:
        p = payload if isinstance(payload, dict) else {}
        return ProjectRetrieval(self._projects_store()).list(
            str(p.get("project_id") or ""), str(p.get("dir") or ".")
        )

    def projects_grep(self, payload: Any = None, *args: Any, **kwargs: Any) -> list[dict[str, Any]]:
        p = payload if isinstance(payload, dict) else {}
        return ProjectRetrieval(self._projects_store()).grep(
            str(p.get("project_id") or ""), str(p.get("regex") or "")
        )

    def projects_context(self, payload: Any = None, *args: Any, **kwargs: Any) -> dict[str, Any]:
        p = payload if isinstance(payload, dict) else {}
        return build_project_context(
            str(p.get("project_id") or ""), str(p.get("message") or ""),
            p.get("model_info") or {}, self._projects_store()
        )

    def projects_memory_get(self, payload: Any = None, *args: Any, **kwargs: Any) -> dict[str, Any]:
        p = payload if isinstance(payload, dict) else {}
        return {"text": self._projects_store().read_memory(str(p.get("project_id") or ""))}

    def projects_auto_memory_get(self, payload: Any = None, *args: Any, **kwargs: Any) -> dict[str, Any]:
        p = payload if isinstance(payload, dict) else {}
        store = self._projects_store()
        project_id = str(p.get("project_id") or "")
        return {
            "text": store.read_auto_memory(project_id),
            "recent_context": store.read_recent_context(project_id),
        }

    def projects_memory_set(self, payload: Any = None, *args: Any, **kwargs: Any) -> dict[str, Any]:
        p = payload if isinstance(payload, dict) else {}
        return self._projects_store().write_memory(str(p.get("project_id") or ""), str(p.get("text") or ""))

    def projects_thread_link(self, payload: Any = None, *args: Any, **kwargs: Any) -> dict[str, Any]:
        p = payload if isinstance(payload, dict) else {}
        store = self._projects_store()
        project_id = str(p.get("project_id") or "")
        thread_id = str(p.get("thread_id") or "")
        store.link_thread(project_id, thread_id)
        storage = getattr(self, "storage", None)
        if storage:
            updater = getattr(storage, "update_assistant_thread", None)
            if updater:
                updater(thread_id, {"project_id": project_id})
            else:
                thread = storage.get_assistant_thread(thread_id)
                if thread:
                    thread.project_id = project_id
                    storage.save_assistant_threads()
        return {"ok": True}

    def projects_thread_unlink(self, payload: Any = None, *args: Any, **kwargs: Any) -> dict[str, Any]:
        p = payload if isinstance(payload, dict) else {}
        return {"ok": self._projects_store().unlink_thread(str(p.get("project_id") or ""), str(p.get("thread_id") or ""))}

    def projects_threads(self, payload: Any = None, *args: Any, **kwargs: Any) -> list[dict[str, Any]]:
        p = payload if isinstance(payload, dict) else {}
        project_id = str(p.get("project_id") or "")
        linked_ids = set(self._projects_store().list_threads(project_id))
        storage = getattr(self, "storage", None)
        if storage is None:
            return []
        return [
            thread.to_dict()
            for thread in storage.assistant_threads
            if thread.id in linked_ids or getattr(thread, "project_id", None) == project_id
        ]

    def projects_thread_rename(self, payload: Any = None, *args: Any, **kwargs: Any) -> dict[str, Any]:
        p = payload if isinstance(payload, dict) else {}
        thread_id = str(p.get("thread_id") or "")
        title = str(p.get("title") or "").strip()
        storage = getattr(self, "storage", None)
        thread = storage.get_assistant_thread(thread_id) if storage else None
        if not thread or not title:
            return {"ok": False, "error": "Conversation or title is missing"}
        updater = getattr(storage, "update_assistant_thread", None)
        if updater:
            thread = updater(thread_id, {"title": title})
        else:
            thread.title = title
            storage.save_assistant_threads()
        return {"ok": True, "thread": thread.to_dict()}

    def projects_native_files(self, payload: Any = None, *args: Any, **kwargs: Any) -> dict[str, Any]:
        try:
            from tkinter import Tk, filedialog
            root = Tk()
            root.withdraw()
            root.attributes("-topmost", True)
            paths = filedialog.askopenfilenames(title="Add files to project")
            root.destroy()
            return {"ok": True, "paths": list(paths)}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def projects_native_folder(self, payload: Any = None, *args: Any, **kwargs: Any) -> dict[str, Any]:
        try:
            from tkinter import Tk, filedialog
            root = Tk()
            root.withdraw()
            root.attributes("-topmost", True)
            path = filedialog.askdirectory(title="Add folder to project")
            root.destroy()
            return {"ok": True, "path": path}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}
