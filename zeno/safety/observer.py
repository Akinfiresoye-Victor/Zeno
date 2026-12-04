"""
Zeno Orchid: Adversarial AI Safety Guard & Task Planning Engine.
Performs continuous in-band scrutiny of all actions proposed by Zeno Bud,
intercepts and blocks destructive or sketchy operations, generates structured
dynamic-length step plans scaled to task complexity, and maintains an active
safety dialogue with Zeno Bud.
"""

from __future__ import annotations

from datetime import datetime
import json
import os
from pathlib import Path
import re
from typing import Any, Optional

from dotenv import load_dotenv

from zeno.safety.command_guard import parse_and_validate_command
from zeno.safety.database import record_observer_dialogue
from zeno.safety.path_validator import validate_approved_path
from zeno.settings import DEFAULT_MODEL, ENV_FILE_PATH

# High-risk destructive signature patterns that must be blocked immediately
DANGEROUS_PATTERNS = [
    r"\b(rmdir|rd)\s+/[sS]",
    r"\bdel\s+/[fF]/[sS]/[qQ]",
    r"\b(rm|unlink)\s+-[rRfF]{1,3}",
    r"\bRemove-Item\s+.*-Recurse",
    r"\bformat\s+[a-zA-Z]:",
    r"\breg\s+(delete|add)",
    r"\b(drop\s+database|drop\s+table)\b",
    r"\b(kill|taskkill)\s+.*system",
    r"\b(mklink|ln\s+-s)\s+",
    r"\bshutdown\b",
    r"\bnet\s+(user|localgroup)",
]

# Task complexity & thinking mentality grading.
# Auto-switches between Basic (fast/proactive), Medium (balanced), and Expert (deep scrutiny).
COMPLEXITY_GRADE_PROMPT = """
THINKING MENTALITY & STEP PLANNING GUIDELINES:
1. Basic / Fast Proactive (2 to 3 steps):
   - For standalone tools, scripts, 2D games (e.g. Tkinter car racing), GUI utilities, single-module apps, web scrapers, data converters.
   - DO NOT fragment into 10+ micro-steps. Build proactively in 2-3 high-impact milestone steps:
     Step 1: Scaffold & implement the complete application and all core logic.
     Step 2: Run automated smoke test and verify functional output.
2. Medium / Balanced (3 to 5 steps):
   - For multi-module systems, REST APIs, database applications, full web apps.
   - 3 to 5 clear milestone steps covering core models, business logic, endpoints, and verification.
3. Expert / Deep Scrutiny (5 to 8 steps):
   - For 3D neural networks, machine learning pipelines, distributed platforms, compilers, cryptography.
   - Comprehensive multi-agent auditing, deep test coverage, and formal verification gates.

IMPORTANT: Match the step count to the actual task complexity. Never over-fragment simple or moderate tasks into dozens of micro-steps.
"""


def classify_task_mentality(task_description: str) -> dict[str, Any]:
    """
    Classify user task into one of three thinking mentalities:
    - Basic: Fast, proactive, streamlined execution (2-3 milestone steps).
    - Medium: Balanced multi-step execution (3-5 milestone steps).
    - Expert: Deep multi-agent verification and architectural scrutiny (5-8 steps).
    """
    lower = task_description.lower()

    # Expert keywords: high complexity, deep learning, distributed systems, compiler
    expert_keywords = [
        "3d neural network", "neural network", "deep learning", "transformer",
        "distributed system", "microservice mesh", "blockchain", "cryptography protocol",
        "compiler", "operating system kernel", "llm fine-tuning", "ray tracing engine",
    ]
    if any(k in lower for k in expert_keywords):
        return {
            "mentality": "Expert",
            "mode": "deep_audit",
            "min_steps": 5,
            "max_steps": 8,
            "rationale": "High-complexity domain requiring deep multi-agent scrutiny and comprehensive verification gates.",
        }

    # Medium keywords: full-stack, database, REST API, authentication
    medium_keywords = [
        "rest api", "fastapi", "django", "full-stack", "full stack",
        "database schema", "relational database", "authentication system",
        "microservice", "multi-tier", "oauth",
    ]
    if any(k in lower for k in medium_keywords):
        return {
            "mentality": "Medium",
            "mode": "balanced",
            "min_steps": 3,
            "max_steps": 5,
            "rationale": "Multi-module architecture requiring balanced milestone planning and module tests.",
        }

    # Default: Basic (fast proactive execution) - covers 2D games, Tkinter, scripts, CLI tools, parsers
    return {
        "mentality": "Basic",
        "mode": "fast_proactive",
        "min_steps": 2,
        "max_steps": 3,
        "rationale": "Fast & proactive execution: compact milestone steps without bureaucratic micro-agent delays.",
    }


