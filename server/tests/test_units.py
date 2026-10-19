"""Fast, offline tests: cache key, box, rate limit, parsers, GPF, jobs."""
import sys
import time
from pathlib import Path

import pytest

from app.db import Store, cache_key
from app.dock import engines
from app.dock.box import box_from_coords, contains, validate_box
from app.dock.pipeline import count_atoms
from app.dock.receptor import HetGroup, ReceptorError, filter_structure, pick_reference_ligand
from app.adme.pubchem import parse_logp, parse_solubility_mg_l
from app.ratelimit import RateLimiter


# ---- cache key -----------------------------------------------------------------------------------
def test_cache_key_is_order_independent_and_version_sensitive():
    a = cache_key("adme", {"x": 1, "y": [1, 2]}, {"rdkit": "1"})
    assert a == cache_key("adme", {"y": [1, 2], "x": 1}, {"rdkit": "1"})
    assert len(a) == 64
    assert a != cache_key("adme", {"x": 1, "y": [1, 2]}, {"rdkit": "2"})  # tool upgrade -> new key
    assert a != cache_key("dock", {"x": 1, "y": [1, 2]}, {"rdkit": "1"})
    assert a != cache_key("adme", {"x": 2, "y": [1, 2]}, {"rdkit": "1"})


def test_store_cache_roundtrip(store):
    assert store.cache_get("k") is None
    store.cache_put("k", "adme", {"a": [1, 2]})
    assert store.cache_get("k") == {"a": [1, 2]}


# ---- box (mirrors computeDockingBox in src/dock/prep.ts and its tests) --------------------------
def test_box_pads_4_5_per_face():
    b = box_from_coords([(0, 0, 0), (10, 10, 10)])
    assert b == {"center": [5.0, 5.0, 5.0], "size": [19.0, 19.0, 19.0]}


def test_box_clamps_16_to_26():
    assert box_from_coords([(0, 0, 0), (2, 2, 2)])["size"] == [16.0, 16.0, 16.0]
    assert box_from_coords([(0, 0, 0), (30, 30, 5)])["size"] == [26.0, 26.0, 16.0]


def test_box_validation_and_contains():
    assert validate_box({"center": [1, 2, 3], "size": [20, 20, 20]})["size"] == [20.0, 20.0, 20.0]
    with pytest.raises(ValueError):
        validate_box({"center": [1, 2], "size": [20, 20, 20]})
    with pytest.raises(ValueError):
        validate_box({"center": [0, 0, 0], "size": [2, 20, 20]})
    box = {"center": [0, 0, 0], "size": [10, 10, 10]}
    assert contains(box, [4.9, 0, 0]) and not contains(box, [5.1, 0, 0])


# ---- receptor filtering --------------------------------------------------------------------------
def _atom(rec, serial, name, res, chain, num, x, y, z, el, alt=" "):
    return f"{rec:<6}{serial:5d} {name:<4}{alt}{res:>3} {chain}{num:4d}    {x:8.3f}{y:8.3f}{z:8.3f}  1.00  0.00          {el:>2}"


PDB = "\n".join([
    _atom("ATOM", 1, "N", "ALA", "A", 1, 0, 0, 0, "N"),
    _atom("ATOM", 2, "CA", "ALA", "A", 1, 1.4, 0, 0, "C", alt="A"),
    _atom("ATOM", 3, "CA", "ALA", "A", 1, 9.9, 0, 0, "C", alt="B"),   # second altloc: dropped
    _atom("ATOM", 4, "H", "ALA", "A", 1, 0, 1, 0, "H"),               # input hydrogen: dropped
    _atom("HETATM", 5, "ZN", "ZN", "A", 100, 2, 2, 2, "ZN"),
    _atom("HETATM", 6, "O", "HOH", "A", 200, 3, 3, 3, "O"),
    _atom("HETATM", 7, "C1", "GOL", "A", 300, 4, 4, 4, "C"),
    _atom("HETATM", 8, "FE", "HEM", "A", 400, 5, 5, 5, "FE"),
    *[_atom("HETATM", 10 + i, f"C{i}", "LIG", "A", 500, 10 + i, 0, 0, "C") for i in range(8)],
    *[_atom("HETATM", 30 + i, f"C{i}", "LIG", "B", 501, 100 + i, 0, 0, "C") for i in range(8)],
    "ENDMDL",
    _atom("ATOM", 99, "N", "ALA", "A", 2, 0, 0, 0, "N"),              # second model: ignored
])


def test_filter_keeps_protein_and_metals_only():
    f = filter_structure(PDB)
    assert f.n_heavy == 3  # N, CA (altloc A), ZN
    assert [m["name"] for m in f.metals] == ["ZN"]
    kept = [l[17:20].strip() for l in f.pdb.splitlines() if l.startswith(("ATOM", "HETATM"))]
    assert kept == ["ALA", "ALA", "ZN"]
    assert "HOH" not in f.pdb and "GOL" not in f.pdb
    assert f.dropped_cofactors == ["HEM"]
    assert {g.comp for g in f.het_groups} == {"GOL", "HEM", "LIG"}


