"""Docking engines: AutoDock Vina 1.2.7 (vina / ad4 scoring) and GNINA 1.3.

Linux-only at runtime (the `vina` wheel and the gnina / autogrid4 binaries have no Windows build); imports are lazy
so the rest of the server runs everywhere.
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

from rdkit import Chem

from ..versions import autogrid_version, python_tools

HERE = Path(__file__).parent
AD4ZN_DAT = HERE / "AD4Zn.dat"
ZINC_PSEUDO = HERE / "zinc_pseudo.py"

N_POSES = 9
KCAL_PER_PK = 1.3642   # RT ln(10) at 298.15 K: GNINA reports CNNaffinity as -log10(K), a free energy is -KCAL_PER_PK * CNNaffinity


class EngineError(RuntimeError):
    pass


@dataclass
class RawPose:
    score_kcal: float
    mol: Chem.Mol             # with hydrogens, 3D pose
    cnn_score: float | None = None
    cnn_affinity: float | None = None
    variant: str | None = None   # which starting structure of the ligand (protonation state / conformer) produced this pose


# ---- poses from Vina PDBQT -> RDKit ----------------------------------------------------------------

def poses_from_vina_pdbqt(pdbqt: str, energies: list[float]) -> list[RawPose]:
    """Meeko turns the multi-MODEL Vina output back into an RDKit molecule (all atoms, bond orders from the
    SMILES stored in the PDBQT remarks), one conformer per pose."""
    from meeko import PDBQTMolecule, RDKitMolCreate

    pm = PDBQTMolecule(pdbqt, is_dlg=False, skip_typing=True)
    mols = RDKitMolCreate.from_pdbqt_mol(pm)
    if not mols or mols[0] is None:
        raise EngineError("Meeko could not rebuild the docked poses from the Vina output.")
    mol = mols[0]
    out = []
    for i, conf in enumerate(mol.GetConformers()):
        m = Chem.Mol(mol)
        m.RemoveAllConformers()
        m.AddConformer(Chem.Conformer(conf), assignId=True)
        score = energies[i] if i < len(energies) else float("nan")
        out.append(RawPose(float(score), m))
    return out


# ---- Vina ----------------------------------------------------------------------------------------

def run_vina(receptor_pdbqt: Path, ligand_pdbqt: str, box: dict, seed: int, exhaustiveness: int, cpus: int) -> list[RawPose]:
    from vina import Vina

    v = Vina(sf_name="vina", cpu=cpus, seed=seed, verbosity=0)
    v.set_receptor(rigid_pdbqt_filename=str(receptor_pdbqt))
    v.set_ligand_from_string(ligand_pdbqt)
    v.compute_vina_maps(center=box["center"], box_size=box["size"])
    v.dock(exhaustiveness=exhaustiveness, n_poses=20)
    energies = [float(e[0]) for e in v.energies(n_poses=N_POSES)]
    return poses_from_vina_pdbqt(v.poses(n_poses=N_POSES), energies)


def add_zinc_pseudo_atoms(receptor_pdbqt: Path, out_pdbqt: Path) -> int:
    """AutoDock-Vina's zinc_pseudo.py (vendored unchanged): adds tetrahedral TZ pseudo atoms, zeroes the Zn charge."""
    p = subprocess.run(
        [sys.executable, str(ZINC_PSEUDO), "-r", str(receptor_pdbqt), "-o", str(out_pdbqt)],
        capture_output=True, text=True, timeout=120,
    )
    if p.returncode != 0 or not out_pdbqt.exists():
        raise EngineError("zinc_pseudo.py failed: " + (p.stderr or p.stdout).strip()[-300:])
    return sum(1 for l in out_pdbqt.read_text().splitlines() if l.startswith(("ATOM", "HETATM")) and l.split()[-1] == "TZ")