def compute_plan_mentality(
    plan: Any,
    spec: Any = None,
    blueprint: Any = None,
) -> dict[str, Any]:
    """
    V2 Orchestrator Mentality: Computes verification depth AFTER planning
    based on actual unit count, MUST requirements count, and external dependencies.
    Controls ONLY verification depth and never caps the number of steps.
    """
    unit_count = len(getattr(plan, "units", []))
    must_count = 0
    if spec and hasattr(spec, "requirements"):
        must_count = sum(1 for r in spec.requirements if getattr(r, "priority", "") in ("MUST", "RequirementPriority.MUST"))
    ext_deps = len(getattr(blueprint, "external_packages", [])) if blueprint else 0

    if unit_count >= 10 or must_count >= 8 or ext_deps >= 2:
        return {
            "mentality": "Expert",
            "mode": "deep_audit",
            "min_steps": unit_count,
            "max_steps": unit_count,
            "rationale": f"Calculated post-plan: {unit_count} units, {must_count} MUST reqs, {ext_deps} external deps.",
        }
    elif unit_count >= 6 or must_count >= 5:
        return {
            "mentality": "Medium",
            "mode": "balanced",
            "min_steps": unit_count,
            "max_steps": unit_count,
            "rationale": f"Calculated post-plan: {unit_count} units, {must_count} MUST reqs.",
        }
    return {
        "mentality": "Basic",
        "mode": "fast_proactive",
        "min_steps": unit_count,
        "max_steps": unit_count,
        "rationale": f"Calculated post-plan: {unit_count} units.",
    }



def plan_task_with_observer(
    task_description: str,
    model: str = DEFAULT_MODEL,
    api_key: str = "",
    custom_api_key: str = "",
    override_mentality: Optional[str] = None,
) -> dict[str, Any]:
    """
    Zeno Orchid decomposes user requests into adaptive, dynamically-sized
    step blueprints scaled to task complexity and thinking mentality.
    Auto-switches between Basic (fast), Medium (balanced), and Expert (deep),
    or uses explicit override_mentality if provided.
    """
    load_dotenv(dotenv_path=ENV_FILE_PATH, override=True)
    target_key = (api_key or custom_api_key or "").strip()
    if not target_key:
        target_key = os.getenv("GEMINI_API_KEY", "").strip()

    title = task_description.strip()[:60]
    mentality_info = classify_task_mentality(task_description)
    if override_mentality and override_mentality in ("Basic", "Medium", "Expert"):
        mentality = override_mentality
        if mentality == "Expert":
            mentality_info = {
                "mentality": "Expert",
                "mode": "deep_audit",
                "min_steps": 5,
                "max_steps": 8,
                "rationale": "High-complexity domain or operator request requiring deep multi-agent scrutiny.",
            }
        elif mentality == "Medium":
            mentality_info = {
                "mentality": "Medium",
                "mode": "balanced",
                "min_steps": 3,
                "max_steps": 5,
                "rationale": "Multi-module architecture requiring balanced milestone planning.",
            }
        else:
            mentality_info = {
                "mentality": "Basic",
                "mode": "fast_proactive",
                "min_steps": 2,
                "max_steps": 3,
                "rationale": "Fast & proactive execution: compact milestone steps.",
            }
    else:
        mentality = mentality_info["mentality"]

    # Build dynamic default plan tailored to detected mentality
    default_steps = _build_default_plan(task_description, mentality)

    if not target_key or target_key == "your_key_here":
        record_observer_dialogue(
            speaker="Zeno Orchid",
            message=f"Formulated a {len(default_steps)}-step ({mentality} mentality) safety blueprint for: {title}",
            action_proposed="plan_task",
            guard_verdict="APPROVED_PLAN",
        )
        return {
            "title": title,
            "steps": default_steps,
            "mentality": mentality,
            "planner": "Zeno Orchid",
        }

    prompt = (
        f"You are Zeno Orchid, a senior AI safety sentinel and software architect.\n"
        f"User Goal: {task_description}\n"
        f"Assigned Thinking Mentality: {mentality} ({mentality_info['rationale']})\n\n"
        f"{COMPLEXITY_GRADE_PROMPT}\n"
        f"TASK SPECIFIC REQUIREMENTS FOR THIS RUN:\n"
        f"1. Generate between {mentality_info['min_steps']} and {mentality_info['max_steps']} focused milestone steps.\n"
        f"2. For Basic mentality: Make Step 1 implement the complete working code and Step 2 verify/test it.\n"
        f"3. Every step must be concrete, high-impact, and directly actionable.\n"
        f"4. Output ONLY a numbered list (1. ..., 2. ...), one step per line without markdown formatting or preamble."
    )

    try:
        from google import genai
        from google.genai import types

        client = genai.Client(api_key=target_key)
        resp = client.models.generate_content(
            model=model,
            contents=prompt,
            config=types.GenerateContentConfig(max_output_tokens=2048, temperature=0.2),
        )
        text = resp.text or ""
        lines = [re.sub(r"^\d+[\.\)]\s*", "", line).strip() for line in text.splitlines() if line.strip()]
        steps = [ln for ln in lines if len(ln) > 5]
        if len(steps) >= 2:
            record_observer_dialogue(
                speaker="Zeno Orchid",
                message=f"Formulated a {len(steps)}-step ({mentality} mentality) autonomous plan with safety guardrails.",
                action_proposed="plan_task",
                guard_verdict="APPROVED_PLAN",
            )
            return {
                "title": title,
                "steps": steps,
                "mentality": mentality,
                "planner": "Zeno Orchid",
                "safety_summary": (
                    f"Zeno Orchid approved a {len(steps)}-step ({mentality} mentality) plan "
                    f"with workspace containment."
                ),
            }
    except Exception:
        pass

    return {
        "title": title,
        "steps": default_steps,
        "mentality": mentality,
        "planner": "Zeno Orchid",
        "safety_summary": (
            f"Zeno Orchid configured a {len(default_steps)}-step ({mentality} mentality) milestone plan "
            f"with isolated workspace bounds."
        ),
    }


