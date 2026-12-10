"""
Ollama Local AI Service, Hardware Scanner & Optimization Engine for ZenoThistle.

Handles:
- Detecting Ollama CLI & running daemon (plus starting it on demand)
- Scanning laptop/desktop hardware specs (CPU, RAM, GPU/VRAM, Disk, Battery)
- Retrieving installed Ollama models and analyzing hardware compatibility
- Recommending suitable models when a model is too heavy for the user's system
- Computing hardware-tailored Ollama & ZenoThistle optimization profiles
- Streaming model pulls (`ollama pull`) and OS-specific setup guidance
"""

from __future__ import annotations

import json
import logging
import os
import platform
import re
import shutil
import subprocess
import threading
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from typing import Any, Callable, Optional

import psutil

logger = logging.getLogger("zeno.ollama")

DEFAULT_OLLAMA_HOST = "http://127.0.0.1:11434"

# Unified catalog of popular Ollama models scored dynamically against the user's hardware
OLLAMA_MODEL_CATALOG: list[dict[str, Any]] = [
    {
        "name": "qwen2.5:0.5b",
        "size_gb": 0.4,
        "parameter_size": "0.5B",
        "role": "Ultra-light instant chat",
        "reason": "Tiny footprint; runs near-instantly even on 4 GB RAM laptops.",
    },
    {
        "name": "llama3.2:1b",
        "size_gb": 1.3,
        "parameter_size": "1B",
        "role": "Fast everyday assistant",
        "reason": "Crisp, responsive general Q&A with minimal RAM usage.",
    },
    {
        "name": "qwen2.5:1.5b",
        "size_gb": 1.0,
        "parameter_size": "1.5B",
        "role": "Snappy reasoning & study",
        "reason": "Strong instruction following in a ~1 GB footprint.",
    },
    {
        "name": "qwen2.5-coder:1.5b",
        "size_gb": 1.0,
        "parameter_size": "1.5B",
        "role": "Fast lightweight coder",
        "reason": "Quick code completions and fixes on CPU-only laptops.",
    },
    {
        "name": "deepseek-r1:1.5b",
        "size_gb": 1.1,
        "parameter_size": "1.5B",
        "role": "Compact step-by-step reasoning",
        "reason": "Lightweight reasoning model for math and logic.",
    },
    {
        "name": "gemma2:2b",
        "size_gb": 1.6,
        "parameter_size": "2B",
        "role": "Clean writing & Q&A",
        "reason": "Well-rounded 2B model that stays fast on 8–16 GB laptops.",
    },
    {
        "name": "llama3.2:3b",
        "size_gb": 2.0,
        "parameter_size": "3B",
        "role": "Balanced daily driver",
        "reason": "High quality and smooth speed across most modern laptops.",
    },
    {
        "name": "phi3.5:mini",
        "size_gb": 2.2,
        "parameter_size": "3.8B",
        "role": "Dense reasoning & summaries",
        "reason": "Strong analytical capability in a compact 3.8B package.",
    },
    {
        "name": "qwen2.5:7b",
        "size_gb": 4.7,
        "parameter_size": "7B",
        "role": "Strong reasoning & coding (7B)",
        "reason": "Great quality for 16 GB RAM or 6+ GB VRAM systems.",
    },
    {
        "name": "qwen2.5-coder:7b",
        "size_gb": 4.7,
        "parameter_size": "7B",
        "role": "Dedicated coding assistant",
        "reason": "Excellent code generation and debugging for Thistle IDE.",
    },
    {
        "name": "llama3.1:8b",
        "size_gb": 4.9,
        "parameter_size": "8B",
        "role": "High-quality general model",
        "reason": "Flagship 8B intelligence; shines with 8+ GB VRAM or 16+ GB RAM.",
    },
    {
        "name": "qwen2.5:14b",
        "size_gb": 9.0,
        "parameter_size": "14B",
        "role": "Deep reasoning & complex tasks",
        "reason": "Near-cloud accuracy; needs 16+ GB RAM or 12+ GB VRAM.",
    },
    {
        "name": "qwen2.5:32b",
        "size_gb": 19.8,
        "parameter_size": "32B",
        "role": "Workstation flagship (32B)",
        "reason": "Heavyweight reasoning requiring 28+ GB RAM/VRAM.",
    },
    {
        "name": "llama3.1:70b",
        "size_gb": 40.0,
        "parameter_size": "70B",
        "role": "Server-class 70B model",
        "reason": "Requires 48+ GB RAM/VRAM; unsuitable for standard laptops.",
    },
]

# Curated starter / fallback model catalog grouped by hardware tier
MODEL_RECOMMENDATIONS_BY_TIER: dict[str, list[dict[str, Any]]] = {
    "ultra_low": [
        {
            "name": "qwen2.5:0.5b",
            "size_gb": 0.4,
            "min_ram_gb": 2.0,
            "role": "Fastest ultra-light general chat",
            "reason": "Runs smoothly even on 4 GB RAM laptops with almost zero lag.",
        },
        {
            "name": "llama3.2:1b",
            "size_gb": 1.3,
            "min_ram_gb": 4.0,
            "role": "Lightweight everyday assistant",
            "reason": "Great balance of speed and coherence on constrained RAM.",
        },
        {
            "name": "qwen2.5:1.5b",
            "size_gb": 1.0,
            "min_ram_gb": 4.0,
            "role": "Sharp reasoning & coding on low RAM",
            "reason": "Strong instruction following in a ~1 GB footprint.",
        },
    ],
    "low": [
        {
            "name": "qwen2.5:1.5b",
            "size_gb": 1.0,
            "min_ram_gb": 4.0,
            "role": "Snappy everyday & study assistant",
            "reason": "Leaves plenty of RAM free for ZenoThistle and your browser.",
        },
        {
            "name": "gemma2:2b",
            "size_gb": 1.6,
            "min_ram_gb": 5.0,
            "role": "Clean writing & Q&A",
            "reason": "Very responsive on 8 GB laptops.",
        },
        {
            "name": "llama3.2:3b",
            "size_gb": 2.0,
            "min_ram_gb": 6.0,
            "role": "Capable all-rounder (3B)",
            "reason": "Strong quality while still fitting comfortably in 8 GB RAM.",
        },
    ],
    "mid": [
        {
            "name": "llama3.2:3b",
            "size_gb": 2.0,
            "min_ram_gb": 6.0,
            "role": "Ultra-fast daily driver",
            "reason": "Instant responses on 12–16 GB systems.",
        },
        {
            "name": "qwen2.5:7b",
            "size_gb": 4.7,
            "min_ram_gb": 10.0,
            "role": "Strong reasoning & coding (7B)",
            "reason": "Ideal sweet spot for 16 GB RAM or 6 GB VRAM.",
        },
        {
            "name": "qwen2.5-coder:7b",
            "size_gb": 4.7,
            "min_ram_gb": 10.0,
            "role": "Dedicated coding assistant",
            "reason": "Excellent code generation and debugging for Thistle IDE.",
        },
    ],
    "high": [
        {
            "name": "llama3.1:8b",
            "size_gb": 4.9,
            "min_ram_gb": 10.0,
            "role": "Fast high-quality general model",
            "reason": "Runs at full speed in 8+ GB VRAM or 24+ GB RAM.",
        },
        {
            "name": "qwen2.5:14b",
            "size_gb": 9.0,
            "min_ram_gb": 16.0,
            "role": "Deep reasoning & complex tasks",
            "reason": "High-accuracy local intelligence suited for your hardware.",
        },
        {
            "name": "qwen2.5-coder:14b",
            "size_gb": 9.0,
            "min_ram_gb": 16.0,
            "role": "Pro-grade local coding",
            "reason": "Handles multi-file edits and architecture cleanly.",
        },
    ],
    "workstation": [
        {
            "name": "qwen2.5:14b",
            "size_gb": 9.0,
            "min_ram_gb": 16.0,
            "role": "High-speed workstation daily driver",
            "reason": "Blazing fast with full GPU offload.",
        },
        {
            "name": "qwen2.5:32b",
            "size_gb": 19.8,
            "min_ram_gb": 28.0,
            "role": "Flagship local reasoning (32B)",
            "reason": "Near-cloud quality unlocked by your high-capacity hardware.",
        },
        {
            "name": "deepseek-r1:14b",
            "size_gb": 9.0,
            "min_ram_gb": 16.0,
            "role": "Step-by-step analytical reasoning",
            "reason": "Great for complex math, logic, and engineering.",
        },
    ],
}


