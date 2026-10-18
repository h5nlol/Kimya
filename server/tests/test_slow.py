"""Slow / network / Linux-only tests.

  pytest -m slow                 real ADMET-AI models (works on Windows too)
  pytest -m network              RCSB + PubChem downloads, receptor preparation (works on Windows too)
  pytest -m "slow and linux_only"  real docking: Vina redock of MK1 into 1HSG, AutoDock4Zn for acetazolamide in 3HS4, GNINA
                                   (skipped on Windows; they run on the Space / in the Docker image)
"""
import math
import shutil
from pathlib import Path

import pytest
from rdkit import Chem
from rdkit.Chem import AllChem, rdMolAlign

from app.config import Settings
from app.dock import pipeline, receptor as R
from app.dock.rcsb import fetch_pdb_text

# Stereo as in the PDB chemical component MK1 (InChIKey CBVCZFGXHXORBI-PXQQMZJSSA-N); an earlier copy had two centres inverted.
MK1_SMILES = "CC(C)(C)NC(=O)[C@@H]1CN(CCN1C[C@H](C[C@@H](Cc2ccccc2)C(=O)N[C@@H]3[C@@H](Cc4ccccc34)O)O)Cc5cccnc5"
AZM_SMILES = "CC(=O)Nc1nnc(s1)S(N)(=O)=O"


def crystal_ligand(pdb_text: str, comp: str, smiles: str, chain: str | None = None) -> Chem.Mol:
    """The co-crystal ligand as an RDKit molecule (bond orders from the known SMILES), heavy atoms only."""
    lines = [l for l in pdb_text.splitlines() if l.startswith("HETATM") and l[17:20].strip() == comp and (chain is None or l[21] == chain)]
    first = (lines[0][21], lines[0][22:26])
    lines = [l for l in lines if (l[21], l[22:26]) == first and l[16] in " A"]
    m = Chem.MolFromPDBBlock("\n".join(lines) + "\nEND\n", removeHs=True, sanitize=False, proximityBonding=True)
    m = AllChem.AssignBondOrdersFromTemplate(Chem.MolFromSmiles(smiles), m)
    return Chem.RemoveHs(m)


def _skeleton(m: Chem.Mol) -> Chem.Mol:
    """Heavy-atom graph only (elements + connectivity): the docked pose carries the pH 7.4 protonation state and Kekule/aromatic
    choices of Meeko, the crystal ligand does not, so charges and bond orders must not take part in the atom matching."""
    rw = Chem.RWMol(Chem.RemoveHs(m, sanitize=False))
    for b in rw.GetBonds():
        b.SetBondType(Chem.BondType.SINGLE)
        b.SetIsAromatic(False)
    for a in rw.GetAtoms():
        a.SetFormalCharge(0)
        a.SetIsAromatic(False)
        a.SetNoImplicit(True)
        a.SetNumExplicitHs(0)
    out = rw.GetMol()
    out.UpdatePropertyCache(strict=False)
    Chem.FastFindRings(out)
    return out


def rmsd_in_place(pose_sdf: str, ref: Chem.Mol) -> float:
    pose = Chem.MolFromMolBlock(pose_sdf, removeHs=False)
    return rdMolAlign.CalcRMS(_skeleton(pose), _skeleton(ref))  # symmetry-aware, no superposition (receptor frame)


# ---- real ADMET-AI (Windows ok) ------------------------------------------------------------------
@pytest.mark.slow
def test_real_admet_ai_ibuprofen(store):
    from app.adme import service

    d = service.compute("CC(C)Cc1ccc(cc1)C(C)C(=O)O", store, use_pubchem=False)
    vals = {v["key"]: v for v in d["values"]}
    assert vals["mw"]["value"] == pytest.approx(206.285, abs=0.01)
    for k in ("hERG", "AMES", "DILI", "HIA_Hou", "BBB_Martins", "CYP3A4_Veith"):
        assert 0.0 <= vals[f"admetai_{k}"]["value"] <= 1.0, k
    assert -8 < vals["admetai_Solubility_AqSolDB"]["value"] < 0     # logS
    assert 0 < vals["admetai_PPBR_AZ"]["value"] <= 100              # ibuprofen is highly bound
    assert vals["admetai_hERG"]["source"]["tool"] == "ADMET-AI"


