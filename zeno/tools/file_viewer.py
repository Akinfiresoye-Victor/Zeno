"""
Lazy-loaded File Viewer & File Manager backend helpers for Zeno Desktop AI Assistant.

Heavy format engines (PDF, DOCX, XLSX, ZIP, CSV) are imported ONLY on demand
when a user opens a file of that format.
"""

from __future__ import annotations

import base64
import mimetypes
import shutil
from pathlib import Path
from typing import Any

from zeno.settings import DEFAULT_WORKSPACE_DIR
from zeno.tools.file_tools import get_active_project_dir


def _resolve_file_path(path: str) -> Path | None:
    if not path or not str(path).strip():
        return None
    raw = Path(str(path).strip()).expanduser()
    if raw.is_absolute():
        resolved = raw.resolve()
        return resolved if resolved.exists() else None
    for root in (get_active_project_dir(), DEFAULT_WORKSPACE_DIR):
        if root is None:
            continue
        candidate = (Path(root).expanduser().resolve() / raw).resolve()
        if candidate.exists():
            return candidate
    return None

IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg", ".ico"}
AUDIO_EXTS = {".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac"}
VIDEO_EXTS = {".mp4", ".webm", ".mov", ".m4v"}
SPREADSHEET_EXTS = {".csv", ".tsv", ".xlsx", ".xlsm"}
CODE_AND_TEXT_EXTS = {
    ".py", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".jsonl",
    ".md", ".mdx", ".html", ".htm", ".css", ".scss", ".less", ".xml", ".svg",
    ".yaml", ".yml", ".toml", ".ini", ".cfg", ".conf", ".env", ".sql",
    ".sh", ".bash", ".zsh", ".bat", ".cmd", ".ps1", ".txt", ".log", ".rst",
    ".c", ".h", ".cpp", ".hpp", ".cc", ".rs", ".go", ".java", ".kt", ".swift",
    ".rb", ".php", ".r", ".lua", ".gitignore", ".dockerignore",
}

_EXT_MIME_MAP = {
    ".py": "text/x-python",
    ".ts": "text/typescript",
    ".tsx": "text/typescript",
    ".js": "text/javascript",
    ".jsx": "text/javascript",
    ".json": "application/json",
    ".md": "text/markdown",
    ".mdx": "text/markdown",
    ".html": "text/html",
    ".css": "text/css",
    ".csv": "text/csv",
    ".tsv": "text/tab-separated-values",
    ".pdf": "application/pdf",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".xlsm": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".zip": "application/zip",
    ".svg": "image/svg+xml",
    ".webp": "image/webp",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
}


def _resolve_workspace_root(project_folder: str | None = None) -> Path:
    if project_folder and str(project_folder).strip():
        root = Path(str(project_folder)).expanduser().resolve()
    else:
        root = (get_active_project_dir() or DEFAULT_WORKSPACE_DIR).expanduser().resolve()
    root.mkdir(parents=True, exist_ok=True)
    return root


def _ensure_inside_root(root: Path, rel_or_abs: str) -> Path:
    candidate = Path(rel_or_abs).expanduser()
    if not candidate.is_absolute():
        candidate = root / candidate
    resolved = candidate.resolve()
    if not resolved.is_relative_to(root):
        raise ValueError("Path escapes the active workspace.")
    return resolved


