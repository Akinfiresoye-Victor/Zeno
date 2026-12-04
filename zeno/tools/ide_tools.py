"""
Backend tools for Thistle Editor / Thistle IDE.
Provides workspace folder discovery, directory tree listing, manual terminal
command execution (explicitly bypassing Orchid for manual user input),
single-file execution, and ZenoGladiolus automated test generation & execution.
"""

from __future__ import annotations

import os
from pathlib import Path
import re
import subprocess
import sys
import time
from typing import Any

from zeno.engine.jobs import get_windows_subprocess_kwargs
from zeno.settings import DEFAULT_WORKSPACE_DIR

_SKIP_DIRS = {
    ".git",
    "node_modules",
    "__pycache__",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
    "dist",
    "build",
    ".next",
}

_RUNNABLE_EXTS = {".py", ".js", ".mjs", ".cjs", ".ts", ".ps1", ".bat", ".cmd", ".sh"}


def list_zeno_workspace_folders() -> list[dict[str, Any]]:
    """Return all top-level project folders inside ZenoWorkspace."""
    DEFAULT_WORKSPACE_DIR.mkdir(parents=True, exist_ok=True)
    folders: list[dict[str, Any]] = []
    try:
        for entry in sorted(
            DEFAULT_WORKSPACE_DIR.iterdir(),
            key=lambda p: (not p.is_dir(), p.name.lower()),
        ):
            if not entry.is_dir():
                continue
            if entry.name.startswith("."):
                continue
            try:
                stat = entry.stat()
                item_count = sum(1 for _ in entry.iterdir())
                folders.append(
                    {
                        "name": entry.name,
                        "path": str(entry.resolve()),
                        "modified_at": stat.st_mtime,
                        "item_count": item_count,
                    }
                )
            except OSError:
                continue
    except OSError:
        pass
    return folders


def list_zeno_workspace_entries() -> dict[str, Any]:
    """Return both folders and openable files inside ZenoWorkspace."""
    DEFAULT_WORKSPACE_DIR.mkdir(parents=True, exist_ok=True)
    folders = list_zeno_workspace_folders()
    files: list[dict[str, Any]] = []
    try:
        for entry in sorted(DEFAULT_WORKSPACE_DIR.iterdir(), key=lambda p: p.name.lower()):
            if not entry.is_file() or entry.name.startswith("."):
                continue
            try:
                stat = entry.stat()
                ext = entry.suffix.lower()
                files.append(
                    {
                        "name": entry.name,
                        "path": str(entry.resolve()),
                        "ext": ext,
                        "size_bytes": stat.st_size,
                        "runnable": ext in _RUNNABLE_EXTS,
                    }
                )
            except OSError:
                continue
    except OSError:
        pass
    return {
        "root": str(DEFAULT_WORKSPACE_DIR.resolve()),
        "folders": folders,
        "files": files,
    }


def list_ide_tree(root_folder: str, max_entries: int = 1200) -> dict[str, Any]:
    """
    Build a hierarchical directory tree for the Thistle IDE explorer.
    """
    if not root_folder or not str(root_folder).strip():
        root = DEFAULT_WORKSPACE_DIR.resolve()
    else:
        root = Path(str(root_folder)).expanduser().resolve()

    if not root.exists() or not root.is_dir():
        return {"ok": False, "error": f"Folder not found: {root}", "nodes": []}

    count = 0

    def _walk(dir_path: Path, depth: int = 0) -> list[dict[str, Any]]:
        nonlocal count
        if depth > 8 or count >= max_entries:
            return []
        items: list[dict[str, Any]] = []
        try:
            entries = sorted(
                dir_path.iterdir(),
                key=lambda p: (not p.is_dir(), p.name.lower()),
            )
        except OSError:
            return []

        for entry in entries:
            if count >= max_entries:
                break
            name = entry.name
            is_dir = entry.is_dir()
            if is_dir and name in _SKIP_DIRS:
                continue
            count += 1
            rel = str(entry.relative_to(root)).replace("\\", "/")
            ext = entry.suffix.lower() if not is_dir else ""
            node: dict[str, Any] = {
                "name": name,
                "path": str(entry.resolve()),
                "relative_path": rel,
                "is_directory": is_dir,
                "ext": ext,
                "runnable": (not is_dir) and (ext in _RUNNABLE_EXTS),
            }
            if is_dir:
                node["children"] = _walk(entry, depth + 1)
            items.append(node)
        return items

    nodes = _walk(root)
    return {
        "ok": True,
        "root": str(root),
        "name": root.name,
        "nodes": nodes,
    }


