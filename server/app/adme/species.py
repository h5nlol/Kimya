"""Protonation states at pH 7.4 (Dimorphite-DL)."""
from __future__ import annotations

from dimorphite_dl import protonate_smiles
from rdkit import Chem

from ..citations import cite, url_for
from ..versions import python_tools

PH_MIN, PH_MAX = 6.4, 8.4
MAX_SPECIES = 8


def species_at_ph74(smiles: str) -> tuple[list[dict], dict]:
    """[{smiles}] for the ionisation states Dimorphite-DL finds in pH 6.4-8.4, plus the source record."""
    out: list[str] = []
    for s in protonate_smiles(smiles, ph_min=PH_MIN, ph_max=PH_MAX, max_variants=MAX_SPECIES, label_states=False):
        m = Chem.MolFromSmiles(s)
        if m is not None:
            can = Chem.MolToSmiles(m)
            if can not in out:
                out.append(can)
    citation, doi = cite("dimorphite")
    src = {"tool": "Dimorphite-DL", "version": python_tools().get("dimorphite_dl", "?"), "citation": citation, "doi": doi, "url": url_for("dimorphite")}
    return [{"smiles": s} for s in out], src


def major_species_ph74(smiles: str) -> str:
    """The single dominant state at exactly pH 7.4 (used to prepare docking ligands)."""
    res = protonate_smiles(smiles, ph_min=7.4, ph_max=7.4, max_variants=1, label_states=False)
    for s in res:
        m = Chem.MolFromSmiles(s)
        if m is not None:
            return Chem.MolToSmiles(m)
    return smiles
