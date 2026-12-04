"""Unit tests for zeno.tools.ide_tools (Thistle IDE backend)."""

from pathlib import Path
from zeno.tools.ide_tools import (
    gladiolus_generate_and_run_tests,
    list_ide_tree,
    run_ide_file,
    run_manual_terminal_command,
)


def test_list_ide_tree_and_run_python_file(tmp_path: Path):
    script = tmp_path / "hello.py"
    script.write_text('print("hello thistle")\n', encoding="utf-8")

    tree = list_ide_tree(str(tmp_path))
    assert tree["ok"] is True
    names = [n["name"] for n in tree["nodes"]]
    assert "hello.py" in names
    hello_node = next(n for n in tree["nodes"] if n["name"] == "hello.py")
    assert hello_node["runnable"] is True

    res = run_ide_file(str(script), project_folder=str(tmp_path))
    assert res["ok"] is True
    assert res["exit_code"] == 0
    assert "hello thistle" in res["stdout"]


def test_manual_terminal_bypasses_orchid_and_tracks_cd(tmp_path: Path):
    sub = tmp_path / "sub"
    sub.mkdir()

    cd_res = run_manual_terminal_command("cd sub", cwd=str(tmp_path))
    assert cd_res["ok"] is True
    assert Path(cd_res["cwd"]).resolve() == sub.resolve()

    # Manual command with shell pipes/echo should run directly without Orchid veto
    cmd_res = run_manual_terminal_command("echo manual_ok", cwd=cd_res["cwd"])
    assert cmd_res["ok"] is True
    assert "manual_ok" in cmd_res["stdout"]


def test_gladiolus_generate_and_run_tests_fallback(tmp_path: Path):
    src = tmp_path / "calc.py"
    src.write_text("def add(a, b):\n    return a + b\n", encoding="utf-8")

    res = gladiolus_generate_and_run_tests(
        project_folder=str(tmp_path),
        file_path=str(src),
        api_key="",
    )
    assert res["ok"] is True
    assert res["passed"] is True
    assert Path(res["test_file_path"]).exists()


def test_snapshot_and_undo_restore(tmp_path: Path):
    from zeno.tools.ide_tools import (
        build_undo_snapshots,
        restore_ide_snapshots,
        snapshot_project_text_files,
    )

    existing = tmp_path / "app.py"
    existing.write_text("x = 1\n", encoding="utf-8")

    pre = snapshot_project_text_files(tmp_path)

    # Simulate AI modifying existing file and creating a new file
    existing.write_text("x = 2\n", encoding="utf-8")
    created = tmp_path / "helper.py"
    created.write_text("y = 3\n", encoding="utf-8")

    snaps = build_undo_snapshots([existing, created], pre)
    res = restore_ide_snapshots(snaps, project_folder=str(tmp_path))
    assert res["ok"] is True
    assert existing.read_text(encoding="utf-8") == "x = 1\n"
    assert not created.exists()


def test_interactive_terminal_stdin_and_interrupt(tmp_path: Path):
    import time
    from zeno.tools.ide_tools import (
        interrupt_interactive_terminal,
        poll_interactive_terminal,
        send_interactive_terminal_input,
        start_interactive_file_run,
    )

    # 1. Interactive stdin test (like input("Enter first number"))
    script = tmp_path / "play.py"
    script.write_text(
        'n = input("Enter first number: ")\nprint(f"GOT:{n}")\n',
        encoding="utf-8",
    )
    started = start_interactive_file_run(str(script), project_folder=str(tmp_path))
    assert started["ok"] is True
    sid = started["session_id"]

    output = ""
    for _ in range(30):
        res = poll_interactive_terminal(sid)
        output += res.get("output", "")
        if "Enter first number" in output:
            break
        time.sleep(0.05)
    assert "Enter first number" in output

    send_interactive_terminal_input(sid, "42")
    for _ in range(30):
        res = poll_interactive_terminal(sid)
        output += res.get("output", "")
        if not res["running"]:
            break
        time.sleep(0.05)
    assert "GOT:42" in output

    # 2. Interrupt / Ctrl+C test on an infinite loop
    loop_script = tmp_path / "loop.py"
    loop_script.write_text("import time\nwhile True:\n    time.sleep(0.1)\n", encoding="utf-8")
    started2 = start_interactive_file_run(str(loop_script), project_folder=str(tmp_path))
    assert started2["ok"] is True
    sid2 = started2["session_id"]
    time.sleep(0.15)
    stop_res = interrupt_interactive_terminal(sid2)
    assert stop_res["ok"] is True
    assert stop_res["stopped"] is True
