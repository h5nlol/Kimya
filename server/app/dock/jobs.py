"""In-memory queue + SQLite persistence for dock jobs. One or more worker threads (KIMYA_WORKERS)."""
from __future__ import annotations

import logging
import shutil
import threading
import traceback
import uuid
from collections import deque
from pathlib import Path
from typing import Callable

from ..db import Store

log = logging.getLogger("kimya.jobs")

# (request, job_dir, progress) -> result dict
Runner = Callable[[dict, Path, Callable[[str], None]], dict]

# Exceptions whose message is meant for the user (everything else is reported generically).
USER_ERRORS: tuple[type[BaseException], ...] = ()


def register_user_errors(*types: type[BaseException]) -> None:
    global USER_ERRORS
    USER_ERRORS = tuple(set(USER_ERRORS) | set(types))


class JobManager:
    def __init__(self, store: Store, runner: Runner, work_dir: Path, workers: int = 1):
        self.store, self.runner, self.work_dir, self.n_workers = store, runner, work_dir, max(1, workers)
        self._cv = threading.Condition()
        self._queue: deque[str] = deque()
        self._running: set[str] = set()
        self._threads: list[threading.Thread] = []
        self._stop = False

    # ---- lifecycle ---------------------------------------------------------------------------
    def start(self) -> None:
        # Jobs that were queued or running when the process died are simply run again (they are idempotent).
        for j in self.store.jobs_unfinished():
            self.store.job_update(j["id"], status="queued", stage=None)
            self._queue.append(j["id"])
        for i in range(self.n_workers):
            t = threading.Thread(target=self._loop, name=f"dock-worker-{i}", daemon=True)
            t.start()
            self._threads.append(t)

    def stop(self) -> None:
        with self._cv:
            self._stop = True
            self._cv.notify_all()

    # ---- API ---------------------------------------------------------------------------------
    def find_existing(self, key: str) -> dict | None:
        row = self.store.job_find_by_key(key)
        return self._public(row) if row else None

    def submit(self, request: dict, key: str) -> dict:
        """Queue a job, or return the identical queued / running / finished one."""
        with self._cv:
            existing = self.store.job_find_by_key(key)
            if existing:
                return self._public(existing)
            job_id = uuid.uuid4().hex[:16]
            self.store.job_insert(job_id, key, "queued", request)
            self._queue.append(job_id)
            self._cv.notify()
            return self._public(self.store.job_get(job_id))

    def get(self, job_id: str) -> dict | None:
        row = self.store.job_get(job_id)
        return self._public(row) if row else None

    def _position(self, job_id: str) -> int | None:
        with self._cv:
            try:
                return list(self._queue).index(job_id) + 1
            except ValueError:
                return None

    def _public(self, row: dict) -> dict:
        out: dict = {"job_id": row["id"], "status": row["status"]}
        if row["status"] == "queued":
            pos = self._position(row["id"])
            if pos is not None:
                out["position"] = pos
        if row["status"] in ("queued", "running") and row.get("stage"):
            out["stage"] = row["stage"]
        if row["status"] == "done":
            out["result"] = row["result"]
        if row["status"] == "error":
            out["error"] = row["error"]
        return out

    # ---- worker ------------------------------------------------------------------------------
    def _loop(self) -> None:
        while True:
            with self._cv:
                while not self._queue and not self._stop:
                    self._cv.wait()
                if self._stop:
                    return
                job_id = self._queue.popleft()
                self._running.add(job_id)
            try:
                self._run_one(job_id)
            finally:
                with self._cv:
                    self._running.discard(job_id)

    def _run_one(self, job_id: str) -> None:
        row = self.store.job_get(job_id)
        if row is None:
            return
        job_dir = self.work_dir / job_id
        self.store.job_update(job_id, status="running", stage="starting")
        try:
            result = self.runner(row["request"], job_dir, lambda s: self.store.job_update(job_id, stage=s))
            self.store.job_update(job_id, status="done", stage="done", result=result)
        except USER_ERRORS as e:
            self.store.job_update(job_id, status="error", error=str(e))
        except Exception as e:  # noqa: BLE001
            log.error("job %s failed\n%s", job_id, traceback.format_exc())
            self.store.job_update(job_id, status="error", error=f"Internal error ({type(e).__name__}): {str(e)[:300]}")
        finally:
            shutil.rmtree(job_dir, ignore_errors=True)
