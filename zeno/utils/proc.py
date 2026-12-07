"""Subprocess helpers that decode child output without locale-dependent failures."""

from __future__ import annotations

import ctypes
import os
from pathlib import Path
import signal
import subprocess
import sys
from typing import Any


def decode_output(output: bytes | bytearray | str | None) -> str:
    """Decode subprocess output using UTF-8 first, then the Windows OEM code page."""
    if output is None:
        return ""
    if isinstance(output, str):
        return output
    raw = bytes(output)
    try:
        return raw.decode("utf-8-sig", errors="strict")
    except UnicodeDecodeError:
        pass

    if os.name == "nt":
        try:
            code_page = int(ctypes.windll.kernel32.GetOEMCP())
            if code_page:
                return raw.decode(f"cp{code_page}", errors="replace")
        except (AttributeError, OSError, TypeError, ValueError, LookupError):
            pass
    return raw.decode("cp1252", errors="replace")


def _child_environment(env: dict[str, str] | None) -> dict[str, str]:
    child_env = os.environ.copy()
    if env is not None:
        child_env.update(env)
    child_env["PYTHONUTF8"] = "1"
    child_env["PYTHONIOENCODING"] = "utf-8"
    return child_env


def _python_utf8_args(args: Any) -> Any:
    if not isinstance(args, (list, tuple)) or not args:
        return args
    executable = Path(os.fspath(args[0])).name.lower()
    child_args = [str(arg) for arg in args[1:]]
    has_utf8_flag = "-Xutf8" in child_args or any(
        arg == "-X" and child_args[index + 1] == "utf8"
        for index, arg in enumerate(child_args[:-1])
    )
    if not executable.startswith("python") or has_utf8_flag:
        return args
    return [args[0], "-X", "utf8", *args[1:]]


def popen_text(args: Any, **kwargs: Any) -> subprocess.Popen[str]:
    """Open text-mode pipes with explicit UTF-8 handling and a UTF-8 child environment."""
    kwargs.pop("encoding", None)
    kwargs.pop("errors", None)
    kwargs.pop("text", None)
    kwargs.pop("universal_newlines", None)
    kwargs["env"] = _child_environment(kwargs.get("env"))
    kwargs["encoding"] = "utf-8"
    kwargs["errors"] = "replace"
    kwargs["text"] = True
    kwargs.setdefault("stdin", subprocess.DEVNULL)
    if os.name != "nt":
        kwargs.setdefault("start_new_session", True)
    return subprocess.Popen(_python_utf8_args(args), **kwargs)


def _kill_process_tree(proc: subprocess.Popen[bytes]) -> None:
    if proc.poll() is not None:
        return
    if os.name == "nt":
        try:
            subprocess.run(
                ["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=5,
                check=False,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except (OSError, subprocess.SubprocessError):
            pass
    else:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except (OSError, ProcessLookupError):
            pass
    if proc.poll() is None:
        try:
            proc.kill()
        except OSError:
            pass


def run_text(
    args: Any,
    *,
    input: str | bytes | None = None,
    timeout: float | None = None,
    cwd: str | os.PathLike[str] | None = None,
    env: dict[str, str] | None = None,
    shell: bool = False,
    merge_stderr: bool = False,
    check: bool = False,
    **kwargs: Any,
) -> subprocess.CompletedProcess[str]:
    """Run a child process with byte pipes and deterministic, non-raising decoding."""
    capture_output = kwargs.pop("capture_output", False)
    kwargs.pop("text", None)
    kwargs.pop("universal_newlines", None)
    kwargs.pop("encoding", None)
    kwargs.pop("errors", None)
    kwargs.pop("check", None)
    stdout_target = kwargs.pop("stdout", subprocess.PIPE if capture_output else subprocess.PIPE)
    stderr_target = kwargs.pop("stderr", subprocess.STDOUT if merge_stderr else subprocess.PIPE)
    if merge_stderr:
        stderr_target = subprocess.STDOUT
    input_bytes = input.encode("utf-8") if isinstance(input, str) else input
    command = _python_utf8_args(args)
    popen_kwargs = dict(kwargs)
    stdin_target = popen_kwargs.pop("stdin", None)
    if input_bytes is not None:
        stdin_target = subprocess.PIPE
    elif stdin_target is None:
        stdin_target = subprocess.DEVNULL
    popen_kwargs.update(
        cwd=cwd,
        env=_child_environment(env),
        shell=shell,
        stdin=stdin_target,
        stdout=stdout_target,
        stderr=stderr_target,
    )
    if os.name != "nt":
        popen_kwargs.setdefault("start_new_session", True)

    with subprocess.Popen(command, **popen_kwargs) as proc:
        try:
            stdout_bytes, stderr_bytes = proc.communicate(input=input_bytes, timeout=timeout)
        except subprocess.TimeoutExpired as exc:
            _kill_process_tree(proc)
            stdout_bytes, stderr_bytes = proc.communicate()
            partial_stdout = decode_output(stdout_bytes or exc.output)
            partial_stderr = decode_output(stderr_bytes or exc.stderr)
            raise subprocess.TimeoutExpired(
                command,
                timeout,
                output=partial_stdout,
                stderr=partial_stderr,
            ) from None

    stdout_text = decode_output(stdout_bytes)
    stderr_text = decode_output(stderr_bytes)
    completed = subprocess.CompletedProcess(command, proc.returncode, stdout_text, stderr_text)
    if check and completed.returncode:
        raise subprocess.CalledProcessError(
            completed.returncode,
            command,
            output=completed.stdout,
            stderr=completed.stderr,
        )
    return completed