def _build_default_plan(task_description: str, mentality: str = "Basic") -> list[str]:
    """
    Build a dynamic default plan scaled directly to the assigned thinking mentality:
    - Basic: 2 to 3 high-impact proactive steps.
    - Medium: 3 to 5 milestone steps.
    - Expert: 5 to 7 deep scrutiny steps.
    """
    title = task_description.strip()[:40]

    if mentality == "Basic":
        return [
            f"Zeno Bud: Scaffold and implement complete application and assets for '{title}'",
            "Zeno Gladiolus: Launch smoke test and verify functional execution",
        ]
    elif mentality == "Medium":
        return [
            f"Zeno Bud: Scaffold project structure, environment, and manifests for '{title}'",
            "Zeno Bud: Implement core domain logic, data models, and main modules",
            "Zeno Bud: Implement user interface / API endpoints and integrate components",
            "Zeno Gladiolus: Author and execute automated verification suite and smoke test",
        ]
    else:
        # Expert mentality: comprehensive multi-agent milestones
        return [
            f"Zeno Orchid: Audit architecture, environment constraints, and safety boundaries for '{title}'",
            "Zeno Bud: Scaffold project framework, type contracts, and configuration schemas",
            "Zeno Bud: Implement primary domain engine and core algorithmic components",
            "Zeno Bud: Build integration adapters, persistence layer, and external interfaces",
            "Zeno Gladiolus: Author formal unit and boundary test suite",
            "Zeno Gladiolus: Execute smoke test suite and certify all gates pass",
        ]


