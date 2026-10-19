"""ADMET-AI (Chemprop ensembles trained on Therapeutics Data Commons sets), kind = model."""
from __future__ import annotations

import logging
import os
import threading

from ..citations import cite, url_for
from ..versions import python_tools

os.environ.setdefault("TQDM_DISABLE", "1")
for _n in ("lightning", "lightning.pytorch", "pytorch_lightning", "lightning.pytorch.utilities.rank_zero"):
    logging.getLogger(_n).setLevel(logging.ERROR)

# TDC column -> (group, label, unit, dataset citation key, note)
# Accuracy notes come from bench/adme-targets/REPORT.md (scripts/bench-at-*.py). "Published" = the metric listed in the ADMET-AI package's own admet.csv;
# the v1 training scripts train 5-fold cross-validation ensembles on the whole TDC set, so it is probably a random-split score and an upper bound for new chemistry.
# "External" = compounds not in the TDC training data (InChIKey overlap removed): hERG vs TDC hERG_Karim, BBB vs TDC B3DB.
def _pub(auroc: str) -> str:
    return f"Published AUROC {auroc} (the package's own metric table, probably a random split, so optimistic for new structures; no external check made)."


ENDPOINTS: list[tuple[str, str, str, str, str, str | None]] = [
    ("Caco2_Wang", "Absorption", "Caco-2 permeability", "log(cm/s)", "ds_caco2", None),
    ("HIA_Hou", "Absorption", "Human intestinal absorption", "probability", "ds_hia", "Probability of being well absorbed. " + _pub("0.99")),
    ("Bioavailability_Ma", "Absorption", "Oral bioavailability (F>=20%)", "probability", "ds_bioav", _pub("0.72") + " Weak model."),
    ("Solubility_AqSolDB", "Absorption", "Aqueous solubility (logS)", "log(mol/L)", "ds_aqsol",
     "Typical error +-0.9 log units (neutral compounds it was not trained on; +-1.2 above MW 500). It was trained on every AqSolDB compound, so a "
     "compound from AqSolDB looks better than it is. It predicts the neutral form."),
    ("Lipophilicity_AstraZeneca", "Lipophilicity", "Lipophilicity (logD 7.4)", "log-ratio", "ds_az",
     "This is logD at pH 7.4 (AstraZeneca data), not logP: for ionisable drugs it is lower than logP, so do not compare it with the logP values. "
     "Against measured logP it is off by about 1.3 on average."),
    ("Pgp_Broccatelli", "Absorption", "P-gp inhibitor", "probability", "ds_pgp", _pub("0.95")),
    ("BBB_Martins", "Distribution", "Blood-brain barrier penetration", "probability", "ds_bbb",
     "Published AUROC 0.90 (package metric table, probably a random split). On 1901 B3DB compounds it was not trained on: AUROC 0.74, 63% correct at the 0.5 cut-off."),
    ("PPBR_AZ", "Distribution", "Plasma protein binding", "%", "ds_az", None),
    ("CYP1A2_Veith", "Metabolism", "CYP1A2 inhibitor", "probability", "ds_cyp", _pub("0.94")),
    ("CYP2C19_Veith", "Metabolism", "CYP2C19 inhibitor", "probability", "ds_cyp", _pub("0.91")),
    ("CYP2C9_Veith", "Metabolism", "CYP2C9 inhibitor", "probability", "ds_cyp", _pub("0.91")),
    ("CYP2D6_Veith", "Metabolism", "CYP2D6 inhibitor", "probability", "ds_cyp", _pub("0.89")),
    ("CYP3A4_Veith", "Metabolism", "CYP3A4 inhibitor", "probability", "ds_cyp", _pub("0.91")),
    ("hERG", "Toxicity", "hERG blocker", "probability", "ds_herg",
     "Published AUROC 0.84 (package metric table, probably a random split). On 10464 hERG_Karim compounds it was not trained on: AUROC 0.74 and only 56% correct at the 0.5 cut-off, "
     "so use it to rank compounds, not as a yes/no."),
    ("AMES", "Toxicity", "Ames mutagenicity", "probability", "ds_ames", _pub("0.88")),
    ("DILI", "Toxicity", "Drug-induced liver injury", "probability", "ds_dili", _pub("0.88")),
    ("ClinTox", "Toxicity", "Clinical-trial toxicity", "probability", "ds_clintox", _pub("0.93")),
    ("LD50_Zhu", "Toxicity", "Acute oral toxicity LD50 (rat)", "-log(mol/kg)", "ds_ld50", "Higher = more toxic."),
]

_model = None
_lock = threading.Lock()


def load() -> None:
    """Load the ensembles once (about 30 s on first import). Called at startup so the first request is fast."""
    global _model
    with _lock:
        if _model is None:
            from admet_ai import ADMETModel

            _model = ADMETModel(include_physchem=False, drugbank_path=None, num_workers=0)


def is_loaded() -> bool:
    return _model is not None


def predict(smiles: str) -> list[dict]:
    load()
    with _lock:
        raw = _model.predict(smiles=smiles)
    ver = python_tools().get("admet_ai", "?")
    ai_cite, ai_doi = cite("admet_ai")
    rows = []
    for col, group, label, unit, ds, note in ENDPOINTS:
        if col not in raw:
            continue
        ds_cite, ds_doi = cite(ds)
        rows.append({
            "group": group,
            "key": f"admetai_{col}",
            "label": label,
            "value": round(float(raw[col]), 4),
            "unit": unit,
            "kind": "model",
            "note": (note + " " if note else "") + f"ADMET-AI model trained on TDC set {col}.",
            "source": {
                "tool": "ADMET-AI",
                "version": ver,
                "citation": f"{ai_cite} Training data: {ds_cite}",
                "doi": ai_doi,
                "url": url_for("admet_ai"),
                "dataset_doi": ds_doi,
            },
        })
    return rows
