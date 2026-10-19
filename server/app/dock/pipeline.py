"""The docking pipeline (SPEC B1): receptor -> ligand -> box -> engine -> PLIP -> result."""
from __future__ import annotations

import re
from pathlib import Path
from typing import Callable

from rdkit import Chem
from rdkit.Chem import rdMolDescriptors

from ..citations import cite, url_for
from ..config import Settings
from ..versions import python_tools, autogrid_version, gnina_version
from . import engines, interactions, ligand as ligand_mod, receptor as receptor_mod
from ..adme.species import major_species_ph74
from .box import box_from_coords, box_rg, contains, validate_box
from .rcsb import fetch_pdb_text
from .additives import WATERS


def _elem(line: str) -> str:
    return (line[76:78].strip() or line[12:16].strip()[:1]).upper()


Progress = Callable[[str], None]


def count_atoms(pdb_text: str) -> int:
    """Non-water ATOM/HETATM records (the 15k-atom receptor limit)."""
    n = 0
    for line in pdb_text.splitlines():
        if line.startswith(("ATOM  ", "HETATM")) and line[17:20].strip().upper() not in WATERS:
            n += 1
    return n


class PrepLog:
    def __init__(self) -> None:
        self.entries: list[dict] = []

    def __call__(self, step: str, tool: str, version: str | None, detail: str) -> None:
        self.entries.append({"step": step, "tool": tool, "version": version, "detail": detail})



def _citation(tool: str, version: str | None, key: str) -> dict:
    c, doi = cite(key)
    return {"tool": tool, "version": version, "citation": c, "doi": doi, "url": url_for(key)}


def pose_sdf(mol: Chem.Mol, rank: int, score: float, extra: dict | None = None) -> str:
    m = Chem.Mol(mol)
    m.SetProp("_Name", f"Kimya pose {rank}")
    m.SetProp("score_kcal_mol", f"{score:.3f}")
    for k, v in (extra or {}).items():
        if v is not None:
            m.SetProp(k, f"{v:.4f}")
    return Chem.MolToMolBlock(m) + "$$$$\n"