def _resolve_python_executable(project_dir: Path | None) -> str:
    """Prefer a project-local .venv python if available, else current sys.executable."""
    if project_dir:
        for candidate in (
            project_dir / ".venv" / "Scripts" / "python.exe",
            project_dir / "venv" / "Scripts" / "python.exe",
            project_dir / ".venv" / "bin" / "python",
            project_dir / "venv" / "bin" / "python",
        ):
            if candidate.exists():
                return str(candidate)
    return sys.executable


def run_ide_file(
    file_path: str,
    project_folder: str | None = None,
    timeout_seconds: int = 30,
) -> dict[str, Any]:
    """
    Execute a runnable source file directly for the user in Thistle IDE.
    Manual user execution — does not go through Orchid.
    """
    if not file_path or not str(file_path).strip():
        return {"ok": False, "error": "No file path provided."}

    target = Path(str(file_path)).expanduser().resolve()
    if not target.exists() or not target.is_file():
        return {"ok": False, "error": f"File not found: {target}"}

    cwd = (
        Path(project_folder).expanduser().resolve()
        if project_folder and str(project_folder).strip()
        else target.parent
    )
    if not cwd.exists() or not cwd.is_dir():
        cwd = target.parent

    ext = target.suffix.lower()
    if ext == ".py":
        py_exe = _resolve_python_executable(cwd)
        cmd = [py_exe, str(target)]
        display_cmd = f"python {target.name}"
    elif ext in {".js", ".mjs", ".cjs"}:
        cmd = ["node", str(target)]
        display_cmd = f"node {target.name}"
    elif ext == ".ts":
        cmd = ["npx", "tsx", str(target)]
        display_cmd = f"npx tsx {target.name}"
    elif ext == ".ps1":
        cmd = ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(target)]
        display_cmd = f"powershell -File {target.name}"
    elif ext in {".bat", ".cmd"}:
        cmd = ["cmd.exe", "/c", str(target)]
        display_cmd = target.name
    elif ext == ".sh":
        cmd = ["bash", str(target)]
        display_cmd = f"bash {target.name}"
    else:
        return {"ok": False, "error": f"Direct run is not configured for '{ext or 'unknown'}' files. Use the Terminal."}

    started = time.perf_counter()
    try:
        proc = subprocess.run(
            cmd,
            cwd=str(cwd),
            capture_output=True,
            text=True,
            timeout=timeout_seconds,
            shell=False,
            **get_windows_subprocess_kwargs(),
        )
        duration_ms = int((time.perf_counter() - started) * 1000)
        return {
            "ok": proc.returncode == 0,
            "command": display_cmd,
            "cwd": str(cwd),
            "stdout": (proc.stdout or "")[:12000],
            "stderr": (proc.stderr or "")[:12000],
            "exit_code": proc.returncode,
            "timed_out": False,
            "duration_ms": duration_ms,
        }
    except subprocess.TimeoutExpired as exc:
        duration_ms = int((time.perf_counter() - started) * 1000)
        return {
            "ok": False,
            "command": display_cmd,
            "cwd": str(cwd),
            "stdout": (exc.stdout or "")[:12000] if isinstance(exc.stdout, str) else "",
            "stderr": f"Execution timed out after {timeout_seconds}s.",
            "exit_code": -1,
            "timed_out": True,
            "duration_ms": duration_ms,
        }
    except Exception as exc:
        duration_ms = int((time.perf_counter() - started) * 1000)
        return {
            "ok": False,
            "command": display_cmd,
            "cwd": str(cwd),
            "stdout": "",
            "stderr": f"Failed to run '{display_cmd}': {exc}",
            "exit_code": -1,
            "timed_out": False,
            "duration_ms": duration_ms,
        }