def _pdbqt_types(pdbqt_text: str) -> list[str]:
    seen: list[str] = []
    for l in pdbqt_text.splitlines():
        if l.startswith(("ATOM", "HETATM")):
            t = l[77:79].strip() if len(l) >= 79 else l.split()[-1]
            if t and t not in seen:
                seen.append(t)
    return seen


def write_ad4zn_gpf(gpf: Path, receptor_tz: Path, ligand_pdbqt: str, box: dict, spacing: float = 0.375) -> None:
    """GPF exactly as in the AutoDock-Vina zinc tutorial (prepare_gpf4zn.py output), without needing MGLTools.

    npts = box size / spacing (even, as AutoGrid requires), parameter_file AD4Zn.dat, the six nbp_r_eps lines.
    """
    npts = [int(round(s / spacing)) // 2 * 2 for s in box["size"]]
    rec_types = _pdbqt_types(receptor_tz.read_text())
    lig_types = _pdbqt_types(ligand_pdbqt)
    prefix = receptor_tz.stem
    lines = [
        f"npts {npts[0]} {npts[1]} {npts[2]}",
        "parameter_file AD4Zn.dat",
        f"gridfld {prefix}.maps.fld",
        f"spacing {spacing}",
        "receptor_types " + " ".join(rec_types),
        "ligand_types " + " ".join(lig_types),
        f"receptor {receptor_tz.name}",
        "gridcenter " + " ".join(f"{c:.3f}" for c in box["center"]),
        "smooth 0.5",
        *[f"map {prefix}.{t}.map" for t in lig_types],
        f"elecmap {prefix}.e.map",
        f"dsolvmap {prefix}.d.map",
        "dielectric -0.1465",
        "nbp_r_eps 0.25 23.2135 12 6 NA TZ",
        "nbp_r_eps 2.1   3.8453 12 6 OA Zn",
        "nbp_r_eps 2.25  7.5914 12 6 SA Zn",
        "nbp_r_eps 1.0   0.0    12 6 HD Zn",
        "nbp_r_eps 2.0   0.0060 12 6 NA Zn",
        "nbp_r_eps 2.0   0.2966 12 6  N Zn",
    ]
    gpf.write_text("\n".join(lines) + "\n")


def run_ad4zn(receptor_pdbqt: Path, ligand_pdbqt: str, box: dict, seed: int, exhaustiveness: int, cpus: int,
              workdir: Path, autogrid: str, log) -> list[RawPose]:
    """AutoDock4Zn following the official 'docking with zinc metalloproteins' procedure:
    zinc_pseudo.py -> GPF -> autogrid4 -> Vina with --scoring ad4 on the maps."""
    from vina import Vina

    exe = shutil.which(autogrid)
    if not exe:
        raise EngineError("autogrid4 is not installed on this server.")
    tools = python_tools()
    wd = workdir / "ad4zn"
    wd.mkdir(parents=True, exist_ok=True)
    tz = wd / "receptor_tz.pdbqt"
    n_tz = add_zinc_pseudo_atoms(receptor_pdbqt, tz)
    log("zinc", "zinc_pseudo.py (AutoDock-Vina repository)", None, f"{n_tz} tetrahedral zinc pseudo atom(s) (TZ) added, Zn charge set to 0")
    shutil.copy(AD4ZN_DAT, wd / "AD4Zn.dat")
    gpf = wd / "receptor_tz.gpf"
    write_ad4zn_gpf(gpf, tz, ligand_pdbqt, box)
    p = subprocess.run([exe, "-p", gpf.name, "-l", "receptor_tz.glg"], cwd=wd, capture_output=True, text=True, timeout=1200)
    maps_fld = wd / "receptor_tz.maps.fld"
    if p.returncode != 0 or not maps_fld.exists():
        raise EngineError("AutoGrid4 failed: " + ((p.stdout or "") + (p.stderr or "")).strip()[-300:])
    log("grid", "AutoGrid4", autogrid_version(autogrid), f"affinity maps written (AD4Zn.dat parameters, spacing 0.375 A)")

    v = Vina(sf_name="ad4", cpu=cpus, seed=seed, verbosity=0)
    v.load_maps(map_prefix_filename=str(wd / "receptor_tz"))
    v.set_ligand_from_string(ligand_pdbqt)
    v.dock(exhaustiveness=exhaustiveness, n_poses=20)
    energies = [float(e[0]) for e in v.energies(n_poses=N_POSES)]
    log("dock", "AutoDock Vina (ad4 scoring)", tools.get("vina"), f"exhaustiveness {exhaustiveness}, seed {seed}, {len(energies)} poses")
    return poses_from_vina_pdbqt(v.poses(n_poses=N_POSES), energies)


# ---- GNINA ---------------------------------------------------------------------------------------

def gnina_command(gnina: str, receptor_pdb: Path, ligand_sdf: Path, out_sdf: Path, box: dict, seed: int,
                  exhaustiveness: int, cpus: int, num_modes: int = N_POSES, cnn_scoring: str = "rescore") -> list[str]:
    c, s = box["center"], box["size"]
    return [
        gnina, "-r", str(receptor_pdb), "-l", str(ligand_sdf), "-o", str(out_sdf),
        "--center_x", f"{c[0]:.3f}", "--center_y", f"{c[1]:.3f}", "--center_z", f"{c[2]:.3f}",
        "--size_x", f"{s[0]:.1f}", "--size_y", f"{s[1]:.1f}", "--size_z", f"{s[2]:.1f}",
        "--exhaustiveness", str(exhaustiveness), "--seed", str(seed), "--num_modes", str(num_modes),
        # The authors' recommended docking protocol: Vina-style search, CNN rescoring of the final poses with the default
        # ensemble, poses sorted by CNN pose score (these three are GNINA's defaults, passed explicitly so they cannot drift).
        "--cnn_scoring", cnn_scoring, "--pose_sort_order", "CNNscore", "--cpu", str(cpus), "--no_gpu",
    ]


def parse_gnina_sdf(path: Path) -> list[RawPose]:
    out = []
    for m in Chem.SDMolSupplier(str(path), removeHs=False, sanitize=True):
        if m is None:
            continue
        g = lambda k: float(m.GetProp(k)) if m.HasProp(k) else None  # noqa: E731
        aff = g("minimizedAffinity")
        out.append(RawPose(aff if aff is not None else float("nan"), m, cnn_score=g("CNNscore"), cnn_affinity=g("CNNaffinity")))
    # Rank by CNN pose score (what the GNINA papers use to choose the pose); the sort is stable and the file is already in that order.
    out.sort(key=lambda p: -(p.cnn_score if p.cnn_score is not None else float("-inf")))
    return out


def run_gnina(gnina: str, receptor_pdb: Path, ligand_sdf_text: str, box: dict, seed: int, exhaustiveness: int,
              cpus: int, workdir: Path, timeout: int, num_modes: int = N_POSES, cnn_scoring: str = "rescore",
              tag: str = "") -> list[RawPose]:
    exe = shutil.which(gnina)
    if not exe:
        raise EngineError("GNINA is not installed on this server.")
    wd = workdir / ("gnina" + tag)
    wd.mkdir(parents=True, exist_ok=True)
    lig = wd / "ligand.sdf"
    lig.write_text(ligand_sdf_text)
    out = wd / "out.sdf"
    cmd = gnina_command(exe, receptor_pdb, lig, out, box, seed, exhaustiveness, cpus, num_modes, cnn_scoring)
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, env={**os.environ, "OMP_NUM_THREADS": str(cpus)})
    except subprocess.TimeoutExpired as e:
        raise EngineError(f"GNINA took longer than {timeout} s and was stopped.") from e
    if p.returncode != 0 or not out.exists():
        raise EngineError("GNINA failed: " + ((p.stderr or "") + (p.stdout or "")).strip()[-300:])
    poses = parse_gnina_sdf(out)
    if not poses:
        raise EngineError("GNINA returned no poses.")
    return poses