def test_pick_reference_ligand_prefers_buried_copy_and_skips_additives():
    f = filter_structure(PDB)
    # copy A500 sits next to the protein (x ~ 10), copy B501 is far away (x ~ 100)
    g = pick_reference_ligand(f.het_groups, "LIG", f.protein_xyz)
    assert g.label == "LIG A500"
    auto = pick_reference_ligand(f.het_groups, None, f.protein_xyz)
    assert auto.comp == "LIG"  # GOL is an additive, HEM too small / a cofactor
    with pytest.raises(ReceptorError):
        pick_reference_ligand(f.het_groups, "XYZ", f.protein_xyz)


def test_cofactors_near_the_box_are_kept_except_the_ligand_itself():
    from app.dock.receptor import cofactor_block, meeko_templatable, select_cofactors

    f = filter_structure(PDB)
    ref = pick_reference_ligand(f.het_groups, "LIG", f.protein_xyz)
    near = {"center": [8.0, 0.0, 0.0], "size": [16.0, 16.0, 16.0]}
    far = {"center": [80.0, 0.0, 0.0], "size": [16.0, 16.0, 16.0]}
    assert [g.comp for g in select_cofactors(f.het_groups, ref, near)] == ["HEM"]   # HEM at (5,5,5); GOL is an additive, LIG is the ligand
    assert select_cofactors(f.het_groups, ref, far) == []
    hem = select_cofactors(f.het_groups, ref, near)
    assert not meeko_templatable(hem[0])                                            # Fe: GNINA only
    blk = cofactor_block(hem, 100).splitlines()
    assert blk[0].startswith("HETATM  100 ") and blk[0][17:20] == "HEM" and blk[0][76:78] == "Fe" and blk[-1] == "TER"


def test_count_atoms_ignores_waters():
    assert count_atoms(PDB) == len([l for l in PDB.splitlines() if l.startswith(("ATOM", "HETATM")) and "HOH" not in l])


# ---- PubChem text parsers ------------------------------------------------------------------------
def test_parse_logp():
    assert parse_logp(["log Kow= 3.97", "3.28", "no number here", "LogP 99"]) == [3.97, 3.28]


def test_parse_solubility_only_water_in_mg_per_l():
    got = parse_solubility_mg_l([
        "In water, 21 mg/l @ 25 °C", "0.021 mg/mL at 25 °C", "21 mg/L (at 25 °C)",
        "VERY SOLUBLE IN ALCOHOL", "Soluble in ethanol, 50 mg/mL; in water, 3 mg/mL", "1 g/100 mL water",
    ])
    assert got == [21.0, 21.0, 21.0, 10000.0]


# ---- rate limit ---------------------------------------------------------------------------------
def test_rate_limiter_window():
    now = [0.0]
    rl = RateLimiter(2, 60, clock=lambda: now[0])
    assert rl.check("a") is None and rl.check("a") is None
    assert rl.check("a") is not None          # third hit inside the window
    assert rl.check("b") is None              # other IP unaffected
    now[0] = 61
    assert rl.check("a") is None              # window slid


# ---- AD4Zn GPF -----------------------------------------------------------------------------------
def test_ad4zn_gpf_matches_official_layout(tmp_path):
    rec = tmp_path / "protein_tz.pdbqt"
    rec.write_text(
        "ATOM      1  N   ALA A   1       0.000   0.000   0.000  1.00  0.00    -0.350 N \n"
        "ATOM      2  OD1 ASP A   2       1.000   0.000   0.000  1.00  0.00    -0.500 OA\n"
        "HETATM    3 ZN    ZN B1001       2.000   0.000   0.000  1.00  0.00     0.000 ZN\n"
        "HETATM    4  TZ  ZN B1001       3.000   0.000   0.000  1.00  0.00     0.000 TZ\n"
    )
    lig = "ATOM      1  C   UNL     1       0.000   0.000   0.000  1.00  0.00    +0.000 C \nATOM      2  O   UNL     1       0.000   0.000   0.000  1.00  0.00    +0.000 OA\n"
    gpf = tmp_path / "x.gpf"
    engines.write_ad4zn_gpf(gpf, rec, lig, {"center": [18, 134, -1], "size": [15, 11.25, 18.75]})
    t = gpf.read_text().splitlines()
    assert t[0] == "npts 40 30 50"
    assert "parameter_file AD4Zn.dat" in t
    assert "receptor_types N OA ZN TZ" in t
    assert "ligand_types C OA" in t
    assert "gridcenter 18.000 134.000 -1.000" in t
    assert "nbp_r_eps 0.25 23.2135 12 6 NA TZ" in t
    assert "dielectric -0.1465" in t
    assert sum(l.startswith("nbp_r_eps") for l in t) == 6
    assert (Path(engines.__file__).parent / "AD4Zn.dat").exists()