def read_file_rich(path: str) -> dict[str, Any]:
    """
    Read a file for the in-app viewer, lazily loading only the parser needed
    for the target file's format.
    """
    resolved = _resolve_file_path(path)
    if not resolved:
        return {"ok": False, "error": f"File not found: {path}"}
    if resolved.is_dir():
        return {"ok": False, "is_directory": True, "error": f"'{resolved.name}' is a folder."}

    ext = resolved.suffix.lower()
    mime_type = _EXT_MIME_MAP.get(ext) or mimetypes.guess_type(str(resolved))[0] or "application/octet-stream"
    size_bytes = resolved.stat().st_size

    # 1. Images
    if ext in IMAGE_EXTS or mime_type.startswith("image/"):
        raw = resolved.read_bytes()
        b64 = base64.b64encode(raw).decode("ascii")
        return {
            "ok": True,
            "viewer_kind": "image",
            "path": str(resolved),
            "name": resolved.name,
            "ext": ext,
            "mime_type": mime_type,
            "size_bytes": size_bytes,
            "base64": b64,
        }

    # 2. PDF (lazy import pypdf)
    if ext == ".pdf":
        pages_text: list[str] = []
        page_count = 0
        try:
            from pypdf import PdfReader  # lazy load

            reader = PdfReader(str(resolved))
            page_count = len(reader.pages)
            for idx, page in enumerate(reader.pages[:30]):
                txt = (page.extract_text() or "").strip()
                pages_text.append(f"--- Page {idx + 1} ---\n{txt}" if txt else f"--- Page {idx + 1} ---\n(No selectable text)")
        except Exception as exc:
            pages_text = [f"Could not extract text: {exc}"]

        b64 = ""
        if size_bytes <= 15 * 1024 * 1024:
            b64 = base64.b64encode(resolved.read_bytes()).decode("ascii")

        return {
            "ok": True,
            "viewer_kind": "pdf",
            "path": str(resolved),
            "name": resolved.name,
            "ext": ext,
            "mime_type": "application/pdf",
            "size_bytes": size_bytes,
            "base64": b64,
            "page_count": page_count,
            "text": "\n\n".join(pages_text),
        }

    # 3. Word DOCX (lazy import python-docx)
    if ext == ".docx":
        try:
            import docx  # lazy load

            doc = docx.Document(str(resolved))
            paragraphs = [p.text for p in doc.paragraphs if p.text.strip()]
            tables_data: list[list[list[str]]] = []
            for table in doc.tables[:20]:
                rows = [[cell.text.strip() for cell in row.cells] for row in table.rows]
                tables_data.append(rows)
            return {
                "ok": True,
                "viewer_kind": "docx",
                "path": str(resolved),
                "name": resolved.name,
                "ext": ext,
                "mime_type": mime_type,
                "size_bytes": size_bytes,
                "paragraphs": paragraphs,
                "tables": tables_data,
                "text": "\n\n".join(paragraphs),
            }
        except Exception as exc:
            return {"ok": False, "name": resolved.name, "error": f"Failed to read DOCX: {exc}"}

    # 4. Spreadsheets: CSV / TSV / XLSX (lazy import csv / openpyxl)
    if ext in SPREADSHEET_EXTS:
        if ext in (".csv", ".tsv"):
            import csv  # lazy load

            raw_text = resolved.read_text(encoding="utf-8", errors="replace")
            delimiter = "\t" if ext == ".tsv" else ","
            rows = list(csv.reader(raw_text.splitlines(), delimiter=delimiter))
            return {
                "ok": True,
                "viewer_kind": "spreadsheet",
                "path": str(resolved),
                "name": resolved.name,
                "ext": ext,
                "mime_type": mime_type,
                "size_bytes": size_bytes,
                "sheets": [{"name": resolved.stem, "rows": rows[:500]}],
                "text": raw_text,
                "editable": True,
            }
        else:
            try:
                import openpyxl  # lazy load

                wb = openpyxl.load_workbook(str(resolved), read_only=True, data_only=True)
                sheets: list[dict[str, Any]] = []
                for sheet_name in wb.sheetnames[:10]:
                    ws = wb[sheet_name]
                    rows: list[list[str]] = []
                    for r_idx, row in enumerate(ws.iter_rows(values_only=True)):
                        if r_idx >= 500:
                            break
                        rows.append(["" if v is None else str(v) for v in row])
                    sheets.append({"name": sheet_name, "rows": rows})
                wb.close()
                return {
                    "ok": True,
                    "viewer_kind": "spreadsheet",
                    "path": str(resolved),
                    "name": resolved.name,
                    "ext": ext,
                    "mime_type": mime_type,
                    "size_bytes": size_bytes,
                    "sheets": sheets,
                    "editable": False,
                }
            except Exception as exc:
                return {"ok": False, "name": resolved.name, "error": f"Failed to read spreadsheet: {exc}"}

    # 5. ZIP Archives (lazy import zipfile)
    if ext == ".zip":
        try:
            import zipfile  # lazy load

            entries: list[dict[str, Any]] = []
            with zipfile.ZipFile(str(resolved), "r") as zf:
                for info in zf.infolist()[:500]:
                    entries.append({
                        "name": info.filename,
                        "size_bytes": info.file_size,
                        "compressed_bytes": info.compress_size,
                        "is_dir": info.is_dir(),
                    })
            return {
                "ok": True,
                "viewer_kind": "archive",
                "path": str(resolved),
                "name": resolved.name,
                "ext": ext,
                "mime_type": mime_type,
                "size_bytes": size_bytes,
                "entries": entries,
            }
        except Exception as exc:
            return {"ok": False, "name": resolved.name, "error": f"Failed to read ZIP archive: {exc}"}

    # 6. Audio / Video
    if ext in AUDIO_EXTS or ext in VIDEO_EXTS or mime_type.startswith(("audio/", "video/")):
        if size_bytes > 25 * 1024 * 1024:
            return {
                "ok": True,
                "viewer_kind": "unsupported",
                "is_unsupported": True,
                "path": str(resolved),
                "name": resolved.name,
                "mime_type": mime_type,
                "message": "Media file is over 25 MB. Open it in your default system player.",
            }
        b64 = base64.b64encode(resolved.read_bytes()).decode("ascii")
        return {
            "ok": True,
            "viewer_kind": "audio" if (ext in AUDIO_EXTS or mime_type.startswith("audio/")) else "video",
            "path": str(resolved),
            "name": resolved.name,
            "ext": ext,
            "mime_type": mime_type,
            "size_bytes": size_bytes,
            "base64": b64,
        }

    # 7. Markdown / Code / Plain Text (and fallback UTF-8 check for unknown text extensions)
    is_known_text = ext in CODE_AND_TEXT_EXTS or mime_type.startswith("text/") or ext == ""
    if not is_known_text:
        # Probe first 4 KB to see if it's UTF-8 text without null bytes
        try:
            sample = resolved.read_bytes()[:4096]
            if b"\x00" not in sample:
                sample.decode("utf-8")
                is_known_text = True
        except Exception:
            is_known_text = False

    if is_known_text:
        if size_bytes > 4 * 1024 * 1024:
            return {
                "ok": True,
                "viewer_kind": "unsupported",
                "is_unsupported": True,
                "path": str(resolved),
                "name": resolved.name,
                "mime_type": mime_type,
                "message": "Text file is larger than 4 MB. Open it in an external editor.",
            }
        text = resolved.read_text(encoding="utf-8", errors="replace")
        kind = "markdown" if ext in (".md", ".mdx") else "code"
        return {
            "ok": True,
            "viewer_kind": kind,
            "path": str(resolved),
            "name": resolved.name,
            "ext": ext,
            "mime_type": mime_type,
            "size_bytes": size_bytes,
            "text": text,
            "editable": True,
        }

    # 8. Binary fallback
    return {
        "ok": True,
        "viewer_kind": "unsupported",
        "is_unsupported": True,
        "path": str(resolved),
        "name": resolved.name,
        "ext": ext,
        "mime_type": mime_type,
        "size_bytes": size_bytes,
        "message": f"Preview is not built-in for '{ext or mime_type}'. Open it in your default system app.",
    }


