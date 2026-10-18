"""Run a docking job in a child process (app.dock.worker) so that a crash cannot take the server down."""
from __future__ import annotations

import json
import logging
import signal
import subprocess
import sys
import threading
import time
from collections import deque
from pathlib import Path
from typing import Callable

from .engines import EngineError
from .ligand import LigandError
from .rcsb import FetchError
from .receptor import ReceptorError
from ..adme.chem import InputError

log = logging.getLogger("kimya.worker")


class JobFailed(RuntimeError):
    """Message is meant for the student (shown as the job's error)."""


def user_error_types() -> tuple[type[BaseException], ...]:
    return (ReceptorError, LigandError, EngineError, FetchError, InputError)


def run_isolated(req: dict, job_dir: Path, progress: Callable[[str], None], timeout_s: int = 2400) -> dict:
    job_dir.mkdir(parents=True, exist_ok=True)
    (job_dir / "request.json").write_text(json.dumps(req))
    p = subprocess.Popen(
        [sys.executable, "-m", "app.dock.worker", str(job_dir)],
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1,
    )
    tail: deque[str] = deque(maxlen=60)
    t0 = time.time()
    timer = threading.Timer(timeout_s, p.kill)
    timer.start()
    try:
        assert p.stdout is not None
        for line in p.stdout:
            line = line.rstrip("\n")
            if line.startswith("@@STAGE "):
                stage = line[8:].split(" (t=")[0]
                if stage != "finished":
                    progress(stage)
                log.info("job %s: %s", job_dir.name, line[8:])
            else:
                tail.append(line)
        rc = p.wait()
    finally:
        timer.cancel()
        if p.poll() is None:
            p.kill()
    result, error = job_dir / "result.json", job_dir / "error.json"
    if rc == 0 and result.exists():
        return json.loads(result.read_text())
    if error.exists():
        e = json.loads(error.read_text())
        if not e.get("user"):
            log.error("job %s failed:\n%s", job_dir.name, "\n".join(tail))
        raise JobFailed(e["message"])
    log.error("job %s: worker process ended with code %s after %.0f s\n%s", job_dir.name, rc, time.time() - t0, "\n".join(tail))
    if time.time() - t0 >= timeout_s:
        raise JobFailed(f"The calculation took longer than {timeout_s // 60} minutes and was stopped. Try again with a smaller receptor or lower exhaustiveness.")
    if rc == -9:
        raise JobFailed("The calculation ran out of memory on the server and was stopped. Try a smaller receptor, then submit the job again.")
    why = f"signal {signal.Signals(-rc).name}" if rc < 0 else f"exit code {rc}"
    raise JobFailed(f"The calculation stopped unexpectedly ({why}). Submit the job again; if it keeps failing, report the structure and ligand.")
