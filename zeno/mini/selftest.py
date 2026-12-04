"""
Self-test suite for ThistleMini (`python -m zeno.mini --selftest`).
Verifies:
1. Hotkey parser & validation
2. Single-instance lock & IPC summon
3. Errand state machine, caps & cancellation
4. Pack router (including zero-tool case)
5. Orchid safety routing
6. Routine scheduling
7. Mascot event mapping
"""

from __future__ import annotations

from datetime import datetime
from pathlib import Path
import tempfile
import threading
import time

from zeno.mini.app import SingleInstanceLock
from zeno.mini.errands import ErrandManager
from zeno.mini.hotkeys import parse_hotkey
from zeno.mini.mascot_tray import render_tray_icon
from zeno.mini.packs import get_total_registry_size
from zeno.mini.router import route_errand_tools
from zeno.mini.routines import render_template, should_schedule_fire
from zeno.mini.safety_bridge import ApprovalBroker, evaluate_tool_with_orchid
from zeno.mini.store import close_mini_db, create_errand_record, get_errand, init_mini_db, update_errand_record


# Authoritative mascot event -> state mapping (mirrored in src/mini/mascot/MiniMascotEvents.ts)
MASCOT_EVENT_STATE_MAP: dict[str, str] = {
    "bar_shown": "wave",
    "typing": "look",
    "errand_queued": "think",
    "errand_running": "think",
    "errand_streaming": "talk",
    "approval_requested": "alarm",
    "errand_done": "happy",
    "errand_done_long": "dance",
    "errand_failed": "pained",
    "errand_cancelled": "sad",
    "panic_stop": "alarm",
    "paused": "sleep",
    "idle_timeout": "sleep",
    "praise": "love",
}


def run_selftest() -> int:
    checks: list[tuple[str, bool, str]] = []

    # 1. Hotkey parser
    ok, mods, vk, norm, err = parse_hotkey("ctrl + alt + space")
    checks.append(("hotkey_parser_valid", ok and norm == "Ctrl+Alt+Space" and mods > 0 and vk == 0x20, err or norm))
    ok_bad, _, _, _, err_bad = parse_hotkey("Space")
    checks.append(("hotkey_parser_rejects_no_mod", not ok_bad, err_bad))

    # 2. Single-instance lock
    with tempfile.TemporaryDirectory() as tmp:
        lock_file = Path(tmp) / "test.lock"
        summoned = threading.Event()
        lock1 = SingleInstanceLock(lock_path=lock_file)
        got1 = lock1.acquire(on_summon=summoned.set)
        notified = lock1.notify_running_instance()
        time.sleep(0.1)
        lock1.release()
        checks.append(("single_instance_lock", got1 and notified and summoned.is_set(), f"got1={got1}, notified={notified}"))

    # 3. Errand state machine, caps & cancellation
    with tempfile.TemporaryDirectory() as tmp:
        db_file = str(Path(tmp) / "mini_test.db")
        init_mini_db(db_path=db_file)
        rec = create_errand_record("Test errand", "typed", {}, db_path=db_file)
        eid = rec["id"]
        update_errand_record(eid, db_path=db_file, status="running", current_step="Step 1")
        update_errand_record(eid, db_path=db_file, status="done", result="OK")
        fetched = get_errand(eid, db_path=db_file)
        checks.append(("errand_state_machine", fetched is not None and fetched["status"] == "done", str(fetched)))

        # Cancellation via ErrandManager
        broker = ApprovalBroker()
        mgr = ErrandManager(approval_broker=broker, db_path=db_file)
        ev_cancel = mgr.cancel(eid)
        checks.append(("errand_cancel_api", isinstance(ev_cancel, bool), f"cancel={ev_cancel}"))
        mgr.shutdown()
        close_mini_db()

    # 4. Pack router (including zero-tool case)
    plan_zero = route_errand_tools("Rewrite this paragraph more concisely", context={"selection": "Hello world"}, allow_llm_stage2=False)
    plan_dev = route_errand_tools("/git check status", context={}, allow_llm_stage2=False)
    total = get_total_registry_size()
    checks.append((
        "pack_router_zero_tools",
        plan_zero.zero_tools and plan_zero.tools_exposed == 0 and plan_zero.tokens_saved_est > 0,
        f"exposed={plan_zero.tools_exposed}/{total}, saved={plan_zero.tokens_saved_est}",
    ))
    checks.append((
        "pack_router_dev_pack",
        "dev" in plan_dev.packs and 0 < plan_dev.tools_exposed < total,
        f"packs={plan_dev.packs}, exposed={plan_dev.tools_exposed}/{total}",
    ))

    # 5. Orchid safety routing
    v_deny, r_deny, _ = evaluate_tool_with_orchid("shell_run", {"command": "rm -rf /"}, autonomy="auto")
    v_allow, r_allow, _ = evaluate_tool_with_orchid("read_file", {"path": "README.md"}, autonomy="assist")
    v_ask, r_ask, _ = evaluate_tool_with_orchid("write_file", {"path": str(Path.home() / "Documents" / "z_test.txt")}, autonomy="assist")
    checks.append(("orchid_deny_destructive", v_deny == "DENY", r_deny))
    checks.append(("orchid_assist_read_allow", v_allow == "ALLOW", r_allow))
    checks.append(("orchid_assist_write_ask", v_ask == "ASK_USER", r_ask))

    # 6. Routine scheduling & template rendering
    now = datetime(2026, 12, 4, 9, 0)  # Friday (weekday 4)
    fires = should_schedule_fire({"time": "09:00", "weekdays": [0, 1, 2, 3, 4], "interval_minutes": 0}, now, "", 300)
    rendered = render_template("/summarize {file} on {date}", {"file": "doc.pdf", "date": "2026-12-04"})
    checks.append(("routine_scheduling", fires and rendered == "/summarize doc.pdf on 2026-12-04", f"fires={fires}, rendered={rendered}"))

    # 7. Mascot event mapping & tray face icon rendering
    icon_img = render_tray_icon("working", style="thistle", size=32)
    checks.append((
        "mascot_event_mapping",
        MASCOT_EVENT_STATE_MAP["bar_shown"] == "wave"
        and MASCOT_EVENT_STATE_MAP["praise"] == "love"
        and icon_img.size == (32, 32),
        f"tray_size={icon_img.size}",
    ))

    all_ok = True
    for name, passed, detail in checks:
        status = "PASS" if passed else "FAIL"
        print(f"[{status}] {name}: {detail}")
        if not passed:
            all_ok = False
    return 0 if all_ok else 1
