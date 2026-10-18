"""SQLite store: a result cache and the dock-job table. One connection, guarded by a lock."""
from __future__ import annotations

import hashlib
import json
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any


def canonical_json(obj: Any) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def cache_key(kind: str, inputs: Any, versions: dict[str, str]) -> str:
    """SHA-256 of the canonical inputs plus the tool versions (SPEC B1).

    A tool upgrade changes `versions`, so stale results are never served.
    """
    payload = canonical_json({"kind": kind, "inputs": inputs, "versions": versions})
    return hashlib.sha256(payload.encode()).hexdigest()


_SCHEMA = """
CREATE TABLE IF NOT EXISTS cache (
  key TEXT PRIMARY KEY, kind TEXT NOT NULL, value TEXT NOT NULL, created REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY, key TEXT NOT NULL, status TEXT NOT NULL, stage TEXT,
  request TEXT NOT NULL, result TEXT, error TEXT, created REAL NOT NULL, updated REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS jobs_key ON jobs(key);
"""


class Store:
    def __init__(self, path: Path | str):
        if str(path) != ":memory:":
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        self._db = sqlite3.connect(str(path), check_same_thread=False)
        self._db.row_factory = sqlite3.Row
        self._lock = threading.RLock()
        with self._lock:
            self._db.executescript(_SCHEMA)
            if str(path) != ":memory:":
                self._db.execute("PRAGMA journal_mode=WAL")

    # ---- cache -------------------------------------------------------------
    def cache_get(self, key: str) -> Any | None:
        with self._lock:
            row = self._db.execute("SELECT value FROM cache WHERE key=?", (key,)).fetchone()
        return json.loads(row["value"]) if row else None

    def cache_put(self, key: str, kind: str, value: Any) -> None:
        with self._lock:
            self._db.execute(
                "INSERT OR REPLACE INTO cache(key, kind, value, created) VALUES (?,?,?,?)",
                (key, kind, json.dumps(value), time.time()),
            )
            self._db.commit()

    # ---- jobs --------------------------------------------------------------
    def job_insert(self, job_id: str, key: str, status: str, request: dict, result: dict | None = None) -> None:
        now = time.time()
        with self._lock:
            self._db.execute(
                "INSERT INTO jobs(id,key,status,stage,request,result,error,created,updated) VALUES (?,?,?,?,?,?,?,?,?)",
                (job_id, key, status, None, json.dumps(request), json.dumps(result) if result else None, None, now, now),
            )
            self._db.commit()

    def job_update(self, job_id: str, **fields: Any) -> None:
        allowed = {"status", "stage", "result", "error"}
        sets, vals = [], []
        for k, v in fields.items():
            if k not in allowed:
                raise ValueError(k)
            sets.append(f"{k}=?")
            vals.append(json.dumps(v) if k == "result" and v is not None else v)
        sets.append("updated=?")
        vals.append(time.time())
        with self._lock:
            self._db.execute(f"UPDATE jobs SET {', '.join(sets)} WHERE id=?", (*vals, job_id))
            self._db.commit()

    def job_get(self, job_id: str) -> dict | None:
        with self._lock:
            row = self._db.execute("SELECT * FROM jobs WHERE id=?", (job_id,)).fetchone()
        return self._job_row(row)

    def job_find_by_key(self, key: str) -> dict | None:
        """The newest job for this key that is queued, running or done (errors are not reused)."""
        with self._lock:
            row = self._db.execute(
                "SELECT * FROM jobs WHERE key=? AND status IN ('queued','running','done') ORDER BY created DESC LIMIT 1",
                (key,),
            ).fetchone()
        return self._job_row(row)

    def jobs_unfinished(self) -> list[dict]:
        with self._lock:
            rows = self._db.execute(
                "SELECT * FROM jobs WHERE status IN ('queued','running') ORDER BY created"
            ).fetchall()
        return [self._job_row(r) for r in rows]

    @staticmethod
    def _job_row(row: sqlite3.Row | None) -> dict | None:
        if row is None:
            return None
        d = dict(row)
        d["request"] = json.loads(d["request"])
        d["result"] = json.loads(d["result"]) if d["result"] else None
        return d