def test_gnina_command_has_explicit_box_and_cpu_only():
    cmd = engines.gnina_command("gnina", Path("r.pdb"), Path("l.sdf"), Path("o.sdf"), {"center": [1, 2, 3], "size": [20, 20, 20]}, 42, 8, 2)
    assert "--no_gpu" in cmd and cmd[cmd.index("--seed") + 1] == "42" and cmd[cmd.index("--center_y") + 1] == "2.000"
    assert cmd[cmd.index("--cnn_scoring") + 1] == "rescore"


def test_isolated_worker_reports_a_user_error(tmp_path):
    from app.dock import isolated

    stages = []
    req = {"receptor": {"pdb_text": "REMARK nothing here\n"}, "ligand_smiles": "CCO"}
    with pytest.raises(isolated.JobFailed, match="No protein atoms"):
        isolated.run_isolated(req, tmp_path / "a", stages.append)
    assert stages[:2] == ["fetching receptor", "preparing receptor"]


@pytest.mark.skipif(not sys.platform.startswith("linux"), reason="exit by signal is POSIX")
def test_isolated_worker_survives_a_native_crash(tmp_path, monkeypatch):
    from app.dock import isolated

    req = {"receptor": {"pdb_text": "REMARK nothing here\n"}, "ligand_smiles": "CCO"}
    # a worker that dies from a signal: the student gets a clean sentence, the server lives on
    real = isolated.subprocess.Popen
    monkeypatch.setattr(isolated.subprocess, "Popen", lambda cmd, **kw: real([sys.executable, "-c", "import os, signal; os.abort()"], **kw))
    with pytest.raises(isolated.JobFailed, match="stopped unexpectedly .signal SIGABRT"):
        isolated.run_isolated(req, tmp_path / "b", lambda s: None)


def test_restrict_to_site_keeps_only_chains_near_the_box():
    from app.dock.receptor import restrict_to_site

    def atom(i, chain, x):
        return f"ATOM  {i:5d}  CA  ALA {chain}{i:4d}    {x:8.3f}{0:8.3f}{0:8.3f}  1.00  0.00           C"

    txt = "\n".join([atom(1, "A", 0.0), atom(2, "A", 5.0), atom(3, "B", 40.0), atom(4, "C", 12.0)]) + "\nEND\n"
    f = filter_structure(txt)
    assert f.n_heavy == 4
    g, chains = restrict_to_site(f, {"center": [0.0, 0.0, 0.0], "size": [16.0, 16.0, 16.0]}, margin=10.0)
    assert chains == ["A", "C"] and g.n_heavy == 3 and len(g.protein_xyz) == 3   # chain B is 40 A away; C (12 A) is inside box + 10 A


def test_vina_falls_back_to_gnina_when_meeko_cannot_prepare_the_receptor(tmp_path, monkeypatch):
    from app.config import Settings
    from app.dock import pipeline, receptor as receptor_mod

    calls = []

    def fake_prepare(filt, workdir, log, seed, cofactors, cofactors_in_pdbqt=False, meeko=True):
        calls.append({"pdbqt": cofactors_in_pdbqt, "meeko": meeko})
        if meeko:
            raise ReceptorError("Meeko could not prepare this receptor: RuntimeError: unable to build rdkit mol for residue TYR corresponding to key R:385")
        return receptor_mod.Prepared(tmp_path / "r.pdb", tmp_path / "r.pdbqt")

    monkeypatch.setattr(receptor_mod, "prepare", fake_prepare)
    monkeypatch.setattr(pipeline, "gnina_version", lambda path: "1.3")
    req = {"receptor": {"pdb_text": PDB}, "ligand_smiles": "CC(=O)Nc1ccc(O)cc1", "engine": "vina",
           "box": {"center": [2, 2, 2], "size": [20, 20, 20]}, "_x": {"prep_only": True}}
    res = pipeline.run(req, tmp_path / "job", Settings())
    assert [c["meeko"] for c in calls] == [True, False]        # Vina path first, then the retry without Meeko
    assert res["engine"] == "gnina"
    assert "Meeko could not template residue TYR 385; docked with GNINA instead." in res["warnings"]

    # without GNINA there is nothing to fall back to: the user sees Meeko's error
    calls.clear()
    monkeypatch.setattr(pipeline, "gnina_version", lambda path: None)
    with pytest.raises(ReceptorError, match="Meeko could not prepare"):
        pipeline.run(req, tmp_path / "job2", Settings())