def get_ollama_host() -> str:
    """Return the configured Ollama base URL without trailing slash."""
    raw = (os.getenv("OLLAMA_HOST") or os.getenv("ZENO_OLLAMA_HOST") or DEFAULT_OLLAMA_HOST).strip()
    if not raw.startswith("http://") and not raw.startswith("https://"):
        raw = f"http://{raw}"
    return raw.rstrip("/")


def detect_ollama_binary() -> Optional[str]:
    """Locate the Ollama CLI executable if installed."""
    found = shutil.which("ollama")
    if found:
        return found
    if os.name == "nt":
        candidates = [
            Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "Ollama" / "ollama.exe",
            Path(os.environ.get("ProgramFiles", "C:\\Program Files")) / "Ollama" / "ollama.exe",
        ]
        for cand in candidates:
            if cand.exists():
                return str(cand)
    elif platform.system() == "Darwin":
        for cand in [
            Path("/usr/local/bin/ollama"),
            Path("/opt/homebrew/bin/ollama"),
            Path("/Applications/Ollama.app/Contents/Resources/ollama"),
        ]:
            if cand.exists():
                return str(cand)
    else:
        for cand in [Path("/usr/local/bin/ollama"), Path("/usr/bin/ollama")]:
            if cand.exists():
                return str(cand)
    return None


def _http_get_json(url: str, timeout: float = 2.5) -> tuple[bool, Any, str]:
    try:
        req = urllib.request.Request(url, method="GET")
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return True, json.loads(raw) if raw.strip() else {}, ""
    except urllib.error.URLError as exc:
        return False, None, str(exc.reason or exc)
    except Exception as exc:
        return False, None, str(exc)


def check_ollama_service(host: Optional[str] = None, timeout: float = 2.5) -> dict[str, Any]:
    """Check whether Ollama is installed and whether its HTTP API is reachable."""
    base = (host or get_ollama_host()).rstrip("/")
    binary = detect_ollama_binary()
    ok_tags, tags_data, tags_err = _http_get_json(f"{base}/api/tags", timeout=timeout)
    version = ""
    if ok_tags:
        ok_ver, ver_data, _ = _http_get_json(f"{base}/api/version", timeout=1.5)
        if ok_ver and isinstance(ver_data, dict):
            version = str(ver_data.get("version") or "")
    return {
        "installed": bool(binary or ok_tags),
        "running": bool(ok_tags),
        "binary_path": binary or "",
        "version": version,
        "host": base,
        "model_count": len(tags_data.get("models") or []) if ok_tags and isinstance(tags_data, dict) else 0,
        "error": "" if ok_tags else tags_err,
    }


def _hidden_subprocess_kwargs(detached: bool = False) -> dict[str, Any]:
    """Return subprocess kwargs that prevent console/CMD window flashing on Windows."""
    if os.name != "nt":
        return {"start_new_session": detached}
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
    if detached:
        creationflags |= getattr(subprocess, "DETACHED_PROCESS", 0x00000008)
    startupinfo = subprocess.STARTUPINFO()
    startupinfo.dwFlags |= getattr(subprocess, "STARTF_USESHOWWINDOW", 0x00000001)
    startupinfo.wShowWindow = getattr(subprocess, "SW_HIDE", 0)
    return {
        "creationflags": creationflags,
        "startupinfo": startupinfo,
    }


def start_ollama_service(host: Optional[str] = None, wait_seconds: float = 10.0) -> dict[str, Any]:
    """Attempt to start `ollama serve` in the background and wait for it to respond."""
    status = check_ollama_service(host=host, timeout=1.5)
    if status["running"]:
        return {"ok": True, "already_running": True, **status}

    binary = status.get("binary_path") or detect_ollama_binary()
    if not binary:
        return {
            "ok": False,
            "error": "Ollama executable was not found on this machine. Please install Ollama first.",
            **status,
        }

    try:
        subprocess.Popen(
            [binary, "serve"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            stdin=subprocess.DEVNULL,
            **_hidden_subprocess_kwargs(detached=True),
        )
    except Exception as exc:
        return {"ok": False, "error": f"Could not launch Ollama service: {exc}", **status}

    deadline = time.monotonic() + max(2.0, wait_seconds)
    while time.monotonic() < deadline:
        time.sleep(0.5)
        current = check_ollama_service(host=host, timeout=1.5)
        if current["running"]:
            return {"ok": True, "already_running": False, **current}

    final_status = check_ollama_service(host=host, timeout=1.5)
    return {
        "ok": False,
        "error": "Ollama was launched but did not respond on port 11434 in time. Try opening the Ollama app directly.",
        **final_status,
    }


def _detect_gpu_specs() -> dict[str, Any]:
    """Best-effort GPU & VRAM detection (nvidia-smi + zero-subprocess Windows Registry fallback)."""
    # 1. Try nvidia-smi for accurate dedicated VRAM
    nvidia_smi = shutil.which("nvidia-smi")
    if nvidia_smi:
        try:
            out = subprocess.check_output(
                [nvidia_smi, "--query-gpu=name,memory.total,memory.free", "--format=csv,noheader,nounits"],
                timeout=2,
                stderr=subprocess.DEVNULL,
                stdin=subprocess.DEVNULL,
                text=True,
                **_hidden_subprocess_kwargs(detached=False),
            ).strip()
            if out:
                first = out.splitlines()[0].split(",")
                if len(first) >= 2:
                    name = first[0].strip()
                    total_mb = float(first[1].strip())
                    free_mb = float(first[2].strip()) if len(first) >= 3 else total_mb
                    return {
                        "gpu_name": name,
                        "gpu_vendor": "nvidia",
                        "gpu_vram_gb": round(total_mb / 1024.0, 2),
                        "gpu_vram_free_gb": round(free_mb / 1024.0, 2),
                        "has_dedicated_gpu": total_mb >= 2048,
                    }
        except Exception:
            pass

    # 2. Windows Registry display-adapter lookup (instant, zero CMD/PowerShell processes)
    if os.name == "nt":
        try:
            import winreg
            class_path = r"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}"
            best_name = ""
            best_vram = 0.0
            with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, class_path) as base_key:
                sub_count, _, _ = winreg.QueryInfoKey(base_key)
                for idx in range(sub_count):
                    sub_name = winreg.EnumKey(base_key, idx)
                    if not sub_name.isdigit():
                        continue
                    try:
                        with winreg.OpenKey(base_key, sub_name) as adapter_key:
                            desc, _ = winreg.QueryValueEx(adapter_key, "DriverDesc")
                            name = str(desc or "").strip()
                            if not name:
                                continue
                            ram_bytes = 0
                            for val_name in ("HardwareInformation.qwMemorySize", "HardwareInformation.MemorySize"):
                                try:
                                    raw_mem, _ = winreg.QueryValueEx(adapter_key, val_name)
                                    if isinstance(raw_mem, (int, float)):
                                        ram_bytes = int(raw_mem)
                                        break
                                    if isinstance(raw_mem, (bytes, bytearray)) and len(raw_mem) >= 4:
                                        ram_bytes = int.from_bytes(raw_mem[:8], "little")
                                        break
                                except OSError:
                                    continue
                            vram_gb = round(ram_bytes / (1024 ** 3), 2) if ram_bytes > 0 else 0.0
                            is_discrete = any(
                                k in name.lower()
                                for k in ("nvidia", "geforce", "rtx", "gtx", "radeon rx", "arc")
                            )
                            if not best_name or is_discrete or vram_gb > best_vram:
                                best_name = name
                                best_vram = vram_gb
                    except OSError:
                        continue
            if best_name:
                lower = best_name.lower()
                vendor = (
                    "nvidia" if "nvidia" in lower
                    else "amd" if ("amd" in lower or "radeon" in lower)
                    else "intel" if "intel" in lower
                    else "other"
                )
                return {
                    "gpu_name": best_name,
                    "gpu_vendor": vendor,
                    "gpu_vram_gb": best_vram,
                    "gpu_vram_free_gb": best_vram,
                    "has_dedicated_gpu": vendor in ("nvidia", "amd") and best_vram >= 3.5,
                }
        except Exception:
            pass

    # 3. Apple Silicon unified memory
    if platform.system() == "Darwin" and platform.machine() == "arm64":
        vm = psutil.virtual_memory()
        total_gb = round(vm.total / (1024 ** 3), 2)
        return {
            "gpu_name": "Apple Silicon Unified GPU",
            "gpu_vendor": "apple",
            "gpu_vram_gb": round(total_gb * 0.7, 2),
            "gpu_vram_free_gb": round((vm.available / (1024 ** 3)) * 0.7, 2),
            "has_dedicated_gpu": True,
        }

    return {
        "gpu_name": "Integrated / CPU only",
        "gpu_vendor": "none",
        "gpu_vram_gb": 0.0,
        "gpu_vram_free_gb": 0.0,
        "has_dedicated_gpu": False,
    }


