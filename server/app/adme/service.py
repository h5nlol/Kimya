"""POST /adme: validate, compute, cache. Shape per SPEC B1."""
from __future__ import annotations

from typing import Callable

from ..db import Store, cache_key
from ..versions import python_tools
from . import admet, chem, pubchem, species

Lookup = Callable[[str], tuple[list[dict], list[str]]]


def adme_versions() -> dict[str, str]:
    t = python_tools()
    return {k: t.get(k, "") for k in ("rdkit", "admet_ai", "dimorphite_dl", "chemprop")} | {"schema": "1"}


def compute(
    smiles: str,
    store: Store,
    *,
    max_smiles: int = 500,
    use_pubchem: bool = True,
    pubchem_lookup: Lookup = pubchem.lookup,
    admet_predict: Callable[[str], list[dict]] = admet.predict,
) -> dict:
    mol, canonical = chem.parse_smiles(smiles, max_smiles)
    key = cache_key("adme", {"canonical": canonical, "pubchem": use_pubchem}, adme_versions())
    hit = store.cache_get(key)
    if hit is not None:
        return hit

    warnings: list[str] = []
    values = chem.rdkit_values(mol)

    species_list, sp_src = species.species_at_ph74(canonical)
    if len(species_list) > 1:
        warnings.append(
            f"{len(species_list)} ionisation states are plausible at pH 7.4 (6.4 to 8.4); the ADMET models were run on the neutral form."
        )

    neutral, notes = chem.model_input(mol)
    warnings += notes
    values += admet_predict(neutral)

    transient_failure = False
    if use_pubchem:
        rows, pw = pubchem_lookup(canonical)
        values += rows
        warnings += pw
        transient_failure = any(w.startswith("PubChem lookup failed") or "lookup failed" in w for w in pw)

    result = {
        "input": {"smiles": smiles.strip(), "canonical": canonical},
        "species74": species_list,
        "species74_source": sp_src,
        "values": values,
        "warnings": warnings,
    }
    if not transient_failure:
        store.cache_put(key, "adme", result)
    return result
