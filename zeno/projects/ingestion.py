from __future__ import annotations

import ast
import fnmatch
import hashlib
import os
import shutil
import threading
import time
from pathlib import Path
from typing import Callable, Iterable, Optional

from zeno.tools.file_viewer import read_file_rich
from zeno.tools.web_tools import fetch_webpage_content
from .store import ProjectStore

TEXT_LIMIT = 25 * 1024 * 1024
CHUNK_MAX_CHARS = 3200
CHUNK_OVERLAP_CHARS = 400
MAX_PROJECT_FILES = 5000
MAX_PROJECT_BYTES = 500 * 1024 * 1024
DEFAULT_EXCLUDES = [
    ".git", "node_modules", "venv", ".venv", "__pycache__", "dist", "build",
    ".next", "target", "*.pyc", "*.exe", "*.dll", "*.zip", "*.tar", "*.gz",
]
SENSITIVE_PATTERNS = [".env*", "*.pem", "*.key", "id_rsa*", "credentials*", "secrets*"]
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg", ".ico"}


def estimate_tokens(text: str) -> int:
    try:
        import tiktoken
        enc = tiktoken.get_encoding("cl100k_base")
        return len(enc.encode(text))
    except Exception:
        return max(1, (len(text) + 3) // 4)


def is_sensitive(path: Path) -> bool:
    name = path.name.lower()
    return any(fnmatch.fnmatch(name, pat.lower()) for pat in SENSITIVE_PATTERNS)


def should_exclude(path: Path, extra_patterns: Iterable[str] = ()) -> bool:
    name = path.name
    patterns = list(DEFAULT_EXCLUDES) + list(extra_patterns)
    return any(fnmatch.fnmatch(name, pat) or fnmatch.fnmatch(str(path), pat) for pat in patterns)


def extract_text(path: Path) -> str:
    if path.suffix.lower() in IMAGE_EXTS:
        return ""
    try:
        result = read_file_rich(str(path))
        if isinstance(result, dict):
            if result.get("text") is not None:
                return str(result.get("text") or "")
            if result.get("content") is not None:
                return str(result.get("content") or "")
    except Exception:
        pass
    try:
        return path.read_text(encoding="utf-8", errors="replace")
    except Exception:
        return ""


def python_chunks(text: str, path: str) -> list[dict[str, object]]:
    chunks: list[dict[str, object]] = []
    try:
        tree = ast.parse(text)
    except SyntaxError:
        return text_chunks(text, path)
    lines = text.splitlines()
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            end = getattr(node, "end_lineno", node.lineno)
            start = node.lineno
            symbol = "\n".join(lines[start - 1:end])
            symbol_chunks = text_chunks(symbol, path, max_chars=CHUNK_MAX_CHARS - 40)
            for index, chunk in enumerate(symbol_chunks):
                chunk["start_line"] = int(chunk["start_line"]) + start - 1
                chunk["end_line"] = int(chunk["end_line"]) + start - 1
                if index:
                    chunk["text"] = f"[Continued {node.name}]\n{chunk['text']}"
                    chunk["token_estimate"] = estimate_tokens(str(chunk["text"]))
                chunks.append(chunk)
    if not chunks:
        return text_chunks(text, path)
    return chunks


def text_chunks(
    text: str,
    path: str,
    max_chars: int = CHUNK_MAX_CHARS,
    overlap: int = CHUNK_OVERLAP_CHARS,
) -> list[dict[str, object]]:
    if not text:
        return []
    chunks: list[dict[str, object]] = []
    max_chars = max(256, max_chars)
    overlap = max(0, min(overlap, max_chars // 2))
    start = 0
    start_line = 1
    while start < len(text):
        hard_end = min(start + max_chars, len(text))
        newline = text.rfind("\n", start + max_chars // 2, hard_end)
        end = newline + 1 if newline >= 0 else hard_end
        chunk_text = text[start:end]
        newline_count = chunk_text.count("\n")
        end_line = start_line + newline_count - (1 if chunk_text.endswith("\n") else 0)
        chunks.append({
            "path": path,
            "start_line": start_line,
            "end_line": max(start_line, end_line),
            "text": chunk_text,
            "token_estimate": estimate_tokens(chunk_text),
        })
        if end >= len(text):
            break
        next_start = max(start + 1, end - overlap)
        overlap_newline = text.find("\n", next_start, end)
        if overlap_newline >= 0 and overlap_newline + 1 < end:
            next_start = overlap_newline + 1
        start_line += text.count("\n", start, next_start)
        start = next_start
    return chunks


def chunk_text(text: str, path: str) -> list[dict[str, object]]:
    suffix = Path(path).suffix.lower()
    if suffix == ".py":
        return python_chunks(text, path)
    if suffix in {".md", ".mdx", ".markdown"}:
        lines = text.splitlines()
        chunks: list[dict[str, object]] = []
        start = 0
        for i, line in enumerate(lines[1:], start=1):
            if line.startswith("#"):
                block = "\n".join(lines[start:i])
                if block.strip():
                    for index, chunk in enumerate(
                        text_chunks(block, path, max_chars=CHUNK_MAX_CHARS - 40)
                    ):
                        chunk["start_line"] = int(chunk["start_line"]) + start
                        chunk["end_line"] = int(chunk["end_line"]) + start
                        if index:
                            chunk["text"] = f"[Continued section: {lines[start]}]\n{chunk['text']}"
                            chunk["token_estimate"] = estimate_tokens(str(chunk["text"]))
                        chunks.append(chunk)
                start = i
        block = "\n".join(lines[start:])
        if block.strip():
            for index, chunk in enumerate(
                text_chunks(block, path, max_chars=CHUNK_MAX_CHARS - 40)
            ):
                chunk["start_line"] = int(chunk["start_line"]) + start
                chunk["end_line"] = int(chunk["end_line"]) + start
                if index:
                    chunk["text"] = f"[Continued section: {lines[start]}]\n{chunk['text']}"
                    chunk["token_estimate"] = estimate_tokens(str(chunk["text"]))
                chunks.append(chunk)
        return chunks or text_chunks(text, path)
    return text_chunks(text, path)


class ProjectIngestor:
    def __init__(self, store: ProjectStore) -> None:
        self.store = store

    def preview_folder(self, folder: str, include: Iterable[str] = (), exclude: Iterable[str] = ()) -> dict[str, object]:
        root = Path(folder).expanduser().resolve()
        files: list[dict[str, object]] = []
        warnings: list[str] = []
        total_bytes = 0
        if not root.exists():
            return {"ok": False, "error": "Folder does not exist", "files": [], "warnings": []}
        gitignore: set[str] = set()
        gi = root / ".gitignore"
        if gi.exists():
            try:
                gitignore = {line.strip() for line in gi.read_text(encoding="utf-8", errors="replace").splitlines()
                             if line.strip() and not line.startswith("#")}
            except Exception:
                pass
        for dirpath, dirnames, filenames in os.walk(root, topdown=True, followlinks=False):
            parent = Path(dirpath)
            rel_parent = parent.relative_to(root)
            dirnames[:] = [
                dirname for dirname in dirnames
                if not should_exclude(rel_parent / dirname, exclude)
                and not any(fnmatch.fnmatch((rel_parent / dirname).as_posix(), pattern.lstrip("/"))
                            or fnmatch.fnmatch(dirname, pattern.lstrip("/")) for pattern in gitignore)
            ]
            for filename in filenames:
                path = parent / filename
                rel = path.relative_to(root)
                rel_text = rel.as_posix()
                if should_exclude(rel, exclude) or any(
                    fnmatch.fnmatch(rel_text, pattern.lstrip("/"))
                    or fnmatch.fnmatch(filename, pattern.lstrip("/"))
                    for pattern in gitignore
                ):
                    continue
                if include and not any(
                    fnmatch.fnmatch(rel_text, pattern) or fnmatch.fnmatch(filename, pattern)
                    for pattern in include
                ):
                    continue
                if is_sensitive(path):
                    warnings.append(str(rel))
                    continue
                try:
                    size = path.stat().st_size
                except OSError as exc:
                    warnings.append(f"{rel} (unavailable: {exc})")
                    continue
                if size > TEXT_LIMIT and path.suffix.lower() not in IMAGE_EXTS:
                    warnings.append(f"{rel} (over 25 MB)")
                    continue
                total_bytes += size
                if len(files) >= MAX_PROJECT_FILES:
                    return {"ok": False, "error": "Folder exceeds the 5000-file project limit",
                            "files": files, "warnings": warnings}
                if total_bytes > MAX_PROJECT_BYTES:
                    return {"ok": False, "error": "Folder exceeds the 500 MB project limit",
                            "files": files, "warnings": warnings}
                files.append({"path": str(path), "relative": str(rel), "size": size,
                              "indexed": path.suffix.lower() not in IMAGE_EXTS})
        return {"ok": True, "files": files, "warnings": warnings,
                "estimated_tokens": sum(int(f["size"]) // 4 for f in files)}

    def ingest_file(self, project_id: str, source: str, name: str | None = None) -> dict[str, object]:
        path = Path(source).expanduser().resolve()
        if not path.exists():
            return {"ok": False, "error": "File not found"}
        if is_sensitive(path):
            return {"ok": False, "error": f"Sensitive file blocked: {path.name}"}
        size = path.stat().st_size
        if size > TEXT_LIMIT and path.suffix.lower() not in IMAGE_EXTS:
            return {"ok": False, "error": "Text files over 25 MB are not supported"}
        digest_builder = hashlib.sha256()
        with path.open("rb") as source_file:
            for block in iter(lambda: source_file.read(1024 * 1024), b""):
                digest_builder.update(block)
        digest = digest_builder.hexdigest()
        existing = next((x for x in self.store.list_knowledge(project_id) if x.get("source_path") == str(path)), None)
        if existing and existing.get("content_hash") == digest:
            return {"ok": True, "item": existing, "unchanged": True}
        values = {
            "kind": "file", "name": name or path.name,
            "source_path": str(path), "stored_path": str(path), "size": size,
            "mtime": path.stat().st_mtime, "content_hash": digest, "status": "indexing", "error": "",
        }
        if existing:
            item = self.store.update_knowledge(str(existing["id"]), values) or existing
        else:
            item = self.store.add_knowledge({"project_id": project_id, **values})
        text = extract_text(path)
        chunks = chunk_text(text, str(path))
        self._replace_chunks(str(item["id"]), chunks)
        tokens = sum(int(c["token_estimate"]) for c in chunks)
        result = self.store.update_knowledge(str(item["id"]), {
            "size": size, "token_estimate": tokens,
            "content_hash": digest, "mtime": path.stat().st_mtime,
            "status": "ready", "last_indexed_at": time.time(), "error": "",
        })
        return {"ok": True, "item": result, "unchanged": False}

    def ingest_folder_copy(
        self, project_id: str, folder: str, include: Iterable[str] = (), exclude: Iterable[str] = (),
        progress: Optional[Callable[[int, int, str], None]] = None,
    ) -> dict[str, object]:
        preview = self.preview_folder(folder, include, exclude)
        if not preview.get("ok"):
            return preview
        dst_root = self.store.project_dir(project_id) / "knowledge"
        dst_root.mkdir(parents=True, exist_ok=True)
        results: list[dict[str, object]] = []
        files = preview["files"]
        total = len(files)  # type: ignore[arg-type]
        if progress:
            progress(0, total, "Preparing folder snapshot")
        folder_item = self.store.add_knowledge({
            "project_id": project_id, "kind": "folder_copy", "name": Path(folder).name,
            "source_path": str(folder), "stored_path": str(dst_root), "status": "indexing",
        })
        for index, file in enumerate(files, start=1):  # type: ignore[arg-type]
            source = Path(str(file["path"]))
            rel = Path(str(file["relative"]))
            dst = dst_root / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, dst)
            result = self.ingest_file(project_id, str(dst), str(rel))
            results.append(result)
            if progress:
                progress(index, total, str(rel))
        self.store.update_knowledge(str(folder_item["id"]), {
            "status": "ready", "last_indexed_at": time.time(),
            "error": "",
        })
        return {"ok": True, "items": results, "folder_item": folder_item, "warnings": preview["warnings"]}

    def ingest_snippet(self, project_id: str, title: str, text: str) -> dict[str, object]:
        dst = self.store.project_dir(project_id) / "snippets"
        dst.mkdir(parents=True, exist_ok=True)
        path = dst / f"{title or 'snippet'}.txt"
        path.write_text(text, encoding="utf-8")
        return self.ingest_file(project_id, str(path), title or path.name)

    def ingest_url(self, project_id: str, url: str) -> dict[str, object]:
        fetched = fetch_webpage_content(url, max_chars=100000)
        if not fetched.get("ok"):
            return {"ok": False, "error": str(fetched.get("error") or "Could not fetch page")}
        text = f"# {fetched.get('title') or url}\n\nSource: {url}\n\n{fetched.get('text') or fetched.get('content') or ''}"
        dst = self.store.project_dir(project_id) / "web"
        dst.mkdir(parents=True, exist_ok=True)
        name = (fetched.get("title") or url).strip().replace("/", "-")[:80] + ".md"
        path = dst / name
        path.write_text(text, encoding="utf-8")
        item = self.ingest_file(project_id, str(path), name)
        if item.get("ok"):
            item_id = str(item["item"]["id"])
            self.store.update_knowledge(item_id, {"kind": "url", "url": url, "source_path": url})
        return item

    def sync_linked_folder(
        self, project_id: str, item_id: str,
        progress: Optional[Callable[[int, int, str], None]] = None,
    ) -> dict[str, object]:
        item = self.store.get_knowledge(item_id)
        if not item:
            return {"ok": False, "error": "Knowledge item not found"}
        source = item.get("source_path") or ""
        preview = self.preview_folder(source, item.get("include_patterns") or [], item.get("exclude_patterns") or [])
        if not preview.get("ok"):
            return preview
        count = 0
        files = preview["files"]
        total = len(files)  # type: ignore[arg-type]
        for index, file in enumerate(files, start=1):  # type: ignore[arg-type]
            result = self.ingest_file(project_id, str(file["path"]), str(file["relative"]))
            if result.get("ok") and not result.get("unchanged"):
                count += 1
            if progress:
                progress(index, total, str(file["relative"]))
        self.store.update_knowledge(item_id, {"status": "ready", "last_indexed_at": time.time(), "error": ""})
        return {"ok": True, "files_changed": count, "warnings": preview["warnings"]}

    def _replace_chunks(self, item_id: str, chunks: list[dict[str, object]]) -> None:
        import sqlite3
        import uuid
        with self.store._connect() as conn:
            old_ids = [str(row[0]) for row in conn.execute("SELECT id FROM chunks WHERE item_id=?", (item_id,)).fetchall()]
            conn.execute("DELETE FROM chunks WHERE item_id=?", (item_id,))
            try:
                for old_id in old_ids:
                    conn.execute("DELETE FROM chunks_fts WHERE chunk_id=?", (old_id,))
            except sqlite3.Error:
                pass
            for chunk in chunks:
                cid = str(uuid.uuid4())
                conn.execute(
                    "INSERT INTO chunks(id,item_id,path,start_line,end_line,text,token_estimate) VALUES(?,?,?,?,?,?,?)",
                    (cid, item_id, str(chunk["path"]), int(chunk["start_line"]), int(chunk["end_line"]),
                     str(chunk["text"]), int(chunk["token_estimate"])),
                )
                try:
                    conn.execute(
                        "INSERT INTO chunks_fts(chunk_id,path,start_line,end_line,text) VALUES(?,?,?,?,?)",
                        (cid, str(chunk["path"]), int(chunk["start_line"]), int(chunk["end_line"]), str(chunk["text"])),
                    )
                except sqlite3.Error:
                    pass
