"""Tool versions, read once. Used in /health, in cache keys and in every value's `source`."""
from __future__ import annotations

import functools
import re
import shutil
import subprocess
from importlib import metadata


def _dist(name: str) -> str | None:
    try:
        return metadata.version(name)
    except metadata.PackageNotFoundError:
        return None


@functools.lru_cache(maxsize=1)
def python_tools() -> dict[str, str]:
    """Version of every Python tool that is installed (missing ones are simply absent)."""
    names = {
        "rdkit": "rdkit",
        "admet_ai": "admet-ai",
        "chemprop": "chemprop",
        "torch": "torch",
        "dimorphite_dl": "dimorphite-dl",
        "meeko": "meeko",
        "vina": "vina",
        "plip": "plip",
        "openbabel": "openbabel-wheel",
        "pdbfixer": "pdbfixer",
        "openmm": "openmm",
        "gemmi": "gemmi",
    }
    out = {}
    for key, dist in names.items():
        v = _dist(dist)
        if v:
            out[key] = v
    return out


def _binary_version(path: str, args: list[str], pattern: str) -> str | None:
    exe = shutil.which(path)
    if not exe:
        return None
    try:
        p = subprocess.run([exe, *args], capture_output=True, text=True, timeout=60)
    except (OSError, subprocess.SubprocessError):
        return None
    m = re.search(pattern, (p.stdout or "") + (p.stderr or ""))
    if m:
        return m.group(1)
    return "unknown" if p.returncode == 0 else None  # a binary that cannot run is reported as absent


@functools.lru_cache(maxsize=4)
def gnina_version(path: str = "gnina") -> str | None:
    return _binary_version(path, ["--version"], r"gnina\s+v?(\d+(?:\.\d+)+)")


@functools.lru_cache(maxsize=4)
def autogrid_version(path: str = "autogrid4") -> str | None:
    # `autogrid4 --version` prints "AutoGrid 4.2.x"
    return _binary_version(path, ["--version"], r"AutoGrid\s+(\d+(?:\.\d+)+)")


def all_tools(gnina: str = "gnina", autogrid: str = "autogrid4") -> dict[str, str]:
    tools = dict(python_tools())
    g = gnina_version(gnina)
    if g:
        tools["gnina"] = g
    a = autogrid_version(autogrid)
    if a:
        tools["autogrid4"] = a
    return tools