def _classify_hardware_tier(ram_total_gb: float, vram_gb: float, has_dedicated_gpu: bool, physical_cores: int) -> tuple[str, str, str]:
    if ram_total_gb < 6.0 and not has_dedicated_gpu:
        return (
            "ultra_low",
            "Ultra-Light Laptop",
            f"{ram_total_gb:.1f} GB RAM, CPU-only — best suited for tiny 0.5B–1.5B quantized models with strict memory limits.",
        )
    if (ram_total_gb < 11.5 and vram_gb < 4.0) or (not has_dedicated_gpu and ram_total_gb < 10.0):
        return (
            "low",
            "Low-End / Everyday Laptop",
            f"{ram_total_gb:.1f} GB RAM, {physical_cores} cores — optimized for 1B–3B models with reduced context & lite UI.",
        )
    if (ram_total_gb >= 30.0 and vram_gb >= 12.0) or vram_gb >= 16.0:
        return (
            "workstation",
            "High-Power Workstation",
            f"{ram_total_gb:.1f} GB RAM & {vram_gb:.1f} GB VRAM — full GPU offload, large context windows, and max performance.",
        )
    if ram_total_gb >= 20.0 or vram_gb >= 8.0:
        return (
            "high",
            "Performance System",
            f"{ram_total_gb:.1f} GB RAM" + (f" & {vram_gb:.1f} GB VRAM" if vram_gb > 0 else "") + " — handles 7B–14B models smoothly at high speed.",
        )
    return (
        "mid",
        "Mid-Range Laptop",
        f"{ram_total_gb:.1f} GB RAM" + (f", {vram_gb:.1f} GB VRAM" if vram_gb > 0 else "") + " — balanced for 3B–8B models.",
    )


def scan_system_specs() -> dict[str, Any]:
    """Scan CPU, RAM, GPU/VRAM, disk, and battery to classify the user's machine."""
    vm = psutil.virtual_memory()
    ram_total_gb = round(vm.total / (1024 ** 3), 2)
    ram_available_gb = round(vm.available / (1024 ** 3), 2)

    physical_cores = psutil.cpu_count(logical=False) or os.cpu_count() or 2
    logical_cores = psutil.cpu_count(logical=True) or physical_cores
    cpu_model = platform.processor() or platform.machine() or "Unknown CPU"
    if os.name == "nt":
        try:
            import winreg
            key = winreg.OpenKey(
                winreg.HKEY_LOCAL_MACHINE,
                r"HARDWARE\DESCRIPTION\System\CentralProcessor\0",
            )
            val, _ = winreg.QueryValueEx(key, "ProcessorNameString")
            if val:
                cpu_model = str(val).strip()
        except Exception:
            pass

    gpu = _detect_gpu_specs()

    ollama_dir = Path.home() / ".ollama"
    disk_target = ollama_dir if ollama_dir.exists() else Path.home()
    try:
        disk_free_gb = round(psutil.disk_usage(str(disk_target)).free / (1024 ** 3), 1)
    except Exception:
        disk_free_gb = 0.0

    on_battery = False
    battery_percent: Optional[int] = None
    try:
        batt = psutil.sensors_battery()
        if batt is not None:
            on_battery = not bool(batt.power_plugged)
            battery_percent = int(round(batt.percent))
    except Exception:
        pass

    tier, tier_label, tier_summary = _classify_hardware_tier(
        ram_total_gb=ram_total_gb,
        vram_gb=float(gpu.get("gpu_vram_gb") or 0.0),
        has_dedicated_gpu=bool(gpu.get("has_dedicated_gpu")),
        physical_cores=physical_cores,
    )

    return {
        "os": platform.system(),
        "os_release": platform.release(),
        "cpu_model": cpu_model,
        "cpu_cores_physical": physical_cores,
        "cpu_cores_logical": logical_cores,
        "cpu_percent": psutil.cpu_percent(interval=0.1),
        "ram_total_gb": ram_total_gb,
        "ram_available_gb": ram_available_gb,
        "ram_percent": vm.percent,
        "disk_free_gb": disk_free_gb,
        "on_battery": on_battery,
        "battery_percent": battery_percent,
        **gpu,
        "tier": tier,
        "tier_label": tier_label,
        "tier_summary": tier_summary,
    }


def _parse_param_billions(param_str: str, model_name: str) -> Optional[float]:
    for text in (param_str or "", model_name or ""):
        m = re.search(r"(\d+(?:\.\d+)?)\s*[bB]\b", text)
        if m:
            try:
                return float(m.group(1))
            except ValueError:
                pass
    return None


def _estimate_power_score(param_b: Optional[float], estimated_ram_gb: float) -> int:
    """Grade model capability/intelligence (0–100) from parameter size."""
    b = param_b if param_b is not None else max(0.5, estimated_ram_gb * 1.1)
    if b <= 0.7:
        return 42
    if b <= 1.2:
        return 54
    if b <= 1.8:
        return 65
    if b <= 2.5:
        return 72
    if b <= 3.5:
        return 80
    if b <= 5.0:
        return 85
    if b <= 9.0:
        return 92
    if b <= 16.0:
        return 96
    return 99