def save_file_content(path: str, content: str) -> dict[str, Any]:
    """Save edited text/code content to an existing or workspace-local file."""
    if not path or not str(path).strip():
        return {"ok": False, "error": "File path is required."}
    target = Path(path).expanduser().resolve()
    workspace_root = _resolve_workspace_root()
    # Allow saving inside workspace or any resolved existing file under user's home/documents
    if not target.is_relative_to(workspace_root) and not target.exists():
        return {"ok": False, "error": "Can only create new files inside the active workspace."}
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(content, encoding="utf-8")
    return {"ok": True, "path": str(target), "size_bytes": target.stat().st_size}


def create_workspace_item(
    project_folder: str | None,
    relative_path: str,
    kind: str = "file",
    content: str = "",
) -> dict[str, Any]:
    """Create a new file or folder inside the workspace."""
    if not relative_path or not str(relative_path).strip():
        return {"ok": False, "error": "Name is required."}
    root = _resolve_workspace_root(project_folder)
    target = _ensure_inside_root(root, relative_path.strip())
    if target.exists():
        return {"ok": False, "error": f"'{target.name}' already exists."}
    if kind == "folder":
        target.mkdir(parents=True, exist_ok=True)
    else:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content or "", encoding="utf-8")
    return {"ok": True, "path": str(target), "name": target.name, "kind": kind}


def rename_workspace_item(
    project_folder: str | None,
    old_path: str,
    new_name: str,
) -> dict[str, Any]:
    """Rename a file or folder inside the workspace."""
    clean_name = (new_name or "").strip()
    if not clean_name or "/" in clean_name or "\\" in clean_name:
        return {"ok": False, "error": "Enter a valid name without path separators."}
    root = _resolve_workspace_root(project_folder)
    src = _ensure_inside_root(root, old_path)
    if not src.exists():
        return {"ok": False, "error": "Item not found."}
    dst = _ensure_inside_root(root, str(src.parent / clean_name))
    if dst.exists():
        return {"ok": False, "error": f"'{clean_name}' already exists."}
    src.rename(dst)
    return {"ok": True, "old_path": str(src), "new_path": str(dst), "name": dst.name}


def delete_workspace_items(
    project_folder: str | None,
    paths: list[str] | None = None,
    delete_all: bool = False,
) -> dict[str, Any]:
    """Delete specified files/folders (or all items) inside the workspace."""
    root = _resolve_workspace_root(project_folder)
    deleted: list[str] = []
    errors: list[str] = []

    if delete_all:
        for item in list(root.iterdir()):
            if item.name in (".venv", ".git"):
                continue
            try:
                if item.is_dir():
                    shutil.rmtree(item)
                else:
                    item.unlink()
                deleted.append(str(item))
            except Exception as exc:
                errors.append(f"{item.name}: {exc}")
    else:
        for raw_p in paths or []:
            try:
                target = _ensure_inside_root(root, raw_p)
                if not target.exists():
                    continue
                if target.is_dir():
                    shutil.rmtree(target)
                else:
                    target.unlink()
                deleted.append(str(target))
            except Exception as exc:
                errors.append(f"{raw_p}: {exc}")

    return {"ok": len(errors) == 0, "deleted": deleted, "errors": errors}
