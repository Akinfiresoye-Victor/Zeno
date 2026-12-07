from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any, Optional
import time
import uuid


def _now() -> float:
    return time.time()


@dataclass
class Project:
    id: str = field(default_factory=lambda: str(uuid.uuid4()))
    name: str = "Untitled project"
    description: str = ""
    icon: str = "folder"
    color: str = "#8b5cf6"
    instructions: str = ""
    starred: bool = False
    archived: bool = False
    created_at: float = field(default_factory=_now)
    updated_at: float = field(default_factory=_now)
    last_opened_at: float = field(default_factory=_now)
    default_model: Optional[str] = None
    workspace_mode: str = "none"
    workspace_path: str = ""
    linked_folder_edits_allowed: bool = False
    local_only: bool = False
    use_global_memory: bool = True
    enabled_tool_packs: list[str] = field(default_factory=list)
    knowledge_mode: str = "auto"
    knowledge_mode_threshold: float = 0.40
    better_search: bool = False
    learn_from_chats: bool = False
    include_patterns: list[str] = field(default_factory=list)
    exclude_patterns: list[str] = field(default_factory=lambda: [
        ".git", "node_modules", "venv", ".venv", "__pycache__", "dist", "build",
        ".next", "target", "*.pyc", "*.exe", "*.dll", "*.zip", "*.tar", "*.gz",
        ".env*", "*.pem", "*.key", "id_rsa*", "credentials*", "secrets*",
    ])

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "Project":
        allowed = cls().__dict__
        clean = {k: v for k, v in data.items() if k in allowed}
        return cls(**clean)


@dataclass
class KnowledgeItem:
    id: str = field(default_factory=lambda: str(uuid.uuid4()))
    project_id: str = ""
    kind: str = "file"
    name: str = ""
    source_path: str = ""
    url: str = ""
    stored_path: str = ""
    size: int = 0
    token_estimate: int = 0
    content_hash: str = ""
    mtime: float = 0.0
    status: str = "pending"
    error: str = ""
    last_indexed_at: float = 0.0
    include_patterns: list[str] = field(default_factory=list)
    exclude_patterns: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class Chunk:
    id: str = field(default_factory=lambda: str(uuid.uuid4()))
    item_id: str = ""
    path: str = ""
    start_line: int = 1
    end_line: int = 1
    text: str = ""
    token_estimate: int = 0

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)