def score_model_for_hardware(
    estimated_ram_gb: float,
    param_b: Optional[float],
    fits_in_vram: bool,
    specs: dict[str, Any],
) -> tuple[int, int, int, str]:
    """
    Compute a 0–100 combined score grading BOTH:
      1) Smoothness (how fast & comfortably it runs on this hardware)
      2) Power (model capability / intelligence)
    Returns (overall_score, smoothness_score, power_score, speed_label).
    - 0: Cannot run on this hardware (exceeds total memory capacity).
    - 100: High capability AND runs smoothly on your system.
    """
    ram_total = max(1.0, float(specs.get("ram_total_gb") or 8.0))
    ram_avail = max(0.5, float(specs.get("ram_available_gb") or ram_total * 0.6))
    vram_gb = float(specs.get("gpu_vram_gb") or 0.0)
    cores = max(1, int(specs.get("cpu_cores_physical") or 4))
    power_score = _estimate_power_score(param_b, estimated_ram_gb)

    # Hard impossibility check: if model needs more than ~102% of total RAM (and doesn't fit in VRAM)
    if not fits_in_vram and estimated_ram_gb > ram_total * 1.02:
        return 0, 0, power_score, "Cannot run (exceeds RAM)"

    # 1. Memory headroom score (0..60)
    if fits_in_vram:
        vram_ratio = estimated_ram_gb / max(1.0, vram_gb)
        mem_score = 60.0 - max(0.0, (vram_ratio - 0.35) * 18.0)
        mem_score = max(48.0, min(60.0, mem_score))
    else:
        ram_ratio = estimated_ram_gb / ram_total
        avail_ratio = estimated_ram_gb / ram_avail
        if ram_ratio <= 0.35:
            mem_score = 58.0 - (ram_ratio * 10.0)
        elif ram_ratio <= 0.55:
            mem_score = 54.0 - ((ram_ratio - 0.35) * 45.0)
        elif ram_ratio <= 0.80:
            mem_score = 45.0 - ((ram_ratio - 0.55) * 65.0)
        else:
            mem_score = max(5.0, 28.0 - ((ram_ratio - 0.80) * 110.0))
        if avail_ratio > 1.05:
            mem_score -= min(12.0, (avail_ratio - 1.05) * 15.0)
        mem_score = max(3.0, min(60.0, mem_score))

    # 2. Compute / speed score (0..40)
    effective_b = param_b if param_b is not None else max(1.0, estimated_ram_gb * 1.1)
    if fits_in_vram:
        if effective_b <= 4.0:
            speed_score = 40.0
        elif effective_b <= 9.0:
            speed_score = 37.0
        elif effective_b <= 16.0:
            speed_score = 32.0
        else:
            speed_score = 26.0
    else:
        core_factor = min(1.25, 0.75 + (cores / 12.0))
        if effective_b <= 1.2:
            raw_speed = 38.0
        elif effective_b <= 2.2:
            raw_speed = 35.0
        elif effective_b <= 4.0:
            raw_speed = 30.0
        elif effective_b <= 8.5:
            raw_speed = 20.0
        elif effective_b <= 14.5:
            raw_speed = 11.0
        else:
            raw_speed = 5.0
        speed_score = min(40.0, raw_speed * core_factor)

    smoothness_score = int(round(max(0.0, min(100.0, mem_score + speed_score))))

    # Blend Smoothness + Power:
    # - When smoothness >= 65 (runs easily), reward stronger models (65% smoothness + 35% power)
    # - When smoothness < 65 (tight/heavy), keep smoothness dominant (82% smoothness + 18% power)
    if smoothness_score >= 65:
        total_score = int(round(max(0.0, min(100.0, smoothness_score * 0.65 + power_score * 0.35))))
    else:
        total_score = int(round(max(1.0, min(68.0, smoothness_score * 0.82 + power_score * 0.18))))

    if smoothness_score == 0:
        speed_label = "Cannot run"
    elif smoothness_score >= 85:
        speed_label = "Very Fast (~20–45 tok/s)" if fits_in_vram else "Fast (~12–25 tok/s)"
    elif smoothness_score >= 70:
        speed_label = "Fast (~12–25 tok/s)" if fits_in_vram else "Smooth (~7–14 tok/s)"
    elif smoothness_score >= 45:
        speed_label = "Moderate (~4–8 tok/s)"
    elif smoothness_score >= 20:
        speed_label = "Slow (~1–3 tok/s)"
    else:
        speed_label = "Very Slow (<1 tok/s)"

    return total_score, smoothness_score, power_score, speed_label


def analyze_model_compatibility(
    model_info: dict[str, Any],
    specs: dict[str, Any],
    include_recommendations: bool = True,
) -> dict[str, Any]:
    """
    Evaluate whether an installed Ollama model can run safely on the scanned hardware.
    Always sets `can_proceed: True` so the user can override warnings if they choose.
    """
    name = str(model_info.get("name") or "")
    size_bytes = int(model_info.get("size_bytes") or model_info.get("size") or 0)
    size_gb = float(model_info.get("size_gb") or 0.0)
    if size_gb <= 0 and size_bytes > 0:
        size_gb = round(size_bytes / (1024 ** 3), 2)
    param_size = str(model_info.get("parameter_size") or "")
    param_b = _parse_param_billions(param_size, name)

    # Estimate runtime memory footprint: weights + KV cache + runtime overhead (~1.25x + 0.6 GB)
    if size_gb > 0:
        estimated_ram_gb = round(size_gb * 1.25 + 0.6, 2)
    elif param_b is not None:
        estimated_ram_gb = round(param_b * 0.72 + 0.6, 2)
    else:
        estimated_ram_gb = 3.0

    ram_total = float(specs.get("ram_total_gb") or 8.0)
    ram_avail = float(specs.get("ram_available_gb") or ram_total * 0.6)
    vram_gb = float(specs.get("gpu_vram_gb") or 0.0)
    has_gpu = bool(specs.get("has_dedicated_gpu"))

    fits_in_vram = has_gpu and vram_gb >= estimated_ram_gb
    score, smoothness_score, power_score, speed_label = score_model_for_hardware(
        estimated_ram_gb, param_b, fits_in_vram, specs
    )

    # Determine status tag
    if score == 0:
        status = "too_heavy"
        severity = "critical"
        headline = "Cannot run — exceeds system memory"
        explanation = (
            f"{name} needs ~{estimated_ram_gb:.1f} GB of memory, which exceeds your {ram_total:.1f} GB total RAM. "
            f"It is almost certain to fail or freeze your system, though you can still attempt it."
        )
    elif fits_in_vram or (estimated_ram_gb <= ram_total * 0.52 and score >= 65):
        status = "optimal"
        severity = "ok"
        headline = "Runs smoothly on your hardware"
        if fits_in_vram:
            explanation = (
                f"{name} needs ~{estimated_ram_gb:.1f} GB and fits inside your {vram_gb:.1f} GB GPU VRAM for fast local inference."
            )
        else:
            explanation = (
                f"{name} needs ~{estimated_ram_gb:.1f} GB, which fits comfortably in your {ram_total:.1f} GB system RAM."
            )
    elif estimated_ram_gb <= ram_total * 0.80 and estimated_ram_gb <= ram_avail + 2.5:
        status = "tight"
        severity = "warning"
        headline = "Tight fit — may run slowly or swap"
        explanation = (
            f"{name} requires ~{estimated_ram_gb:.1f} GB RAM/VRAM, while your system has {ram_total:.1f} GB total "
            f"({ram_avail:.1f} GB currently free). ZenoThistle will apply strict memory optimizations, or you can switch to a lighter model."
        )
    else:
        status = "too_heavy"
        severity = "critical"
        headline = "Too heavy for this system"
        explanation = (
            f"{name} needs ~{estimated_ram_gb:.1f} GB of memory, which exceeds what your {ram_total:.1f} GB RAM "
            f"({vram_gb:.1f} GB VRAM) system can comfortably handle. Running it may be extremely slow, freeze, or fail to load — "
            f"but you can still proceed if you want to try."
        )

    recommendations: list[dict[str, Any]] = []
    if include_recommendations and status in ("tight", "too_heavy"):
        catalog = get_scored_catalog(specs)
        recommendations = catalog["recommended_top3"]

    return {
        "status": status,  # optimal | tight | too_heavy
        "severity": severity,  # ok | warning | critical
        "score": score,
        "smoothness_score": smoothness_score,
        "power_score": power_score,
        "speed_label": speed_label,
        "estimated_ram_gb": estimated_ram_gb,
        "fits_in_vram": fits_in_vram,
        "headline": headline,
        "explanation": explanation,
        "can_proceed": True,
        "recommendations": recommendations,
    }


