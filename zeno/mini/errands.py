"""
Errand Queue and Worker Pool for ThistleMini (Phase 3).
Max 2 concurrent workers, cancellation tokens, daily token cap check,
restart recovery, and fire-and-forget event emission.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import logging
import threading
from typing import Any, Callable, Optional

from zeno.mini.engine import ErrandCancelled, execute_errand
from zeno.mini.safety_bridge import ApprovalBroker
from zeno.mini.settings_mini import load_mini_settings
from zeno.mini.store import (
    create_errand_record,
    get_errand,
    get_usage_stats,
    list_errands,
    mark_interrupted_errands,
    record_daily_usage,
    update_errand_record,
)

logger = logging.getLogger("zeno.mini.errands")

MAX_CONCURRENT_WORKERS = 2


class ErrandManager:
    """Manages errand lifecycle, concurrency pool, cancellation, and events."""

    def __init__(
        self,
        approval_broker: ApprovalBroker,
        on_event: Optional[Callable[[str, dict[str, Any]], None]] = None,
        on_notify: Optional[Callable[[str, str], None]] = None,
        db_path: Optional[str] = None,
    ) -> None:
        self._broker = approval_broker
        self._on_event = on_event
        self._on_notify = on_notify
        self._db_path = db_path
        self._pool = ThreadPoolExecutor(max_workers=MAX_CONCURRENT_WORKERS, thread_name_prefix="MiniErrand")
        self._lock = threading.Lock()
        self._cancel_events: dict[str, threading.Event] = {}
        self._active_ids: set[str] = set()
        self._shutdown = False

    def recover_on_startup(self) -> int:
        return mark_interrupted_errands()

    def active_count(self) -> int:
        with self._lock:
            return len(self._active_ids)

    def submit(
        self,
        text: str,
        source: str = "typed",
        context: Optional[dict[str, Any]] = None,
        transient_context: Optional[str] = None,
    ) -> dict[str, Any]:
        settings = load_mini_settings()
        stored_context = dict(context or {})
        if settings.get("paused"):
            rec = create_errand_record(text, source, stored_context)
            rec = update_errand_record(
                rec["id"],
                status="failed",
                current_step="Paused",
                error="ThistleMini is currently paused. Resume to run errands.",
                finished_at=datetime.now().isoformat(),
            ) or rec
            self._emit("errand_updated", rec)
            return rec

        # Daily token cap check
        cap = int(settings.get("daily_token_cap", 250000) or 250000)
        stats = get_usage_stats()
        if cap > 0 and stats.get("today_tokens_used", 0) >= cap:
            rec = create_errand_record(text, source, stored_context)
            rec = update_errand_record(
                rec["id"],
                status="failed",
                current_step="Daily token cap reached",
                error=f"Daily token cap ({cap:,}) reached.",
                finished_at=datetime.now().isoformat(),
            ) or rec
            self._emit("errand_updated", rec)
            return rec

        rec = create_errand_record(text, source, stored_context)
        eid = rec["id"]
        runtime_context = dict(stored_context)
        if transient_context:
            runtime_context["_recent_conversation"] = transient_context
        cancel_ev = threading.Event()
        with self._lock:
            self._cancel_events[eid] = cancel_ev
            self._active_ids.add(eid)

        self._emit("errand_created", rec)
        self._pool.submit(self._run_worker, eid, text, runtime_context, cancel_ev)
        return rec

    def _run_worker(
        self,
        errand_id: str,
        text: str,
        context: dict[str, Any],
        cancel_ev: threading.Event,
    ) -> None:
        try:
            if cancel_ev.is_set() or self._shutdown:
                self._mark_cancelled(errand_id)
                return

            rec = update_errand_record(
                errand_id,
                status="running",
                current_step="Starting...",
                started_at=datetime.now().isoformat(),
            )
            if rec:
                self._emit("errand_updated", rec)

            def _on_step(step_text: str) -> None:
                updated = update_errand_record(errand_id, current_step=step_text)
                if updated:
                    self._emit("errand_updated", updated)

            def _on_approval(payload: dict[str, Any]) -> None:
                updated = update_errand_record(
                    errand_id,
                    status="needs_approval",
                    current_step=f"Needs approval: {payload.get('tool_name', '')}",
                )
                if updated:
                    self._emit("errand_updated", updated)
                self._emit("approval_requested", payload)
                if self._on_notify:
                    self._on_notify("Approval needed", payload.get("summary", "Confirm action"))

            res = execute_errand(
                errand_id=errand_id,
                prompt=text,
                context=context,
                cancel_event=cancel_ev,
                approval_broker=self._broker,
                on_step=_on_step,
                on_approval_needed=_on_approval,
            )

            if cancel_ev.is_set():
                self._mark_cancelled(errand_id)
                return

            in_tok = int(res.get("tokens_in", 0) or 0)
            out_tok = int(res.get("tokens_out", 0) or 0)
            saved_est = int(res.get("tokens_saved_est", 0) or 0)
            record_daily_usage(in_tok + out_tok, saved_est, errands_run=1)

            done_rec = update_errand_record(
                errand_id,
                status="done",
                current_step="Done",
                result=str(res.get("result", "")),
                artifacts=res.get("artifacts", []),
                model_used=str(res.get("model_used", "")),
                tokens_in=in_tok,
                tokens_out=out_tok,
                tool_count=int(res.get("tool_count", 0) or 0),
                tools_exposed=int(res.get("tools_exposed", 0) or 0),
                tools_total=int(res.get("tools_total", 0) or 0),
                tokens_saved_est=saved_est,
                finished_at=datetime.now().isoformat(),
            )
            if done_rec:
                self._emit("errand_updated", done_rec)
                if self._on_notify:
                    one_line = (done_rec.get("result") or "Completed").splitlines()[0][:120]
                    self._on_notify("Errand done", one_line)

        except ErrandCancelled:
            self._mark_cancelled(errand_id)
        except Exception as exc:
            logger.exception("Errand %s failed: %s", errand_id, exc)
            fail_rec = update_errand_record(
                errand_id,
                status="failed",
                current_step="Failed",
                error=str(exc),
                finished_at=datetime.now().isoformat(),
            )
            if fail_rec:
                self._emit("errand_updated", fail_rec)
                if self._on_notify:
                    self._on_notify("Errand failed", str(exc)[:120])
        finally:
            with self._lock:
                self._cancel_events.pop(errand_id, None)
                self._active_ids.discard(errand_id)

    def _mark_cancelled(self, errand_id: str) -> None:
        rec = update_errand_record(
            errand_id,
            db_path=self._db_path,
            status="cancelled",
            current_step="Cancelled",
            finished_at=datetime.now().isoformat(),
        )
        if rec:
            self._emit("errand_updated", rec)

    def cancel(self, errand_id: str) -> bool:
        with self._lock:
            ev = self._cancel_events.get(errand_id)
            if ev is not None:
                ev.set()
                return True
        rec = get_errand(errand_id, db_path=self._db_path)
        if rec and rec.get("status") in ("queued", "running", "needs_approval", "interrupted"):
            self._mark_cancelled(errand_id)
            return True
        return False

    def cancel_all(self) -> int:
        count = 0
        with self._lock:
            for ev in self._cancel_events.values():
                ev.set()
                count += 1
        self._broker.cancel_all()
        return count

    def retry(self, errand_id: str) -> Optional[dict[str, Any]]:
        rec = get_errand(errand_id)
        if not rec:
            return None
        return self.submit(
            text=rec.get("text", ""),
            source=rec.get("source", "typed"),
            context=rec.get("context", {}),
        )

    def list_recent(self, limit: int = 40) -> list[dict[str, Any]]:
        return list_errands(limit=limit)

    def shutdown(self) -> None:
        self._shutdown = True
        self.cancel_all()
        self._pool.shutdown(wait=False, cancel_futures=True)

    def _emit(self, event_type: str, payload: dict[str, Any]) -> None:
        if self._on_event:
            try:
                self._on_event(event_type, payload)
            except Exception:
                pass