def run_manual_terminal_command(
    command: str,
    cwd: str | None = None,
    timeout_seconds: int = 60,
) -> dict[str, Any]:
    """
    Execute a manual terminal command entered by the user in Thistle IDE.
    Explicitly bypasses Orchid safety auditing because it is direct manual user input.
    Tracks `cd` directory changes and returns the resulting `cwd`.
    """
    raw_cmd = (command or "").strip()
    active_cwd = (
        Path(cwd).expanduser().resolve()
        if cwd and str(cwd).strip()
        else DEFAULT_WORKSPACE_DIR.resolve()
    )
    if not active_cwd.exists() or not active_cwd.is_dir():
        active_cwd = DEFAULT_WORKSPACE_DIR.resolve()
        active_cwd.mkdir(parents=True, exist_ok=True)

    if not raw_cmd:
        return {
            "ok": True,
            "stdout": "",
            "stderr": "",
            "exit_code": 0,
            "cwd": str(active_cwd),
        }

    # Handle standalone `cd <path>` cleanly so the IDE terminal remembers directory state
    cd_match = re.match(r"^cd(?:\s+(/d\s+)?(.+))?$", raw_cmd, re.IGNORECASE)
    if cd_match and "&&" not in raw_cmd and ";" not in raw_cmd:
        target_arg = (cd_match.group(2) or "").strip().strip('"').strip("'")
        if not target_arg:
            return {
                "ok": True,
                "stdout": str(active_cwd),
                "stderr": "",
                "exit_code": 0,
                "cwd": str(active_cwd),
            }
        candidate = Path(target_arg).expanduser()
        if not candidate.is_absolute():
            candidate = active_cwd / candidate
        try:
            resolved = candidate.resolve()
            if resolved.exists() and resolved.is_dir():
                return {
                    "ok": True,
                    "stdout": "",
                    "stderr": "",
                    "exit_code": 0,
                    "cwd": str(resolved),
                }
            return {
                "ok": False,
                "stdout": "",
                "stderr": f"The system cannot find the path specified: {target_arg}",
                "exit_code": 1,
                "cwd": str(active_cwd),
            }
        except OSError as exc:
            return {
                "ok": False,
                "stdout": "",
                "stderr": str(exc),
                "exit_code": 1,
                "cwd": str(active_cwd),
            }

    started = time.perf_counter()
    try:
        if os.name == "nt":
            shell_cmd = ["powershell", "-NoLogo", "-NoProfile", "-Command", raw_cmd]
        else:
            shell_cmd = ["bash", "-lc", raw_cmd]

        proc = subprocess.run(
            shell_cmd,
            cwd=str(active_cwd),
            capture_output=True,
            text=True,
            timeout=timeout_seconds,
            shell=False,
            **get_windows_subprocess_kwargs(),
        )
        duration_ms = int((time.perf_counter() - started) * 1000)
        return {
            "ok": proc.returncode == 0,
            "stdout": (proc.stdout or "")[:16000],
            "stderr": (proc.stderr or "")[:16000],
            "exit_code": proc.returncode,
            "cwd": str(active_cwd),
            "duration_ms": duration_ms,
        }
    except subprocess.TimeoutExpired as exc:
        duration_ms = int((time.perf_counter() - started) * 1000)
        return {
            "ok": False,
            "stdout": (exc.stdout or "")[:16000] if isinstance(exc.stdout, str) else "",
            "stderr": f"Command timed out after {timeout_seconds}s.",
            "exit_code": -1,
            "cwd": str(active_cwd),
            "duration_ms": duration_ms,
        }
    except Exception as exc:
        duration_ms = int((time.perf_counter() - started) * 1000)
        return {
            "ok": False,
            "stdout": "",
            "stderr": f"Terminal error: {exc}",
            "exit_code": -1,
            "cwd": str(active_cwd),
            "duration_ms": duration_ms,
        }


def _strip_code_fences(raw: str) -> str:
    """Remove leading/trailing markdown code fences if present."""
    text = (raw or "").strip()
    fence = re.match(r"^```[a-zA-Z0-9_-]*\s*\n([\s\S]*?)\n```$", text)
    if fence:
        return fence.group(1).strip() + "\n"
    return text + ("\n" if text and not text.endswith("\n") else "")


