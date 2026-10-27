"""/smell: plain-PyTorch OpenPOM network. Uses random weights, so no checkpoint is needed."""
import json

import pytest
import torch
from fastapi.testclient import TestClient
from rdkit import Chem

from app.config import Settings
from app.db import Store
from app.main import create_app
from app.smell import service
from app.smell.features import ATOM_FDIM, BOND_FDIM, featurize
from app.smell.model import MPNNPOM, collate

NAMES = [f"word{i}" for i in range(138)]


@pytest.fixture()
def model_dir(tmp_path):
    torch.manual_seed(0)
    for i in (1, 2):
        torch.save(MPNNPOM().state_dict(), tmp_path / f"m{i}.pt")
    (tmp_path / "meta.json").write_text(json.dumps({"tasks": NAMES, "trained": "test"}))
    return tmp_path


def test_features_shapes():
    g = featurize(Chem.MolFromSmiles("CCO"))
    assert g["x"].shape == (3, ATOM_FDIM) and g["edge_index"].shape == (2, 4) and g["edge_attr"].shape == (4, BOND_FDIM)
    assert (g["x"].sum(1) == 6).all()  # six one-hot blocks, one hot each
    one = featurize(Chem.MolFromSmiles("[Na+]"))  # no bonds
    assert one["edge_index"].shape == (2, 0)


def test_batch_matches_single_and_atom_order_is_irrelevant():
    m = MPNNPOM().eval()
    a, b = Chem.MolFromSmiles("CC(C)Cc1ccc(cc1)C(C)C(=O)O"), Chem.MolFromSmiles("[Na+]")
    with torch.no_grad():
        both = m(*collate([featurize(a), featurize(b)]))[0]
        alone = m(*collate([featurize(a)]))[0]
        shuffled = Chem.RenumberAtoms(a, list(reversed(range(a.GetNumAtoms()))))
        again = m(*collate([featurize(shuffled)]))[0]
    assert torch.allclose(both[0], alone[0], atol=1e-5)
    assert torch.allclose(alone, again, atol=1e-5)


def test_compute_sorted_cached_and_warns(model_dir):
    models = service.SmellModels(model_dir)
    store = Store(":memory:")
    r = service.compute("OC(=O)C.[Na+]", store, models=models)
    p = [d["probability"] for d in r["descriptors"]]
    assert len(p) == 138 and p == sorted(p, reverse=True) and all(0 <= x <= 1 for x in p)
    assert r["model"]["ensemble_size"] == 2 and any("fragments" in w for w in r["warnings"])
    assert service.compute("OC(=O)C.[Na+]", store, models=models) == r  # second call is the cached object


def test_endpoint(model_dir):
    s = Settings(api_key="", warm_admet=False, smell_dir=str(model_dir), smell_per_min=2)
    with TestClient(create_app(s, store=Store(":memory:"), runner=lambda *a: {})) as c:
        r = c.post("/smell", json={"smiles": "COc1cc(C=O)ccc1O"})
        assert r.status_code == 200 and len(r.json()["descriptors"]) == 138
        assert c.post("/smell", json={"smiles": "not a smiles"}).status_code == 422
        assert c.post("/smell", json={"smiles": "CCO"}).status_code == 429  # 2 per minute in this test


def test_endpoint_503_without_weights(tmp_path):
    s = Settings(api_key="", warm_admet=False, smell_dir=str(tmp_path))
    with TestClient(create_app(s, store=Store(":memory:"), runner=lambda *a: {})) as c:
        assert c.post("/smell", json={"smiles": "CCO"}).status_code == 503


def test_recorded_labels(model_dir):
    models = service.SmellModels(model_dir)
    store = Store(":memory:")
    skatole = service.compute("Cc1c[nH]c2ccccc12", store, models=models)
    assert {"animal", "floral"} <= set(skatole["recorded"]) and skatole["recorded_source"]
    assert "vanilla" in service.compute("COc1cc(C=O)ccc1O", store, models=models)["recorded"]
    assert "recorded" not in service.compute("[Na+].[Cl-]", store, models=models)  # not in the dataset
