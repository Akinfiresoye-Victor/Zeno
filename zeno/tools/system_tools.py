"""
System diagnostic and hardware status tools for Zeno.
Category: system_read

Optimized for ultra-low CPU and instant non-blocking execution.
"""

from __future__ import annotations

from datetime import datetime
import platform
import shutil
import sys
import time

try:
    import psutil
    # Pre-prime psutil.cpu_percent so subsequent non-blocking calls return immediate metrics
    psutil.cpu_percent(interval=None)
except ImportError:
    psutil = None

from zeno.settings import HOME_DIR

# ---------------------------------------------------------------------------
# Static system metrics (immutable during process lifecycle) cached once
# ---------------------------------------------------------------------------
_STATIC_OS_NAME = platform.system()
_STATIC_OS_RELEASE = platform.release()
_STATIC_OS_VERSION = platform.version()
_STATIC_PYTHON_VER = sys.version.split()[0]
_STATIC_BOOT_TIME: float = 0.0
if psutil is not None:
    try:
        _STATIC_BOOT_TIME = psutil.boot_time()
    except Exception:
        _STATIC_BOOT_TIME = 0.0

# ---------------------------------------------------------------------------
# Dynamic telemetry cache (1.5s TTL) to prevent repeated back-to-back polls
# from hammering the kernel or disk subsystems
# ---------------------------------------------------------------------------
_cached_telemetry: dict | None = None
_cached_telemetry_time: float = 0.0


def system_info() -> dict:
    """
    Get system telemetry including battery, non-blocking CPU percent, RAM usage,
    free disk space on home directory, uptime, operating system details, and Python version.

    Zero-blocking: psutil.cpu_percent(interval=None) returns instantly without sleeping.
    """
    global _cached_telemetry, _cached_telemetry_time

    now = time.monotonic()
    if _cached_telemetry is not None and (now - _cached_telemetry_time) < 1.5:
        # Return recent cache with updated timestamp
        cached_copy = dict(_cached_telemetry)
        cached_copy["timestamp"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        return cached_copy

    # Battery
    battery_info = "no battery"
    if psutil is not None:
        try:
            battery = psutil.sensors_battery()
            if battery is not None:
                plugged = "plugged in" if battery.power_plugged else "unplugged"
                battery_info = f"{round(battery.percent)}% ({plugged})"
        except Exception:
            battery_info = "unavailable"

    # Non-blocking CPU load calculation (0 ms delay instead of 1000 ms blocking sleep)
    cpu_percent = 0.0
    if psutil is not None:
        try:
            cpu_percent = round(psutil.cpu_percent(interval=None), 1)
        except Exception:
            cpu_percent = 0.0

    # RAM used and total in GB to 1 decimal place
    ram_used_gb = 0.0
    ram_total_gb = 0.0
    ram_percent = 0.0
    if psutil is not None:
        try:
            mem = psutil.virtual_memory()
            ram_used_gb = round(mem.used / (1024**3), 1)
            ram_total_gb = round(mem.total / (1024**3), 1)
            ram_percent = round(mem.percent, 1)
        except Exception:
            pass

    # Disk free space on user home folder in GB
    disk_free_gb = 0.0
    disk_total_gb = 0.0
    try:
        disk_usage = shutil.disk_usage(HOME_DIR)
        disk_free_gb = round(disk_usage.free / (1024**3), 1)
        disk_total_gb = round(disk_usage.total / (1024**3), 1)
    except Exception:
        pass

    # Uptime in hours and minutes computed from cached boot time
    uptime_hours = 0
    uptime_minutes = 0
    if _STATIC_BOOT_TIME > 0:
        uptime_seconds = int(time.time() - _STATIC_BOOT_TIME)
        uptime_hours = uptime_seconds // 3600
        uptime_minutes = (uptime_seconds % 3600) // 60

    result = {
        "os_name": _STATIC_OS_NAME,
        "os_version": f"{_STATIC_OS_RELEASE} ({_STATIC_OS_VERSION})",
        "python_version": _STATIC_PYTHON_VER,
        "battery": battery_info,
        "cpu_percent": cpu_percent,
        "ram_used_gb": ram_used_gb,
        "ram_total_gb": ram_total_gb,
        "ram_percent": ram_percent,
        "disk_free_gb": disk_free_gb,
        "disk_total_gb": disk_total_gb,
        "uptime": f"{uptime_hours} hours, {uptime_minutes} minutes",
        "timestamp": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
    }

    _cached_telemetry = result
    _cached_telemetry_time = now
    return result