def _fallback_test_code(target: Path, project_dir: Path) -> tuple[Path, str]:
    """Generate a deterministic smoke/syntax test when no LLM API key is available."""
    tests_dir = project_dir / "tests"
    tests_dir.mkdir(parents=True, exist_ok=True)
    stem = re.sub(r"[^a-zA-Z0-9_]", "_", target.stem)
    ext = target.suffix.lower()

    if ext == ".py":
        test_path = tests_dir / f"test_{stem}_gladiolus.py"
        rel_import = os.path.relpath(target, project_dir).replace("\\", "/")
        code = f'''"""Automated Gladiolus smoke & structure test for {target.name}."""
import ast
import importlib.util
from pathlib import Path

TARGET_FILE = Path({repr(str(target))})


def test_file_exists_and_nonempty():
    assert TARGET_FILE.exists(), f"Missing target file: {{TARGET_FILE}}"
    assert TARGET_FILE.stat().st_size > 0, "Target file is empty"


def test_python_syntax_valid():
    source = TARGET_FILE.read_text(encoding="utf-8")
    tree = ast.parse(source, filename={repr(rel_import)})
    assert tree is not None


def test_module_imports_cleanly():
    spec = importlib.util.spec_from_file_location({repr(stem)}, str(TARGET_FILE))
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
'''
        return test_path, code

    if ext in {".js", ".mjs", ".cjs"}:
        test_path = tests_dir / f"{stem}_gladiolus.test.mjs"
        code = f'''import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const targetPath = {repr(str(target))};

test("{target.name} exists and is non-empty", () => {{
  assert.ok(fs.existsSync(targetPath), "Target file missing");
  const content = fs.readFileSync(targetPath, "utf8");
  assert.ok(content.trim().length > 0, "Target file is empty");
}});
'''
        return test_path, code

    test_path = tests_dir / f"test_{stem}_gladiolus.py"
    code = f'''"""Automated Gladiolus file integrity test for {target.name}."""
from pathlib import Path

TARGET_FILE = Path({repr(str(target))})


def test_file_exists_and_nonempty():
    assert TARGET_FILE.exists(), f"Missing target file: {{TARGET_FILE}}"
    assert TARGET_FILE.read_text(encoding="utf-8", errors="replace").strip() != ""
'''
    return test_path, code


