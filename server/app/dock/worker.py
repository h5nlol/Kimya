"""One docking job in its own process:  python -m app.dock.worker <job_dir>

Reads <job_dir>/request.json and writes <job_dir>/result.json, or <job_dir>/error.json {"user": bool, "message": str}.
Progress goes to stdout as '@@STAGE <name>' lines. Running the job here (see isolated.py) means a native crash in OpenMM / Vina /
OpenBabel / PLIP, a Vina call that holds the GIL for minutes, or an out-of-memory kill takes down this process only, not the web server.
"""
from __future__ import annotations

import faulthandler
import json
import sys
import time
from pathlib import Path


def main(job_dir: Path) -> int:
    faulthandler.enable()  # a SIGABRT / SIGSEGV prints the Python stack to stderr (shown in the server log)
    try:  # if the kernel has to kill something for lack of memory, take this process, not the web server
        Path("/proc/self/oom_score_adj").write_text("1000")
    except OSError:
        pass
    from ..config import Settings
    from . import pipeline
    from .isolated import user_error_types

    t0 = time.time()

    def progress(stage: str) -> None:
        print(f"@@STAGE {stage} (t={time.time() - t0:.0f}s)", flush=True)

    try:
        req = json.loads((job_dir / "request.json").read_text())
        result = pipeline.run(req, job_dir, Settings(), progress)
        (job_dir / "result.json").write_text(json.dumps(result))
        print(f"@@STAGE finished (t={time.time() - t0:.0f}s)", flush=True)
        return 0
    except user_error_types() as e:
        msg = {"user": True, "message": str(e)}
    except BaseException as e:  # noqa: BLE001
        import traceback

        traceback.print_exc()
        msg = {"user": False, "message": f"Internal error ({type(e).__name__}): {str(e)[:300]}"}
    (job_dir / "error.json").write_text(json.dumps(msg))
    return 1


if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[1])))