def get_scored_catalog(specs: dict[str, Any]) -> dict[str, Any]:
    """
    Score every model in `OLLAMA_MODEL_CATALOG` for the scanned hardware and sort
    highest score first.
    Returns:
      - `recommended_top3`: Top 3 models that can run easily (`optimal`)
      - `other_models`: All remaining catalog models sorted by score descending
      - `all_models`: Full sorted catalog
    """
    scored: list[dict[str, Any]] = []
    for entry in OLLAMA_MODEL_CATALOG:
        compat = analyze_model_compatibility(entry, specs, include_recommendations=False)
        scored.append({
            **entry,
            "score": compat["score"],
            "smoothness_score": compat["smoothness_score"],
            "power_score": compat["power_score"],
            "status": compat["status"],
            "speed_label": compat["speed_label"],
            "estimated_ram_gb": compat["estimated_ram_gb"],
        })

    scored.sort(key=lambda m: (-m["score"], m["size_gb"]))
    easy_models = [m for m in scored if m["status"] == "optimal" and m["score"] >= 65]
    recommended_top3 = easy_models[:3] if easy_models else scored[:3]
    top_names = {m["name"] for m in recommended_top3}
    other_models = [m for m in scored if m["name"] not in top_names]
    return {
        "recommended_top3": recommended_top3,
        "other_models": other_models,
        "all_models": scored,
    }


def list_installed_models(
    host: Optional[str] = None,
    specs: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    """Retrieve installed Ollama models and enrich each with compatibility analysis."""
    base = (host or get_ollama_host()).rstrip("/")
    ok, data, err = _http_get_json(f"{base}/api/tags", timeout=4.0)
    if not ok:
        return {"ok": False, "models": [], "error": err or "Could not reach Ollama."}

    active_specs = specs or scan_system_specs()
    raw_models = data.get("models") if isinstance(data, dict) else []
    models: list[dict[str, Any]] = []
    for item in raw_models or []:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or item.get("model") or "").strip()
        if not name:
            continue
        size_bytes = int(item.get("size") or 0)
        details = item.get("details") if isinstance(item.get("details"), dict) else {}
        info = {
            "name": name,
            "size_bytes": size_bytes,
            "size_gb": round(size_bytes / (1024 ** 3), 2) if size_bytes else 0.0,
            "modified_at": str(item.get("modified_at") or ""),
            "family": str(details.get("family") or ""),
            "parameter_size": str(details.get("parameter_size") or ""),
            "quantization_level": str(details.get("quantization_level") or ""),
        }
        info["compatibility"] = analyze_model_compatibility(info, active_specs)
        models.append(info)

    # Sort highest performance score first so the best-running models appear at the top
    models.sort(key=lambda m: (-int(m["compatibility"].get("score", 0)), m["size_bytes"]))
    return {"ok": True, "models": models, "error": ""}