def run(
    req: dict,
    job_dir: Path,
    settings: Settings,
    progress: Progress = lambda s: None,
    fetch: Callable[[str], str] = fetch_pdb_text,
) -> dict:
    """Run one docking job. `req` is the validated request (see main.DockRequest)."""
    log = PrepLog()
    warnings: list[str] = []
    tools = python_tools()
    engine = req.get("engine") or "auto"
    seed = int(req.get("seed", 42))
    exhaustiveness = int(req.get("exhaustiveness", 8))
    x = req.get("_x") or {}      # benchmark-only experiment switches (bench/docking); never set through the API
    job_dir.mkdir(parents=True, exist_ok=True)

    # 1. receptor ---------------------------------------------------------------------------------
    progress("fetching receptor")
    rec = req["receptor"]
    if rec.get("pdb_text"):
        pdb_text = rec["pdb_text"]
        log("receptor", "user upload", None, "structure supplied by the user")
    else:
        pdb_text = fetch(rec["pdb_id"])
        log("receptor", "RCSB PDB", None, f"{rec['pdb_id'].upper()} downloaded from files.rcsb.org")
    progress("preparing receptor")
    filt = receptor_mod.filter_structure(pdb_text)
    if filt.n_heavy == 0:
        raise receptor_mod.ReceptorError("No protein atoms found in this structure.")

    # 2. box ---------------------------------------------------------------------------------------
    ref = None
    if req.get("_ref_coords"):   # benchmark: the reference ligand was removed from the structure, its crystal coordinates are given
        ref = receptor_mod.HetGroup("REF", "Z", 0, " ", [tuple(c) for c in req["_ref_coords"]])
        box = box_from_coords(ref.coords)
        log("box", "Kimya", None, f"around the reference ligand coordinates ({ref.n_heavy} heavy atoms) + 4.5 A per side, clamped 16-26 A: center {box['center']}, size {box['size']}")
    elif req.get("box"):
        box = validate_box(req["box"])
        log("box", "user", None, f"center {box['center']}, size {box['size']}")
    else:
        ref = receptor_mod.pick_reference_ligand(filt.het_groups, req.get("cocrystal_ligand"), filt.protein_xyz)
        if ref is None:
            raise receptor_mod.ReceptorError(
                "No box given and no co-crystal ligand found in the structure. Pass `box` or `cocrystal_ligand`."
            )
        box = box_from_coords(ref.coords)
        log("box", "Kimya", None, f"around {ref.label} ({ref.n_heavy} heavy atoms) + 4.5 A per side, clamped 16-26 A: center {box['center']}, size {box['size']}")

    lig = None
    if x.get("box") == "rg" and not req.get("box"):   # Feinstein & Brylinski 2015: cube edge 2.857 x radius of gyration of the docked ligand
        lig = lig or ligand_mod.prepare(req["ligand_smiles"], seed, log, settings.max_smiles)
    if x.get("exh_rule") == "rot":   # exhaustiveness grows with the number of rotatable bonds
        exhaustiveness = int(min(32, max(8, 2 * rdMolDescriptors.CalcNumRotatableBonds(Chem.RemoveHs(lig.mol)))))
        log("exhaustiveness", "Kimya", None, f"exhaustiveness {exhaustiveness} for {rdMolDescriptors.CalcNumRotatableBonds(Chem.RemoveHs(lig.mol))} rotatable bonds")
        box = box_rg(box["center"], lig.mol, x.get("rg_min", 10.0))
        log("box", "Kimya", None, f"cube of 2.857 x Rg of the ligand (Feinstein & Brylinski 2015): size {box['size']}")

    if filt.n_heavy > settings.max_receptor_atoms:  # big assemblies: dock into the subunit(s) that form the site
        full = filt.n_heavy
        filt, chains = receptor_mod.restrict_to_site(filt, box)
        if filt.n_heavy > settings.max_receptor_atoms and x.get("trim_residues", True):
            filt = receptor_mod.restrict_to_residues(filt, box)
            log("clean", "Kimya", None, f"still over the limit: kept the residues within 15 A of the box, {filt.n_heavy} atoms")
            warnings.append("Very large entry: only the residues within 15 A of the binding box were used as the receptor.")
        if filt.n_heavy == 0 or filt.n_heavy > settings.max_receptor_atoms:
            raise receptor_mod.ReceptorError(
                f"Receptor has {full} atoms ({filt.n_heavy} in the chains around the site); the limit is {settings.max_receptor_atoms}. Use a single-chain structure."
            )
        log("clean", "Kimya", None, f"entry has {full} heavy atoms (limit {settings.max_receptor_atoms}): kept chain(s) {', '.join(chains)} within 10 A of the box, {filt.n_heavy} atoms")
        warnings.append(f"Large entry ({full} atoms): only chain(s) {', '.join(chains)}, the ones around the binding site, were used as the receptor.")
    kept = sorted({m["name"] for m in filt.metals})
    log("clean", "Kimya (additives list = src/protein/additives.ts)", None,
        f"waters, crystallisation additives and the bound ligand removed; metals kept: {', '.join(kept) or 'none'}; "
        f"{filt.n_heavy} heavy atoms")
    cofactors = receptor_mod.select_cofactors(filt.het_groups, ref, box)
    far = sorted(set(filt.dropped_cofactors) - {g.comp for g in cofactors})
    if far:
        log("clean", "Kimya", None, f"cofactors elsewhere in the entry (not within 8 A of the box) ignored: {', '.join(far)}")

    # Engine. "auto" (the default): GNINA; plain Vina if GNINA is not installed. Zinc sites also go to GNINA: on the 13 Astex Diverse Set
    # complexes with zinc in the box GNINA put the top pose within 2 A for 10, AutoDock4Zn for 5 (seed 42) and 0 (seed 43)
    # (bench/docking/REPORT.md). AutoDock4Zn stays available as engine "vina", and for "auto" with the benchmark switch zinc_ad4zn.
    zn_in_box = [m for m in filt.metals if m["name"] == "ZN" and contains(box, m["xyz"])]
    have_gnina = gnina_version(settings.gnina) is not None
    if engine == "auto":
        ad4zn_first = bool(zn_in_box) and bool(x.get("zinc_ad4zn")) and bool(autogrid_version(settings.autogrid))
        engine = "vina" if ad4zn_first or not have_gnina else "gnina"
        log("engine", "Kimya", None, f"engine not chosen by the caller: {engine}" + (" (zinc in the box: AutoDock4Zn)" if ad4zn_first else ""))
    try:
        rec_prep = receptor_mod.prepare(filt, job_dir / "receptor", log, seed, cofactors, cofactors_in_pdbqt=engine != "gnina",
                                      meeko=not (engine == "gnina" and not x.get("meeko")))   # GNINA reads the PDB: no PDBQT, so no Meeko step to fail
    except receptor_mod.ReceptorError as e:
        if engine != "vina" or not have_gnina or "Meeko could not prepare" not in str(e):
            raise
        # Meeko cannot template this receptor (exotic residue / hydrogen clash): the Vina path is impossible, GNINA needs no PDBQT.
        m = re.search(r"residue (\w+) corresponding to key (?:\w+:)?(-?\w+)", str(e))
        what = f"residue {m.group(1)} {m.group(2)}" if m else "a residue"
        warnings.append(f"Meeko could not template {what}; docked with GNINA instead.")
        log("engine", "Kimya", None, f"Meeko failed on the receptor ({str(e)[-120:]}); retrying the job with GNINA")
        engine = "gnina"
        rec_prep = receptor_mod.prepare(filt, job_dir / "receptor", log, seed, cofactors, cofactors_in_pdbqt=False, meeko=bool(x.get("meeko")))
    if engine == "gnina" and zn_in_box:
        warnings.append("The box contains zinc. GNINA's CNN knows zinc atoms but its search has no AutoDock4Zn-style coordination term; "
                        "it was the better engine at zinc sites in our benchmark (bench/docking/REPORT.md). engine \"vina\" uses AutoDock4Zn instead.")

    if rec_prep.cofactors and engine != "gnina":
        lost = [c for c in rec_prep.cofactors if c not in rec_prep.cofactors_pdbqt]
        if lost:
            warnings.append("Cofactor(s) " + ", ".join(lost) + " could not be put into the Vina receptor (Meeko has no template for metal centres such as heme); "
                            "they were left out. GNINA keeps them.")

    if x.get("waters") and engine == "gnina":
        wl = req.get("_waters_pdb") or []
        if not wl and rec.get("pdb_text") is None:
            wl = [l for l in pdb_text.splitlines() if l.startswith("HETATM") and l[17:20].strip().upper() in WATERS and l[16] in " A"
                  and _elem(l) == "O"]
        kept_w = receptor_mod.select_waters(wl, rec_prep.pdb_path.read_text() + (rec_prep.dock_pdb_path.read_text() if rec_prep.dock_pdb_path else ""), box,
                                            int(x.get("water_partners", 3)))
        if kept_w:
            base = (rec_prep.dock_pdb_path or rec_prep.pdb_path).read_text()
            body = [l for l in base.splitlines() if l.startswith(('ATOM', 'HETATM', 'TER'))]
            wfile = job_dir / 'receptor' / 'receptor_h_waters.pdb'
            wfile.write_text('\n'.join(body + ['TER'] + kept_w + ['END']) + '\n')
            rec_prep.dock_pdb_path = wfile
        log("waters", "Kimya", None, f"{len(kept_w)} of {len(wl)} crystal waters kept (inside the box, >= {x.get('water_partners', 3)} N/O/metal neighbours within 3.5 A)")

    # 3. ligand -----------------------------------------------------------------------------------
    progress("preparing ligand")
    lig = lig or ligand_mod.prepare(req["ligand_smiles"], seed, log, settings.max_smiles)
    if x.get("exh_rule") == "rot":   # exhaustiveness grows with the number of rotatable bonds
        exhaustiveness = int(min(32, max(8, 2 * rdMolDescriptors.CalcNumRotatableBonds(Chem.RemoveHs(lig.mol)))))
        log("exhaustiveness", "Kimya", None, f"exhaustiveness {exhaustiveness} for {rdMolDescriptors.CalcNumRotatableBonds(Chem.RemoveHs(lig.mol))} rotatable bonds")

    if x.get("prep_only"):
        return {"prep_only": True, "engine": engine, "smiles_docked": lig.smiles_docked, "prep_log": log.entries, "warnings": warnings, "box": box}

    # 4. engine -----------------------------------------------------------------------------------
    progress("docking")
    cnn_note = None
    if engine == "gnina":
        scoring = "gnina"
        n_modes, cnn_mode = int(x.get("num_modes", engines.N_POSES)), x.get("cnn", "rescore")
        variants = [("A", lig.sdf)]     # the prepared ligand: major species at pH 7.4, one conformer
        if x.get("species") == "multi" or int(x.get("confs", 1)) > 1:
            states = [lig.smiles_docked]
            if x.get("species") == "multi":
                from ..adme.chem import parse_smiles
                _, canon = parse_smiles(req["ligand_smiles"], settings.max_smiles)
                states += ligand_mod.other_protomers(canon, major_species_ph74(canon), int(x.get("max_species", 3)))
            for si, st in enumerate(states):
                base = lig.mol if si == 0 else ligand_mod.embed_state(st, seed)
                mols = ligand_mod.ring_diverse_conformers(base, seed, int(x.get("confs", 1)))
                for ci, m in enumerate(mols):
                    if si == 0 and ci == 0:
                        continue
                    variants.append((f"S{si}C{ci}", ligand_mod.sdf_block(m, f"S{si}C{ci}")))
            if x.get("skip_base"):   # benchmark economy: the base structure's poses come from another run and are pooled in the analysis
                variants = variants[1:]
            log("variants", "Kimya", None, f"{len(variants)} starting structures: " + ", ".join(v[0] for v in variants))
            if not variants:
                return {"prep_only": True, "no_extra_variants": True, "prep_log": log.entries, "warnings": warnings, "box": box, "poses": []}
        raw = []
        for vi, (label, sdf) in enumerate(variants):
            got = engines.run_gnina(settings.gnina, rec_prep.dock_pdb_path or rec_prep.pdb_path, sdf, box, seed, exhaustiveness,
                                    settings.cpus, job_dir, settings.gnina_timeout_s, n_modes, cnn_mode, tag=str(vi))
            for p in got:
                p.variant = label
            raw += got
        raw.sort(key=lambda p: -(p.cnn_score if p.cnn_score is not None else float("-inf")))
        raw = raw[:max(n_modes, engines.N_POSES)] if len(variants) == 1 else raw[:max(n_modes, engines.N_POSES) * 2]
        log("dock", "GNINA", gnina_version(settings.gnina),
            f"Vina-style search, CNN {cnn_mode} (default ensemble), exhaustiveness {exhaustiveness}, seed {seed}, {len(raw)} poses ranked by CNN pose score")
    elif zn_in_box and autogrid_version(settings.autogrid):
        scoring = "ad4zn"
        log("zinc", "Kimya", None, f"{len(zn_in_box)} zinc atom(s) inside the box: AutoDock4Zn scoring")
        raw = engines.run_ad4zn(rec_prep.pdbqt_path, lig.pdbqt, box, seed, exhaustiveness, settings.cpus,
                                job_dir, settings.autogrid, log)
    else:
        scoring = "vina"
        if zn_in_box:
            warnings.append("The box contains zinc but AutoGrid4 is not installed: docked with the plain Vina score, which does not model zinc coordination.")
        raw = engines.run_vina(rec_prep.pdbqt_path, lig.pdbqt, box, seed, exhaustiveness, settings.cpus)
        log("dock", "AutoDock Vina", tools.get("vina"), f"vina scoring, exhaustiveness {exhaustiveness}, seed {seed}, {len(raw)} poses")
    if not raw:
        raise engines.EngineError("The engine returned no poses.")

    poses = []
    for i, p in enumerate(raw, 1):
        entry = {
            "rank": i,
            "score_kcal": round(p.score_kcal, 3),
            **({"variant": p.variant} if p.variant else {}),
            "sdf": pose_sdf(p.mol, i, p.score_kcal, {"CNNscore": p.cnn_score, "CNNaffinity": p.cnn_affinity}),
        }
        if p.cnn_score is not None:
            entry["cnn_score"] = round(p.cnn_score, 4)
        if p.cnn_affinity is not None:
            entry["cnn_affinity"] = round(p.cnn_affinity, 3)                    # pKd-like units, as GNINA reports it
            entry["cnn_affinity_kcal"] = round(-engines.KCAL_PER_PK * p.cnn_affinity, 3)  # the same as a free energy
        poses.append(entry)

    # 5. interactions -----------------------------------------------------------------------------
    progress("interactions")
    inter: list[list[dict]] = []
    receptor_text = rec_prep.pdb_path.read_text()
    try:
        for p in (raw[:3] if x.get("plip", True) else []):
            inter.append(interactions.analyze_pose(receptor_text, p.mol))
        log("interactions", "PLIP", tools.get("plip"), f"interaction profile for the top {len(inter)} poses")
    except Exception as e:  # noqa: BLE001 - docking succeeded; report the gap instead of failing the job
        inter = []
        warnings.append(f"Interaction analysis (PLIP) failed: {type(e).__name__}: {e}")
        log("interactions", "PLIP", tools.get("plip"), f"failed: {type(e).__name__}")

    inter += [[] for _ in range(len(poses) - len(inter))]  # interactions[i] belongs to poses[i]; poses beyond the top 3 get []

    # 6. result -----------------------------------------------------------------------------------
    cits = [
        _citation("RDKit", tools.get("rdkit"), "rdkit"),
        _citation("RDKit ETKDGv3", tools.get("rdkit"), "etkdg3"),
        _citation("Dimorphite-DL", tools.get("dimorphite_dl"), "dimorphite"),
        _citation("PDBFixer / OpenMM", tools.get("openmm"), "openmm"),
        _citation("Meeko", tools.get("meeko"), "meeko"),
        _citation("PLIP", tools.get("plip"), "plip"),
    ]
    if rec.get("pdb_id"):
        cits.append(_citation("RCSB PDB", None, "rcsb"))
    if engine == "gnina":
        cits += [_citation("GNINA", gnina_version(settings.gnina), "gnina"), _citation("GNINA 1.0", None, "gnina1"),
                 _citation("AutoDock Vina (original)", None, "vina_orig")]
    else:
        cits += [_citation("AutoDock Vina", tools.get("vina"), "vina"), _citation("AutoDock Vina (original)", None, "vina_orig")]
        if scoring == "ad4zn":
            cits += [_citation("AutoDock4Zn", None, "ad4zn"), _citation("AutoGrid4", autogrid_version(settings.autogrid), "autogrid")]
    if any("MMFF94" in e["tool"] for e in log.entries):
        cits.append(_citation("MMFF94", None, "mmff94"))

    return {
        "engine": engine,
        "scoring": scoring,
        "poses": poses,
        "interactions": inter,
        "prep_log": log.entries,
        "citations": cits,
        "box": box,
        "ligand": {"smiles": lig.smiles_in, "smiles_docked": lig.smiles_docked},
        "receptor": {"atoms": filt.n_heavy, "metals": kept, "pdb_id": (rec.get("pdb_id") or "").upper() or None},
        "warnings": warnings,
    }
