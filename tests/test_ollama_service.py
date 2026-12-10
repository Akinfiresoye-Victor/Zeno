"""Tests for ZenoThistle's Ollama integration, hardware scanner, compatibility checks, and optimization."""

from zeno.ollama_service import (
    analyze_model_compatibility,
    check_model_install_readiness,
    compute_ollama_optimization_profile,
    get_scored_catalog,
    get_setup_guide,
    scan_system_specs,
)
from zeno.desktop_api import ZenoDesktopApi


def test_scan_system_specs_returns_valid_fields():
    specs = scan_system_specs()
    assert specs["ram_total_gb"] > 0
    assert specs["cpu_cores_physical"] >= 1
    assert specs["tier"] in {"ultra_low", "low", "mid", "high", "workstation"}
    assert isinstance(specs["tier_label"], str) and specs["tier_label"]


def test_heavy_model_warns_but_allows_proceed():
    low_laptop = {
        "ram_total_gb": 8.0,
        "ram_available_gb": 4.2,
        "gpu_vram_gb": 0.0,
        "has_dedicated_gpu": False,
        "tier": "low",
        "cpu_cores_physical": 4,
    }
    heavy_model = {
        "name": "llama3.1:70b",
        "size_bytes": int(40 * (1024 ** 3)),
        "parameter_size": "70B",
    }
    compat = analyze_model_compatibility(heavy_model, low_laptop)
    assert compat["status"] == "too_heavy"
    assert compat["severity"] == "critical"
    assert compat["can_proceed"] is True
    assert len(compat["recommendations"]) >= 1

    light_model = {
        "name": "qwen2.5:1.5b",
        "size_bytes": int(1.0 * (1024 ** 3)),
        "parameter_size": "1.5B",
    }
    light_compat = analyze_model_compatibility(light_model, low_laptop)
    assert light_compat["status"] == "optimal"
    assert light_compat["can_proceed"] is True


def test_optimization_profiles_differ_for_low_end_vs_workstation():
    low_laptop = {
        "ram_total_gb": 8.0,
        "ram_available_gb": 4.0,
        "gpu_vram_gb": 0.0,
        "has_dedicated_gpu": False,
        "tier": "low",
        "cpu_cores_physical": 4,
        "on_battery": False,
    }
    low_prof = compute_ollama_optimization_profile(low_laptop, auto_optimize=True)
    assert low_prof["profile_key"] in {"critical_saver", "low_end_optimized"}
    assert low_prof["recommended_perf_mode"] in {"low", "medium"}
    assert low_prof["app_tweaks"]["compact_system_prompt"] is True
    assert low_prof["app_tweaks"]["disable_background_memory_extraction"] is True
    assert low_prof["ollama_options"]["num_ctx"] <= 4096

    workstation = {
        "ram_total_gb": 64.0,
        "ram_available_gb": 50.0,
        "gpu_vram_gb": 24.0,
        "has_dedicated_gpu": True,
        "tier": "workstation",
        "cpu_cores_physical": 16,
        "on_battery": False,
    }
    high_prof = compute_ollama_optimization_profile(workstation, auto_optimize=True)
    assert high_prof["profile_key"] == "max_performance"
    assert high_prof["recommended_perf_mode"] == "ultra"
    assert high_prof["app_tweaks"]["compact_system_prompt"] is False
    assert high_prof["ollama_options"]["num_ctx"] >= 8192
    assert high_prof["ollama_options"].get("num_gpu") == -1


def test_setup_guide_and_desktop_api_scan():
    guide = get_setup_guide()
    assert len(guide["steps"]) == 4
    assert guide["starter_model"]

    api = ZenoDesktopApi()
    result = api.ollama_connect_and_scan({})
    assert result["ok"] is True
    assert "status" in result
    assert "specs" in result
    assert "optimization" in result
    assert "setupGuide" in result
    assert "catalog" in result
    assert len(result["catalog"]["recommended_top3"]) == 3


def test_performance_scores_and_catalog_ranking():
    laptop = {
        "ram_total_gb": 15.88,
        "ram_available_gb": 8.92,
        "gpu_vram_gb": 1.0,
        "has_dedicated_gpu": False,
        "tier": "mid",
        "cpu_cores_physical": 2,
    }
    catalog = get_scored_catalog(laptop)
    top3 = catalog["recommended_top3"]
    assert len(top3) == 3
    # Sorted descending by score
    scores = [m["score"] for m in catalog["all_models"]]
    assert scores == sorted(scores, reverse=True)
    # Top 3 should all be easy/optimal models with high scores
    assert all(m["status"] == "optimal" and m["score"] >= 70 for m in top3)
    # A 70B model on 15.88 GB RAM should score 0 (cannot run)
    impossible = next(m for m in catalog["all_models"] if m["name"] == "llama3.1:70b")
    assert impossible["score"] == 0