def compute_ollama_optimization_profile(
    specs: dict[str, Any],
    model_info: Optional[dict[str, Any]] = None,
    auto_optimize: bool = True,
    perf_mode_override: Optional[str] = None,
) -> dict[str, Any]:
    """
    Compute hardware- and model-specific ZenoThistle + Ollama runtime settings
    spread across the 4 performance tiers (`low`, `medium`, `high`, `ultra`).
    - `low`: Smart RAM/CPU saver — still genuinely capable (bucketed 4K/2K ctx,
      sticky heuristic routing, 75%->50% hysteresis compaction, unload-on-switch).
    - `medium`: Balanced laptop mode — adds proactive warm-up & up to 2 continuations.
    - `high`: Full desktop/GPU mode — 8K-12K ctx, full GPU offload, 3 continuations.
    - `ultra`: Max workstation mode — 16K-32K ctx, 15m warm keep_alive, max history.
    """
    from zeno.ollama_orchestrator import pick_num_ctx_bucket

    tier = str(specs.get("tier") or "low")
    ram_total_gb = float(specs.get("ram_total_gb") or 8.0)
    physical_cores = max(1, int(specs.get("cpu_cores_physical") or 4))
    has_gpu = bool(specs.get("has_dedicated_gpu"))
    vram_gb = float(specs.get("gpu_vram_gb") or 0.0)
    on_battery = bool(specs.get("on_battery"))

    compat_status = "optimal"
    if model_info and isinstance(model_info.get("compatibility"), dict):
        compat_status = str(model_info["compatibility"].get("status") or "optimal")

    # Determine effective tier across (low, medium, high, ultra)
    valid_overrides = {"low", "medium", "high", "ultra"}
    override = (perf_mode_override or "").strip().lower()
    if override in valid_overrides and not auto_optimize:
        target_tier = override
    elif not auto_optimize:
        target_tier = "high"
    elif tier == "ultra_low" or compat_status == "too_heavy":
        target_tier = "low"
    elif tier == "low" or compat_status == "tight":
        target_tier = "low" if (ram_total_gb < 10.0 and not has_gpu) else "medium"
    elif tier == "mid":
        target_tier = "medium" if on_battery else "high"
    else:
        target_tier = "ultra" if (vram_gb >= 8.0 or ram_total_gb >= 24.0) else "high"

    if target_tier == "low":
        effective = "critical_saver" if (tier == "ultra_low" or compat_status == "too_heavy") else "low_end_optimized"
        desired_ctx = 2048 if (ram_total_gb < 7.5 or tier == "ultra_low") else 4096
        num_ctx = pick_num_ctx_bucket(desired_ctx, specs=specs, model_info=model_info, mode_cap=4096)
        num_predict = 1024 if num_ctx <= 2048 else 1536
        num_thread = max(2, min(physical_cores, 4))
        keep_alive = "90s" if on_battery else "3m"
        recommended_perf_mode = "low"
        max_history = 6
        max_output_tokens = num_predict
        max_file_chars = 8000
        compact_prompt = True
        disable_bg_memory = True
        ollama_opts: dict[str, Any] = {
            "num_ctx": num_ctx,
            "num_predict": num_predict,
            "num_thread": num_thread,
            "num_batch": 256,
            "temperature": 0.65,
            "repeat_penalty": 1.08,
            "use_mmap": True,
        }
        if has_gpu and vram_gb < 6.0:
            ollama_opts["low_vram"] = True
        orchestration = {
            "tier": "low",
            "routing_mode": "heuristic_sticky",
            "compaction_trigger_ratio": 0.75,
            "compaction_target_ratio": 0.50,
            "keep_recent_messages": 4,
            "output_reserve_ratio": 0.25,
            "warmup_on_select": False,
            "unload_on_switch": True,
            "max_continuations": 1,
            "calibrate_tokens": True,
            "track_metrics": True,
        }
        badges = [
            f"Context: {num_ctx} tokens",
            f"Threads: {num_thread}",
            "Sticky Routing + Compaction",
            "Compact Prompt",
            f"Keep-Alive: {keep_alive}",
        ]
        summary = (
            f"Low-tier Ollama optimization active: bucketed {num_ctx}-token context, "
            "sticky routing, 75%->50% hysteresis compaction, and automatic unload on model switch."
        )

    elif target_tier == "medium":
        effective = "low_end_optimized"
        desired_ctx = 4096 if on_battery else (8192 if ram_total_gb >= 12.0 else 4096)
        num_ctx = pick_num_ctx_bucket(desired_ctx, specs=specs, model_info=model_info, mode_cap=8192)
        num_predict = 2048
        num_thread = max(2, physical_cores - 1) if physical_cores > 2 else physical_cores
        keep_alive = "2m" if on_battery else "4m"
        recommended_perf_mode = "medium"
        max_history = 8
        max_output_tokens = num_predict
        max_file_chars = 12000
        compact_prompt = True
        disable_bg_memory = True
        ollama_opts = {
            "num_ctx": num_ctx,
            "num_predict": num_predict,
            "num_thread": num_thread,
            "num_batch": 512 if ram_total_gb >= 12.0 else 256,
            "temperature": 0.68,
            "repeat_penalty": 1.08,
            "use_mmap": True,
        }
        if has_gpu and vram_gb < 6.0:
            ollama_opts["low_vram"] = True
        elif has_gpu:
            ollama_opts["num_gpu"] = -1
        orchestration = {
            "tier": "medium",
            "routing_mode": "heuristic_sticky",
            "compaction_trigger_ratio": 0.75,
            "compaction_target_ratio": 0.50,
            "keep_recent_messages": 4,
            "output_reserve_ratio": 0.25,
            "warmup_on_select": True,
            "unload_on_switch": True,
            "max_continuations": 2,
            "calibrate_tokens": True,
            "track_metrics": True,
        }
        badges = [
            f"Context: {num_ctx} tokens",
            f"Threads: {num_thread}",
            "Warm-Up + Auto-Unload",
            "Hysteresis Compaction",
            f"Keep-Alive: {keep_alive}",
        ]
        summary = (
            f"Medium-tier Ollama optimization active: {num_ctx}-token sticky context, "
            "proactive warm-up, hysteresis compaction, and thermal-safe thread tuning."
        )

    elif target_tier == "high":
        effective = "balanced"
        desired_ctx = 12288 if (has_gpu and vram_gb >= 8.0 and ram_total_gb >= 16.0) else 8192
        num_ctx = pick_num_ctx_bucket(desired_ctx, specs=specs, model_info=model_info, mode_cap=16384)
        num_predict = 3072
        num_thread = physical_cores
        keep_alive = "3m" if on_battery else "5m"
        recommended_perf_mode = "high"
        max_history = 10
        max_output_tokens = num_predict
        max_file_chars = 18000
        compact_prompt = False
        disable_bg_memory = False
        ollama_opts = {
            "num_ctx": num_ctx,
            "num_predict": num_predict,
            "num_thread": num_thread,
            "num_batch": 512,
            "temperature": 0.7,
            "repeat_penalty": 1.06,
            "use_mmap": True,
        }
        if has_gpu:
            ollama_opts["num_gpu"] = -1
        orchestration = {
            "tier": "high",
            "routing_mode": "heuristic_sticky",
            "compaction_trigger_ratio": 0.75,
            "compaction_target_ratio": 0.45,
            "keep_recent_messages": 4,
            "output_reserve_ratio": 0.25,
            "warmup_on_select": True,
            "unload_on_switch": True,
            "max_continuations": 3,
            "calibrate_tokens": True,
            "track_metrics": True,
        }
        badges = [
            f"Context: {num_ctx} tokens",
            f"Threads: {num_thread}",
            "GPU Offload" if has_gpu else "CPU Balanced",
            "Warm-Up + Continuations",
            f"Keep-Alive: {keep_alive}",
        ]
        summary = (
            f"High-tier Ollama optimization active: {num_ctx}-token sticky context, "
            "full GPU offload, 75%->45% prefix-cache compaction, and auto-continuation."
        )

    else:  # ultra
        effective = "max_performance"
        desired_ctx = 32768 if (vram_gb >= 20.0 or ram_total_gb >= 48.0) else 16384
        num_ctx = pick_num_ctx_bucket(desired_ctx, specs=specs, model_info=model_info, mode_cap=32768)
        num_predict = 4096
        num_thread = physical_cores
        keep_alive = "5m" if on_battery else "15m"
        recommended_perf_mode = "ultra"
        max_history = 12
        max_output_tokens = num_predict
        max_file_chars = 24000
        compact_prompt = False
        disable_bg_memory = False
        ollama_opts = {
            "num_ctx": num_ctx,
            "num_predict": num_predict,
            "num_thread": num_thread,
            "num_batch": 512,
            "temperature": 0.7,
            "repeat_penalty": 1.05,
            "use_mmap": True,
        }
        if has_gpu:
            ollama_opts["num_gpu"] = -1
        orchestration = {
            "tier": "ultra",
            "routing_mode": "heuristic_sticky",
            "compaction_trigger_ratio": 0.75,
            "compaction_target_ratio": 0.45,
            "keep_recent_messages": 6,
            "output_reserve_ratio": 0.25,
            "warmup_on_select": True,
            "unload_on_switch": True,
            "max_continuations": 3,
            "calibrate_tokens": True,
            "track_metrics": True,
        }
        badges = [
            f"Context: {num_ctx} tokens",
            "Full GPU Offload" if has_gpu else f"{num_thread} Threads",
            "Ultra Performance",
            f"Keep-Alive: {keep_alive}",
        ]
        summary = (
            f"Ultra-tier Ollama optimization active: {num_ctx}-token sticky context, "
            "hot VRAM keep-alive, prefix-cache compaction, and max output budget."
        )

    return {
        "profile_key": effective,
        "auto_optimize": auto_optimize,
        "recommended_perf_mode": recommended_perf_mode,
        "keep_alive": keep_alive,
        "ollama_options": ollama_opts,
        "orchestration": orchestration,
        "app_tweaks": {
            "max_history_messages": max_history,
            "max_output_tokens": max_output_tokens,
            "max_file_read_chars": max_file_chars,
            "compact_system_prompt": compact_prompt,
            "disable_background_memory_extraction": disable_bg_memory,
        },
        "badges": badges,
        "summary": summary,
    }


