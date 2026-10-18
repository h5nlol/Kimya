"""Docking box. Mirrors computeDockingBox in src/dock/prep.ts: bounding box of the co-crystal ligand
+ 4.5 A per face, each side clamped to 16-26 A."""
from __future__ import annotations

from typing import Sequence

PADDING = 4.5
MIN_SIDE, MAX_SIDE = 16.0, 26.0


def box_from_coords(coords: Sequence[Sequence[float]], padding: float = PADDING) -> dict:
    if not coords:
        raise ValueError("no coordinates")
    lo = [min(c[i] for c in coords) for i in range(3)]
    hi = [max(c[i] for c in coords) for i in range(3)]
    center = [round((lo[i] + hi[i]) / 2, 3) for i in range(3)]
    size = [round(max(MIN_SIDE, min(MAX_SIDE, hi[i] - lo[i] + 2 * padding)), 1) for i in range(3)]
    return {"center": center, "size": size}


def validate_box(box: dict) -> dict:
    c, s = box["center"], box["size"]
    if len(c) != 3 or len(s) != 3:
        raise ValueError("box needs center [x,y,z] and size [x,y,z]")
    if any(v < 4 or v > 60 for v in s):
        raise ValueError("box sides must be between 4 and 60 A")
    return {"center": [float(v) for v in c], "size": [float(v) for v in s]}


def contains(box: dict, xyz: Sequence[float], margin: float = 0.0) -> bool:
    return all(abs(xyz[i] - box["center"][i]) <= box["size"][i] / 2 + margin for i in range(3))
