"""Protein-ligand interactions with PLIP (Salentin/Adasme et al.) for the top poses.

PLIP reads a PDB file, so each pose is written as a HETATM residue 'LIG' (chain Z) appended to the prepared receptor.
PLIP atom indices (`orig_idx`) are 1-based positions in that file, so ligand atom k of the pose is orig_idx - n_receptor_atoms.
"""
from __future__ import annotations

import tempfile
from pathlib import Path
from typing import Any

from rdkit import Chem

LIG_RESNAME, LIG_CHAIN = "LIG", "Z"


def patch_openbabel_iterators() -> int:
    """openbabel-wheel (manylinux 3.1.1.23) aborts the whole process with `terminate called after throwing an instance of
    'swig::stop_iteration'` whenever a SWIG std::vector proxy is iterated with `for` (the C++ exception that ends the SWIG iterator
    is not caught). `openbabel.pybel` does that at import time (plugin lists), so `import plip` killed the server.
    Iterating by index (len + __getitem__, plain Python IndexError semantics) avoids the SWIG iterator."""
    from openbabel import openbabel as ob

    n = 0
    for cls in vars(ob).values():
        if isinstance(cls, type) and callable(getattr(cls, "iterator", None)) and hasattr(cls, "__len__") and hasattr(cls, "__getitem__"):
            cls.__iter__ = lambda self: (self[i] for i in range(len(self)))
            n += 1
    return n


def _xyz(a: Any) -> list[float] | None:
    try:
        c = a.coords if hasattr(a, "coords") else a
        return [round(float(c[0]), 3), round(float(c[1]), 3), round(float(c[2]), 3)]
    except Exception:  # noqa: BLE001 - geometry is optional decoration
        return None


def complex_pdb(receptor_pdb: str, pose_mol: Chem.Mol) -> tuple[str, int]:
    """Receptor text + ligand HETATM block. Returns (text, number of receptor atom records)."""
    rec_lines = [l for l in receptor_pdb.splitlines() if l.startswith(("ATOM", "HETATM"))]
    n_rec = sum(1 for l in rec_lines if l.startswith(("ATOM", "HETATM")))
    lig = Chem.MolToPDBBlock(pose_mol, flavor=2).splitlines()  # flavor 2: no CONECT, we write our own with offset serials
    out = list(rec_lines)
    for l in lig:
        if l.startswith(("HETATM", "ATOM")):
            serial = int(l[6:11]) + n_rec
            out.append(f"HETATM{serial:5d}" + l[11:17] + LIG_RESNAME + " " + LIG_CHAIN + "   1" + l[26:])
    # CONECT with serials offset past the receptor; a double bond lists the neighbour twice (PDB convention)
    for atom in pose_mol.GetAtoms():
        nbrs: list[int] = []
        for b in atom.GetBonds():
            other = b.GetOtherAtomIdx(atom.GetIdx()) + 1 + n_rec
            nbrs += [other] * max(1, int(round(b.GetBondTypeAsDouble())))
        for k in range(0, len(nbrs), 4):
            out.append("CONECT" + f"{atom.GetIdx() + 1 + n_rec:5d}" + "".join(f"{n:5d}" for n in nbrs[k:k + 4]))
    out.append("END")
    return "\n".join(out) + "\n", n_rec


def _row(kind: str, it: Any, lig_idx: list[int], n_rec: int, dist: float | None, lig_xyz, prot_xyz) -> dict:
    resnr = getattr(it, "resnr", None)
    restype = getattr(it, "restype", None)
    chain = getattr(it, "reschain", None)
    return {
        "type": kind,
        "residue": f"{restype}{resnr}" if restype is not None else None,
        "resname": restype,
        "resnr": resnr,
        "chain": chain,
        "distance": round(float(dist), 2) if dist is not None else None,
        "ligand_atoms": sorted({int(i) - n_rec for i in lig_idx if int(i) > n_rec}),  # 1-based, pose SDF order
        "ligand_xyz": lig_xyz,
        "protein_xyz": prot_xyz,
    }