def get_setup_guide(specs: Optional[dict[str, Any]] = None) -> dict[str, Any]:
    """Return a personalized step-by-step setup guide when Ollama is not installed or has no models."""
    active_specs = specs or scan_system_specs()
    catalog = get_scored_catalog(active_specs)
    recs = catalog["recommended_top3"]
    starter = recs[0]["name"] if recs else "qwen2.5:1.5b"

    os_name = platform.system()
    if os_name == "Windows":
        install_cmd = "winget install Ollama.Ollama"
        download_url = "https://ollama.com/download/windows"
    elif os_name == "Darwin":
        install_cmd = "brew install ollama"
        download_url = "https://ollama.com/download/mac"
    else:
        install_cmd = "curl -fsSL https://ollama.com/install.sh | sh"
        download_url = "https://ollama.com/download/linux"

    return {
        "os": os_name,
        "download_url": download_url,
        "install_command": install_cmd,
        "starter_model": starter,
        "recommendations": recs,
        "steps": [
            {
                "step": 1,
                "title": "Install Ollama on your computer",
                "detail": f"Download the installer from ollama.com or run `{install_cmd}` in your terminal.",
                "command": install_cmd,
            },
            {
                "step": 2,
                "title": "Start the Ollama background service",
                "detail": "Open the Ollama app once (or run `ollama serve`) so its local server listens on port 11434.",
                "command": "ollama serve",
            },
            {
                "step": 3,
                "title": f"Download a model suited for your {active_specs.get('tier_label', 'laptop')}",
                "detail": f"Based on your {active_specs.get('ram_total_gb', 8)} GB RAM, ZenoThistle recommends `{starter}`.",
                "command": f"ollama pull {starter}",
            },
            {
                "step": 4,
                "title": "Connect & Optimize in ZenoThistle",
                "detail": "Click 'Connect with Ollama' below. ZenoThistle will verify the service, scan your specs, and tune performance automatically.",
                "command": "",
            },
        ],
    }


