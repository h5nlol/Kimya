"""All environment-driven settings in one place (documented in server/README.md)."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


def _int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, default))
    except ValueError:
        return default


def _bool(name: str, default: bool) -> bool:
    v = os.environ.get(name)
    if v is None:
        return default
    return v.strip().lower() in ("1", "true", "yes", "on")


def available_cpus() -> int:
    """CPUs this container may use: the cgroup quota (Azure / Docker --cpus) if set, else the affinity mask.
    os.cpu_count() reports the host's cores, which made Vina start far more threads than the 2 vCPU it gets."""
    n = len(os.sched_getaffinity(0)) if hasattr(os, "sched_getaffinity") else (os.cpu_count() or 1)
    try:
        quota, period = Path("/sys/fs/cgroup/cpu.max").read_text().split()[:2]
        if quota != "max":
            n = min(n, max(1, -(-int(quota) // int(period))))
    except (OSError, ValueError):
        pass
    return n


@dataclass
class Settings:
    data_dir: Path = field(default_factory=lambda: Path(os.environ.get("KIMYA_DATA_DIR", "data")).resolve())
    origins: list[str] = field(
        default_factory=lambda: [o.strip() for o in os.environ.get("KIMYA_ORIGINS", "").split(",") if o.strip()]
    )
    workers: int = field(default_factory=lambda: max(1, _int("KIMYA_WORKERS", 1)))
    cpus: int = field(default_factory=lambda: max(1, _int("KIMYA_CPUS", available_cpus())))
    adme_per_min: int = field(default_factory=lambda: _int("KIMYA_ADME_PER_MIN", 30))
    dock_per_hour: int = field(default_factory=lambda: _int("KIMYA_DOCK_PER_HOUR", 6))
    smell_per_min: int = field(default_factory=lambda: _int("KIMYA_SMELL_PER_MIN", 30))
    # Number of reverse proxies in front of the app (HF Spaces = 1). The client IP is the
    # entry that many places from the right of X-Forwarded-For. 0 = ignore the header.
    proxy_hops: int = field(default_factory=lambda: _int("KIMYA_PROXY_HOPS", 1))
    client_ip_header: str = field(default_factory=lambda: os.environ.get("KIMYA_CLIENT_IP_HEADER", "x-kimya-client-ip"))
    # Shared secret held by the Vercel proxy (sent as X-Kimya-Key). Empty = no check (local development only).
    api_key: str = field(default_factory=lambda: os.environ.get("KIMYA_API_KEY", "").strip())
    max_smiles: int = field(default_factory=lambda: _int("KIMYA_MAX_SMILES", 500))
    max_receptor_atoms: int = field(default_factory=lambda: _int("KIMYA_MAX_RECEPTOR_ATOMS", 15000))
    pubchem: bool = field(default_factory=lambda: _bool("KIMYA_PUBCHEM", True))
    warm_admet: bool = field(default_factory=lambda: _bool("KIMYA_WARM_ADMET", True))
    warm_smell: bool = field(default_factory=lambda: _bool("KIMYA_WARM_SMELL", True))
    smell_dir: str = field(default_factory=lambda: os.environ.get("KIMYA_SMELL_DIR", ""))  # empty = server/smell/models
    autogrid: str = field(default_factory=lambda: os.environ.get("KIMYA_AUTOGRID", "autogrid4"))
    gnina: str = field(default_factory=lambda: os.environ.get("KIMYA_GNINA", "gnina"))
    gnina_timeout_s: int = field(default_factory=lambda: _int("KIMYA_GNINA_TIMEOUT", 1800))

    @property
    def db_path(self) -> Path:
        return self.data_dir / "kimya.sqlite"

    @property
    def work_dir(self) -> Path:
        return self.data_dir / "work"


# Always allowed, in addition to KIMYA_ORIGINS.
VERCEL_ORIGIN_REGEX = r"https://([a-z0-9-]+\.)*vercel\.app"
LOCAL_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"]
