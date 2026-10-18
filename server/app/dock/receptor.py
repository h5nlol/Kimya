"""Receptor preparation: filter -> PDBFixer (+ OpenMM hydrogens at pH 7.4) -> Meeko PDBQT.

Pure functions; no network (the PDB text is passed in).
"""
from __future__ import annotations

import io
import math
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

from ..versions import python_tools
from .additives import METALS, WATERS, is_additive, is_cofactor

PH = 7.4
METAL_BOND = 2.7  # A, His N / Cys S to metal -> treated as coordinated


class ReceptorError(RuntimeError):
    """Something wrong with the receptor (shown to the user as the job error)."""


@dataclass
class HetGroup:
    comp: str
    chain: str
    resnum: int
    icode: str
    coords: list[tuple[float, float, float]] = field(default_factory=list)

    @property
    def n_heavy(self) -> int:
        return len(self.coords)

    @property
    def label(self) -> str:
        return f"{self.comp} {self.chain}{self.resnum}{self.icode.strip()}"


@dataclass
class Filtered:
    pdb: str                      # filtered text: protein + kept metals (no hydrogens)
    metals: list[dict]            # [{name, chain, resnum, xyz}]
    het_groups: list[HetGroup]    # every non-water, non-metal hetero group seen (candidates for the box)
    dropped_cofactors: list[str]
    n_heavy: int
    protein_xyz: list[tuple[float, float, float]] = field(default_factory=list)  # protein + metal heavy atoms


def _xyz(line: str) -> tuple[float, float, float]:
    return float(line[30:38]), float(line[38:46]), float(line[46:54])


def _element(line: str) -> str:
    el = line[76:78].strip().upper() if len(line) >= 78 else ""
    if el:
        return el
    name = line[12:16].strip()
    return name[:1].upper() if name else ""


def filter_structure(pdb_text: str, keep_comp_as_residue: frozenset[str] | None = None) -> Filtered:
    """Keep the first model, one altloc, protein/nucleic ATOMs, modified residues PDBFixer can fix, and metals.

    Drops waters, additives (src/protein/additives.ts), all other hetero groups (the bound drug included) and
    all input hydrogens (re-added consistently later). Hetero groups are recorded so a box can be built around one.
    """
    if keep_comp_as_residue is None:
        from pdbfixer.pdbfixer import substitutions

        keep_comp_as_residue = frozenset(substitutions)  # MSE, SEP, TPO ... become standard residues

    out: list[str] = []
    metals: list[dict] = []
    groups: dict[tuple, HetGroup] = {}
    dropped_cof: list[str] = []
    alt_choice: dict[tuple, str] = {}
    n_heavy = 0
    prot_xyz: list[tuple[float, float, float]] = []

    for line in pdb_text.splitlines():
        rec = line[:6]
        if rec.startswith("ENDMDL"):
            break
        if rec not in ("ATOM  ", "HETATM") or len(line) < 54:
            continue
        comp = line[17:20].strip().upper()
        chain, resnum_s, icode = line[21], line[22:26], line[26]
        try:
            resnum = int(resnum_s)
            xyz = _xyz(line)
        except ValueError:
            continue
        el = _element(line)
        if el in ("H", "D"):
            continue
        rkey = (chain, resnum, icode)
        alt = line[16]
        if alt != " ":
            chosen = alt_choice.setdefault(rkey + (line[12:16],), alt)
            if chosen != alt:
                continue
        line = line[:16] + " " + line[17:]

        if rec == "ATOM  " or comp in keep_comp_as_residue:
            out.append(line)
            n_heavy += 1
            prot_xyz.append(xyz)
            continue
        if comp in WATERS:
            continue
        if comp in METALS:
            out.append(line)
            n_heavy += 1
            prot_xyz.append(xyz)
            metals.append({"name": comp, "chain": chain, "resnum": resnum, "xyz": list(xyz)})
            continue
        gk = (comp, chain, resnum, icode)
        g = groups.setdefault(gk, HetGroup(comp, chain, resnum, icode))
        g.coords.append(xyz)
        if is_cofactor(comp) and comp not in dropped_cof:
            dropped_cof.append(comp)

    return Filtered(
        pdb="\n".join(out) + "\nEND\n",
        metals=metals,
        het_groups=list(groups.values()),
        dropped_cofactors=dropped_cof,
        n_heavy=n_heavy,
        protein_xyz=prot_xyz,
    )


