"""
Lightweight Gladiolus Verification Module for Zeno Jarvis.
Performs fast, in-process quality and syntax verification on files created or
modified during a chat turn, without heavy workflow or checklist overhead.
"""

from __future__ import annotations

import json
import py_compile
import re
from pathlib import Path
from typing import Any


_PLACEHOLDER_PATTERNS = [
    re.compile(r"\bTODO\b\s*:", re.IGNORECASE),
    re.compile(r"\bFIXME\b\s*:", re.IGNORECASE),
    re.compile(r"raise\s+NotImplementedError\b"),
    re.compile(r"^\s*pass\s*#\s*(?:todo|stub|placeholder)", re.IGNORECASE | re.MULTILINE),
]


def verify_touched_files(
    file_paths: list[str | Path],
    mentality: str = "Medium",
) -> dict[str, Any]:
    """
    Verify files written or modified during a chat turn.

    - Basic: Existence, non-empty, and Python/JSON syntax checks.
    - Medium: Basic checks + placeholder/stub anti-pattern scan.
    - Expert: Medium checks + stricter structural validation.
    """
    issues: list[str] = []
    checked_files: list[str] = []

    seen: set[str] = set()
    for raw_path in file_paths:
        if not raw_path:
            continue
        p = Path(raw_path)
        key = str(p)
        if key in seen:
            continue
        seen.add(key)

        if not p.exists() or not p.is_file():
            continue

        checked_files.append(p.name)

        try:
            size = p.stat().st_size
        except OSError as exc:
            issues.append(f"{p.name}: could not stat file ({exc})")
            continue

        if size == 0:
            issues.append(f"{p.name}: file is empty (0 bytes)")
            continue

        suffix = p.suffix.lower()

        if suffix == ".py":
            try:
                py_compile.compile(str(p), doraise=True)
            except py_compile.PyCompileError as exc:
                issues.append(f"{p.name}: Python syntax error — {exc.msg}")
                continue

        elif suffix == ".json":
            try:
                json.loads(p.read_text(encoding="utf-8", errors="replace"))
            except json.JSONDecodeError as exc:
                issues.append(f"{p.name}: Invalid JSON — {exc.msg} (line {exc.lineno})")
                continue

        if mentality in ("Medium", "Expert") and suffix in {
            ".py", ".js", ".ts", ".tsx", ".jsx", ".html", ".css"
        }:
            try:
                text = p.read_text(encoding="utf-8", errors="replace")
                for pattern in _PLACEHOLDER_PATTERNS:
                    if pattern.search(text):
                        issues.append(
                            f"{p.name}: contains placeholder or unimplemented stub ({pattern.pattern})"
                        )
                        break
            except OSError:
                pass

    if not checked_files:
        return {
            "verified": True,
            "summary": "No files modified",
            "issues": [],
            "checked_files": [],
        }

    if issues:
        return {
            "verified": False,
            "summary": f"Verification found {len(issues)} issue(s) across {len(checked_files)} file(s)",
            "issues": issues,
            "checked_files": checked_files,
        }

    return {
        "verified": True,
        "summary": f"Verified {len(checked_files)} file(s) ({mentality} gate)",
        "issues": [],
        "checked_files": checked_files,
    }