def gladiolus_generate_and_run_tests(
    project_folder: str | None = None,
    file_path: str | None = None,
    model_name: str = "gemini-3.5-flash-lite",
    api_key: str = "",
) -> dict[str, Any]:
    """
    ZenoGladiolus: Write test code for the user's active file/project,
    audit the test file write with Orchid, verify it, and execute the tests.
    """
    project_dir = (
        Path(project_folder).expanduser().resolve()
        if project_folder and str(project_folder).strip()
        else DEFAULT_WORKSPACE_DIR.resolve()
    )
    if not project_dir.exists() or not project_dir.is_dir():
        return {"ok": False, "passed": False, "error": f"Project folder not found: {project_dir}"}

    target: Path | None = None
    if file_path and str(file_path).strip():
        cand = Path(str(file_path)).expanduser().resolve()
        if cand.exists() and cand.is_file():
            target = cand

    if target is None:
        # Pick first runnable source file in project if none specified
        for p in sorted(project_dir.rglob("*")):
            if p.is_file() and p.suffix.lower() in {".py", ".js", ".ts"} and "test" not in p.stem.lower():
                if not any(part in _SKIP_DIRS for part in p.parts):
                    target = p
                    break

    if target is None:
        return {
            "ok": False,
            "passed": False,
            "error": "Open or create a code file first so ZenoGladiolus knows what to test.",
        }

    ext = target.suffix.lower()
    source_code = target.read_text(encoding="utf-8", errors="replace")[:16000]
    tests_dir = project_dir / "tests"
    tests_dir.mkdir(parents=True, exist_ok=True)
    stem = re.sub(r"[^a-zA-Z0-9_]", "_", target.stem)

    test_path: Path
    test_code: str = ""
    used_ai = False

    if api_key and api_key != "your_key_here" and model_name.lower().startswith("gemini-"):
        try:
            from google import genai
            from google.genai import types

            client = genai.Client(api_key=api_key)
            if ext in {".js", ".mjs", ".cjs"}:
                test_path = tests_dir / f"{stem}_gladiolus.test.mjs"
                lang_hint = "Node.js built-in `node:test` and `node:assert/strict` (ESM .mjs)"
            else:
                test_path = tests_dir / f"test_{stem}_gladiolus.py"
                lang_hint = "Python `pytest` (standard assertions, no third-party test plugins)"

            prompt = (
                f"You are ZenoGladiolus, an automated software verification engineer.\n"
                f"Write a clean, thorough, self-contained unit & edge-case test suite using {lang_hint} "
                f"for the following file.\n"
                f"Project root: {project_dir}\n"
                f"Target file: {target}\n"
                f"Test file location: {test_path}\n\n"
                f"Rules:\n"
                f"- Output ONLY valid runnable test code (no markdown explanation, no prose).\n"
                f"- Ensure imports work regardless of current working directory (for Python, add project root to sys.path if needed).\n"
                f"- Avoid destructive side effects, network calls, or infinite loops.\n"
                f"- If the target file runs top-level GUI/server loops, test its pure functions/classes or syntax/AST safely.\n\n"
                f"Source code of {target.name}:\n```\n{source_code}\n```"
            )
            resp = client.models.generate_content(
                model=model_name,
                contents=prompt,
                config=types.GenerateContentConfig(temperature=0.2, max_output_tokens=2048),
            )
            candidate_code = _strip_code_fences(getattr(resp, "text", "") or "")
            if candidate_code.strip():
                test_code = candidate_code
                used_ai = True
        except Exception:
            test_code = ""

    if not test_code.strip():
        test_path, test_code = _fallback_test_code(target, project_dir)

    # Audit generated test file write with Zeno Orchid
    try:
        from zeno.safety.rules import OrchidSecurityKernel

        eval_res = OrchidSecurityKernel.evaluate_file_write(str(test_path), project_dir=str(project_dir))
        if not eval_res.allowed:
            return {
                "ok": False,
                "passed": False,
                "error": f"Orchid blocked writing test file: {eval_res.reason}",
            }
    except Exception:
        pass

    test_path.write_text(test_code, encoding="utf-8")

    # Verify generated test file with Gladiolus static check
    issues: list[str] = []
    try:
        from zeno.verification import verify_touched_files

        v_res = verify_touched_files([test_path], mentality="Medium")
        issues.extend(v_res.get("issues", []))
    except Exception:
        pass

    # Execute the test suite
    started = time.perf_counter()
    if test_path.suffix.lower() == ".py":
        py_exe = _resolve_python_executable(project_dir)
        # Prefer pytest if installed in that python environment, else run unittest/pytest fallback
        check_pytest = subprocess.run(
            [py_exe, "-m", "pytest", "--version"],
            cwd=str(project_dir),
            capture_output=True,
            text=True,
            timeout=10,
            shell=False,
            **get_windows_subprocess_kwargs(),
        )
        if check_pytest.returncode == 0:
            run_cmd = [py_exe, "-m", "pytest", "-v", str(test_path)]
        else:
            run_cmd = [py_exe, "-c", f"import pytest_shim; pass"]  # fallback below
            # Run tests directly with python if no pytest
            runner_code = (
                f"import importlib.util, inspect, sys\n"
                f"sys.path.insert(0, {repr(str(project_dir))})\n"
                f"spec = importlib.util.spec_from_file_location('gladiolus_suite', {repr(str(test_path))})\n"
                f"mod = importlib.util.module_from_spec(spec)\n"
                f"spec.loader.exec_module(mod)\n"
                f"tests = [(n, fn) for n, fn in inspect.getmembers(mod, inspect.isfunction) if n.startswith('test_')]\n"
                f"failed = 0\n"
                f"for n, fn in tests:\n"
                f"    try:\n"
                f"        fn()\n"
                f"        print(f'PASS {{n}}')\n"
                f"    except Exception as e:\n"
                f"        failed += 1\n"
                f"        print(f'FAIL {{n}}: {{e}}')\n"
                f"print(f'Summary: {{len(tests) - failed}}/{{len(tests)}} passed')\n"
                f"sys.exit(1 if failed else 0)\n"
            )
            run_cmd = [py_exe, "-c", runner_code]
    else:
        run_cmd = ["node", "--test", str(test_path)]

    try:
        proc = subprocess.run(
            run_cmd,
            cwd=str(project_dir),
            capture_output=True,
            text=True,
            timeout=45,
            shell=False,
            **get_windows_subprocess_kwargs(),
        )
        duration_ms = int((time.perf_counter() - started) * 1000)
        combined = "\n".join(p for p in [proc.stdout.strip(), proc.stderr.strip()] if p).strip()
        passed = proc.returncode == 0 and len(issues) == 0
        return {
            "ok": True,
            "passed": passed,
            "used_ai": used_ai,
            "summary": (
                f"ZenoGladiolus: All tests passed for {target.name} ({duration_ms}ms)"
                if passed
                else f"ZenoGladiolus: Tests failed for {target.name} (exit {proc.returncode})"
            ),
            "test_file_path": str(test_path),
            "test_file_name": test_path.name,
            "test_code": test_code,
            "output": combined[:14000] or "(no output)",
            "exit_code": proc.returncode,
            "duration_ms": duration_ms,
            "issues": issues,
        }
    except subprocess.TimeoutExpired:
        duration_ms = int((time.perf_counter() - started) * 1000)
        return {
            "ok": True,
            "passed": False,
            "used_ai": used_ai,
            "summary": f"ZenoGladiolus: Test execution timed out after 45s for {target.name}",
            "test_file_path": str(test_path),
            "test_file_name": test_path.name,
            "test_code": test_code,
            "output": "Test execution timed out after 45 seconds.",
            "exit_code": -1,
            "duration_ms": duration_ms,
            "issues": issues,
        }
    except Exception as exc:
        duration_ms = int((time.perf_counter() - started) * 1000)
        return {
            "ok": False,
            "passed": False,
            "used_ai": used_ai,
            "error": str(exc),
            "test_file_path": str(test_path),
            "test_file_name": test_path.name,
            "test_code": test_code,
            "output": str(exc),
            "exit_code": -1,
            "duration_ms": duration_ms,
            "issues": issues,
        }