def restrict_to_site(f: Filtered, box: dict, margin: float = 10.0) -> tuple[Filtered, list[str]]:
    """Keep only the chains that have an atom within `margin` A of the box (used when the whole entry exceeds the atom limit:
    e.g. a COX-2 dimer or a neuraminidase tetramer, where the other subunits are far from the docked site)."""
    lo = [c - s / 2 - margin for c, s in zip(box["center"], box["size"])]
    hi = [c + s / 2 + margin for c, s in zip(box["center"], box["size"])]
    lines = [l for l in f.pdb.splitlines() if l[:6] in ("ATOM  ", "HETATM")]
    keep = {l[21] for l in lines if all(a <= v <= b for v, a, b in zip(_xyz(l), lo, hi))}
    kept = [l for l in lines if l[21] in keep]
    xyz = [_xyz(l) for l in kept]
    return Filtered(
        pdb="\n".join(kept) + "\nEND\n",
        metals=[m for m in f.metals if m["chain"] in keep],
        het_groups=f.het_groups,
        dropped_cofactors=f.dropped_cofactors,
        n_heavy=len(kept),
        protein_xyz=xyz,
    ), sorted(keep)


def _contacts(g: HetGroup, protein_xyz: list[tuple[float, float, float]], cutoff: float = 4.5) -> int:
    c2 = cutoff * cutoff
    return sum(
        1 for p in protein_xyz
        if any((p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2 < c2 for q in g.coords)
    )


def pick_reference_ligand(groups: list[HetGroup], comp: str | None,
                          protein_xyz: list[tuple[float, float, float]] | None = None) -> HetGroup | None:
    """The hetero group to centre the box on.

    `comp` given: the copy of that component buried deepest in the protein (most protein atoms within 4.5 A;
    entries often hold copies that sit on a crystal contact), ties by chain / number. Otherwise the largest
    drug-like group; additives and fragments under 6 heavy atoms are ignored, cofactors only if nothing else is there.
    """
    def rank(g: HetGroup):
        return (-(_contacts(g, protein_xyz) if protein_xyz else 0), g.chain, g.resnum)

    if comp:
        c = comp.strip().upper()
        found = [g for g in groups if g.comp == c]
        if not found:
            raise ReceptorError(f"Ligand '{comp}' was not found in this structure.")
        return min(found, key=rank)
    cand = [g for g in groups if not is_additive(g.comp) and g.n_heavy >= 6]
    drug = [g for g in cand if not is_cofactor(g.comp)] or cand
    if not drug:
        return None
    top = max(g.n_heavy for g in drug)
    return min((g for g in drug if g.n_heavy == top), key=rank)


# ---- hydrogens ----------------------------------------------------------------------------------

def _variants(topology, positions, metals: list[dict]) -> list[str | None]:
    """OpenMM Modeller variant per residue. Only metal-bound His / Cys are forced; the rest follow pH 7.4."""
    mxyz = [m["xyz"] for m in metals]
    out: list[str | None] = []
    for res in topology.residues():
        variant = None
        if mxyz and res.name in ("HIS", "HID", "HIE", "HIP", "CYS", "CYX"):
            atoms = {a.name: a for a in res.atoms()}

            def bound(name: str, cutoff: float) -> bool:
                a = atoms.get(name)
                if a is None:
                    return False
                p = positions[a.index]
                x, y, z = p.x * 10.0, p.y * 10.0, p.z * 10.0  # nm -> A
                return any(math.dist((x, y, z), m) < cutoff for m in mxyz)

            if res.name.startswith("HI"):
                nd1, ne2 = bound("ND1", METAL_BOND), bound("NE2", METAL_BOND)
                if ne2 and not nd1:
                    variant = "HID"  # proton on ND1, NE2 lone pair on the metal
                elif nd1 and not ne2:
                    variant = "HIE"
                elif nd1 and ne2:
                    variant = "HID"
            elif bound("SG", METAL_BOND + 0.3):
                variant = "CYX"  # no HG: thiolate on the metal
        out.append(variant)
    return out


def _misplaced_oxt(topology, positions) -> list:
    """PDBFixer can add a terminal OXT less than 2 A from the C-alpha (seen on the C-terminal PRO of 1EQG). RDKit then bonds it to CA
    (valence 5) and Meeko cannot build the residue, so such atoms are removed; a terminal carboxylate O is not needed for docking."""
    out = []
    for res in topology.residues():
        atoms = {a.name: a for a in res.atoms()}
        oxt, ca = atoms.get("OXT"), atoms.get("CA")
        if oxt is None or ca is None:
            continue
        a, b = positions[oxt.index], positions[ca.index]
        if math.dist((a.x * 10.0, a.y * 10.0, a.z * 10.0), (b.x * 10.0, b.y * 10.0, b.z * 10.0)) < 2.2:
            out.append(oxt)
    return out


@dataclass
class Prepared:
    pdb_path: Path          # prepared receptor with hydrogens (PLIP, GNINA, viewers)
    pdbqt_path: Path        # Meeko rigid receptor
    meeko_notes: str = ""


def prepare(filtered: Filtered, workdir: Path, log, seed: int = 42) -> Prepared:
    """PDBFixer + OpenMM hydrogens + Meeko. `log(step, tool, version, detail)` records each step.

    OpenMM's Modeller.addHydrogens (no force field) starts hydrogens at random positions and relaxes them with a crude model, and
    PDBFixer places missing atoms with a random seed. Both are seeded from the job seed, so the same job gives the same receptor;
    when Meeko still cannot template a residue because a hydrogen landed on top of a neighbour (about 1 run in 4 on large entries),
    hydrogens are placed again with the next seed (up to 3 attempts) and the log says so."""
    import random

    from openmm import app, unit
    from pdbfixer import PDBFixer

    tools = python_tools()
    workdir.mkdir(parents=True, exist_ok=True)

    fixer = PDBFixer(pdbfile=io.StringIO(filtered.pdb))
    fixer.findMissingResidues()
    n_gaps = len(fixer.missingResidues)
    fixer.missingResidues = {}  # no loop modelling: gaps stay gaps (kept honest in the log)
    fixer.findNonstandardResidues()
    n_nonstd = len(fixer.nonstandardResidues)
    fixer.replaceNonstandardResidues()
    fixer.findMissingAtoms()
    n_missing = sum(len(v) for v in fixer.missingAtoms.values()) + sum(len(v) for v in fixer.missingTerminals.values())
    fixer.addMissingAtoms(seed=seed)
    log("fix", "PDBFixer", tools.get("pdbfixer"),
        f"{n_missing} missing heavy atoms added, {n_nonstd} non-standard residues replaced, {n_gaps} chain gaps left as gaps")

    variants = _variants(fixer.topology, fixer.positions, filtered.metals)
    forced = sum(1 for v in variants if v)
    prepared = workdir / "receptor_h.pdb"
    pdbqt = workdir / "receptor.pdbqt"
    for attempt in range(3):
        modeller = app.Modeller(fixer.topology, fixer.positions)
        bad_oxt = _misplaced_oxt(modeller.topology, modeller.positions)
        if bad_oxt:  # see _misplaced_oxt
            modeller.delete(bad_oxt)
            log("fix", "Kimya", None, f"{len(bad_oxt)} C-terminal OXT atom(s) PDBFixer placed on top of the C-alpha removed")
        random.seed(seed + attempt)
        modeller.addHydrogens(pH=PH, variants=variants)
        log("protonate", "OpenMM Modeller.addHydrogens", tools.get("openmm"),
            f"hydrogens added at pH {PH}" + (f"; {forced} metal-bound His/Cys set explicitly (no proton on the metal-binding atom)" if forced else "")
            + (f"; attempt {attempt + 1} (Meeko could not template a residue after the previous hydrogen placement)" if attempt else ""))
        with open(prepared, "w") as fh:
            app.PDBFile.writeFile(modeller.topology, modeller.positions, fh, keepIds=True)
        try:
            notes = run_meeko_receptor(prepared, pdbqt)
            break
        except ReceptorError:
            if attempt == 2:
                raise
    log("pdbqt", "Meeko mk_prepare_receptor", tools.get("meeko"), "receptor converted to AutoDock atom types and charges" + (f" ({notes})" if notes else ""))
    return Prepared(prepared, pdbqt, notes)


def run_meeko_receptor(pdb: Path, out_pdbqt: Path) -> str:
    """Meeko's own CLI (documented entry point), run in a subprocess so a Meeko exit() cannot kill the worker."""
    base = [sys.executable, "-c", "import sys; from meeko.cli.mk_prepare_receptor import main; sys.argv[0]='mk_prepare_receptor'; main()"]

    def run(extra: list[str]) -> subprocess.CompletedProcess:
        return subprocess.run(
            [*base, "--read_pdb", str(pdb), "-o", str(out_pdbqt.with_suffix("")), "-p", str(out_pdbqt), *extra],
            capture_output=True, text=True, timeout=600,
        )

    p = run([])
    note = ""
    if p.returncode != 0 or not out_pdbqt.exists():
        # Unmatched residues (exotic modifications): delete them rather than fail, and say so.
        p = run(["--delete_bad_res"])
        note = "residues Meeko could not template were deleted"
        if p.returncode != 0 or not out_pdbqt.exists():
            tail = (p.stderr or p.stdout or "").strip().splitlines()[-6:]
            raise ReceptorError("Meeko could not prepare this receptor: " + " | ".join(tail))
    return note


def read_pdbqt_metals(pdbqt: Path) -> list[tuple[str, tuple[float, float, float]]]:
    """Zinc (and other metal) atoms in a receptor PDBQT, as (type, xyz)."""
    out = []
    for line in pdbqt.read_text().splitlines():
        if line.startswith(("ATOM", "HETATM")):
            t = line[77:79].strip() if len(line) >= 79 else line.split()[-1]
            if t.upper() in ("ZN", "MG", "MN", "FE", "CA", "CU"):
                out.append((t, _xyz(line)))
    return out
