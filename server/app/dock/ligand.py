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


# ---- extra starting structures (benchmark experiments: bench/docking) ------------------------------------------------------

def flexible_ring_atoms(mol: Chem.Mol) -> list[tuple[int, ...]]:
    """Rings of 5-7 atoms that are not aromatic and hold at least one sp3 atom: the puckering Vina / GNINA cannot change
    (they rotate acyclic bonds only)."""
    out = []
    for ring in mol.GetRingInfo().AtomRings():
        if not 5 <= len(ring) <= 7:
            continue
        atoms = [mol.GetAtomWithIdx(i) for i in ring]
        if any(a.GetIsAromatic() for a in atoms):
            continue
        if any(a.GetHybridization() == Chem.HybridizationType.SP3 for a in atoms):
            out.append(tuple(ring))
    return out


def ring_diverse_conformers(mol_h: Chem.Mol, seed: int, n_total: int = 3, n_try: int = 30, window_kcal: float = 10.0,
                            min_rmsd: float = 0.3) -> list[Chem.Mol]:
    """The prepared conformer first, then up to n_total - 1 more whose flexible rings (see flexible_ring_atoms) pucker differently:
    ETKDGv3 conformers (RDKit, seeded) minimised with MMFF94, within `window_kcal` of the lowest energy, picked by increasing
    energy when the ring-atom RMSD to every conformer already picked is > `min_rmsd` A. A ligand without such rings returns only the
    prepared conformer."""
    from rdkit.Chem import rdMolAlign

    rings = flexible_ring_atoms(mol_h)
    base = Chem.Mol(mol_h)
    if not rings or n_total < 2 or not AllChem.MMFFHasAllMoleculeParams(mol_h):
        return [base]
    ring_idx = sorted({i for r in rings for i in r})
    params = rdDistGeom.ETKDGv3()
    params.randomSeed = seed + 1
    params.pruneRmsThresh = 0.5
    probe = Chem.Mol(mol_h)
    probe.RemoveAllConformers()
    cids = list(rdDistGeom.EmbedMultipleConfs(probe, n_try, params))
    if not cids:
        return [base]
    res = AllChem.MMFFOptimizeMoleculeConfs(probe, maxIters=5000)
    energies = {cid: r[1] for cid, r in zip(cids, res)}
    emin = min(energies.values())
    picked = [base]

    def ring_rmsd(a: Chem.Mol, b: Chem.Mol) -> float:
        amap = [(i, i) for i in ring_idx]
        return rdMolAlign.AlignMol(Chem.Mol(a), b, atomMap=amap)  # least-squares fit on the ring atoms only; returns the RMSD

    for cid in sorted(cids, key=lambda c: energies[c]):
        if len(picked) >= n_total:
            break
        if energies[cid] - emin > window_kcal:
            continue
        cand = Chem.Mol(probe)
        cand.RemoveAllConformers()
        cand.AddConformer(Chem.Conformer(probe.GetConformer(cid)), assignId=True)
        if all(ring_rmsd(cand, p) > min_rmsd for p in picked):
            picked.append(cand)
    return picked


def other_protomers(canonical: str, major: str, max_species: int = 3) -> list[str]:
    """Other ionisation states Dimorphite-DL finds for the ligand in pH 6.4-8.4 (the window the ADME panel already uses), without `major`."""
    from ..adme.species import species_at_ph74

    states, _ = species_at_ph74(canonical)
    seen = {major}
    out = []
    for s in states:
        if s["smiles"] not in seen:
            seen.add(s["smiles"])
            out.append(s["smiles"])
    return out[:max_species - 1]


def embed_state(state_smiles: str, seed: int) -> Chem.Mol:
    mol = Chem.AddHs(Chem.MolFromSmiles(state_smiles))
    embed_3d(mol, seed)
    return mol


def sdf_block(mol: Chem.Mol, title: str) -> str:
    m = Chem.Mol(mol)
    m.SetProp("_Name", title)
    return Chem.MolToMolBlock(m) + "$$$$\n"
