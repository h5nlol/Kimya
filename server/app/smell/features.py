"""Molecule -> graph tensors, bit-identical to OpenPOM's GraphFeaturizer (checked by train/check_equivalence.py).

Atom (134): one-hot total valence 0-6, degree 0-5, total H 0-4, formal charge [-1,-2,1,2,0], atomic number 1-100,
hybridisation [SP,SP2,SP3,SP3D,SP3D2]; each block has a trailing 'unknown' slot. Bond (6): [0, single, double, triple,
aromatic, in-ring], each bond in both directions."""
from __future__ import annotations

import numpy as np
from rdkit import Chem

ATOM_FDIM = 134
BOND_FDIM = 6
_SETS = (
    [0, 1, 2, 3, 4, 5, 6],   # total valence
    [0, 1, 2, 3, 4, 5],      # total degree
    [0, 1, 2, 3, 4],         # total number of H
    [-1, -2, 1, 2, 0],       # formal charge
    list(range(100)),        # atomic number - 1
)
_HYB = ["SP", "SP2", "SP3", "SP3D", "SP3D2"]
_BT = Chem.rdchem.BondType


def _one_hot(val, allowed) -> list[int]:
    v = [0] * (len(allowed) + 1)
    v[allowed.index(val) if val in allowed else -1] = 1
    return v


def atom_vector(a: Chem.Atom) -> list[int]:
    vals = (a.GetTotalValence(), a.GetTotalDegree(), a.GetTotalNumHs(), a.GetFormalCharge(), a.GetAtomicNum() - 1)
    f: list[int] = []
    for allowed, v in zip(_SETS, vals):
        f += _one_hot(v, allowed)
    return f + _one_hot(str(a.GetHybridization()), _HYB)


def bond_vector(b: Chem.Bond) -> list[int]:
    t = b.GetBondType()
    return [0, int(t == _BT.SINGLE), int(t == _BT.DOUBLE), int(t == _BT.TRIPLE), int(t == _BT.AROMATIC), int(b.IsInRing())]


def featurize(mol: Chem.Mol) -> dict[str, np.ndarray]:
    """x (V,134) float32, edge_index (2,E) int64, edge_attr (E,6) float32."""
    # DeepChem renumbers atoms canonically first; the network is permutation-invariant, so the order is irrelevant here.
    x = np.asarray([atom_vector(a) for a in mol.GetAtoms()], dtype=np.float32)
    src: list[int] = []
    dst: list[int] = []
    ea: list[list[int]] = []
    for b in mol.GetBonds():
        i, j = b.GetBeginAtomIdx(), b.GetEndAtomIdx()
        src += [i, j]
        dst += [j, i]
        ea += [bond_vector(b)] * 2
    return {
        "x": x,
        "edge_index": np.asarray([src, dst], dtype=np.int64).reshape(2, -1),
        "edge_attr": np.asarray(ea, dtype=np.float32).reshape(-1, BOND_FDIM),
    }
