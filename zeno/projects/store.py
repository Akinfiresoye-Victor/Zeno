from __future__ import annotations

import json
import logging
import shutil
import sqlite3
import threading
import time
import uuid
from contextlib import contextmanager
from collections.abc import Iterator
from pathlib import Path
from typing import Any, Iterable, Optional
from zipfile import ZIP_DEFLATED, ZipFile

from zeno.settings import BASE_DIR, USER_DATA_DIR
from zeno.ultra.flags import enabled
from .models import KnowledgeItem, Project

logger = logging.getLogger("zeno.projects.store")


class ProjectStore:
    def __init__(self, base_dir: Optional[Path | str] = None) -> None:
        self.root = Path(base_dir or (USER_DATA_DIR / "projects")).resolve()
        self.root.mkdir(parents=True, exist_ok=True)
        self.db_path = self.root / "projects.db"
        self._lock = threading.RLock()
        if base_dir is None:
            self._migrate_legacy_data()
        self._configure_database()
        self._init_db()

    def _configure_database(self) -> None:
        conn = sqlite3.connect(str(self.db_path), timeout=30)
        try:
            conn.execute("PRAGMA busy_timeout=30000")
            conn.execute("PRAGMA journal_mode=WAL")
        finally:
            conn.close()

    def _migrate_legacy_data(self) -> None:
        legacy_root = (BASE_DIR / "projects").resolve()
        legacy_db = legacy_root / "projects.db"
        if self.db_path.exists() or not legacy_db.is_file() or legacy_root == self.root:
            return

        conn = sqlite3.connect(str(legacy_db))
        try:
            project_ids = [
                str(row[0])
                for row in conn.execute("SELECT id FROM projects").fetchall()
            ]
        finally:
            conn.close()

        for project_id in project_ids:
            source = legacy_root / project_id
            destination = self.root / project_id
            if source.is_dir() and not destination.exists():
                shutil.copytree(source, destination)

        temporary_db = self.db_path.with_suffix(".db.migrating")
        shutil.copy2(legacy_db, temporary_db)
        temporary_db.replace(self.db_path)

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(str(self.db_path), timeout=30)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA busy_timeout=30000")
        conn.execute("PRAGMA foreign_keys=ON")
        if enabled("project_wal"):
            try:
                conn.execute("PRAGMA cache_size=-64000")
                conn.execute("PRAGMA mmap_size=268435456")
            except sqlite3.Error:
                logger.exception("Could not enable Ultra project database tuning; using default SQLite settings.")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def _init_db(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS projects (
                    id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT, icon TEXT,
                    color TEXT, instructions TEXT, starred INTEGER, archived INTEGER,
                    created_at REAL, updated_at REAL, last_opened_at REAL,
                    default_model TEXT, workspace_mode TEXT, workspace_path TEXT,
                    linked_folder_edits_allowed INTEGER, local_only INTEGER,
                    use_global_memory INTEGER, enabled_tool_packs TEXT,
                    knowledge_mode TEXT, knowledge_mode_threshold REAL,
                    better_search INTEGER, learn_from_chats INTEGER,
                    include_patterns TEXT, exclude_patterns TEXT
                );
                CREATE TABLE IF NOT EXISTS knowledge_items (
                    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, kind TEXT, name TEXT,
                    source_path TEXT, url TEXT, stored_path TEXT, size INTEGER,
                    token_estimate INTEGER, content_hash TEXT, mtime REAL,
                    status TEXT, error TEXT, last_indexed_at REAL,
                    include_patterns TEXT, exclude_patterns TEXT,
                    FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
                );
                CREATE TABLE IF NOT EXISTS chunks (
                    id TEXT PRIMARY KEY, item_id TEXT NOT NULL, path TEXT,
                    start_line INTEGER, end_line INTEGER, text TEXT, token_estimate INTEGER,
                    FOREIGN KEY(item_id) REFERENCES knowledge_items(id) ON DELETE CASCADE
                );
                CREATE TABLE IF NOT EXISTS embeddings (
                    chunk_id TEXT PRIMARY KEY, vector BLOB, model TEXT,
                    FOREIGN KEY(chunk_id) REFERENCES chunks(id) ON DELETE CASCADE
                );
                CREATE TABLE IF NOT EXISTS project_threads (
                    project_id TEXT NOT NULL, thread_id TEXT NOT NULL,
                    created_at REAL,
                    PRIMARY KEY(project_id, thread_id),
                    FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
                );
                CREATE TABLE IF NOT EXISTS project_jobs (
                    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, kind TEXT NOT NULL,
                    status TEXT NOT NULL, total INTEGER NOT NULL DEFAULT 0,
                    completed INTEGER NOT NULL DEFAULT 0, current TEXT NOT NULL DEFAULT '',
                    error TEXT NOT NULL DEFAULT '', created_at REAL NOT NULL, updated_at REAL NOT NULL,
                    FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
                );
                CREATE TABLE IF NOT EXISTS project_auto_memory (
                    project_id TEXT PRIMARY KEY, memory TEXT NOT NULL DEFAULT '',
                    updated_at REAL NOT NULL,
                    FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
                );
                CREATE TABLE IF NOT EXISTS project_recent_context (
                    project_id TEXT PRIMARY KEY, context TEXT NOT NULL DEFAULT '',
                    updated_at REAL NOT NULL,
                    FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
                );
                CREATE INDEX IF NOT EXISTS idx_chunks_item ON chunks(item_id);
                """
            )
            try:
                conn.execute(
                    "CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5("
                    "chunk_id UNINDEXED, path UNINDEXED, start_line UNINDEXED, "
                    "end_line UNINDEXED, text)"
                )
            except sqlite3.Error:
                pass

    def project_dir(self, project_id: str) -> Path:
        result = (self.root / project_id).resolve()
        result.mkdir(parents=True, exist_ok=True)
        return result

    def create_project(self, data: dict[str, Any] | None = None) -> dict[str, Any]:
        project = Project.from_dict(data or {})
        now = time.time()
        project.created_at = now
        project.updated_at = now
        project.last_opened_at = now
        d = project.to_dict()
        with self._lock, self._connect() as conn:
            conn.execute(
                """INSERT INTO projects (
                id,name,description,icon,color,instructions,starred,archived,created_at,updated_at,last_opened_at,
                default_model,workspace_mode,workspace_path,linked_folder_edits_allowed,local_only,use_global_memory,
                enabled_tool_packs,knowledge_mode,knowledge_mode_threshold,better_search,learn_from_chats,
                include_patterns,exclude_patterns) VALUES (
                :id,:name,:description,:icon,:color,:instructions,:starred,:archived,:created_at,:updated_at,:last_opened_at,
                :default_model,:workspace_mode,:workspace_path,:linked_folder_edits_allowed,:local_only,:use_global_memory,
                :enabled_tool_packs,:knowledge_mode,:knowledge_mode_threshold,:better_search,:learn_from_chats,
                :include_patterns,:exclude_patterns)""",
                self._project_params(d),
            )
        self.project_dir(project.id)
        return project.to_dict()

    @staticmethod
    def _project_params(d: dict[str, Any]) -> dict[str, Any]:
        out = dict(d)
        for key in ("starred", "archived", "linked_folder_edits_allowed", "local_only", "use_global_memory", "better_search", "learn_from_chats"):
            out[key] = 1 if out.get(key) else 0
        for key in ("enabled_tool_packs", "include_patterns", "exclude_patterns"):
            out[key] = json.dumps(out.get(key) or [])
        return out

    def get_project(self, project_id: str) -> Optional[dict[str, Any]]:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM projects WHERE id=?", (project_id,)).fetchone()
            return self._project_row(row) if row else None

    def _project_row(self, row: sqlite3.Row) -> dict[str, Any]:
        d = dict(row)
        for key in ("starred", "archived", "linked_folder_edits_allowed", "local_only", "use_global_memory", "better_search", "learn_from_chats"):
            d[key] = bool(d.get(key))
        for key in ("enabled_tool_packs", "include_patterns", "exclude_patterns"):
            d[key] = json.loads(d[key] or "[]")
        d["knowledge_count"] = self.count_knowledge(d["id"])
        d["chat_count"] = self.count_threads(d["id"])
        d["memory"] = self.read_memory(d["id"])
        return d

    def list_projects(self, *, starred: Optional[bool] = None, archived: Optional[bool] = None,
                      search: str = "", sort: str = "recent") -> list[dict[str, Any]]:
        clauses: list[str] = []
        params: list[Any] = []
        if starred is not None:
            clauses.append("starred=?")
            params.append(1 if starred else 0)
        if archived is not None:
            clauses.append("archived=?")
            params.append(1 if archived else 0)
        if search:
            clauses.append("(name LIKE ? OR description LIKE ?)")
            params.extend([f"%{search}%"] * 2)
        order = "last_opened_at DESC" if sort == "recent" else "name COLLATE NOCASE ASC" if sort == "name" else "created_at DESC"
        sql = "SELECT * FROM projects"
        if clauses:
            sql += " WHERE " + " AND ".join(clauses)
        sql += " ORDER BY " + order
        with self._connect() as conn:
            return [self._project_row(row) for row in conn.execute(sql, params).fetchall()]

    def update_project(self, project_id: str, patch: dict[str, Any]) -> Optional[dict[str, Any]]:
        current = self.get_project(project_id)
        if not current:
            return None
        allowed = set(Project.__dataclass_fields__) - {"id"}
        clean_patch = {key: value for key, value in patch.items() if key in allowed}
        current.update(clean_patch)
        current["updated_at"] = time.time()
        d = self._project_params(current)
        columns = [k for k in d if k not in ("knowledge_count", "chat_count", "memory")]
        columns = [k for k in columns if k != "id"]
        set_sql = ", ".join(f"{k}=:{k}" for k in columns)
        d["project_id"] = project_id
        with self._lock, self._connect() as conn:
            conn.execute(f"UPDATE projects SET {set_sql} WHERE id=:project_id", d)
        return self.get_project(project_id)

    def delete_project(self, project_id: str) -> bool:
        if not project_id or Path(project_id).name != project_id:
            raise ValueError("Invalid project ID.")
        folder = (self.root / project_id).resolve()
        if folder.parent != self.root:
            raise ValueError("Refusing to delete a project folder outside the project directory.")
        with self._lock, self._connect() as conn:
            active_job = conn.execute(
                "SELECT 1 FROM project_jobs WHERE project_id=? AND status IN ('queued','running') LIMIT 1",
                (project_id,),
            ).fetchone()
            if active_job:
                raise ValueError("Wait for this project's file indexing to finish before deleting it.")
            deleted = conn.execute("DELETE FROM projects WHERE id=?", (project_id,))
            if deleted.rowcount == 0:
                return False
        if folder.exists():
            shutil.rmtree(folder)
        return True

    def duplicate_project(self, project_id: str) -> Optional[dict[str, Any]]:
        source = self.get_project(project_id)
        if not source:
            return None
        source["id"] = str(uuid.uuid4())
        source["name"] = f"{source['name']} Copy"
        source["starred"] = False
        result = self.create_project(source)
        src_dir = self.root / project_id
        dst_dir = self.project_dir(result["id"])
        if src_dir.exists():
            for child in src_dir.iterdir():
                if child.is_dir():
                    shutil.copytree(child, dst_dir / child.name, dirs_exist_ok=True)
                elif child.name != "memory.md":
                    shutil.copy2(child, dst_dir / child.name)
                else:
                    shutil.copy2(child, dst_dir / child.name)
        return result

    def count_knowledge(self, project_id: str) -> int:
        with self._connect() as conn:
            return int(conn.execute("SELECT COUNT(*) FROM knowledge_items WHERE project_id=?", (project_id,)).fetchone()[0])

    def count_threads(self, project_id: str) -> int:
        with self._connect() as conn:
            return int(conn.execute("SELECT COUNT(*) FROM project_threads WHERE project_id=?", (project_id,)).fetchone()[0])

    def create_job(self, project_id: str, kind: str, total: int = 0) -> dict[str, Any]:
        job = {
            "id": str(uuid.uuid4()), "project_id": project_id, "kind": kind,
            "status": "queued", "total": total, "completed": 0, "current": "",
            "error": "", "created_at": time.time(), "updated_at": time.time(),
        }
        with self._lock, self._connect() as conn:
            conn.execute(
                """INSERT INTO project_jobs
                (id,project_id,kind,status,total,completed,current,error,created_at,updated_at)
                VALUES (:id,:project_id,:kind,:status,:total,:completed,:current,:error,:created_at,:updated_at)""",
                job,
            )
        return job

    def update_job(self, job_id: str, **patch: Any) -> Optional[dict[str, Any]]:
        allowed = {"status", "total", "completed", "current", "error"}
        clean = {key: value for key, value in patch.items() if key in allowed}
        if not clean:
            return self.get_job(job_id)
        clean["updated_at"] = time.time()
        clean["id"] = job_id
        assignments = ", ".join(f"{key}=:{key}" for key in clean if key != "id")
        with self._lock, self._connect() as conn:
            conn.execute(f"UPDATE project_jobs SET {assignments} WHERE id=:id", clean)
        return self.get_job(job_id)

    def get_job(self, job_id: str) -> Optional[dict[str, Any]]:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM project_jobs WHERE id=?", (job_id,)).fetchone()
            return dict(row) if row else None

    def memory_path(self, project_id: str) -> Path:
        return self.project_dir(project_id) / "memory.md"

    def read_memory(self, project_id: str) -> str:
        path = self.memory_path(project_id)
        return path.read_text(encoding="utf-8", errors="replace") if path.exists() else ""

    def write_memory(self, project_id: str, text: str) -> dict[str, Any]:
        path = self.memory_path(project_id)
        path.write_text(text or "", encoding="utf-8")
        self.update_project(project_id, {"updated_at": time.time()})
        return {"ok": True, "text": text}

    def read_auto_memory(self, project_id: str) -> str:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT memory FROM project_auto_memory WHERE project_id=?", (project_id,)
            ).fetchone()
            return str(row["memory"]) if row else ""

    def append_auto_memory(self, project_id: str, facts: list[str], max_chars: int = 8000) -> str:
        clean_facts = []
        for fact in facts:
            text = " ".join(str(fact).split()).strip(" -*")
            if text and len(text) <= 500:
                clean_facts.append(text)
        if not clean_facts:
            return self.read_auto_memory(project_id)

        with self._connect() as conn:
            row = conn.execute(
                "SELECT memory FROM project_auto_memory WHERE project_id=?", (project_id,)
            ).fetchone()
            existing = str(row["memory"]) if row else ""
            lines = [line.strip() for line in existing.splitlines() if line.strip()]
            known = {line.lstrip("- ").casefold() for line in lines}
            for fact in clean_facts:
                if fact.casefold() not in known:
                    lines.append(f"- {fact}")
                    known.add(fact.casefold())
            memory = "\n".join(lines)
            while len(memory) > max_chars and lines:
                lines.pop(0)
                memory = "\n".join(lines)
            conn.execute(
                """INSERT INTO project_auto_memory(project_id,memory,updated_at)
                VALUES(?,?,?) ON CONFLICT(project_id) DO UPDATE SET
                memory=excluded.memory, updated_at=excluded.updated_at""",
                (project_id, memory, time.time()),
            )
        self.update_project(project_id, {"updated_at": time.time()})
        return memory

    def read_recent_context(self, project_id: str) -> str:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT context FROM project_recent_context WHERE project_id=?", (project_id,)
            ).fetchone()
            return str(row["context"]) if row else ""

    def record_recent_exchange(self, project_id: str, user_message: str, assistant_reply: str) -> str:
        from zeno.safety.database import redact_secrets

        user_text = redact_secrets(" ".join(user_message.split()))[:600]
        reply_text = redact_secrets(" ".join(assistant_reply.split()))[:900]
        context = f"User: {user_text}\nAssistant: {reply_text}"
        with self._lock, self._connect() as conn:
            conn.execute(
                """INSERT INTO project_recent_context(project_id,context,updated_at)
                VALUES(?,?,?) ON CONFLICT(project_id) DO UPDATE SET
                context=excluded.context, updated_at=excluded.updated_at""",
                (project_id, context, time.time()),
            )
        return context

    def list_knowledge(self, project_id: str) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute("SELECT * FROM knowledge_items WHERE project_id=? ORDER BY name COLLATE NOCASE", (project_id,)).fetchall()
            return [self._knowledge_row(row) for row in rows]

    @staticmethod
    def _knowledge_row(row: sqlite3.Row) -> dict[str, Any]:
        d = dict(row)
        d["include_patterns"] = json.loads(d["include_patterns"] or "[]")
        d["exclude_patterns"] = json.loads(d["exclude_patterns"] or "[]")
        return d

    def add_knowledge(self, item: dict[str, Any]) -> dict[str, Any]:
        item = dict(item)
        item.setdefault("id", str(uuid.uuid4()))
        item.setdefault("status", "pending")
        item.setdefault("size", 0)
        item.setdefault("token_estimate", 0)
        item.setdefault("content_hash", "")
        item.setdefault("mtime", 0.0)
        item.setdefault("error", "")
        item.setdefault("last_indexed_at", 0.0)
        item.setdefault("source_path", "")
        item.setdefault("url", "")
        item.setdefault("stored_path", "")
        item.setdefault("include_patterns", [])
        item.setdefault("exclude_patterns", [])
        with self._lock, self._connect() as conn:
            conn.execute(
                """INSERT INTO knowledge_items (
                id,project_id,kind,name,source_path,url,stored_path,size,token_estimate,
                content_hash,mtime,status,error,last_indexed_at,include_patterns,exclude_patterns)
                VALUES (:id,:project_id,:kind,:name,:source_path,:url,:stored_path,:size,:token_estimate,
                :content_hash,:mtime,:status,:error,:last_indexed_at,:include_patterns,:exclude_patterns)""",
                {**item, "include_patterns": json.dumps(item["include_patterns"]), "exclude_patterns": json.dumps(item["exclude_patterns"])},
            )
        return item

    def update_knowledge(self, item_id: str, patch: dict[str, Any]) -> Optional[dict[str, Any]]:
        allowed = {"kind", "name", "source_path", "url", "stored_path", "size", "token_estimate",
                   "content_hash", "mtime", "status", "error", "last_indexed_at", "include_patterns", "exclude_patterns"}
        clean = {k: v for k, v in patch.items() if k in allowed}
        for key in ("include_patterns", "exclude_patterns"):
            if key in clean:
                clean[key] = json.dumps(clean[key])
        if not clean:
            return self.get_knowledge(item_id)
        set_sql = ", ".join(f"{k}=:{k}" for k in clean)
        clean["id"] = item_id
        with self._lock, self._connect() as conn:
            conn.execute(f"UPDATE knowledge_items SET {set_sql} WHERE id=:id", clean)
        return self.get_knowledge(item_id)

    def get_knowledge(self, item_id: str) -> Optional[dict[str, Any]]:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM knowledge_items WHERE id=?", (item_id,)).fetchone()
            return self._knowledge_row(row) if row else None

    def remove_knowledge(self, item_id: str) -> bool:
        with self._lock, self._connect() as conn:
            conn.execute("DELETE FROM knowledge_items WHERE id=?", (item_id,))
            conn.execute("DELETE FROM chunks WHERE item_id=?", (item_id,))
        return True

    def link_thread(self, project_id: str, thread_id: str) -> None:
        with self._lock, self._connect() as conn:
            conn.execute(
                "INSERT OR IGNORE INTO project_threads(project_id,thread_id,created_at) VALUES(?,?,?)",
                (project_id, thread_id, time.time()),
            )

    def list_threads(self, project_id: str) -> list[str]:
        with self._connect() as conn:
            rows = conn.execute("SELECT thread_id FROM project_threads WHERE project_id=? ORDER BY created_at DESC", (project_id,)).fetchall()
            return [str(row[0]) for row in rows]

    def unlink_thread(self, project_id: str, thread_id: str) -> bool:
        with self._lock, self._connect() as conn:
            conn.execute("DELETE FROM project_threads WHERE project_id=? AND thread_id=?", (project_id, thread_id))
        return True

    def export_project(self, project_id: str, destination: str) -> str:
        project = self.get_project(project_id)
        if not project:
            raise KeyError("Project not found")
        dest = Path(destination).resolve()
        dest.parent.mkdir(parents=True, exist_ok=True)
        manifest = {
            "project": project,
            "knowledge": self.list_knowledge(project_id),
            "memory": self.read_memory(project_id),
            "auto_memory": self.read_auto_memory(project_id),
            "threads": self.list_threads(project_id),
        }
        src_dir = self.project_dir(project_id)
        with ZipFile(dest, "w", ZIP_DEFLATED) as z:
            z.writestr("project.json", json.dumps(manifest, ensure_ascii=False, indent=2))
            z.writestr("instructions.md", project.get("instructions") or "")
            z.writestr("memory.md", manifest["memory"])
            z.writestr("auto_memory.md", manifest["auto_memory"])
            z.writestr("knowledge_manifest.json", json.dumps(manifest["knowledge"], ensure_ascii=False, indent=2))
            for child in src_dir.rglob("*"):
                if child.is_file() and child.name not in ("memory.md", "auto_memory.md"):
                    z.write(child, child.relative_to(src_dir).as_posix())
        return str(dest)

    def import_project(self, zip_path: str) -> dict[str, Any]:
        with ZipFile(zip_path, "r") as z:
            manifest = json.loads(z.read("project.json").decode("utf-8"))
        data = dict(manifest.get("project") or {})
        data["id"] = str(uuid.uuid4())
        data["name"] = f"{data.get('name') or 'Imported project'}"
        project = self.create_project(data)
        dst = self.project_dir(project["id"])
        with ZipFile(zip_path, "r") as z:
            z.extract("instructions.md", dst)
            z.extract("memory.md", dst)
            z.extract("knowledge_manifest.json", dst)
            if "auto_memory.md" in z.namelist():
                z.extract("auto_memory.md", dst)
                self.append_auto_memory(
                    project["id"],
                    Path(dst / "auto_memory.md").read_text(encoding="utf-8", errors="replace").splitlines(),
                )
            for member in z.namelist():
                if member not in (
                    "project.json", "instructions.md", "memory.md", "auto_memory.md",
                    "knowledge_manifest.json",
                ):
                    z.extract(member, dst)
        for item in manifest.get("knowledge") or []:
            item["id"] = str(uuid.uuid4())
            item["project_id"] = project["id"]
            self.add_knowledge(item)
        return project
