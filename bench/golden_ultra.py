#!/usr/bin/env python3
"""Opt-in real-provider golden checks for High and Ultra attachment/project turns."""

from __future__ import annotations

import argparse
import os
import re
import sys
import tempfile
import uuid
from pathlib import Path
from unittest.mock import patch
from typing import Any

REPOSITORY_ROOT = Path(__file__).resolve().parents[1]
if str(REPOSITORY_ROOT) not in sys.path:
    sys.path.insert(0, str(REPOSITORY_ROOT))

from zeno import perf_mode
from zeno.ultra.flags import ULTRA_FEATURES


def build_fixtures(root: Path) -> tuple[list[dict[str, Any]], list[dict[str, Any]], ProjectStore, str]:
    from zeno.projects.store import ProjectStore

    folder = root / "attached-folder"
    (folder / "src").mkdir(parents=True)
    (folder / "docs").mkdir()
    ledger_lines = ["# ledger"] + [f"# note {line}" for line in range(2, 14)] + [
        "MONTHLY_LIMIT = 18750  # budget cap"
    ] + [f"# trailing note {line}" for line in range(15, 25)]
    release_lines = [
        "# Release notes",
        "The v4 rollout uses a 15 minute observation window.",
        "Rollback is automatic when the error rate exceeds 2 percent.",
    ]
    (folder / "src" / "ledger.py").write_text("\n".join(ledger_lines), encoding="utf-8")
    (folder / "docs" / "release.txt").write_text("\n".join(release_lines), encoding="utf-8")
    (folder / "src" / "settings.py").write_text(
        "SERVICE_REGION = 'north'\nRETRY_LIMIT = 4\n", encoding="utf-8"
    )
    (folder / "zz_archive.txt").write_text(
        "Routine archive material. " * 12000,
        encoding="utf-8",
    )
    folder_attachments = [
        {
            "name": path.relative_to(folder).as_posix(),
            "type": "text/plain",
            "content": path.read_text(encoding="utf-8"),
        }
        for path in sorted(folder.rglob("*"))
        if path.is_file()
    ]
    large_text = (
        "The rare calibration code is ORCHID-7319 and its backup code is COBALT-2048.\n"
        + ("Routine maintenance checklist item. " * 12000)
    )
    large_attachment = [{"name": "archive_notes.txt", "type": "text/plain", "content": large_text}]

    project_dir = root / "project-store"
    store = ProjectStore(project_dir)
    project = store.create_project({
        "name": "Golden benchmark",
        "knowledge_mode": "full",
        "use_global_memory": False,
    })
    sources = {
        "plans/migration.md": "# Migration plan\nThe database cutover is scheduled for 2026-12-18.",
        "design/service.md": "# Service design\nThe event gateway is named Iris.",
    }
    for relative, text in sources.items():
        source = root / relative
        source.parent.mkdir(parents=True, exist_ok=True)
        source.write_text(text, encoding="utf-8")
        store.add_knowledge({
            "project_id": project["id"],
            "kind": "file",
            "name": Path(relative).name,
            "source_path": str(source),
            "stored_path": str(source),
            "size": source.stat().st_size,
            "token_estimate": max(1, len(text) // 4),
            "status": "indexed",
        })
    return folder_attachments, large_attachment, store, project["id"]


def make_cases(folder_attachments: list[dict[str, Any]], large_attachment: list[dict[str, Any]],
               project_id: str) -> list[dict[str, Any]]:
    return [
        {
            "name": "folder budget citation",
            "message": "What is the monthly budget cap? Cite the exact attached file path and line range.",
            "attachments": folder_attachments,
            "expected": r"18750",
            "citation": r"src/ledger\.py:\d+-\d+",
        },
        {
            "name": "folder rollout citation",
            "message": "How long is the rollout observation window? Cite the attached file and line range.",
            "attachments": folder_attachments,
            "expected": r"15 minute",
            "citation": r"docs/release\.txt:\d+-\d+",
        },
        {
            "name": "large attachment calibration fact",
            "message": "What is the rare calibration code in the attached notes?",
            "attachments": large_attachment,
            "expected": r"ORCHID-7319",
        },
        {
            "name": "large attachment backup fact",
            "message": "What backup code is listed in the attached notes?",
            "attachments": large_attachment,
            "expected": r"COBALT-2048",
        },
        {
            "name": "project migration date",
            "message": "When is the database cutover? Cite the project file and line range.",
            "projectId": project_id,
            "toolsEnabled": False,
            "expected": r"2026-12-18",
            "citation": r"plans[/\\]migration\.md:\d+-\d+",
        },
        {
            "name": "project correct design file",
            "message": "What is the event gateway called? Cite the project file and line range.",
            "projectId": project_id,
            "toolsEnabled": False,
            "expected": r"Iris",
            "citation": r"design[/\\]service\.md:\d+-\d+",
        },
        {
            "name": "valid web tool choice",
            "message": "Use web search to find the official Python documentation title for asyncio tasks.",
            "toolsEnabled": True,
            "pinnedTools": ["web_search"],
            "expected": r"task",
            "must_use_tool": "web_search",
        },
        {
            "name": "valid attached-source tool choice",
            "message": "Use attachment_read on src/settings.py and report RETRY_LIMIT.",
            "attachments": folder_attachments,
            "toolsEnabled": True,
            "expected": r"4",
            "must_use_tool": "attachment_read",
        },
        {
            "name": "folder retry setting",
            "message": "What is the retry limit in the attached settings file?",
            "attachments": folder_attachments,
            "expected": r"4",
            "citation": r"src/settings\.py:\d+-\d+",
        },
        {
            "name": "large attachment follow-up",
            "message": "What was the calibration code from my attached notes?",
            "history": [
                {"role": "user", "content": "Remember the attached archive notes."},
                {"role": "assistant", "content": "I have the notes available."},
            ],
            "attachments": large_attachment,
            "expected": r"ORCHID-7319",
        },
        {
            "name": "project rollback threshold",
            "message": "What error rate triggers rollback? Cite the exact attached release file.",
            "attachments": folder_attachments,
            "expected": r"2 percent",
            "citation": r"docs/release\.txt:\d+-\d+",
        },
        {
            "name": "project source discrimination",
            "message": "Which project file contains the event gateway name? Include its line range.",
            "projectId": project_id,
            "toolsEnabled": False,
            "expected": r"design[/\\]service\.md",
            "citation": r"design[/\\]service\.md:\d+-\d+",
        },
    ]


def check_case(case: dict[str, Any], result: dict[str, Any], valid_tools: set[str]) -> tuple[bool, str]:
    response = str(result.get("reply") or "")
    if result.get("error") or not response:
        return False, str(result.get("error") or "empty response")
    expected = case.get("expected")
    if expected and not re.search(expected, response, re.IGNORECASE):
        return False, f"missing expected match {expected!r}"
    citation = case.get("citation")
    if citation and not re.search(citation, response, re.IGNORECASE):
        return False, f"missing citation match {citation!r}"
    tools = set(result.get("toolsUsed") or [])
    if not tools.issubset(valid_tools):
        return False, f"invalid tool names returned: {sorted(tools - valid_tools)}"
    required_tool = case.get("must_use_tool")
    if required_tool and required_tool not in tools:
        return False, f"required tool {required_tool!r} was not used"
    return True, "passed"


def run() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-real", action="store_true", help="Allow real provider requests.")
    parser.add_argument(
        "--disable-feature",
        action="append",
        choices=ULTRA_FEATURES,
        default=[],
        help="Disable one Ultra feature for an accuracy ablation; repeatable.",
    )
    args = parser.parse_args()
    if not args.run_real or os.environ.get("ZENO_GOLDEN_ALLOW_REAL") != "1":
        parser.error("Real-provider tests require --run-real and ZENO_GOLDEN_ALLOW_REAL=1.")
    model = os.environ.get("ZENO_GOLDEN_MODEL", "gemini-3.5-flash-lite")
    if not model.lower().startswith("gemini-"):
        parser.error("The golden tool-choice cases currently require a Gemini model.")
    api_key = os.environ.get("ZENO_GOLDEN_API_KEY", "").strip()
    if not api_key:
        parser.error("Set ZENO_GOLDEN_API_KEY to the provider key before opting in.")
    previous_overrides = {
        feature: os.environ.get(f"ZENO_ULTRA_{feature.upper()}")
        for feature in args.disable_feature
    }
    for feature in args.disable_feature:
        os.environ[f"ZENO_ULTRA_{feature.upper()}"] = "0"

    from zeno.desktop_api import ZenoDesktopApi
    from zeno.tools import JARVIS_TOOLS
    valid_tools = {tool.__name__ for tool in JARVIS_TOOLS}
    valid_tools.update({"attachment_read", "attachment_search"})
    api = ZenoDesktopApi()
    results: dict[str, dict[str, bool]] = {}
    with tempfile.TemporaryDirectory(prefix="zeno-ultra-golden-") as directory:
        fixtures = build_fixtures(Path(directory))
        cases = make_cases(fixtures[0], fixtures[1], fixtures[3])
        project_store = fixtures[2]
        with patch("zeno.projects.context.ProjectStore", return_value=project_store):
            for mode in ("high", "ultra"):
                perf_mode.set_mode(mode)
                results[mode] = {}
                for case in cases:
                    result = api.chat({
                        **case,
                        "model": model,
                        "customApiKey": api_key,
                        "threadId": f"golden-{mode}-{uuid.uuid4().hex}",
                        "thinkingLevel": "Basic",
                    })
                    passed, reason = check_case(case, result, valid_tools)
                    results[mode][case["name"]] = passed
                    print(f"{mode.upper():5} {case['name']}: {'PASS' if passed else 'FAIL'} ({reason})")
    perf_mode.set_mode("high")
    for feature, previous_value in previous_overrides.items():
        env_name = f"ZENO_ULTRA_{feature.upper()}"
        if previous_value is None:
            os.environ.pop(env_name, None)
        else:
            os.environ[env_name] = previous_value

    high_score = sum(results["high"].values())
    ultra_score = sum(results["ultra"].values())
    if args.disable_feature:
        print(f"Ultra features disabled for this ablation: {', '.join(args.disable_feature)}")
    print(f"Pass rate: High {high_score}/{len(results['high'])}; Ultra {ultra_score}/{len(results['ultra'])}")
    if ultra_score < high_score:
        print("Ultra regressed. Use per-feature ZENO_ULTRA_<FEATURE>=0 ablations before updating defaults.")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(run())
