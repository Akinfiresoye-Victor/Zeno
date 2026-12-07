"""
Storage, Data Migration, and Run Queue Engine for Zeno Desktop AI Assistant.
Enforces Rule A:
- Two separate areas: Assistant (Chat) and Agent Workspace.
- Independent history stores: zeno/assistant_chats.json and zeno/agent_runs.json.
- Automatic zero-loss migration from existing zeno/chats.json.
- Run Queue Engine with configurable concurrency (default: 1 active run, others queued).
- Read-only Agent Run Inspector allowing Assistant to analyze agent runs without mutating them.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field, fields
from datetime import datetime
import json
import logging
from pathlib import Path
import shutil
import threading
import time
from typing import Any, Optional

from zeno.settings import BASE_DIR, CHATS_METADATA_PATH
from zeno.persistence import atomic_write_json

logger = logging.getLogger("zeno.storage")

ASSISTANT_CHATS_PATH = BASE_DIR / "assistant_chats.json"
AGENT_RUNS_PATH = BASE_DIR / "agent_runs.json"


@dataclass
class AssistantMessage:
    id: str
    role: str  # user, assistant, system
    content: str
    timestamp: str
    tokens: Optional[dict[str, int]] = None
    attachments: list[dict[str, Any]] = field(default_factory=list)


@dataclass
class AssistantThread:
    id: str
    title: str
    messages: list[dict[str, Any]] = field(default_factory=list)
    created_at: float = field(default_factory=time.time)
    last_activity: float = field(default_factory=time.time)
    model: str = "gemini-2.5-flash"
    total_tokens: dict[str, int] = field(default_factory=lambda: {"input": 0, "output": 0})
    project_id: Optional[str] = None
    source: str = "assistant"

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "AssistantThread":
        valid_keys = {f.name for f in fields(cls)}
        filtered = {k: v for k, v in data.items() if k in valid_keys}
        if "id" not in filtered:
            filtered["id"] = f"thread-{int(time.time() * 1000)}"
        if "title" not in filtered:
            filtered["title"] = "New Conversation"
        return cls(**filtered)


@dataclass
class AgentRunRecord:
    id: str
    task_prompt: str
    title: str
    project_folder: str
    workspace_name: str
    status: str = "queued"  # queued, active, paused, completed, failed, cancelled
    created_at: float = field(default_factory=time.time)
    started_at: Optional[float] = None
    finished_at: Optional[float] = None
    messages: list[dict[str, Any]] = field(default_factory=list)
    model_used: str = "gemini-2.5-flash"
    tokens: dict[str, int] = field(default_factory=lambda: {"input": 0, "output": 0})
    error_summary: Optional[str] = None
    active_step_id: Optional[str] = None
    total_steps: int = 0
    verified_steps: int = 0
    thinking_mentality: str = "Basic"  # Basic (fast/proactive), Medium (balanced), Expert (deep scrutiny)
    evidence_screenshots: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "AssistantThread":
        valid_keys = {f.name for f in fields(cls)}
        filtered = {k: v for k, v in data.items() if k in valid_keys}
        if "id" not in filtered:
            filtered["id"] = f"thread-{int(time.time() * 1000)}"
        if "title" not in filtered:
            filtered["title"] = "New Conversation"
        return cls(**filtered)


class StorageManager:
    """Manages separate Assistant threads and Agent Workspace runs with a robust queue."""

    def __init__(self):
        self._ensure_migration()
        self._assistant_threads_lock = threading.RLock()
        self.assistant_threads: list[AssistantThread] = self._load_assistant_threads()
        self.agent_runs: list[AgentRunRecord] = self._load_agent_runs()
        self.max_concurrent_runs: int = 1

    def _ensure_migration(self) -> None:
        """Migrate legacy chats.json into assistant_chats.json and agent_runs.json without data loss."""
        if not CHATS_METADATA_PATH.exists():
            return

        need_assistant = not ASSISTANT_CHATS_PATH.exists()
        need_agent = not AGENT_RUNS_PATH.exists()

        if not (need_assistant or need_agent):
            return

        try:
            with open(CHATS_METADATA_PATH, "r", encoding="utf-8") as f:
                legacy_chats = json.load(f)

            if not isinstance(legacy_chats, list):
                return

            migrated_assistant = []
            migrated_agent = []

            for chat in legacy_chats:
                cid = chat.get("id", f"sess-{int(time.time()*1000)}")
                title = chat.get("title", "Conversation")
                msgs = chat.get("messages", [])
                c_at = chat.get("created_at", time.time())
                l_at = chat.get("last_activity", c_at)
                ast = chat.get("agentState") or {}

                # Check if this chat was an agentic task
                if ast.get("hasTask") or ast.get("plan") or len(ast.get("thoughts", [])) > 0:
                    run = AgentRunRecord(
                        id=f"run-{cid}",
                        task_prompt=title,
                        title=title,
                        project_folder=ast.get("sessionWorkspace", ""),
                        workspace_name=Path(ast.get("sessionWorkspace", "workspace")).name,
                        status="completed" if ast.get("status") == "completed" else "paused",
                        created_at=c_at,
                        started_at=c_at,
                        finished_at=l_at,
                        messages=msgs + ast.get("messages", []),
                        total_steps=len(ast.get("plan", {}).get("steps", []) if isinstance(ast.get("plan"), dict) else []),
                        verified_steps=len([s for s in ast.get("plan", {}).get("steps", []) if s.get("completed")]) if isinstance(ast.get("plan"), dict) else 0,
                    )
                    migrated_agent.append(run.to_dict())
                else:
                    thread = AssistantThread(
                        id=cid,
                        title=title,
                        messages=msgs,
                        created_at=c_at,
                        last_activity=l_at,
                    )
                    migrated_assistant.append(thread.to_dict())

            if need_assistant and migrated_assistant:
                atomic_write_json(ASSISTANT_CHATS_PATH, migrated_assistant)

            if need_agent and migrated_agent:
                atomic_write_json(AGENT_RUNS_PATH, migrated_agent)

            # Preserve backup
            shutil.copyfile(CHATS_METADATA_PATH, BASE_DIR / "chats.json.bak")
            logger.info("Migrated %d assistant chats and %d agent runs.", len(migrated_assistant), len(migrated_agent))

        except Exception as exc:
            logger.error("Migration error from chats.json: %s", exc)
            raise

    def _load_assistant_threads(self) -> list[AssistantThread]:
        if ASSISTANT_CHATS_PATH.exists():
            try:
                with open(ASSISTANT_CHATS_PATH, "r", encoding="utf-8") as f:
                    data = json.load(f)
                if not isinstance(data, list):
                    raise ValueError("Stored assistant conversations must be a JSON array.")
                valid_keys = {f.name for f in fields(AssistantThread)}
                threads = []
                for item in data:
                    if not isinstance(item, dict):
                        raise ValueError("Stored assistant conversation entries must be JSON objects.")
                    filtered = {k: v for k, v in item.items() if k in valid_keys}
                    threads.append(AssistantThread(**filtered))
                return threads
            except Exception as exc:
                logger.error("Failed to load assistant_chats.json: %s", exc)
                raise
        return []

    def _load_agent_runs(self) -> list[AgentRunRecord]:
        if AGENT_RUNS_PATH.exists():
            try:
                with open(AGENT_RUNS_PATH, "r", encoding="utf-8") as f:
                    data = json.load(f)
                if not isinstance(data, list):
                    raise ValueError("Stored agent runs must be a JSON array.")
                valid_keys = {f.name for f in fields(AgentRunRecord)}
                runs = []
                for item in data:
                    if not isinstance(item, dict):
                        raise ValueError("Stored agent run entries must be JSON objects.")
                    filtered = {k: v for k, v in item.items() if k in valid_keys}
                    runs.append(AgentRunRecord(**filtered))
                return runs
            except Exception as exc:
                logger.error("Failed to load agent_runs.json: %s", exc)
                raise
        return []

    def save_assistant_threads(self) -> None:
        try:
            with self._assistant_threads_lock:
                atomic_write_json(ASSISTANT_CHATS_PATH, [t.to_dict() for t in self.assistant_threads])
        except Exception as exc:
            logger.error("Failed to save assistant_chats.json: %s", exc)
            raise

    def save_agent_runs(self) -> None:
        try:
            atomic_write_json(AGENT_RUNS_PATH, [r.to_dict() for r in self.agent_runs])
        except Exception as exc:
            logger.error("Failed to save agent_runs.json: %s", exc)
            raise

    # -------------------------------------------------------------------------
    # Assistant Thread Methods
    # -------------------------------------------------------------------------
    def get_assistant_thread(self, thread_id: str) -> Optional[AssistantThread]:
        for t in self.assistant_threads:
            if t.id == thread_id:
                return t
        return None

    def create_assistant_thread(self, title: str = "New Chat", source: str = "assistant") -> AssistantThread:
        with self._assistant_threads_lock:
            thread_id = f"thread-{int(time.time() * 1000)}"
            suffix = 1
            while any(existing.id == thread_id for existing in self.assistant_threads):
                thread_id = f"thread-{int(time.time() * 1000)}-{suffix}"
                suffix += 1
            thread = AssistantThread(id=thread_id, title=title, source=source)
            self.assistant_threads.insert(0, thread)
            self.save_assistant_threads()
            return thread

    def delete_assistant_thread(self, thread_id: str) -> bool:
        with self._assistant_threads_lock:
            initial_len = len(self.assistant_threads)
            self.assistant_threads = [t for t in self.assistant_threads if t.id != thread_id]
            if len(self.assistant_threads) != initial_len:
                self.save_assistant_threads()
                return True
            return False

    def update_assistant_thread(self, thread_id: str, patch: dict[str, Any]) -> Optional[AssistantThread]:
        allowed = {"title", "messages", "last_activity", "updated_at", "model", "total_tokens", "project_id", "source"}
        clean_patch = {key: value for key, value in patch.items() if key in allowed}
        with self._assistant_threads_lock:
            for index, current in enumerate(self.assistant_threads):
                if current.id != thread_id:
                    continue
                updated = AssistantThread.from_dict({**current.to_dict(), **clean_patch})
                self.assistant_threads[index] = updated
                self.save_assistant_threads()
                return updated
        return None

    # -------------------------------------------------------------------------
    # Agent Run Queue Methods
    # -------------------------------------------------------------------------
    def get_agent_run(self, run_id: str) -> Optional[AgentRunRecord]:
        for r in self.agent_runs:
            if r.id == run_id:
                return r
        return None

    def delete_agent_run(self, run_id: str) -> bool:
        """Delete a run record without deleting its project workspace."""
        existing_runs = self.agent_runs
        self.agent_runs = [run for run in existing_runs if run.id != run_id]
        if len(self.agent_runs) == len(existing_runs):
            return False
        try:
            self.save_agent_runs()
        except Exception:
            self.agent_runs = existing_runs
            raise
        return True

    def enqueue_agent_run(
        self,
        task_prompt: str,
        title: str,
        project_folder: str,
        thinking_mentality: str = "Basic",
    ) -> AgentRunRecord:
        """Create a new run and place it in the queue."""
        rid = f"run-{int(time.time() * 1000)}"
        run = AgentRunRecord(
            id=rid,
            task_prompt=task_prompt,
            title=title,
            project_folder=str(project_folder),
            workspace_name=Path(project_folder).name,
            status="queued",
            created_at=time.time(),
            thinking_mentality=thinking_mentality,
        )
        self.agent_runs.insert(0, run)
        self.save_agent_runs()
        return run

    def get_active_agent_runs(self) -> list[AgentRunRecord]:
        return [r for r in self.agent_runs if r.status == "active"]

    def get_queued_agent_runs(self) -> list[AgentRunRecord]:
        return [r for r in self.agent_runs if r.status == "queued"]

    def can_start_next_run(self) -> bool:
        active_count = len(self.get_active_agent_runs())
        return active_count < self.max_concurrent_runs

    def update_run_status(self, run_id: str, status: str, error_summary: Optional[str] = None) -> bool:
        run = self.get_agent_run(run_id)
        if not run:
            return False
        run.status = status
        if status == "active" and not run.started_at:
            run.started_at = time.time()
        elif status in ["completed", "failed", "cancelled"]:
            run.finished_at = time.time()
        if error_summary:
            run.error_summary = error_summary
        self.save_agent_runs()
        return True

    # -------------------------------------------------------------------------
    # Cross-Area Read-Only Agent Inspector (Rule A)
    # -------------------------------------------------------------------------
    def inspect_agent_run(self, run_id_or_title: str) -> dict[str, Any]:
        """
        Allows Assistant to read the agent run record (steps, checklist, logs, files)
        to answer user questions without mutating state.
        """
        target_run: Optional[AgentRunRecord] = None
        for r in self.agent_runs:
            if r.id == run_id_or_title or r.title.lower() == run_id_or_title.lower():
                target_run = r
                break

        if not target_run:
            # Fallback to most recent run
            if self.agent_runs:
                target_run = self.agent_runs[0]
            else:
                return {"found": False, "message": "No agent runs recorded."}

        pdir = Path(target_run.project_folder)
        checklist_data: Optional[dict[str, Any]] = None
        checklist_file = pdir / "checklist.json"
        if checklist_file.exists():
            try:
                with open(checklist_file, "r", encoding="utf-8") as f:
                    checklist_data = json.load(f)
            except Exception:
                pass

        # Scan files in project
        files_found = []
        if pdir.exists():
            for p in pdir.rglob("*"):
                if not any(x in p.parts for x in [".venv", ".git", "__pycache__"]):
                    files_found.append(str(p.relative_to(pdir)))

        return {
            "found": True,
            "run_id": target_run.id,
            "title": target_run.title,
            "status": target_run.status,
            "project_folder": target_run.project_folder,
            "created_at": target_run.created_at,
            "started_at": target_run.started_at,
            "finished_at": target_run.finished_at,
            "total_steps": target_run.total_steps,
            "verified_steps": target_run.verified_steps,
            "error_summary": target_run.error_summary,
            "files_created": files_found[:30],
            "checklist": checklist_data,
            "messages": target_run.messages[-10:],
        }
