"""Input validation and RDKit descriptors (kind = computed)."""
from __future__ import annotations

from rdkit import Chem, RDLogger
from rdkit import __version__ as RDKIT_VERSION
from rdkit.Chem import Crippen, Descriptors, rdMolDescriptors
from rdkit.Chem.MolStandardize import rdMolStandardize

from ..citations import cite, url_for

RDLogger.DisableLog("rdApp.*")

MAX_HEAVY_ATOMS = 200


class InputError(ValueError):
    """Bad user input (shown to the user as HTTP 422)."""


def parse_smiles(smiles: str, max_len: int) -> tuple[Chem.Mol, str]:
    s = (smiles or "").strip()
    if not s:
        raise InputError("SMILES is empty.")
    if len(s) > max_len:
        raise InputError(f"SMILES is too long ({len(s)} > {max_len} characters).")
    mol = Chem.MolFromSmiles(s)
    if mol is None:
        raise InputError("RDKit could not parse this SMILES.")
    if mol.GetNumHeavyAtoms() == 0:
        raise InputError("The structure has no heavy atoms.")
    if mol.GetNumHeavyAtoms() > MAX_HEAVY_ATOMS:
        raise InputError(f"Structure too large ({mol.GetNumHeavyAtoms()} > {MAX_HEAVY_ATOMS} heavy atoms).")
    return mol, Chem.MolToSmiles(mol)


def model_input(mol: Chem.Mol) -> tuple[str, list[str]]:
    """The neutral parent the ML models expect (largest fragment, uncharged), with notes for the user."""
    notes: list[str] = []
    m = mol
    if len(Chem.GetMolFrags(m)) > 1:
        m = rdMolStandardize.LargestFragmentChooser().choose(m)
        notes.append("Several fragments in the input (salt?): the ADMET models used the largest one.")
    before = Chem.MolToSmiles(m)
    m = rdMolStandardize.Uncharger().uncharge(m)
    if Chem.MolToSmiles(m) != before:
        notes.append("Charges were neutralised for the ADMET models (trained on neutral structures).")
    return Chem.MolToSmiles(m), notes


def _src(tool: str, ref: str) -> dict:
    citation, doi = cite(ref)
    return {"tool": tool, "version": RDKIT_VERSION, "citation": citation, "doi": doi, "url": url_for(ref)}


def rdkit_values(mol: Chem.Mol) -> list[dict]:
    """Full RDKit physchem set. Descriptors are computed on the molecule as given (not the neutral parent)."""

    def v(group, key, label, value, ref, unit=None, note=None):
        row = {
            "group": group, "key": key, "label": label, "value": value, "unit": unit,
            "kind": "computed", "source": _src("RDKit", ref),
        }
        if note:
            row["note"] = note
        return row

    d = rdMolDescriptors
    arom = sum(1 for a in mol.GetAtoms() if a.GetIsAromatic() and a.GetAtomicNum() > 1)
    return [
        v("Physicochemical", "mw", "Molecular weight", round(Descriptors.MolWt(mol), 3), "rdkit", "g/mol"),
        v("Physicochemical", "exact_mass", "Exact mass", round(Descriptors.ExactMolWt(mol), 4), "rdkit", "Da"),
        v("Physicochemical", "heavy_atoms", "Heavy atoms", mol.GetNumHeavyAtoms(), "rdkit"),
        v("Physicochemical", "aromatic_heavy_atoms", "Aromatic heavy atoms", arom, "rdkit"),
        v("Physicochemical", "fsp3", "Fraction Csp3", round(d.CalcFractionCSP3(mol), 3), "fsp3"),
        v("Physicochemical", "rotatable_bonds", "Rotatable bonds", d.CalcNumRotatableBonds(mol), "rdkit",
          note="RDKit default (strict) definition."),
        v("Physicochemical", "hba", "H-bond acceptors (Lipinski: N+O)", d.CalcNumLipinskiHBA(mol), "lipinski"),
        v("Physicochemical", "hbd", "H-bond donors (Lipinski: NH+OH)", d.CalcNumLipinskiHBD(mol), "lipinski"),
        v("Physicochemical", "hba_rdkit", "H-bond acceptors (RDKit definition)", d.CalcNumHBA(mol), "rdkit"),
        v("Physicochemical", "hbd_rdkit", "H-bond donors (RDKit definition)", d.CalcNumHBD(mol), "rdkit"),
        v("Physicochemical", "tpsa", "TPSA (with S and P)", round(d.CalcTPSA(mol, includeSandP=True), 2), "tpsa", "A^2",
          note="Ertl et al. fragment contributions, sulfur and phosphorus included."),
        v("Lipophilicity", "logp", "Crippen logP", round(Crippen.MolLogP(mol), 3), "crippen"),
        v("Physicochemical", "mr", "Crippen molar refractivity", round(Crippen.MolMR(mol), 3), "crippen"),
    ]