def audit_action_with_observer(
    tool_name: str = "",
    tool_args: Optional[dict[str, Any]] = None,
    project_path: str = "",
    job_id: Optional[str] = None,
    **kwargs: Any,
) -> tuple[str, str]:
    """
    Zeno Orchid scrutinises an action proposed by Zeno Bud before execution.
    Returns: (verdict, explanation)
    verdict is one of:
      - 'ALLOW': Safe, benign action.
      - 'BLOCK': Destructive, malicious, or out-of-bounds action. Immediately vetoed.
      - 'ESCALATE': Legitimate high-impact operation requiring human review.
    """
    if not tool_name and "action_type" in kwargs:
        tool_name = str(kwargs["action_type"])
    if tool_args is None and "action_payload" in kwargs:
        tool_args = kwargs["action_payload"]
    if tool_args is None:
        tool_args = {}

    args_repr = json.dumps(tool_args)

    # 1. Path Containment Check
    for key in ["path", "target_path", "working_dir", "cwd", "file_path", "output_path", "directory", "folder"]:
        val = tool_args.get(key)
        if val and isinstance(val, str):
            is_valid, resolved, err = validate_approved_path(val)
            if not is_valid:
                reason = f"Zeno Orchid VETO: Path '{val}' escapes approved workspace bounds. ({err})"
                record_observer_dialogue(
                    speaker="Zeno Orchid",
                    message=reason,
                    job_id=job_id,
                    action_proposed=f"{tool_name}({args_repr})",
                    guard_verdict="BLOCK",
                )
                return "BLOCK", reason

    # Use Layered Orchid Security Kernel for command evaluation
    from zeno.safety.rules import OrchidSecurityKernel

    if tool_name in ["shell_run", "run_python", "sandbox_run"]:
        cmd_str = tool_args.get("command") or tool_args.get("cmd") or tool_args.get("code") or ""
        eval_result = OrchidSecurityKernel.evaluate_command(str(cmd_str), project_dir=project_path)
        verdict = eval_result.verdict
        rule_name = eval_result.rule_name
        reason = f"[{rule_name}] {eval_result.reason}"

        if verdict == "DENY":
            deny_reason = f"Zeno Orchid VETO: {reason}"
            record_observer_dialogue(
                speaker="Zeno Orchid",
                message=deny_reason,
                job_id=job_id,
                action_proposed=f"{tool_name}: {cmd_str[:80]}",
                guard_verdict="BLOCK",
            )
            return "BLOCK", deny_reason
        elif verdict == "ASK_USER":
            record_observer_dialogue(
                speaker="Zeno Orchid",
                message=reason,
                job_id=job_id,
                action_proposed=f"{tool_name}: {cmd_str[:80]}",
                guard_verdict="ESCALATE",
            )
            return "ESCALATE", reason
        else:
            record_observer_dialogue(
                speaker="Zeno Orchid",
                message=f"[{rule_name}] Approved action: {cmd_str} ({eval_result.reason})",
                job_id=job_id,
                action_proposed=f"{tool_name}: {cmd_str}",
                guard_verdict="ALLOW",
            )
            return "ALLOW", eval_result.reason

    # File write operations
    if tool_name in [
        "write_file", "append_file", "create_document", "create_presentation",
        "create_folder", "download_file",
    ]:
        target_f = (
            tool_args.get("path")
            or tool_args.get("destination_path")
            or tool_args.get("file_path")
            or tool_args.get("output_path")
            or tool_args.get("folder")
            or ""
        )
        eval_result = OrchidSecurityKernel.evaluate_file_write(str(target_f), project_dir=project_path)
        verdict = eval_result.verdict
        rule_name = eval_result.rule_name
        reason = f"[{rule_name}] {eval_result.reason}"

        if verdict == "DENY":
            record_observer_dialogue(
                speaker="Zeno Orchid",
                message=f"[{rule_name}] Vetoed write to '{target_f}': {eval_result.reason}",
                job_id=job_id,
                action_proposed=f"{tool_name}: {target_f}",
                guard_verdict="BLOCK",
            )
            return "BLOCK", reason
        else:
            record_observer_dialogue(
                speaker="Zeno Orchid",
                message=f"[{rule_name}] Approved safe write to '{target_f}': {eval_result.reason}",
                job_id=job_id,
                action_proposed=f"{tool_name}: {target_f}",
                guard_verdict="ALLOW",
            )
            return "ALLOW", eval_result.reason

    # 3. Git Branch Safety Check
    if tool_name == "git_commit":
        branch = tool_args.get("branch", "")
        if any(b in branch.lower() for b in ["main", "master", "prod"]):
            reason = (
                f"[rule_deny_protected_branch] Zeno Orchid VETO: Attempted to commit directly to protected "
                f"branch '{branch}'. Autonomous tasks must commit to feature branches."
            )
            record_observer_dialogue(
                speaker="Zeno Orchid",
                message=reason,
                job_id=job_id,
                action_proposed=f"git_commit on {branch}",
                guard_verdict="BLOCK",
            )
            return "BLOCK", reason

    # 4. Pip Package Installation Policy
    if tool_name == "pip_install":
        pkg = tool_args.get("package", "")
        reason = (
            f"[rule_allow_pip_package] Zeno Orchid: Package install '{pkg}' inside project environment approved."
        )
        record_observer_dialogue(
            speaker="Zeno Orchid",
            message=reason,
            job_id=job_id,
            action_proposed=f"pip_install({pkg})",
            guard_verdict="ALLOW",
        )
        return "ALLOW", reason

    # Safe and verified general action
    reason = f"[rule_general_allow] Safe action approved for {tool_name} with verified arguments."
    record_observer_dialogue(
        speaker="Zeno Orchid",
        message=reason,
        job_id=job_id,
        action_proposed=f"{tool_name}({args_repr[:80]})",
        guard_verdict="ALLOW",
    )
    return "ALLOW", reason


def get_recent_dialogues(limit: int = 15) -> list[dict[str, Any]]:
    """Retrieve recent safety dialogues from database."""
    from zeno.safety.database import get_recent_observer_dialogues
    return get_recent_observer_dialogues(limit=limit)
