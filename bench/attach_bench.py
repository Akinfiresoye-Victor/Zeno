#!/usr/bin/env python3
"""Compare all Zeno performance modes with a simulated streaming provider."""

from __future__ import annotations

import argparse
import json
import math
import statistics
import sys
import tempfile
import time
import uuid
from pathlib import Path
from typing import Callable

REPOSITORY_ROOT = Path(__file__).resolve().parents[1]
if str(REPOSITORY_ROOT) not in sys.path:
    sys.path.insert(0, str(REPOSITORY_ROOT))

from zeno import perf_mode
from zeno.projects.context import build_project_context
from zeno.projects.store import ProjectStore
from zeno.ultra import attachment_retrieval

CASES = ("one_file", "twenty_file_folder", "project_qa", "plain_chat")
MODES = ("low", "medium", "high", "ultra")
MODE_NOTES = {
    "low": "lite UI; reduced animations/polling; IDE disabled; original chat path",
    "medium": "lite UI; reduced animations/polling; IDE available; original chat path",
    "high": "full UI; standard polling; original chat path",
    "ultra": "High UI plus guarded attachment, retrieval, prompt, and provider optimizations",
}


class MockStreamingProvider:
    def __init__(self, first_byte_ms: float, per_1k_tokens_ms: float, chunk_ms: float) -> None:
        self.first_byte_seconds = max(0.0, first_byte_ms / 1000)
        self.per_1k_token_seconds = max(0.0, per_1k_tokens_ms / 1000)
        self.chunk_seconds = max(0.0, chunk_ms / 1000)

    def stream(self, prompt: str, on_token: Callable[[str], None]) -> tuple[float, float]:
        started = time.perf_counter()
        token_estimate = max(1, math.ceil(len(prompt) / 4))
        time.sleep(self.first_byte_seconds + (token_estimate / 1000) * self.per_1k_token_seconds)
        first_token_ms = (time.perf_counter() - started) * 1000
        for token in ("mock ", "stream ", "chunk ", "for ", "completion"):
            on_token(token)
            time.sleep(self.chunk_seconds)
        return first_token_ms, (time.perf_counter() - started) * 1000


def percentile(values: list[float], percentile_value: float) -> float:
    ordered = sorted(values)
    if len(ordered) == 1:
        return ordered[0]
    index = max(0, math.ceil(percentile_value * len(ordered)) - 1)
    return ordered[index]


def prepare_fixtures(root: Path) -> tuple[Path, Path, ProjectStore, str]:
    single_file = root / "single.txt"
    single_file.write_text("A small project note. " * 120, encoding="utf-8")
    folder = root / "folder"
    folder.mkdir()
    for index in range(20):
        extra = " The priority color is amber." if index == 13 else ""
        (folder / f"note_{index:02}.txt").write_text(
            f"Document {index}. " + ("routine planning details and status updates. " * 520) + extra,
            encoding="utf-8",
        )

    project_dir = root / "project-store"
    store = ProjectStore(project_dir)
    project = store.create_project({
        "name": "Benchmark project",
        "knowledge_mode": "retrieval",
        "use_global_memory": False,
    })
    knowledge = root / "project-knowledge.txt"
    knowledge.write_text("The service migration is scheduled for Thursday. " * 400, encoding="utf-8")
    store.add_knowledge({
        "project_id": project["id"],
        "kind": "file",
        "name": "migration-plan.txt",
        "source_path": str(knowledge),
        "stored_path": str(knowledge),
        "size": knowledge.stat().st_size,
        "token_estimate": 9000,
        "status": "indexed",
    })
    return single_file, folder, store, project["id"]


