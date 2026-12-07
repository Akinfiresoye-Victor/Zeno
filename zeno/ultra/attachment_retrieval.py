"""Temporary, Ultra-only attachment manifests and FTS-backed retrieval."""

from __future__ import annotations

from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
import fnmatch
import logging
import os
from pathlib import Path
import re
import tempfile
import threading
import uuid
from typing import Any, Callable, Iterable

from zeno.perf_mode import is_ultra
from zeno.projects.ingestion import chunk_text, estimate_tokens, extract_text
from zeno.ultra.flags import enabled

logger = logging.getLogger("zeno.ultra.attachments")

MAX_FILE_BYTES = 25 * 1024 * 1024
MAX_FOLDER_FILES = 5000
MAX_FOLDER_BYTES = 500 * 1024 * 1024
MAX_PROMPT_TOKENS = 4000
SMALL_ATTACHMENT_TOKENS = 8000
MAX_INDEX_SESSIONS = 32
MAX_MANIFEST_PROMPT_FILES = 400
DEFAULT_EXCLUDED_DIRS = {
    ".git", "node_modules", "venv", ".venv", "__pycache__", "dist", "build",
    ".next", "target",
}
EXCLUDED_SUFFIXES = {
    ".pyc", ".pyo", ".exe", ".dll", ".so", ".dylib", ".class", ".jar", ".bin",
    ".dat", ".db", ".zip", ".tar", ".gz", ".bz2", ".xz", ".7z", ".rar", ".whl",
    ".tgz", ".iso", ".sqlite", ".sqlite3", ".o", ".a", ".wasm", ".mp3", ".mp4",
    ".mov", ".wav", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico", ".svg",
}
SENSITIVE_PATTERNS = (".env*", "*.pem", "*.key", "id_rsa*", "credentials*", "secrets*")


def _read_gitignore(path: Path) -> list[str]:
    try:
        return [
            line.strip()
            for line in path.read_text(encoding="utf-8", errors="replace").splitlines()
            if line.strip() and not line.lstrip().startswith("#")
        ]
    except OSError:
        return []


def _ignored(relative: str, name: str, rules: list[tuple[str, str]]) -> bool:
    ignored = False
    for base, raw_pattern in rules:
        negate = raw_pattern.startswith("!")
        pattern = raw_pattern[1:] if negate else raw_pattern
        pattern = pattern.strip("/")
        if not pattern:
            continue
        relative_to_rule = relative[len(base):].lstrip("/") if base else relative
        matches = (
            fnmatch.fnmatchcase(relative_to_rule, pattern)
            or fnmatch.fnmatchcase(name, pattern)
            or ("/" not in pattern and any(
                fnmatch.fnmatchcase(part, pattern)
                for part in relative_to_rule.split("/")
            ))
        )
        if matches:
            ignored = not negate
    return ignored