def snapshot_project_text_files(
    project_folder: str | Path,
    max_files: int = 300,
    max_bytes: int = 512_000,
) -> dict[str, str]:
    """Capture pre-edit text contents of project files so AI edits can be undone."""
    root = Path(project_folder).expanduser().resolve()
    snapshots: dict[str, str] = {}
    if not root.exists() or not root.is_dir():
        return snapshots
    try:
        for entry in root.rglob("*"):
            if len(snapshots) >= max_files:
                break
            if not entry.is_file():
                continue
            if any(part in _SKIP_DIRS for part in entry.parts):
                continue
            try:
                if entry.stat().st_size > max_bytes:
                    continue
                resolved = str(entry.resolve())
                snapshots[resolved] = entry.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
    except OSError:
        pass
    return snapshots


def build_undo_snapshots(
    touched_files: list[str | Path],
    pre_snapshot: dict[str, str],
) -> list[dict[str, Any]]:
    """Build per-file undo records for files modified or created by ZenoThistle."""
    records: list[dict[str, Any]] = []
    seen: set[str] = set()
    for raw in touched_files:
        if not raw:
            continue
        resolved = str(Path(raw).expanduser().resolve())
        if resolved in seen:
            continue
        seen.add(resolved)
        if resolved in pre_snapshot:
            records.append(
                {
                    "path": resolved,
                    "existed": True,
                    "previous_content": pre_snapshot[resolved],
                }
            )
        else:
            records.append(
                {
                    "path": resolved,
                    "existed": False,
                    "previous_content": None,
                }
            )
    return records


def restore_ide_snapshots(
    snapshots: list[dict[str, Any]],
    project_folder: str | None = None,
) -> dict[str, Any]:
    """Restore or delete files from an AI edit snapshot list."""
    root = (
        Path(project_folder).expanduser().resolve()
        if project_folder and str(project_folder).strip()
        else None
    )
    restored: list[str] = []
    deleted: list[str] = []
    errors: list[str] = []

    for item in snapshots:
        if not isinstance(item, dict):
            continue
        raw_path = str(item.get("path") or "").strip()
        if not raw_path:
            continue
        try:
            target = Path(raw_path).expanduser().resolve()
            if root is not None and not target.is_relative_to(root):
                errors.append(f"Skipped out-of-bounds path: {target.name}")
                continue
            if item.get("existed"):
                prev = item.get("previous_content")
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(str(prev if prev is not None else ""), encoding="utf-8")
                restored.append(str(target))
            else:
                if target.exists() and target.is_file():
                    target.unlink()
                    deleted.append(str(target))
        except Exception as exc:
            errors.append(f"{Path(raw_path).name}: {exc}")

    return {
        "ok": len(errors) == 0,
        "restored": restored,
        "deleted": deleted,
        "errors": errors,
    }


# -----------------------------------------------------------------------------
# Interactive Streaming Terminal Sessions (supports live stdin, stdout, Ctrl+C)
# -----------------------------------------------------------------------------
import threading
import uuid

_TERM_LOCK = threading.Lock()
_TERM_SESSIONS: dict[str, dict[str, Any]] = {}


