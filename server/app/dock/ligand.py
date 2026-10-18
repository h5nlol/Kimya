"""Ligand preparation: Dimorphite-DL (pH 7.4) -> RDKit ETKDGv3 + MMFF94 -> Meeko PDBQT."""
from __future__ import annotations

from dataclasses import dataclass

from rdkit import Chem
from rdkit.Chem import AllChem, rdDistGeom
from rdkit.Chem.MolStandardize import rdMolStandardize

from ..adme.chem import InputError, parse_smiles
from ..adme.species import major_species_ph74
from ..versions import python_tools


class LigandError(RuntimeError):
    pass


@dataclass
class PreparedLigand:
    smiles_in: str
    smiles_docked: str      # protonation state used
    mol: Chem.Mol           # with hydrogens and one 3D conformer
    pdbqt: str
    sdf: str                # the prepared start geometry (also what GNINA reads)
    n_rotatable: int


def embed_3d(mol_h: Chem.Mol, seed: int) -> str:
    """ETKDGv3, then MMFF94 (UFF if MMFF has no parameters). Returns the force field used."""
    params = rdDistGeom.ETKDGv3()
    params.randomSeed = seed
    cid = rdDistGeom.EmbedMolecule(mol_h, params)
    if cid < 0:
        params.useRandomCoords = True  # documented fallback for hard cases
        cid = rdDistGeom.EmbedMolecule(mol_h, params)
    if cid < 0:
        raise LigandError("RDKit could not generate a 3D conformer for this molecule.")
    if AllChem.MMFFHasAllMoleculeParams(mol_h):
        AllChem.MMFFOptimizeMolecule(mol_h, maxIters=5000)
        return "MMFF94"
    AllChem.UFFOptimizeMolecule(mol_h, maxIters=5000)
    return "UFF"


def prepare(smiles: str, seed: int, log, max_smiles: int = 500) -> PreparedLigand:
    from meeko import MoleculePreparation, PDBQTWriterLegacy

    tools = python_tools()
    try:
        mol0, canonical = parse_smiles(smiles, max_smiles)
    except InputError as e:
        raise LigandError(str(e)) from e
    if len(Chem.GetMolFrags(mol0)) > 1:
        mol0 = rdMolStandardize.LargestFragmentChooser().choose(mol0)
        canonical = Chem.MolToSmiles(mol0)
        log("ligand", "RDKit", tools.get("rdkit"), "several fragments in the SMILES (salt?): the largest was docked")

    state = major_species_ph74(canonical)
    log("protonate", "Dimorphite-DL", tools.get("dimorphite_dl"),
        f"major species at pH 7.4: {state}" + ("" if state != canonical else " (same as input)"))

    mol = Chem.AddHs(Chem.MolFromSmiles(state))
    ff = embed_3d(mol, seed)
    log("conformer", f"RDKit ETKDGv3 + {ff}", tools.get("rdkit"), f"one 3D conformer, seed {seed}")

    setups = MoleculePreparation().prepare(mol)
    if not setups:
        raise LigandError("Meeko could not parameterise this ligand.")
    pdbqt, ok, err = PDBQTWriterLegacy.write_string(setups[0])
    if not ok:
        raise LigandError(f"Meeko PDBQT writer failed: {err}")
    n_rot = pdbqt.count("\nBRANCH")
    log("pdbqt", "Meeko", tools.get("meeko"), f"ligand PDBQT written, {n_rot} rotatable branches")

    sdf = Chem.MolToMolBlock(mol) + "$$$$\n"
    return PreparedLigand(smiles, Chem.MolToSmiles(Chem.RemoveHs(mol)), mol, pdbqt, sdf, n_rot)
