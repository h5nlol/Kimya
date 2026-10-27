"""POST /smell: validate, canonicalise, predict with the ensemble, cache.

Weights live in server/smell/models/ (KIMYA_SMELL_DIR): m1.pt .. mN.pt (state_dicts) and meta.json (descriptor names,
training provenance). They are loaded once (at start-up when KIMYA_WARM_SMELL is on, else on the first request)."""
from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import Callable

import numpy as np
import torch
from rdkit import Chem
from rdkit.Chem.MolStandardize import rdMolStandardize

from ..adme import chem
from ..db import Store, cache_key
from ..versions import python_tools
from .features import featurize
from .model import MPNNPOM, collate

DEFAULT_DIR = Path(__file__).resolve().parents[2] / "smell" / "models"
RECORDED_FILE = Path(__file__).resolve().parents[2] / "smell" / "recorded.json"
RECORDED_SOURCE = (
    "Good Scents Company + Leffingwell odor labels, as curated in the OpenPOM dataset "
    "(Sanchez-Lengeling B, et al. arXiv:1910.10685; github.com/ARY2260/openpom, MIT)."
)
SOURCE = {
    "tool": "OpenPOM-style MPNN ensemble",
    "citation": "Lee BK, et al. A principal odor map unifies diverse tasks in human olfactory perception. Science 2023, 381, 999-1006. "
                "Model after OpenPOM (Barsainyan A, Kumar R, Saha P, Schmuker M; MIT licence), retrained on the GoodScents + Leffingwell "
                "dataset (Sanchez-Lengeling B, et al. arXiv:1910.10685).",
    "doi": "10.1126/science.ade4401",
    "url": "https://doi.org/10.1126/science.ade4401",
}


class SmellModels:
    """The ensemble, loaded once. predict() is thread-safe (inference only, no shared mutable state)."""

    def __init__(self, directory: Path | str = DEFAULT_DIR):
        d = Path(directory)
        self.meta = json.loads((d / "meta.json").read_text(encoding="utf8"))
        self.tasks: list[str] = self.meta["tasks"]
        self.models: list[MPNNPOM] = []
        for f in sorted(d.glob("m*.pt"), key=lambda p: int(p.stem[1:])):
            m = MPNNPOM(n_tasks=len(self.tasks))
            m.load_state_dict(torch.load(f, map_location="cpu", weights_only=True))
            self.models.append(m.eval())
        if not self.models:
            raise FileNotFoundError(f"no m*.pt checkpoints in {d}")

    def predict(self, mol: Chem.Mol) -> np.ndarray:
        batch = collate([featurize(mol)])
        with torch.inference_mode():
            return torch.stack([m(*batch)[0][0] for m in self.models]).mean(0).numpy()


_recorded: dict[str, list[str]] | None = None


def recorded_labels(m: Chem.Mol) -> list[str]:
    """Odor words recorded in the dataset for this structure (canonical SMILES without stereo), or []."""
    global _recorded
    if _recorded is None:
        try:
            _recorded = json.loads(RECORDED_FILE.read_text(encoding="utf8"))
        except (OSError, ValueError):
            _recorded = {}
    return _recorded.get(Chem.MolToSmiles(m, isomericSmiles=False), [])


_lock = threading.Lock()
_loaded: dict[str, SmellModels] = {}


def load(directory: Path | str = DEFAULT_DIR) -> SmellModels:
    key = str(directory)
    with _lock:
        if key not in _loaded:
            _loaded[key] = SmellModels(directory)
        return _loaded[key]


def smell_versions(models: SmellModels | None = None) -> dict[str, str]:
    t = python_tools()
    v = {k: t.get(k, "") for k in ("rdkit", "torch")} | {"schema": "2"}
    if models is not None:
        v["models"] = f"{len(models.models)}x:{models.meta.get('trained', '')}"
    return v


def compute(
    smiles: str,
    store: Store,
    *,
    max_smiles: int = 500,
    models: SmellModels | None = None,
    predict: Callable[[Chem.Mol], np.ndarray] | None = None,
    tasks: list[str] | None = None,
) -> dict:
    mol, canonical = chem.parse_smiles(smiles, max_smiles)
    models = models or (load() if predict is None else None)
    names = tasks or models.tasks
    key = cache_key("smell", {"canonical": canonical}, smell_versions(models))
    hit = store.cache_get(key)
    if hit is not None:
        return hit

    warnings: list[str] = []
    m = mol
    if len(Chem.GetMolFrags(m)) > 1:
        m = rdMolStandardize.LargestFragmentChooser().choose(m)
        warnings.append("Several fragments in the input (salt?): the odor model used the largest one.")
    if Chem.MolToSmiles(m, isomericSmiles=False) != Chem.MolToSmiles(m):
        warnings.append("Stereochemistry is ignored: the odor model was trained on structures without it.")
    if m.GetNumHeavyAtoms() < 2:
        warnings.append("Very small molecule: odor predictions are unreliable.")

    p = (predict or models.predict)(m)
    order = np.argsort(-p, kind="stable")
    result = {
        "input": {"smiles": smiles.strip(), "canonical": canonical},
        "descriptors": [{"name": names[i], "probability": round(float(p[i]), 4)} for i in order],
        "model": {
            "kind": "model",
            "ensemble_size": len(models.models) if models else 1,
            "note": "Probability that an expert would use the word for this molecule (multi-label, 138 words; not an intensity).",
            "source": SOURCE,
        },
        "warnings": warnings,
    }
    rec = recorded_labels(m)
    if rec:
        result["recorded"] = rec
        result["recorded_source"] = RECORDED_SOURCE
    store.cache_put(key, "smell", result)
    return result
