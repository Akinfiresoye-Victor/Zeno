from __future__ import annotations

from typing import Any

from .retrieval import ProjectRetrieval
from .store import ProjectStore


def project_search(project_id: str, query: str, k: int = 6) -> list[dict[str, Any]]:
    """Search the active project's indexed knowledge with BM25."""
    return ProjectRetrieval(ProjectStore()).search(project_id, query, k)


def project_read(project_id: str, path: str, start_line: int = 1, end_line: int = 1) -> dict[str, Any]:
    """Read a project-contained file within a line range."""
    return ProjectRetrieval(ProjectStore()).read(project_id, path, (start_line, end_line))


def project_list(project_id: str, dir: str = ".") -> list[dict[str, Any]]:
    """List a directory inside the active project."""
    return ProjectRetrieval(ProjectStore()).list(project_id, dir)


def project_grep(project_id: str, regex: str) -> list[dict[str, Any]]:
    """Search project-contained files with a regular expression."""
    return ProjectRetrieval(ProjectStore()).grep(project_id, regex)