def build_folder_manifest(
    folder: str | os.PathLike[str],
    *,
    max_files: int = MAX_FOLDER_FILES,
    max_total_bytes: int = MAX_FOLDER_BYTES,
    max_file_bytes: int = MAX_FILE_BYTES,
) -> dict[str, Any]:
    """Walk a selected folder iteratively without opening source-file contents."""
    root = Path(folder).expanduser().resolve()
    if not root.is_dir():
        return {"ok": False, "error": "Selected folder does not exist.", "files": [], "skipped": []}

    files: list[dict[str, Any]] = []
    skipped: list[str] = []
    total_bytes = 0
    cap_message = ""
    stack: list[tuple[Path, str, list[tuple[str, str]]]] = [(root, "", [])]

    while stack:
        directory, relative_dir, inherited_rules = stack.pop()
        rules = inherited_rules
        rules.extend((relative_dir, pattern) for pattern in _read_gitignore(directory / ".gitignore"))
        try:
            with os.scandir(directory) as iterator:
                entries = sorted(iterator, key=lambda entry: entry.name.casefold())
        except OSError as exc:
            skipped.append(f"{relative_dir or '.'} (unavailable: {exc})")
            continue

        child_dirs: list[tuple[Path, str, list[tuple[str, str]]]] = []
        for entry in entries:
            relative = f"{relative_dir}/{entry.name}".strip("/")
            try:
                if entry.is_symlink():
                    skipped.append(f"{relative} (symbolic link)")
                    continue
                if entry.is_dir(follow_symlinks=False):
                    if entry.name.casefold() in DEFAULT_EXCLUDED_DIRS or _ignored(relative, entry.name, rules):
                        continue
                    child_dirs.append((Path(entry.path), relative, list(rules)))
                    continue
                if not entry.is_file(follow_symlinks=False):
                    continue
                if any(fnmatch.fnmatchcase(entry.name.casefold(), pattern) for pattern in SENSITIVE_PATTERNS):
                    skipped.append(f"{relative} (sensitive file)")
                    continue
                if _ignored(relative, entry.name, rules):
                    continue
                if Path(entry.name).suffix.casefold() in EXCLUDED_SUFFIXES:
                    skipped.append(f"{relative} (binary or archive)")
                    continue
                stat = entry.stat(follow_symlinks=False)
                if stat.st_size > max_file_bytes:
                    skipped.append(f"{relative} (over {max_file_bytes // (1024 * 1024)} MB)")
                    continue
                if len(files) >= max_files:
                    cap_message = f"Stopped at the {max_files}-file attachment limit."
                    break
                if total_bytes + stat.st_size > max_total_bytes:
                    cap_message = f"Stopped at the {max_total_bytes // (1024 * 1024)} MB total attachment limit."
                    break
                total_bytes += stat.st_size
                files.append({
                    "path": str(Path(entry.path).resolve()),
                    "relative_path": relative.replace("\\", "/"),
                    "size": stat.st_size,
                    "mtime": stat.st_mtime,
                })
            except OSError as exc:
                skipped.append(f"{relative} (unavailable: {exc})")

        if cap_message:
            break
        stack.extend(reversed(child_dirs))

    if len(skipped) > 200:
        omitted = len(skipped) - 200
        skipped = skipped[:200] + [f"... and {omitted} more skipped entries"]
    return {
        "ok": True,
        "root": str(root),
        "files": files,
        "skipped": skipped,
        "cap_message": cap_message,
        "total_bytes": total_bytes,
        "file_count": len(files),
    }


def read_files_parallel(
    files: Iterable[dict[str, Any]],
    reader: Callable[[Path], str] | None = None,
    *,
    max_workers: int | None = None,
) -> list[tuple[dict[str, Any], str]]:
    """Read manifest files concurrently while returning results in manifest order."""
    entries = list(files)
    if not entries:
        return []
    workers = min(4, max(1, os.cpu_count() or 1), max_workers or 4)
    read_one = reader or extract_text

    def load(entry: dict[str, Any]) -> tuple[dict[str, Any], str]:
        try:
            return entry, read_one(Path(str(entry["path"])))
        except Exception:
            logger.exception("Could not read attachment file %s", entry.get("relative_path"))
            return entry, ""

    with ThreadPoolExecutor(max_workers=workers, thread_name_prefix="zeno-ultra-attach") as pool:
        return list(pool.map(load, entries))