@pytest.mark.network
def test_real_pubchem_ibuprofen():
    from app.adme import pubchem

    rows, warn = pubchem.lookup("CC(C)Cc1ccc(C(C)C(=O)O)cc1")
    by = {r["key"]: r for r in rows}
    assert by["pubchem_xlogp3"]["value"] == 3.5          # same as SwissADME's XLOGP3
    assert 3 < by["pubchem_exp_logp"]["value"] < 4.5
    assert by["pubchem_exp_solubility"]["kind"] == "experimental" and by["pubchem_xlogp3"]["source"]["url"].startswith("https://pubchem")
    assert not warn


# ---- receptor preparation (needs RCSB; PDBFixer + OpenMM + Meeko, works on Windows) ----------------
@pytest.mark.network
def test_receptor_prep_zinc_site_has_no_proton_on_zn_binders(tmp_path):
    from app.dock import engines

    txt = fetch_pdb_text("3HS4")
    f = R.filter_structure(txt)
    assert [m["name"] for m in f.metals] == ["ZN"]
    ref = R.pick_reference_ligand(f.het_groups, "AZM", f.protein_xyz)
    assert ref.label == "AZM A701"                     # the buried copy, not the crystal-contact ones
    prep = R.prepare(f, tmp_path / "rec", lambda *a: None)
    zn = next(l for l in prep.pdb_path.read_text().splitlines() if l[17:20].strip() == "ZN")
    zxyz = (float(zn[30:38]), float(zn[38:46]), float(zn[46:54]))
    close = []
    for l in prep.pdb_path.read_text().splitlines():
        if l[:4] in ("ATOM", "HETA") and l != zn:
            d = math.dist(zxyz, (float(l[30:38]), float(l[38:46]), float(l[46:54])))
            if d < 2.4:
                close.append((l[12:16].strip(), l[17:20], d))
    assert sorted(c[0] for c in close) == ["ND1", "NE2", "NE2"]      # His94, His96, His119
    assert all(not c[0].startswith("H") for c in close)               # no hydrogen clashing with the metal
    assert R.read_pdbqt_metals(prep.pdbqt_path)[0][0].upper() == "ZN"
    assert engines.add_zinc_pseudo_atoms(prep.pdbqt_path, tmp_path / "rec_tz.pdbqt") == 1


@pytest.mark.network
def test_pipeline_plumbing_with_a_fake_engine(tmp_path, monkeypatch):
    """Everything except Vina itself: fetch, clean, box, receptor + ligand prep, pose export, citations."""
    from app.dock import engines, ligand

    def fake_vina(rec, lig_pdbqt, box, seed, ex, cpus):
        mol = ligand.prepare("CC(C)Cc1ccc(cc1)C(C)C(=O)O", seed, lambda *a: None).mol
        return [engines.RawPose(-7.5, mol)]

    monkeypatch.setattr(engines, "run_vina", fake_vina)
    steps = []
    res = pipeline.run({"receptor": {"pdb_id": "1HSG"}, "ligand_smiles": "CC(C)Cc1ccc(cc1)C(C)C(=O)O", "cocrystal_ligand": "MK1", "engine": "vina"},
                       tmp_path / "job", Settings(), steps.append)
    assert steps[:4] == ["fetching receptor", "preparing receptor", "preparing ligand", "docking"]
    assert res["scoring"] == "vina" and res["box"]["size"] == [23.9, 19.2, 17.6]
    assert res["poses"][0]["sdf"].rstrip().endswith("$$$$") and res["poses"][0]["score_kcal"] == -7.5
    assert [e["step"] for e in res["prep_log"]][:3] == ["receptor", "box", "clean"]
    assert all({"step", "tool", "version", "detail"} <= set(e) for e in res["prep_log"])
    assert {"Meeko", "PLIP", "AutoDock Vina"} <= {c["tool"] for c in res["citations"]}
    assert all({"tool", "citation", "doi", "url"} <= set(c) for c in res["citations"])
    assert len(res["interactions"]) == len(res["poses"])