def build_prompt(
    case: str,
    mode: str,
    single_file: Path,
    folder: Path,
    store: ProjectStore,
    project_id: str,
) -> str:
    question = {
        "one_file": "What is in this note?",
        "twenty_file_folder": "What is the priority color?",
        "project_qa": "When is the service migration scheduled?",
        "plain_chat": "Give a concise greeting.",
    }[case]
    if case == "one_file":
        content = single_file.read_text(encoding="utf-8")
        if mode == "ultra":
            result = attachment_retrieval.prepare_turn(
                f"bench-{uuid.uuid4().hex}",
                question,
                [{"name": single_file.name, "type": "text/plain", "content": content}],
            )
            return question + "\n" + (result or {}).get("context", "") + content
        return question + "\n[Attached file]\n" + content
    if case == "twenty_file_folder":
        if mode == "ultra":
            manifest = attachment_retrieval.prepare_folder(str(folder))
            if not manifest.get("ok"):
                raise RuntimeError(manifest.get("error") or "Could not prepare benchmark folder.")
            result = attachment_retrieval.prepare_turn(
                f"bench-{uuid.uuid4().hex}",
                question,
                [{
                    "name": folder.name,
                    "type": "application/x-zeno-folder",
                    "folder_session_id": manifest["session_id"],
                }],
            )
            return question + "\n" + (result or {}).get("context", "")
        files = sorted(folder.glob("*.txt"))
        return question + "\n" + "\n".join(
            f"[Attached file: {path.name}]\n{path.read_text(encoding='utf-8')}"
            for path in files
        )
    if case == "project_qa":
        result = build_project_context(
            project_id,
            question,
            {"include_recent": False},
            store=store,
        )
        return question + "\n" + str(result.get("system_prompt_addendum") or "")
    return question


def run_case(
    case: str,
    mode: str,
    fixtures: tuple[Path, Path, ProjectStore, str],
    provider: MockStreamingProvider,
) -> dict[str, float]:
    perf_mode.set_mode(mode)
    started = time.perf_counter()
    prompt = build_prompt(case, mode, *fixtures)
    received: list[str] = []
    provider_ttft_ms, _provider_total_ms = provider.stream(prompt, received.append)
    total_ms = (time.perf_counter() - started) * 1000
    preparation_ms = total_ms - _provider_total_ms
    return {
        "time_to_first_token_ms": preparation_ms + provider_ttft_ms,
        "total_ms": total_ms,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runs", type=int, default=5)
    parser.add_argument("--first-byte-ms", type=float, default=120)
    parser.add_argument("--per-1k-tokens-ms", type=float, default=8)
    parser.add_argument("--chunk-ms", type=float, default=3)
    args = parser.parse_args()
    if args.runs < 1:
        parser.error("--runs must be at least one.")
    provider = MockStreamingProvider(args.first_byte_ms, args.per_1k_tokens_ms, args.chunk_ms)
    results: dict[str, dict[str, dict[str, float]]] = {}
    with tempfile.TemporaryDirectory(prefix="zeno-ultra-bench-") as directory:
        fixtures = prepare_fixtures(Path(directory))
        try:
            for case in CASES:
                results[case] = {}
                for mode in MODES:
                    samples = [
                        run_case(case, mode, fixtures, provider)
                        for _ in range(args.runs)
                    ]
                    results[case][mode] = {}
                    for metric in ("time_to_first_token_ms", "total_ms"):
                        values = [sample[metric] for sample in samples]
                        results[case][mode][f"{metric}_p50"] = round(statistics.median(values), 2)
                        results[case][mode][f"{metric}_p95"] = round(percentile(values, 0.95), 2)
                    attachment_retrieval.clear_sessions()
        finally:
            perf_mode.set_mode("high")
            attachment_retrieval.clear_sessions()
    print(json.dumps({
        "provider": "mock-streaming",
        "mode_notes": MODE_NOTES,
        "runs_per_case_and_mode": args.runs,
        "latency": {
            "first_byte_ms": args.first_byte_ms,
            "per_1k_prompt_tokens_ms": args.per_1k_tokens_ms,
            "chunk_ms": args.chunk_ms,
        },
        "results": results,
    }, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