def test_check_model_install_readiness_validates_empty_and_heavy():
    api = ZenoDesktopApi()
    empty_res = api.ollama_check_install_readiness({"model": ""})
    assert empty_res["can_install"] is False

    # Direct function check with a tiny disk spec
    tiny_disk_specs = {
        "ram_total_gb": 16.0,
        "ram_available_gb": 10.0,
        "gpu_vram_gb": 0.0,
        "has_dedicated_gpu": False,
        "tier": "mid",
        "cpu_cores_physical": 4,
        "disk_free_gb": 0.5,
    }
    res = check_model_install_readiness("qwen2.5:7b", specs=tiny_disk_specs)
    # Either Ollama isn't running in test env or disk is too small — both block safely without raising
    assert res["can_install"] is False
    assert res["error"]


def test_tiered_orchestration_spread_from_low_to_ultra():
    from zeno.ollama_orchestrator import CONTEXT_BUCKETS

    mid_specs = {
        "ram_total_gb": 16.0,
        "ram_available_gb": 10.0,
        "gpu_vram_gb": 8.0,
        "has_dedicated_gpu": True,
        "tier": "mid",
        "cpu_cores_physical": 6,
        "on_battery": False,
    }
    low_p = compute_ollama_optimization_profile(mid_specs, auto_optimize=False, perf_mode_override="low")
    med_p = compute_ollama_optimization_profile(mid_specs, auto_optimize=False, perf_mode_override="medium")
    high_p = compute_ollama_optimization_profile(mid_specs, auto_optimize=False, perf_mode_override="high")
    ultra_p = compute_ollama_optimization_profile(mid_specs, auto_optimize=False, perf_mode_override="ultra")

    assert low_p["recommended_perf_mode"] == "low"
    assert med_p["recommended_perf_mode"] == "medium"
    assert high_p["recommended_perf_mode"] == "high"
    assert ultra_p["recommended_perf_mode"] == "ultra"

    # Low is still genuinely optimized (4K context, sticky routing, compaction, unload on switch)
    assert low_p["ollama_options"]["num_ctx"] == 4096
    assert low_p["orchestration"]["routing_mode"] == "heuristic_sticky"
    assert low_p["orchestration"]["unload_on_switch"] is True
    assert low_p["orchestration"]["warmup_on_select"] is False
    assert med_p["orchestration"]["warmup_on_select"] is True
    assert high_p["orchestration"]["max_continuations"] >= 3
    assert ultra_p["ollama_options"]["num_ctx"] >= high_p["ollama_options"]["num_ctx"]
    assert all(p["ollama_options"]["num_ctx"] in CONTEXT_BUCKETS for p in (low_p, med_p, high_p, ultra_p))


def test_orchestrator_routing_compaction_and_continuation():
    from zeno.ollama_orchestrator import (
        classify_prompt_route,
        compact_messages_with_hysteresis,
        compute_ollama_metrics,
        merge_continuation,
    )

    assert classify_prompt_route("implement a python function in app.py", last_route="chat") == "code"
    assert classify_prompt_route("now add error handling to it", last_route="code") == "code"
    assert classify_prompt_route("explain why this happens", last_route="code") == "chat"

    msgs = [{"role": "system", "content": "You are helpful."}]
    for i in range(12):
        msgs.append({"role": "user", "content": f"We must keep app.py offline. Turn {i} " + ("x" * 250)})
        msgs.append({"role": "assistant", "content": f"```python\nprint({i})\n```\nDone {i}."})

    compacted, did_compact, recap = compact_messages_with_hysteresis(msgs, num_ctx=2048, num_predict=512)
    assert did_compact is True
    assert "app.py" in recap
    assert "[python block omitted]" in recap
    assert len(compacted) < len(msgs)

    assert merge_continuation("hello world", "world!") == "hello world!"
    metrics = compute_ollama_metrics(
        {"load_duration": 500_000_000, "prompt_eval_count": 100, "prompt_eval_duration": 1_000_000_000, "eval_count": 50, "eval_duration": 2_000_000_000, "total_duration": 3_500_000_000, "done_reason": "stop"},
        num_ctx=4096,
    )
    assert metrics["prefill_tps"] == 100.0
    assert metrics["decode_tps"] == 25.0
    assert metrics["done_reason"] == "stop"