@pytest.mark.network
def test_cofactors_stay_in_the_receptor(tmp_path, monkeypatch):
    """1U72 (methotrexate + NADPH) and 1EQG (ibuprofen + heme), fake engine. The GNINA receptor holds the cofactor as crystal HETATM
    records; Meeko puts NADPH (not heme: metal centre) into the Vina PDBQT, using the template it builds from the PDB Chemical Component Dictionary."""
    from app.dock import engines, ligand

    seen = {}

    def fake_vina(rec, lig_pdbqt, box, seed, ex, cpus):
        seen["pdbqt"] = rec.read_text()
        return [engines.RawPose(-7.5, ligand.prepare("CC(C)Cc1ccc(cc1)C(C)C(=O)O", seed, lambda *a: None).mol)]

    monkeypatch.setattr(engines, "run_vina", fake_vina)
    res = pipeline.run({"receptor": {"pdb_id": "1U72"}, "ligand_smiles": "CC(C)Cc1ccc(cc1)C(C)C(=O)O", "cocrystal_ligand": "MTX", "engine": "vina"},
                       tmp_path / "job", Settings())
    log = " ".join(e["detail"] for e in res["prep_log"] if e["step"] in ("cofactors", "pdbqt"))
    assert "NDP" in log and "templated from the PDB Chemical Component Dictionary" in log
    assert " NDP " in seen["pdbqt"] and " MTX " not in seen["pdbqt"]            # NADPH is part of the Vina receptor, the ligand is not
    hetatm = (tmp_path / "job" / "receptor" / "receptor_h_cofactors.pdb").read_text()
    assert "NDP" in hetatm and "MTX" not in hetatm

    res = pipeline.run({"receptor": {"pdb_id": "1EQG"}, "ligand_smiles": "CC(C)Cc1ccc(cc1)C(C)C(=O)O", "cocrystal_ligand": "IBP", "engine": "vina"},
                       tmp_path / "job2", Settings())
    assert any("HEM" in w and "could not be put into the Vina receptor" in w for w in res["warnings"])
    assert "HEM" in (tmp_path / "job2" / "receptor" / "receptor_h_cofactors.pdb").read_text() and " HEM " not in seen["pdbqt"]


# ---- real docking (Linux only: runs on the Space / in the image) -----------------------------------
@pytest.mark.slow
@pytest.mark.network
@pytest.mark.linux_only
def test_vina_redocks_mk1_into_1hsg_within_2A(tmp_path):
    txt = fetch_pdb_text("1HSG")
    ref = crystal_ligand(txt, "MK1", MK1_SMILES)
    res = pipeline.run({"receptor": {"pdb_id": "1HSG"}, "ligand_smiles": MK1_SMILES, "cocrystal_ligand": "MK1",
                        "seed": 42, "exhaustiveness": 8, "engine": "vina"}, tmp_path / "job", Settings())
    assert res["scoring"] == "vina" and len(res["poses"]) >= 3
    assert res["poses"][0]["score_kcal"] < -8
    assert rmsd_in_place(res["poses"][0]["sdf"], ref) <= 2.0
    types = {i["type"] for i in res["interactions"][0]}
    assert "hydrogen_bond" in types and "hydrophobic" in types
    assert any(i["residue"] in ("ASP25", "ASP29", "GLY27") for i in res["interactions"][0] if i["type"] == "hydrogen_bond")


@pytest.mark.slow
@pytest.mark.network
@pytest.mark.linux_only
def test_ad4zn_docks_acetazolamide_into_carbonic_anhydrase(tmp_path, have_autogrid):
    txt = fetch_pdb_text("3HS4")
    ref = crystal_ligand(txt, "AZM", AZM_SMILES, chain="A")
    res = pipeline.run({"receptor": {"pdb_id": "3HS4"}, "ligand_smiles": AZM_SMILES, "cocrystal_ligand": "AZM",
                        "seed": 42, "exhaustiveness": 16, "engine": "vina"}, tmp_path / "job", Settings())
    assert res["scoring"] == "ad4zn"
    assert any(e["step"] == "zinc" for e in res["prep_log"])
    assert min(rmsd_in_place(p["sdf"], ref) for p in res["poses"][:3]) <= 2.0


@pytest.mark.slow
@pytest.mark.network
@pytest.mark.linux_only
def test_gnina_redocks_mk1(tmp_path):
    if not shutil.which("gnina"):
        pytest.skip("gnina not installed")
    txt = fetch_pdb_text("1HSG")
    ref = crystal_ligand(txt, "MK1", MK1_SMILES)
    res = pipeline.run({"receptor": {"pdb_id": "1HSG"}, "ligand_smiles": MK1_SMILES, "cocrystal_ligand": "MK1",
                        "seed": 42, "exhaustiveness": 8, "engine": "gnina"}, tmp_path / "job", Settings())
    assert res["scoring"] == "gnina" and "cnn_score" in res["poses"][0]
    assert rmsd_in_place(res["poses"][0]["sdf"], ref) <= 2.5