def _collect(site: Any, n_rec: int) -> list[dict]:
    rows: list[dict] = []

    def add(kind, items, fn):
        for it in items:
            try:
                rows.append(fn(it))
            except Exception:  # noqa: BLE001 - one odd record must not lose the others
                continue

    add("hydrophobic", site.hydrophobic_contacts, lambda i: _row(
        "hydrophobic", i, [i.ligatom_orig_idx], n_rec, i.distance, _xyz(i.ligatom), _xyz(i.bsatom)))
    add("hydrogen_bond", site.hbonds_ldon, lambda i: _row(  # ligand donates
        "hydrogen_bond", i, [i.d_orig_idx], n_rec, i.distance_ad, _xyz(i.d), _xyz(i.a)))
    add("hydrogen_bond", site.hbonds_pdon, lambda i: _row(  # protein donates
        "hydrogen_bond", i, [i.a_orig_idx], n_rec, i.distance_ad, _xyz(i.a), _xyz(i.d)))
    add("salt_bridge", site.saltbridge_lneg, lambda i: _row(  # ligand negative, protein positive
        "salt_bridge", i, list(i.negative.atoms_orig_idx), n_rec, i.distance, _xyz(i.negative.center), _xyz(i.positive.center)))
    add("salt_bridge", site.saltbridge_pneg, lambda i: _row(  # ligand positive, protein negative
        "salt_bridge", i, list(i.positive.atoms_orig_idx), n_rec, i.distance, _xyz(i.positive.center), _xyz(i.negative.center)))
    add("pi_stacking", site.pistacking, lambda i: _row(
        "pi_stacking", i, list(i.ligandring.atoms_orig_idx), n_rec, i.distance, _xyz(i.ligandring.center), _xyz(i.proteinring.center)))
    add("pi_cation", site.pication_laro, lambda i: _row(  # ligand ring, protein cation
        "pi_cation", i, list(i.ring.atoms_orig_idx), n_rec, i.distance, _xyz(i.ring.center), _xyz(i.charge.center)))
    add("pi_cation", site.pication_paro, lambda i: _row(  # protein ring, ligand cation
        "pi_cation", i, list(i.charge.atoms_orig_idx), n_rec, i.distance, _xyz(i.charge.center), _xyz(i.ring.center)))
    add("halogen_bond", site.halogen_bonds, lambda i: _row(
        "halogen_bond", i, [i.don_orig_idx], n_rec, i.distance, _xyz(i.don.x), _xyz(i.acc.o)))
    add("water_bridge", site.water_bridges, lambda i: _row(
        "water_bridge", i, [i.d_orig_idx if i.protisdon is False else i.a_orig_idx], n_rec, i.distance_aw,
        _xyz(i.d if i.protisdon is False else i.a), _xyz(i.water)))
    add("metal_complex", site.metal_complexes, lambda i: _row(
        "metal_complex", i, [i.target_orig_idx] if i.location == "ligand" else [], n_rec, i.distance,
        _xyz(i.target) if i.location == "ligand" else None, _xyz(i.metal)))
    rows.sort(key=lambda r: (r["type"], r["distance"] if r["distance"] is not None else 99))
    return rows


def analyze_pose(receptor_pdb: str, pose_mol: Chem.Mol) -> list[dict]:
    """PLIP interaction list for one pose (pose_mol has hydrogens and 3D coordinates)."""
    patch_openbabel_iterators()
    from plip.structure.preparation import PDBComplex

    text, n_rec = complex_pdb(receptor_pdb, pose_mol)
    with tempfile.TemporaryDirectory() as td:
        path = Path(td) / "complex.pdb"
        path.write_text(text)
        c = PDBComplex()
        c.load_pdb(str(path))
        c.analyze()
        rows: list[dict] = []
        for key, site in c.interaction_sets.items():
            if str(key).startswith(LIG_RESNAME + ":"):
                rows += _collect(site, n_rec)
    return rows