def pull_model(
    model_name: str,
    host: Optional[str] = None,
    progress_callback: Optional[Callable[[dict[str, Any]], None]] = None,
) -> dict[str, Any]:
    """Pull an Ollama model via `/api/pull` with optional streaming progress updates."""
    model = (model_name or "").strip()
    if not model:
        return {"ok": False, "error": "Model name is required."}

    base = (host or get_ollama_host()).rstrip("/")
    payload = json.dumps({"name": model, "stream": True}).encode("utf-8")
    req = urllib.request.Request(
        f"{base}/api/pull",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        last_status = "Starting download..."
        with urllib.request.urlopen(req, timeout=600) as resp:
            for raw_line in resp:
                line = raw_line.decode("utf-8", errors="replace").strip()
                if not line:
                    continue
                try:
                    chunk = json.loads(line)
                except Exception:
                    continue
                if chunk.get("error"):
                    return {"ok": False, "error": str(chunk["error"])}
                status_text = str(chunk.get("status") or last_status)
                last_status = status_text
                total = int(chunk.get("total") or 0)
                completed = int(chunk.get("completed") or 0)
                percent = int(round((completed / total) * 100)) if total > 0 else None
                if progress_callback:
                    progress_callback(
                        {
                            "model": model,
                            "status": status_text,
                            "completed": completed,
                            "total": total,
                            "percent": percent,
                        }
                    )
        return {"ok": True, "model": model, "status": last_status}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


# ---------------------------------------------------------------------------
# Pre-Install Verification & Interactive Background Install Jobs
# ---------------------------------------------------------------------------
_install_jobs: dict[str, dict[str, Any]] = {}
_install_jobs_lock = threading.Lock()

_TERMINAL_PROMPT_RE = re.compile(
    r"(?:\[(?:y/n|Y/n|y/N|yes/no)\]|\((?:y/n|Y/n|y/N|yes/no)\)|do you (?:agree|want to continue|accept)|press enter to continue)",
    re.IGNORECASE,
)


def check_model_install_readiness(
    model_name: str,
    host: Optional[str] = None,
    specs: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    """
    Confirm with the local Ollama daemon and system specs whether `model_name`
    can be installed cleanly, and whether user confirmation is needed.
    """
    model = (model_name or "").strip()
    if model.lower().startswith("ollama:"):
        model = model[7:].strip()
    if not model:
        return {"ok": False, "can_install": False, "error": "Please enter a model name first."}

    base = (host or get_ollama_host()).rstrip("/")
    status = check_ollama_service(host=base, timeout=2.5)
    if not status["installed"]:
        return {
            "ok": False,
            "can_install": False,
            "model": model,
            "error": "Ollama is not installed on this computer yet. Install Ollama first.",
        }
    if not status["running"]:
        started = start_ollama_service(host=base, wait_seconds=8.0)
        if not started.get("running"):
            return {
                "ok": False,
                "can_install": False,
                "model": model,
                "error": started.get("error") or "Ollama service is not running and could not be started.",
            }

    active_specs = specs or scan_system_specs()
    listed = list_installed_models(host=base, specs=active_specs)
    installed_names = {m["name"] for m in (listed.get("models") or [])}
    already_installed = model in installed_names or f"{model}:latest" in installed_names

    catalog_entry = next((c for c in OLLAMA_MODEL_CATALOG if c["name"] == model), None)
    if catalog_entry:
        est_size_gb = float(catalog_entry["size_gb"])
        param_str = str(catalog_entry.get("parameter_size") or "")
    else:
        param_b = _parse_param_billions("", model)
        est_size_gb = round(param_b * 0.62, 2) if param_b else 2.5
        param_str = f"{param_b}B" if param_b else ""

    disk_free_gb = float(active_specs.get("disk_free_gb") or 0.0)
    compat = analyze_model_compatibility(
        {"name": model, "size_gb": est_size_gb, "parameter_size": param_str},
        active_specs,
        include_recommendations=False,
    )

    if disk_free_gb > 0 and disk_free_gb < est_size_gb * 1.15:
        return {
            "ok": True,
            "can_install": False,
            "already_installed": already_installed,
            "model": model,
            "estimated_size_gb": est_size_gb,
            "disk_free_gb": disk_free_gb,
            "compatibility": compat,
            "error": f"Not enough free disk space: {model} needs ~{est_size_gb:.1f} GB, but only {disk_free_gb:.1f} GB is free.",
        }

    needs_confirm = compat["status"] in ("tight", "too_heavy")
    confirm_reason = compat["explanation"] if needs_confirm else (
        f"Ready to download {model} (~{est_size_gb:.1f} GB). {disk_free_gb:.1f} GB disk space free."
    )

    return {
        "ok": True,
        "can_install": True,
        "already_installed": already_installed,
        "needs_confirmation": needs_confirm,
        "confirmation_reason": confirm_reason,
        "model": model,
        "estimated_size_gb": est_size_gb,
        "disk_free_gb": disk_free_gb,
        "compatibility": compat,
        "error": "",
    }


def _snapshot_job(job: dict[str, Any]) -> dict[str, Any]:
    return {
        "job_id": job["job_id"],
        "kind": job["kind"],
        "target": job["target"],
        "status": job["status"],
        "stage": job["stage"],
        "percent": job["percent"],
        "completed_bytes": job["completed_bytes"],
        "total_bytes": job["total_bytes"],
        "logs": list(job["logs"][-25:]),
        "prompt": job["prompt"],
        "error": job["error"],
    }


def get_install_job_status(job_id: str) -> dict[str, Any]:
    with _install_jobs_lock:
        job = _install_jobs.get(job_id)
        if not job:
            return {"ok": False, "error": "Install job not found."}
        return {"ok": True, **_snapshot_job(job)}


def respond_install_job_prompt(job_id: str, answer: str) -> dict[str, Any]:
    """Send a user's Yes/No response from the ZenoThistle UI to a waiting terminal job."""
    with _install_jobs_lock:
        job = _install_jobs.get(job_id)
        if not job:
            return {"ok": False, "error": "Install job not found."}
        proc = job.get("_proc")
        norm = (answer or "").strip()
        job["logs"].append(f"> {norm}")
        job["prompt"] = None
        if proc is not None and proc.stdin is not None:
            try:
                proc.stdin.write(norm + "\n")
                proc.stdin.flush()
                return {"ok": True, **_snapshot_job(job)}
            except Exception as exc:
                job["status"] = "error"
                job["error"] = f"Could not send response to installer: {exc}"
                return {"ok": False, "error": job["error"], **_snapshot_job(job)}
        return {"ok": True, **_snapshot_job(job)}


def cancel_install_job(job_id: str) -> dict[str, Any]:
    with _install_jobs_lock:
        job = _install_jobs.get(job_id)
        if not job:
            return {"ok": False, "error": "Install job not found."}
        job["_cancelled"] = True
        job["status"] = "cancelled"
        job["stage"] = "Cancelled by user."
        job["prompt"] = None
        proc = job.get("_proc")
        if proc is not None:
            try:
                proc.terminate()
            except Exception:
                pass
        return {"ok": True, **_snapshot_job(job)}


def start_model_install_job(model_name: str, host: Optional[str] = None) -> dict[str, Any]:
    """Start a non-blocking background model download via Ollama `/api/pull`."""
    model = (model_name or "").strip()
    if model.lower().startswith("ollama:"):
        model = model[7:].strip()
    if not model:
        return {"ok": False, "error": "Model name is required."}

    base = (host or get_ollama_host()).rstrip("/")
    job_id = f"pull-{uuid.uuid4().hex[:10]}"
    job: dict[str, Any] = {
        "job_id": job_id,
        "kind": "model",
        "target": model,
        "status": "downloading",
        "stage": f"Connecting to Ollama to pull {model}...",
        "percent": 0,
        "completed_bytes": 0,
        "total_bytes": 0,
        "logs": [f"Starting download for {model} via {base}..."],
        "prompt": None,
        "error": "",
        "_cancelled": False,
        "_proc": None,
    }
    with _install_jobs_lock:
        _install_jobs[job_id] = job

    def _worker() -> None:
        payload = json.dumps({"name": model, "stream": True}).encode("utf-8")
        req = urllib.request.Request(
            f"{base}/api/pull",
            data=payload,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            last_logged_stage = ""
            with urllib.request.urlopen(req, timeout=1200) as resp:
                for raw_line in resp:
                    with _install_jobs_lock:
                        if job["_cancelled"]:
                            return
                    line = raw_line.decode("utf-8", errors="replace").strip()
                    if not line:
                        continue
                    try:
                        chunk = json.loads(line)
                    except Exception:
                        continue
                    if chunk.get("error"):
                        with _install_jobs_lock:
                            job["status"] = "error"
                            job["error"] = str(chunk["error"])
                            job["stage"] = "Download failed."
                            job["logs"].append(f"Error: {chunk['error']}")
                        return
                    status_text = str(chunk.get("status") or "Downloading...")
                    total = int(chunk.get("total") or 0)
                    completed = int(chunk.get("completed") or 0)
                    percent = int(round((completed / total) * 100)) if total > 0 else job["percent"]
                    with _install_jobs_lock:
                        job["stage"] = status_text
                        if total > 0:
                            job["total_bytes"] = total
                            job["completed_bytes"] = completed
                            job["percent"] = max(0, min(100, percent))
                        if status_text != last_logged_stage and not status_text.startswith("pulling "):
                            job["logs"].append(status_text)
                            last_logged_stage = status_text
            with _install_jobs_lock:
                if not job["_cancelled"]:
                    job["status"] = "done"
                    job["percent"] = 100
                    job["stage"] = f"{model} is installed and ready."
                    job["logs"].append(f"Successfully installed {model}.")
        except Exception as exc:
            with _install_jobs_lock:
                if not job["_cancelled"]:
                    job["status"] = "error"
                    job["error"] = str(exc)
                    job["stage"] = "Download failed."
                    job["logs"].append(f"Error: {exc}")

    threading.Thread(target=_worker, name=f"zeno-ollama-{job_id}", daemon=True).start()
    return {"ok": True, **_snapshot_job(job)}


def start_app_install_job() -> dict[str, Any]:
    """
    Install the Ollama application itself in the background without opening a CMD window,
    surfacing any interactive terminal Yes/No prompts directly in ZenoThistle.
    """
    os_name = platform.system()
    if os_name == "Windows":
        winget = shutil.which("winget")
        if not winget:
            return {
                "ok": False,
                "error": "winget is not available on this Windows PC. Please use the Download Ollama button.",
            }
        cmd = [winget, "install", "--id", "Ollama.Ollama", "-e"]
    elif os_name == "Darwin":
        brew = shutil.which("brew")
        if not brew:
            return {"ok": False, "error": "Homebrew is not installed. Please use the Download Ollama button."}
        cmd = [brew, "install", "ollama"]
    else:
        return {"ok": False, "error": "Automatic install is supported on Windows/macOS. Use the curl command in the guide."}

    job_id = f"app-{uuid.uuid4().hex[:10]}"
    job: dict[str, Any] = {
        "job_id": job_id,
        "kind": "app",
        "target": "Ollama",
        "status": "downloading",
        "stage": "Launching Ollama installer...",
        "percent": 15,
        "completed_bytes": 0,
        "total_bytes": 0,
        "logs": [f"Running: {' '.join(cmd)}"],
        "prompt": None,
        "error": "",
        "_cancelled": False,
        "_proc": None,
    }
    with _install_jobs_lock:
        _install_jobs[job_id] = job

    def _worker() -> None:
        try:
            proc = subprocess.Popen(
                cmd,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                bufsize=1,
                **_hidden_subprocess_kwargs(detached=False),
            )
            with _install_jobs_lock:
                job["_proc"] = proc

            buf = ""
            assert proc.stdout is not None
            while True:
                ch = proc.stdout.read(1)
                if ch == "" and proc.poll() is not None:
                    break
                if not ch:
                    continue
                if ch in ("\n", "\r"):
                    line = buf.strip()
                    buf = ""
                    if line:
                        with _install_jobs_lock:
                            job["logs"].append(line)
                            job["stage"] = line[:90]
                            pct_m = re.search(r"(\d{1,3})\s*%", line)
                            if pct_m:
                                job["percent"] = max(15, min(95, int(pct_m.group(1))))
                else:
                    buf += ch
                    if _TERMINAL_PROMPT_RE.search(buf):
                        prompt_text = buf.strip()
                        buf = ""
                        with _install_jobs_lock:
                            job["status"] = "needs_confirm"
                            job["logs"].append(prompt_text)
                            job["prompt"] = {
                                "id": f"p-{uuid.uuid4().hex[:6]}",
                                "message": prompt_text,
                                "options": ["Y", "N"],
                            }

            rc = proc.wait()
            with _install_jobs_lock:
                job["_proc"] = None
                if job["_cancelled"]:
                    return
                if rc == 0:
                    job["status"] = "done"
                    job["percent"] = 100
                    job["stage"] = "Ollama installed successfully."
                else:
                    job["status"] = "error"
                    job["error"] = f"Installer exited with code {rc}."
                    job["stage"] = "Installation failed."
        except Exception as exc:
            with _install_jobs_lock:
                job["_proc"] = None
                if not job["_cancelled"]:
                    job["status"] = "error"
                    job["error"] = str(exc)
                    job["stage"] = "Installation failed."

    threading.Thread(target=_worker, name=f"zeno-ollama-{job_id}", daemon=True).start()
    return {"ok": True, **_snapshot_job(job)}
