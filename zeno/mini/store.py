"""
SQLite persistence for ThistleMini (mini.db in app data folder).
Never touches safety.db or any existing Zeno schema.
"""

from __future__ import annotations

from datetime import date, datetime
import json
import sqlite3
import threading
import uuid
from typing import Any, Optional

from zeno.mini.settings_mini import MINI_DB_PATH, MINI_HANDOFF_PATH, MINI_INBOX_PATH
from zeno.persistence import atomic_write_json
from zeno.safety.database import redact_secrets

_db_lock = threading.Lock()
_tl = threading.local()


def get_mini_db(db_path: Optional[str] = None) -> sqlite3.Connection:
    """Return a thread-local SQLite connection to mini.db."""
    target = db_path or str(MINI_DB_PATH)
    conn = getattr(_tl, "conn", None)
    conn_path = getattr(_tl, "conn_path", None)
    if conn is None or conn_path != target:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass
        conn = sqlite3.connect(target, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=NORMAL")
        conn.execute("PRAGMA cache_size=-2048")
        _tl.conn = conn
        _tl.conn_path = target
    return conn


def close_mini_db() -> None:
    """Close the thread-local SQLite connection if open."""
    conn = getattr(_tl, "conn", None)
    if conn is not None:
        try:
            conn.close()
        except Exception:
            pass
        _tl.conn = None
        _tl.conn_path = None


def init_mini_db(db_path: Optional[str] = None) -> None:
    """Initialize all tables in mini.db."""
    with _db_lock:
        conn = get_mini_db(db_path)
        cur = conn.cursor()

        cur.execute("""
            CREATE TABLE IF NOT EXISTS errands (
                id TEXT PRIMARY KEY,
                text TEXT NOT NULL,
                source TEXT NOT NULL,
                context_json TEXT NOT NULL,
                status TEXT NOT NULL,
                current_step TEXT NOT NULL DEFAULT '',
                result TEXT NOT NULL DEFAULT '',
                artifacts_json TEXT NOT NULL DEFAULT '[]',
                error TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                started_at TEXT DEFAULT '',
                finished_at TEXT DEFAULT '',
                model_used TEXT DEFAULT '',
                tokens_in INTEGER DEFAULT 0,
                tokens_out INTEGER DEFAULT 0,
                tool_count INTEGER DEFAULT 0,
                tools_exposed INTEGER DEFAULT 0,
                tools_total INTEGER DEFAULT 0,
                tokens_saved_est INTEGER DEFAULT 0
            )
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS routines (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                trigger_type TEXT NOT NULL,
                trigger_config_json TEXT NOT NULL,
                errand_template TEXT NOT NULL,
                proactivity TEXT NOT NULL DEFAULT 'notify',
                cooldown_seconds INTEGER NOT NULL DEFAULT 300,
                enabled INTEGER NOT NULL DEFAULT 0,
                is_template INTEGER NOT NULL DEFAULT 0,
                last_run_at TEXT DEFAULT '',
                last_result TEXT DEFAULT '',
                run_count_today INTEGER NOT NULL DEFAULT 0,
                run_count_date TEXT DEFAULT ''
            )
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS daily_usage (
                day TEXT PRIMARY KEY,
                tokens_used INTEGER NOT NULL DEFAULT 0,
                tokens_saved_est INTEGER NOT NULL DEFAULT 0,
                errands_run INTEGER NOT NULL DEFAULT 0
            )
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS notes (
                id TEXT PRIMARY KEY,
                text TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS reminders (
                id TEXT PRIMARY KEY,
                text TEXT NOT NULL,
                due_at TEXT NOT NULL,
                fired INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            )
        """)

        conn.commit()


def create_errand_record(
    text: str,
    source: str,
    context: dict[str, Any],
    errand_id: Optional[str] = None,
    db_path: Optional[str] = None,
) -> dict[str, Any]:
    eid = errand_id or f"err-{uuid.uuid4().hex[:10]}"
    now = datetime.now().isoformat()
    safe_text = redact_secrets(text)
    ctx_json = json.dumps(context or {})
    with _db_lock:
        conn = get_mini_db(db_path)
        conn.execute(
            """
            INSERT INTO errands (
                id, text, source, context_json, status, current_step,
                created_at
            ) VALUES (?, ?, ?, ?, 'queued', 'Queued', ?)
            """,
            (eid, safe_text, source, ctx_json, now),
        )
        conn.commit()
    return get_errand(eid, db_path=db_path) or {}


def update_errand_record(
    errand_id: str,
    db_path: Optional[str] = None,
    **fields: Any,
) -> Optional[dict[str, Any]]:
    if not fields:
        return get_errand(errand_id, db_path=db_path)
    allowed = {
        "status", "current_step", "result", "artifacts_json", "error",
        "started_at", "finished_at", "model_used", "tokens_in", "tokens_out",
        "tool_count", "tools_exposed", "tools_total", "tokens_saved_est",
    }
    updates: list[str] = []
    values: list[Any] = []
    for k, v in fields.items():
        if k == "artifacts":
            k = "artifacts_json"
            v = json.dumps(v)
        if k not in allowed:
            continue
        if k in ("result", "error", "current_step") and isinstance(v, str):
            v = redact_secrets(v)
        updates.append(f"{k} = ?")
        values.append(v)
    if not updates:
        return get_errand(errand_id, db_path=db_path)
    values.append(errand_id)
    with _db_lock:
        conn = get_mini_db(db_path)
        conn.execute(
            f"UPDATE errands SET {', '.join(updates)} WHERE id = ?",
            values,
        )
        conn.commit()
    return get_errand(errand_id, db_path=db_path)


def _row_to_errand(row: sqlite3.Row) -> dict[str, Any]:
    d = dict(row)
    try:
        d["context"] = json.loads(d.pop("context_json", "{}") or "{}")
    except Exception:
        d["context"] = {}
    try:
        d["artifacts"] = json.loads(d.pop("artifacts_json", "[]") or "[]")
    except Exception:
        d["artifacts"] = []
    return d


def get_errand(errand_id: str, db_path: Optional[str] = None) -> Optional[dict[str, Any]]:
    with _db_lock:
        conn = get_mini_db(db_path)
        row = conn.execute("SELECT * FROM errands WHERE id = ?", (errand_id,)).fetchone()
        return _row_to_errand(row) if row else None


def list_errands(limit: int = 40, db_path: Optional[str] = None) -> list[dict[str, Any]]:
    with _db_lock:
        conn = get_mini_db(db_path)
        rows = conn.execute(
            "SELECT * FROM errands ORDER BY created_at DESC LIMIT ?",
            (limit,),
        ).fetchall()
        return [_row_to_errand(r) for r in rows]


def mark_interrupted_errands(db_path: Optional[str] = None) -> int:
    """Mark any queued/running/needs_approval errands from a prior run as interrupted."""
    now = datetime.now().isoformat()
    with _db_lock:
        conn = get_mini_db(db_path)
        cur = conn.execute(
            """
            UPDATE errands
            SET status = 'interrupted',
                current_step = 'Interrupted by restart',
                finished_at = ?
            WHERE status IN ('queued', 'running', 'needs_approval')
            """,
            (now,),
        )
        conn.commit()
        return cur.rowcount


def record_daily_usage(
    tokens_used: int,
    tokens_saved_est: int,
    errands_run: int = 1,
    db_path: Optional[str] = None,
) -> None:
    today = date.today().isoformat()
    with _db_lock:
        conn = get_mini_db(db_path)
        conn.execute(
            """
            INSERT INTO daily_usage (day, tokens_used, tokens_saved_est, errands_run)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(day) DO UPDATE SET
                tokens_used = tokens_used + excluded.tokens_used,
                tokens_saved_est = tokens_saved_est + excluded.tokens_saved_est,
                errands_run = errands_run + excluded.errands_run
            """,
            (today, max(0, tokens_used), max(0, tokens_saved_est), max(0, errands_run)),
        )
        conn.commit()


def get_usage_stats(db_path: Optional[str] = None) -> dict[str, int]:
    today = date.today().isoformat()
    with _db_lock:
        conn = get_mini_db(db_path)
        row_today = conn.execute(
            "SELECT tokens_used, tokens_saved_est, errands_run FROM daily_usage WHERE day = ?",
            (today,),
        ).fetchone()
        row_total = conn.execute(
            "SELECT COALESCE(SUM(tokens_used), 0) AS tu, COALESCE(SUM(tokens_saved_est), 0) AS ts, COALESCE(SUM(errands_run), 0) AS er FROM daily_usage"
        ).fetchone()
        return {
            "today_tokens_used": int(row_today["tokens_used"]) if row_today else 0,
            "today_tokens_saved_est": int(row_today["tokens_saved_est"]) if row_today else 0,
            "today_errands_run": int(row_today["errands_run"]) if row_today else 0,
            "total_tokens_used": int(row_total["tu"]) if row_total else 0,
            "total_tokens_saved_est": int(row_total["ts"]) if row_total else 0,
            "total_errands_run": int(row_total["er"]) if row_total else 0,
        }


def save_note(text: str, db_path: Optional[str] = None) -> dict[str, Any]:
    nid = f"note-{uuid.uuid4().hex[:8]}"
    now = datetime.now().isoformat()
    with _db_lock:
        conn = get_mini_db(db_path)
        conn.execute(
            "INSERT INTO notes (id, text, created_at) VALUES (?, ?, ?)",
            (nid, redact_secrets(text), now),
        )
        conn.commit()
    return {"id": nid, "text": text, "created_at": now}


def save_reminder(text: str, due_at: str, db_path: Optional[str] = None) -> dict[str, Any]:
    rid = f"rem-{uuid.uuid4().hex[:8]}"
    now = datetime.now().isoformat()
    with _db_lock:
        conn = get_mini_db(db_path)
        conn.execute(
            "INSERT INTO reminders (id, text, due_at, fired, created_at) VALUES (?, ?, ?, 0, ?)",
            (rid, redact_secrets(text), due_at, now),
        )
        conn.commit()
    return {"id": rid, "text": text, "due_at": due_at, "created_at": now}


def get_due_reminders(now_iso: Optional[str] = None, db_path: Optional[str] = None) -> list[dict[str, Any]]:
    now_str = now_iso or datetime.now().isoformat()
    with _db_lock:
        conn = get_mini_db(db_path)
        rows = conn.execute(
            "SELECT * FROM reminders WHERE fired = 0 AND due_at <= ? ORDER BY due_at ASC",
            (now_str,),
        ).fetchall()
        out = [dict(r) for r in rows]
        if out:
            ids = [r["id"] for r in out]
            placeholders = ",".join("?" for _ in ids)
            conn.execute(f"UPDATE reminders SET fired = 1 WHERE id IN ({placeholders})", ids)
            conn.commit()
        return out


def list_reminders(limit: int = 20, db_path: Optional[str] = None) -> list[dict[str, Any]]:
    with _db_lock:
        conn = get_mini_db(db_path)
        rows = conn.execute(
            "SELECT * FROM reminders ORDER BY due_at ASC LIMIT ?",
            (limit,),
        ).fetchall()
        return [dict(r) for r in rows]


def write_handoff_record(errand: dict[str, Any]) -> str:
    """
    Write a handoff record for ZenoThistle main app to read without touching
    ZenoThistle's backend or memory files.
    Location: %APPDATA%/ZenoThistle/mini/mini_handoff.json (plus mini_inbox.md).
    """
    payload = {
        "version": 1,
        "handed_off_at": datetime.now().isoformat(),
        "errand_id": errand.get("id"),
        "prompt": errand.get("text"),
        "source": errand.get("source"),
        "status": errand.get("status"),
        "result": errand.get("result"),
        "error": errand.get("error"),
        "artifacts": errand.get("artifacts", []),
        "context": errand.get("context", {}),
    }
    atomic_write_json(MINI_HANDOFF_PATH, payload)
    # Also append a short entry to mini_inbox.md
    try:
        line = (
            f"\n## [{payload['handed_off_at']}] Errand {payload['errand_id']}\n"
            f"**Prompt:** {payload['prompt']}\n\n"
            f"**Result:**\n{payload['result'] or payload['error'] or '(none)'}\n"
        )
        with open(MINI_INBOX_PATH, "a", encoding="utf-8") as f:
            f.write(line)
    except Exception:
        pass
    return str(MINI_HANDOFF_PATH)