@dataclass
class AttachmentIndex:
    root: Path | None
    files: list[dict[str, Any]]
    memory_text: dict[str, str] = field(default_factory=dict)
    memory_files: dict[str, Path] = field(default_factory=dict)
    session_id: str = field(default_factory=lambda: uuid.uuid4().hex)
    _temp_dir: tempfile.TemporaryDirectory[str] = field(init=False, repr=False)
    _lock: threading.RLock = field(default_factory=threading.RLock, init=False, repr=False)
    _indexed: bool = field(default=False, init=False, repr=False)
    _source_texts: dict[str, str] = field(default_factory=dict, init=False, repr=False)
    _indexed_paths: set[str] = field(default_factory=set, init=False, repr=False)
    _project_store: Any = field(init=False, repr=False)
    _project_ingestor: Any = field(init=False, repr=False)
    _project_retrieval: Any = field(init=False, repr=False)
    _project_id: str = field(init=False, repr=False)
    _item_ids: dict[str, str] = field(default_factory=dict, init=False, repr=False)
    token_count: int = field(default=0, init=False)

    def __post_init__(self) -> None:
        self._temp_dir = tempfile.TemporaryDirectory(prefix="zeno-ultra-attach-")

    def cleanup(self) -> None:
        self._temp_dir.cleanup()

    def _ensure_index(self) -> None:
        with self._lock:
            if self._indexed:
                return
            from zeno.projects.ingestion import ProjectIngestor
            from zeno.projects.retrieval import ProjectRetrieval
            from zeno.projects.store import ProjectStore

            self._project_store = ProjectStore(Path(self._temp_dir.name) / "project-index")
            project = self._project_store.create_project({"name": "Temporary attachment index"})
            self._project_id = str(project["id"])
            self._project_ingestor = ProjectIngestor(self._project_store)
            self._project_retrieval = ProjectRetrieval(self._project_store)
            self._indexed = True
            self._insert_sources(list(self.memory_text.items()))
            self._indexed_paths.update(self.memory_text)

    def _insert_sources(
        self,
        sources: list[tuple[str, str]],
    ) -> None:
        for path, text in sources:
            if not text or path in self._item_ids:
                continue
            chunks = chunk_text(text, path)
            item = self._project_store.add_knowledge({
                "project_id": self._project_id,
                "kind": "file",
                "name": Path(path).name,
                "source_path": "",
                "stored_path": "",
                "status": "indexing",
            })
            try:
                self._project_ingestor._replace_chunks(str(item["id"]), chunks)
            except Exception:
                self._project_store.remove_knowledge(str(item["id"]))
                raise
            self._project_store.update_knowledge(str(item["id"]), {
                "token_estimate": estimate_tokens(text),
                "status": "ready",
            })
            self._item_ids[path] = str(item["id"])
            self.token_count += estimate_tokens(text)
            if self.token_count <= SMALL_ATTACHMENT_TOKENS:
                self._source_texts[path] = text
            else:
                self._source_texts.clear()

    def estimated_token_count(self) -> int:
        return max(self.token_count, sum(int(entry["size"]) for entry in self.files) // 4)

    def _index_files(self, entries: Iterable[dict[str, Any]]) -> None:
        self._ensure_index()
        with self._lock:
            pending = [
                entry for entry in entries
                if str(entry["relative_path"]) not in self._indexed_paths
            ]
            if not pending or self.root is None:
                return
            batch_size = min(4, max(1, os.cpu_count() or 1))
            for start in range(0, len(pending), batch_size):
                batch = pending[start:start + batch_size]
                safe_batch: list[dict[str, Any]] = []
                for entry in batch:
                    candidate = Path(str(entry["path"])).resolve()
                    if candidate != self.root and self.root not in candidate.parents:
                        logger.warning("Skipping attachment path outside its folder: %s", entry["relative_path"])
                        continue
                    try:
                        if not candidate.is_file() or candidate.stat().st_size > MAX_FILE_BYTES:
                            logger.warning("Skipping unavailable or oversized attachment file: %s", entry["relative_path"])
                            continue
                    except OSError:
                        logger.exception("Could not stat attachment file %s", entry["relative_path"])
                        continue
                    safe_batch.append({**entry, "path": str(candidate)})
                loaded = read_files_parallel(safe_batch)
                self._insert_sources(
                    [(str(entry["relative_path"]), text) for entry, text in loaded],
                )
                self._indexed_paths.update(str(entry["relative_path"]) for entry in batch)

    def _index_query_candidates(self, query: str) -> None:
        if self.root is None:
            return
        terms = list(dict.fromkeys(re.findall(r"[A-Za-z0-9_]+", query.lower())))
        if not terms:
            return
        unindexed = [
            entry for entry in self.files
            if str(entry["relative_path"]) not in self._indexed_paths
        ]
        matching = [
            entry for entry in unindexed
            if any(term in str(entry["relative_path"]).lower() for term in terms)
        ]
        candidates = matching[:24] if matching else unindexed[:12]
        self._index_files(candidates)

    def search(self, query: str, limit: int = 8) -> list[dict[str, Any]]:
        self._ensure_index()
        self._index_query_candidates(query)
        terms = list(dict.fromkeys(re.findall(r"[A-Za-z0-9_]+", query.lower())))
        if not terms:
            return []
        return self._project_retrieval.search(self._project_id, query, max(1, limit))

    def read(self, path: str, start_line: int = 1, end_line: int = 200) -> dict[str, Any]:
        start = max(1, int(start_line))
        end = max(start, min(int(end_line), start + 999))
        if path in self.memory_text:
            text = self.memory_text[path]
        elif path in self.memory_files:
            try:
                text = self.memory_files[path].read_text(encoding="utf-8", errors="replace")
            except OSError as exc:
                return {"ok": False, "error": f"Could not read {path}: {exc}"}
        else:
            if self.root is None:
                return {"ok": False, "error": "Attachment file is not available."}
            match = next(
                (entry for entry in self.files if entry["relative_path"] == path),
                None,
            )
            if match is None:
                return {"ok": False, "error": "Path is not included in this attachment."}
            candidate = Path(str(match["path"])).resolve()
            if candidate != self.root and self.root not in candidate.parents:
                return {"ok": False, "error": "Path escapes the selected attachment folder."}
            try:
                if not candidate.is_file() or candidate.stat().st_size > MAX_FILE_BYTES:
                    return {"ok": False, "error": "Attachment file is unavailable or exceeds the file-size limit."}
                text = extract_text(candidate)
            except Exception as exc:
                return {"ok": False, "error": f"Could not read {path}: {exc}"}
        lines = text.splitlines()
        selected = "\n".join(lines[start - 1:end])
        return {"ok": True, "path": path, "start_line": start, "end_line": min(end, len(lines)), "text": selected}

    def manifest_text(self) -> str:
        items = [str(item["relative_path"]) for item in self.files]
        items.extend(self.memory_text.keys())
        items.extend(self.memory_files.keys())
        lines = [f"- {path}" for path in items[:MAX_MANIFEST_PROMPT_FILES]]
        if len(items) > MAX_MANIFEST_PROMPT_FILES:
            lines.append(
                f"- ... {len(items) - MAX_MANIFEST_PROMPT_FILES} additional files are attached; "
                "use attachment_search or attachment_read to inspect them."
            )
        return "\n".join(lines)

    def small_folder_text(self) -> str:
        return "\n\n".join(
            f"[Attached file: {path}]\n{text}"
            for path, text in self._source_texts.items()
        )


@dataclass
class _PreparedFolder:
    index: AttachmentIndex
    manifest: dict[str, Any]


_lock = threading.RLock()
_prepared_folders: OrderedDict[str, _PreparedFolder] = OrderedDict()
_thread_sessions: OrderedDict[str, list[str]] = OrderedDict()
_indices: OrderedDict[str, AttachmentIndex] = OrderedDict()


def prepare_folder(folder: str | os.PathLike[str]) -> dict[str, Any]:
    """Build and retain a directory-only manifest for a folder selected by the user."""
    manifest = build_folder_manifest(folder)
    if not manifest.get("ok"):
        return manifest
    index = AttachmentIndex(Path(str(manifest["root"])), list(manifest["files"]))
    session_id = index.session_id
    with _lock:
        _prepared_folders[session_id] = _PreparedFolder(index, manifest)
        _indices[session_id] = index
        _evict_sessions()
    return {
        "ok": True,
        "session_id": session_id,
        "root": manifest["root"],
        "files": [
            {"relative_path": item["relative_path"], "size": item["size"], "mtime": item["mtime"]}
            for item in manifest["files"]
        ],
        "skipped": manifest["skipped"],
        "cap_message": manifest["cap_message"],
        "file_count": manifest["file_count"],
        "total_bytes": manifest["total_bytes"],
    }


def _evict_sessions() -> None:
    while len(_indices) > MAX_INDEX_SESSIONS:
        session_id, index = next(iter(_indices.items()))
        _indices.pop(session_id, None)
        _prepared_folders.pop(session_id, None)
        for thread_id, sessions in list(_thread_sessions.items()):
            _thread_sessions[thread_id] = [sid for sid in sessions if sid != session_id]
        index.cleanup()


def _remember(thread_id: str, index: AttachmentIndex) -> None:
    with _lock:
        if index.session_id not in _indices:
            _indices[index.session_id] = index
        sessions = _thread_sessions.setdefault(thread_id, [])
        if index.session_id not in sessions:
            sessions.append(index.session_id)
        _thread_sessions.move_to_end(thread_id)
        _indices.move_to_end(index.session_id)
        while len(_thread_sessions) > MAX_INDEX_SESSIONS:
            old_thread, old_sessions = _thread_sessions.popitem(last=False)
            referenced = {sid for items in _thread_sessions.values() for sid in items}
            for session_id in old_sessions:
                if session_id not in referenced and session_id in _indices:
                    _indices.pop(session_id).cleanup()
                    _prepared_folders.pop(session_id, None)
        _evict_sessions()


def _thread_indices(thread_id: str) -> list[AttachmentIndex]:
    with _lock:
        _thread_sessions.move_to_end(thread_id, last=True) if thread_id in _thread_sessions else None
        return [_indices[sid] for sid in _thread_sessions.get(thread_id, []) if sid in _indices]


def _full_attachment_text(attachment: dict[str, Any]) -> str:
    content = attachment.get("content")
    if isinstance(content, str):
        return content
    encoded = str(attachment.get("base64") or "")
    if not encoded:
        return ""
    encoded = re.sub(r"^data:[^;,]+;base64,", "", encoded, flags=re.IGNORECASE)
    try:
        import base64
        from io import BytesIO

        raw = base64.b64decode(encoded, validate=True)
        name = str(attachment.get("name") or "attached-file")
        suffix = Path(name).suffix.lower()
        if suffix == ".pdf" or str(attachment.get("type") or "").lower() == "application/pdf":
            from pypdf import PdfReader

            reader = PdfReader(BytesIO(raw))
            return "\n\n".join(
                f"[Page {number}]\n{page.extract_text() or ''}"
                for number, page in enumerate(reader.pages, start=1)
            )
        if suffix == ".docx":
            from docx import Document

            return "\n".join(paragraph.text for paragraph in Document(BytesIO(raw)).paragraphs)
    except Exception:
        logger.exception("Could not fully extract Ultra attachment %s.", attachment.get("name"))
    return ""


def _new_memory_index(attachment: dict[str, Any], text: str) -> AttachmentIndex:
    name = Path(str(attachment.get("name") or "attachment.txt")).name
    index = AttachmentIndex(None, [], {name: text})
    index._ensure_index()
    if index.token_count > SMALL_ATTACHMENT_TOKENS:
        source_path = Path(index._temp_dir.name) / f"source-{uuid.uuid4().hex}.txt"
        source_path.write_text(text, encoding="utf-8")
        index.memory_files[name] = source_path
        index.memory_text.clear()
        index._source_texts.clear()
    return index


def _register_folder(thread_id: str, session_id: str) -> AttachmentIndex | None:
    with _lock:
        prepared = _prepared_folders.get(session_id)
        index = prepared.index if prepared else _indices.get(session_id)
        if index is None:
            return None
        _prepared_folders.move_to_end(session_id) if session_id in _prepared_folders else None
    _remember(thread_id, index)
    return index


def prepare_turn(
    thread_id: str,
    question: str,
    attachments: list[dict[str, Any]],
    timing: Any = None,
) -> dict[str, Any] | None:
    """Select the original small-attachment path or prepare retrieval for large inputs."""
    if not thread_id or not is_ultra() or not enabled("folder_retrieval"):
        return None
    if not isinstance(attachments, list):
        attachments = []

    existing = _thread_indices(thread_id)
    current_texts: list[tuple[dict[str, Any], str]] = []
    current_folders: list[AttachmentIndex] = []
    try:
        for attachment in attachments:
            if not isinstance(attachment, dict):
                continue
            session_id = str(attachment.get("folder_session_id") or "")
            if session_id:
                index = _register_folder(thread_id, session_id)
                if index is None and attachment.get("folder_path"):
                    rebuilt = prepare_folder(str(attachment["folder_path"]))
                    if rebuilt.get("ok"):
                        index = _register_folder(thread_id, str(rebuilt["session_id"]))
                if index is not None:
                    index._ensure_index()
                    if sum(int(entry["size"]) for entry in index.files) <= SMALL_ATTACHMENT_TOKENS * 4:
                        index._index_files(index.files)
                    current_folders.append(index)
                else:
                    raise RuntimeError("The temporary folder manifest is unavailable.")
                continue
            if str(attachment.get("type") or "").startswith("image/"):
                continue
            text = _full_attachment_text(attachment)
            if text:
                current_texts.append((attachment, text))

        current_text_session_ids: set[str] = set()
        for attachment, text in current_texts:
            index = _new_memory_index(attachment, text)
            _remember(thread_id, index)
            existing.append(index)
            current_text_session_ids.add(index.session_id)

        indexes_by_id = {index.session_id: index for index in [*existing, *current_folders]}
        indexes = list(indexes_by_id.values())
        total_tokens = sum(index.estimated_token_count() for index in indexes)
        if total_tokens < SMALL_ATTACHMENT_TOKENS:
            small_context: list[str] = []
            for index in indexes:
                if index.root is not None:
                    folder_text = index.small_folder_text()
                    if folder_text:
                        small_context.append(folder_text)
                elif index.session_id not in current_text_session_ids:
                    small_context.extend(
                        f"[Previously attached file: {path}]\n{text}"
                        for path, text in index.memory_text.items()
                    )
            return {
                "mode": "small",
                "attachments": [
                    attachment for attachment in attachments
                    if not attachment.get("folder_session_id")
                ],
                "context": "\n\n".join(small_context),
                "tools": {},
            }

        for index in indexes:
            index._ensure_index()

        manifest_lines: list[str] = []
        for index in indexes:
            manifest = index.manifest_text()
            if manifest:
                manifest_lines.append(manifest)
        hits: list[dict[str, Any]] = []
        if timing is not None:
            timing.start_stage("retrieval")
        try:
            for index in indexes:
                hits.extend(index.search(question, limit=8))
        finally:
            if timing is not None:
                timing.end_stage("retrieval")
        hits.sort(key=lambda hit: float(hit.get("score", 0)))

        included: list[str] = []
        used_tokens = 0
        for hit in hits:
            text = str(hit["text"])
            tokens = estimate_tokens(text)
            if used_tokens + tokens > MAX_PROMPT_TOKENS:
                continue
            included.append(
                f"[SOURCE {hit['path']}:{hit['start_line']}-{hit['end_line']}]\n{text}"
            )
            used_tokens += tokens

        context = (
            "[ATTACHMENT MANIFEST]\n"
            + "\n".join(dict.fromkeys(manifest_lines))
            + "\n\n[RELEVANT ATTACHMENT EXCERPTS]\n"
            + ("\n\n".join(included) if included else "No matching excerpts were found yet. Use attachment_search to locate relevant content.")
            + "\n\nCite attachment sources with their file path and line range. "
            "Use attachment_search and attachment_read to inspect any other part of the attached material."
        )
        return {
            "mode": "retrieval",
            "attachments": [
                attachment for attachment in attachments
                if str(attachment.get("type") or "").startswith("image/")
            ],
            "context": context,
            "tools": thread_tools(thread_id),
        }
    except Exception:
        logger.exception("Ultra attachment retrieval failed; preserving the original attachment path.")
        return None


def thread_tools(thread_id: str) -> dict[str, Callable[..., Any]]:
    """Return retrieval functions scoped to the current chat thread."""
    if not _thread_indices(thread_id):
        return {}

    def attachment_search(query: str, k: int = 6) -> list[dict[str, Any]]:
        """Search attached files for relevant chunks and return source line ranges."""
        results: list[dict[str, Any]] = []
        for index in _thread_indices(thread_id):
            results.extend(index.search(query, max(1, min(int(k), 12))))
        results.sort(key=lambda hit: float(hit.get("score", 0)))
        return results[:max(1, min(int(k), 12))]

    def attachment_read(path: str, start_line: int = 1, end_line: int = 200) -> dict[str, Any]:
        """Read a requested line range from an attached file."""
        for index in _thread_indices(thread_id):
            result = index.read(path, start_line, end_line)
            if result.get("ok"):
                return result
        return {"ok": False, "error": "Attachment path was not found in this chat."}

    attachment_search.__name__ = "attachment_search"
    attachment_read.__name__ = "attachment_read"
    return {
        "attachment_search": attachment_search,
        "attachment_read": attachment_read,
    }


def clear_sessions() -> None:
    """Clear temporary attachment indexes for tests and application shutdown."""
    with _lock:
        indices = list(_indices.values())
        _indices.clear()
        _prepared_folders.clear()
        _thread_sessions.clear()
    for index in indices:
        index.cleanup()