def _read_stream_thread(session_id: str, proc: subprocess.Popen[bytes]) -> None:
    """Continuously read unbuffered bytes from stdout/stderr so prompts without \\n appear immediately."""
    stream = proc.stdout
    if stream is None:
        return
    try:
        while True:
            chunk = stream.read1(2048) if hasattr(stream, "read1") else stream.read(1)
            if not chunk:
                break
            text = chunk.decode("utf-8", errors="replace")
            with _TERM_LOCK:
                sess = _TERM_SESSIONS.get(session_id)
                if sess is not None:
                    sess["buffer"].append(text)
    except Exception:
        pass
    finally:
        try:
            proc.wait(timeout=2)
        except Exception:
            pass
        with _TERM_LOCK:
            sess = _TERM_SESSIONS.get(session_id)
            if sess is not None:
                sess["running"] = False
                sess["exit_code"] = proc.returncode


def start_interactive_terminal(
    command: str,
    cwd: str | None = None,
) -> dict[str, Any]:
    """
    Start an interactive command in a background Popen process.
    Explicitly bypasses Orchid because this is manual user terminal execution.
    """
    raw_cmd = (command or "").strip()
    active_cwd = (
        Path(cwd).expanduser().resolve()
        if cwd and str(cwd).strip()
        else DEFAULT_WORKSPACE_DIR.resolve()
    )
    if not active_cwd.exists() or not active_cwd.is_dir():
        active_cwd = DEFAULT_WORKSPACE_DIR.resolve()
        active_cwd.mkdir(parents=True, exist_ok=True)

    if not raw_cmd:
        return {"ok": True, "immediate": True, "output": "", "exit_code": 0, "cwd": str(active_cwd)}

    # Handle standalone `cd <path>` synchronously
    cd_match = re.match(r"^cd(?:\s+(/d\s+)?(.+))?$", raw_cmd, re.IGNORECASE)
    if cd_match and "&&" not in raw_cmd and ";" not in raw_cmd:
        target_arg = (cd_match.group(2) or "").strip().strip('"').strip("'")
        if not target_arg:
            return {"ok": True, "immediate": True, "output": str(active_cwd) + "\n", "exit_code": 0, "cwd": str(active_cwd)}
        candidate = Path(target_arg).expanduser()
        if not candidate.is_absolute():
            candidate = active_cwd / candidate
        try:
            resolved = candidate.resolve()
            if resolved.exists() and resolved.is_dir():
                return {"ok": True, "immediate": True, "output": "", "exit_code": 0, "cwd": str(resolved)}
            return {
                "ok": False,
                "immediate": True,
                "output": f"The system cannot find the path specified: {target_arg}\n",
                "exit_code": 1,
                "cwd": str(active_cwd),
            }
        except OSError as exc:
            return {"ok": False, "immediate": True, "output": f"{exc}\n", "exit_code": 1, "cwd": str(active_cwd)}

    env = os.environ.copy()
    env["PYTHONUNBUFFERED"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"

    if os.name == "nt":
        shell_cmd = ["powershell", "-NoLogo", "-NoProfile", "-Command", raw_cmd]
    else:
        shell_cmd = ["bash", "-lc", raw_cmd]

    try:
        proc = subprocess.Popen(
            shell_cmd,
            cwd=str(active_cwd),
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            bufsize=0,
            env=env,
            shell=False,
            **get_windows_subprocess_kwargs(),
        )
    except Exception as exc:
        return {"ok": False, "immediate": True, "output": f"Failed to start command: {exc}\n", "exit_code": -1, "cwd": str(active_cwd)}

    session_id = uuid.uuid4().hex[:12]
    with _TERM_LOCK:
        _TERM_SESSIONS[session_id] = {
            "proc": proc,
            "buffer": [],
            "running": True,
            "exit_code": None,
            "cwd": str(active_cwd),
        }

    t = threading.Thread(target=_read_stream_thread, args=(session_id, proc), daemon=True)
    t.start()

    return {
        "ok": True,
        "immediate": False,
        "session_id": session_id,
        "cwd": str(active_cwd),
    }


def start_interactive_file_run(
    file_path: str,
    project_folder: str | None = None,
) -> dict[str, Any]:
    """Start a runnable source file interactively so stdin/input() and Ctrl+C work."""
    if not file_path or not str(file_path).strip():
        return {"ok": False, "error": "No file path provided."}
    target = Path(str(file_path)).expanduser().resolve()
    if not target.exists() or not target.is_file():
        return {"ok": False, "error": f"File not found: {target}"}

    cwd = (
        Path(project_folder).expanduser().resolve()
        if project_folder and str(project_folder).strip()
        else target.parent
    )
    if not cwd.exists() or not cwd.is_dir():
        cwd = target.parent

    ext = target.suffix.lower()
    if ext == ".py":
        py_exe = _resolve_python_executable(cwd)
        cmd_list = [py_exe, "-u", str(target)]
        display_cmd = f"python {target.name}"
    elif ext in {".js", ".mjs", ".cjs"}:
        cmd_list = ["node", str(target)]
        display_cmd = f"node {target.name}"
    elif ext == ".ts":
        cmd_list = ["npx", "tsx", str(target)]
        display_cmd = f"npx tsx {target.name}"
    elif ext == ".ps1":
        cmd_list = ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(target)]
        display_cmd = f"powershell -File {target.name}"
    elif ext in {".bat", ".cmd"}:
        cmd_list = ["cmd.exe", "/c", str(target)]
        display_cmd = target.name
    elif ext == ".sh":
        cmd_list = ["bash", str(target)]
        display_cmd = f"bash {target.name}"
    else:
        return {"ok": False, "error": f"Direct run is not configured for '{ext or 'unknown'}' files."}

    env = os.environ.copy()
    env["PYTHONUNBUFFERED"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"

    try:
        proc = subprocess.Popen(
            cmd_list,
            cwd=str(cwd),
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            bufsize=0,
            env=env,
            shell=False,
            **get_windows_subprocess_kwargs(),
        )
    except Exception as exc:
        return {"ok": False, "error": f"Failed to run '{display_cmd}': {exc}"}

    session_id = uuid.uuid4().hex[:12]
    with _TERM_LOCK:
        _TERM_SESSIONS[session_id] = {
            "proc": proc,
            "buffer": [],
            "running": True,
            "exit_code": None,
            "cwd": str(cwd),
        }

    t = threading.Thread(target=_read_stream_thread, args=(session_id, proc), daemon=True)
    t.start()

    return {
        "ok": True,
        "session_id": session_id,
        "command": display_cmd,
        "cwd": str(cwd),
    }


def poll_interactive_terminal(session_id: str) -> dict[str, Any]:
    """Drain buffered output and check whether an interactive terminal session is still running."""
    with _TERM_LOCK:
        sess = _TERM_SESSIONS.get(session_id)
        if sess is None:
            return {"ok": False, "running": False, "output": "", "exit_code": -1}
        proc: subprocess.Popen[bytes] = sess["proc"]
        if sess["running"] and proc.poll() is not None:
            sess["running"] = False
            sess["exit_code"] = proc.returncode
        chunk = "".join(sess["buffer"])
        sess["buffer"].clear()
        running = bool(sess["running"])
        exit_code = sess["exit_code"]
        cwd = sess["cwd"]
        if not running and not chunk:
            _TERM_SESSIONS.pop(session_id, None)
        return {
            "ok": True,
            "running": running,
            "output": chunk,
            "exit_code": exit_code,
            "cwd": cwd,
        }


def send_interactive_terminal_input(session_id: str, text: str) -> dict[str, Any]:
    """Write a line of stdin to a running interactive terminal process."""
    with _TERM_LOCK:
        sess = _TERM_SESSIONS.get(session_id)
        if sess is None or not sess["running"]:
            return {"ok": False, "error": "No active process."}
        proc: subprocess.Popen[bytes] = sess["proc"]

    try:
        if proc.stdin is None:
            return {"ok": False, "error": "Process stdin is closed."}
        payload = (text + "\n").encode("utf-8", errors="replace")
        proc.stdin.write(payload)
        proc.stdin.flush()
        return {"ok": True}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def interrupt_interactive_terminal(session_id: str) -> dict[str, Any]:
    """Stop a running interactive terminal process (Ctrl+C behavior)."""
    with _TERM_LOCK:
        sess = _TERM_SESSIONS.get(session_id)
        if sess is None:
            return {"ok": True, "stopped": False}
        proc: subprocess.Popen[bytes] = sess["proc"]

    try:
        if proc.poll() is None:
            if os.name == "nt":
                subprocess.run(
                    ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                    capture_output=True,
                    timeout=5,
                    shell=False,
                    **get_windows_subprocess_kwargs(),
                )
            else:
                proc.terminate()
                try:
                    proc.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    proc.kill()
        with _TERM_LOCK:
            sess = _TERM_SESSIONS.get(session_id)
            if sess is not None:
                sess["running"] = False
                sess["exit_code"] = proc.returncode if proc.returncode is not None else 130
                sess["buffer"].append("\n^C\n")
        return {"ok": True, "stopped": True}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}
