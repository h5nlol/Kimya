"""HTTP contract tests with fakes: no ADMET-AI load, no network, no docking engine."""
import threading
import time

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.db import Store
from app.dock.receptor import ReceptorError
from app.main import create_app


def fake_adme(smiles, store, *, max_smiles=500, use_pubchem=True):
    from app.adme import chem, service

    return service.compute(
        smiles, store, max_smiles=max_smiles, use_pubchem=False,
        admet_predict=lambda s: [{"group": "Toxicity", "key": "admetai_hERG", "label": "hERG blocker", "value": 0.1,
                                  "unit": "probability", "kind": "model",
                                  "source": {"tool": "ADMET-AI", "version": "x", "citation": "c", "doi": "d"}}],
    )


def make_client(runner=None, **settings_kw):
    settings_kw.setdefault("api_key", "")  # never inherit KIMYA_API_KEY from the developer's environment
    s = Settings(warm_admet=False, **settings_kw)
    app = create_app(s, store=Store(":memory:"), runner=runner or (lambda req, d, progress: {"ok": True}),
                     availability=lambda: {"vina": True, "gnina": False}, adme_compute=fake_adme)
    return TestClient(app)


def wait_done(c, job_id, timeout=5):
    t = time.time()
    while time.time() - t < timeout:
        j = c.get(f"/dock/{job_id}").json()
        if j["status"] in ("done", "error"):
            return j
        time.sleep(0.02)
    raise AssertionError("job did not finish")


# ---- /health, /adme ------------------------------------------------------------------------------
def test_health_shape():
    with make_client() as c:
        h = c.get("/health").json()
    assert h["version"] and set(h) == {"version", "tools"}  # versions only
    for k in ("rdkit", "admet_ai", "dimorphite_dl", "meeko", "plip", "pdbfixer", "openmm"):
        assert k in h["tools"], k


def test_key_guards_every_route_but_health():
    with make_client(api_key="s3cret") as c:
        assert c.get("/health").status_code == 200  # open, versions only
        denied = [c.get("/"), c.get("/docs"), c.get("/dock/abc"),
                  c.post("/adme", json={"smiles": "CCO"}),
                  c.post("/adme", json={"smiles": "CCO"}, headers={"X-Kimya-Key": "wrong"})]
        for r in denied:
            assert r.status_code == 401 and r.json() == {"detail": "Missing or wrong X-Kimya-Key header."}
        assert c.post("/adme", json={"smiles": "CCO"}, headers={"X-Kimya-Key": "s3cret"}).status_code == 200


def test_adme_shape_matches_spec():
    with make_client() as c:
        r = c.post("/adme", json={"smiles": "CC(C)Cc1ccc(cc1)C(C)C(=O)O"})
    assert r.status_code == 200
    d = r.json()
    assert set(d) >= {"input", "species74", "values", "warnings"}
    assert d["input"] == {"smiles": "CC(C)Cc1ccc(cc1)C(C)C(=O)O", "canonical": "CC(C)Cc1ccc(C(C)C(=O)O)cc1"}
    assert d["species74"][0]["smiles"] == "CC(C)Cc1ccc(C(C)C(=O)[O-])cc1"
    keys = {v["key"] for v in d["values"]}
    assert {"mw", "heavy_atoms", "aromatic_heavy_atoms", "fsp3", "rotatable_bonds", "tpsa",
            "logp", "mr", "hba", "hbd", "hba_rdkit", "hbd_rdkit"} <= keys
    mw = next(v for v in d["values"] if v["key"] == "mw")
    assert mw["value"] == pytest.approx(206.285, abs=0.01) and mw["kind"] == "computed"
    for v in d["values"]:
        assert set(v) >= {"group", "key", "label", "value", "kind", "source"}
        assert v["kind"] in ("computed", "model", "experimental")
        assert set(v["source"]) >= {"tool", "version", "citation", "doi"}
    tpsa = next(v for v in d["values"] if v["key"] == "tpsa")["value"]
    assert tpsa == pytest.approx(37.3, abs=0.01)


def test_adme_tpsa_counts_sulfur():
    with make_client() as c:
        d = c.post("/adme", json={"smiles": "CC(=O)Nc1nnc(S(N)(=O)=O)s1"}).json()  # acetazolamide
    # SwissADME 151.27 counts S; the older RDKit default (N,O only) gives ~114
    assert next(v for v in d["values"] if v["key"] == "tpsa")["value"] > 140


@pytest.mark.parametrize("bad,msg", [("", "empty"), ("not a smiles", "parse"), ("C" * 501, "too long")])
def test_adme_rejects_bad_input(bad, msg):
    with make_client() as c:
        r = c.post("/adme", json={"smiles": bad})
    assert r.status_code == 422 and msg in r.json()["detail"]


def test_adme_is_cached():
    calls = []
    from app.adme import service

    def counting(smiles, store, **kw):
        return service.compute(smiles, store, use_pubchem=False, admet_predict=lambda s: calls.append(s) or [])

    s = Settings(warm_admet=False)
    app = create_app(s, store=Store(":memory:"), adme_compute=counting, availability=lambda: {})
    with TestClient(app) as c:
        a = c.post("/adme", json={"smiles": "CCO"}).json()
        b = c.post("/adme", json={"smiles": "OCC"}).json()   # same molecule, other spelling
    assert a == b | {"input": a["input"]} and len(calls) == 1


def test_adme_rate_limit_per_ip():
    # the client-IP header counts only when the key matched (our proxy), so the proxy sends both
    h = {"X-Kimya-Key": "s3cret"}
    with make_client(adme_per_min=3, api_key="s3cret") as c:
        codes = [c.post("/adme", json={"smiles": "CCO"}, headers={**h, "x-kimya-client-ip": "1.1.1.1"}).status_code for _ in range(4)]
        other = c.post("/adme", json={"smiles": "CCO"}, headers={**h, "x-kimya-client-ip": "2.2.2.2"}).status_code
    assert codes == [200, 200, 200, 429] and other == 200


def test_client_ip_header_ignored_without_key_match():
    # no key configured: X-Kimya-Client-Ip is not trusted, so every request shares the test client's address
    with make_client(adme_per_min=3) as c:
        codes = [c.post("/adme", json={"smiles": "CCO"}, headers={"x-kimya-client-ip": f"9.9.9.{i}"}).status_code for i in range(4)]
    assert codes == [200, 200, 200, 429]


def test_cors_vercel_and_localhost_only():
    with make_client(origins=["https://kimya.example.edu"]) as c:
        def allowed(origin):
            r = c.get("/health", headers={"Origin": origin})
            return r.headers.get("access-control-allow-origin")
        assert allowed("https://kimya-abc123.vercel.app") == "https://kimya-abc123.vercel.app"
        assert allowed("http://localhost:5173") == "http://localhost:5173"
        assert allowed("https://kimya.example.edu") == "https://kimya.example.edu"
        assert allowed("https://evil.example.com") is None
        assert allowed("https://vercel.app.evil.com") is None


# ---- /dock ---------------------------------------------------------------------------------------
GOOD = {"receptor": {"pdb_id": "1HSG"}, "ligand_smiles": "CCO", "cocrystal_ligand": "MK1"}


def test_dock_queue_runs_and_returns_result():
    seen = []

    def runner(req, d, progress):
        progress("docking")
        seen.append(req)
        return {"engine": "vina", "poses": []}

    with make_client(runner) as c:
        r = c.post("/dock", json=GOOD)
        assert r.status_code == 200
        j = r.json()
        assert set(j) >= {"job_id", "status"} and j["status"] in ("queued", "running", "done")
        done = wait_done(c, j["job_id"])
    assert done["status"] == "done" and done["result"] == {"engine": "vina", "poses": []}
    assert seen[0]["seed"] == 42 and seen[0]["exhaustiveness"] == 8 and seen[0]["engine"] == "auto"


def test_dock_rate_limit_comes_from_kimya_dock_per_hour(monkeypatch):
    assert Settings().dock_per_hour == 6                       # default
    monkeypatch.setenv("KIMYA_DOCK_PER_HOUR", "40")
    assert Settings().dock_per_hour == 40
    monkeypatch.setenv("KIMYA_DOCK_PER_HOUR", "not a number")
    assert Settings().dock_per_hour == 6


def test_dock_engine_auto_needs_any_engine():
    s = Settings(warm_admet=False, api_key="")
    for avail, code in (({"vina": False, "gnina": False}, 503), ({"vina": False, "gnina": True}, 200)):
        app = create_app(s, store=Store(":memory:"), runner=lambda r, d, p: {"ok": True}, availability=lambda a=avail: a, adme_compute=fake_adme)
        with TestClient(app) as c:
            assert c.post("/dock", json=GOOD).status_code == code
            assert c.post("/dock", json={**GOOD, "engine": "vina"}).status_code == (200 if avail["vina"] else 503)


def test_dock_identical_job_is_deduplicated_and_not_rate_limited():
    runs = []
    with make_client(lambda r, d, p: runs.append(1) or {"n": len(runs)}, dock_per_hour=1) as c:
        a = c.post("/dock", json=GOOD).json()
        wait_done(c, a["job_id"])
        b = c.post("/dock", json=GOOD)
        assert b.status_code == 200 and b.json()["job_id"] == a["job_id"] and b.json()["status"] == "done"
        assert b.json()["result"] == {"n": 1}
        # a different job now hits the 1/hour limit
        other = c.post("/dock", json={**GOOD, "ligand_smiles": "CCN"})
    assert other.status_code == 429 and len(runs) == 1


def test_dock_queue_position_with_one_worker():
    gate = threading.Event()

    def slow(req, d, progress):
        gate.wait(5)
        return {"ok": 1}

    with make_client(slow, dock_per_hour=99) as c:
        ids = [c.post("/dock", json={**GOOD, "ligand_smiles": s}).json()["job_id"] for s in ("CCO", "CCN", "CCC")]
        time.sleep(0.2)  # first job is running, others wait
        states = [c.get(f"/dock/{i}").json() for i in ids]
        assert states[0]["status"] == "running"
        assert [s.get("position") for s in states[1:]] == [1, 2]
        gate.set()
        for i in ids:
            assert wait_done(c, i)["status"] == "done"


def test_dock_user_errors_are_shown_and_internal_ones_are_labelled():
    def runner(req, d, progress):
        if req["ligand_smiles"] == "CCO":
            raise ReceptorError("No protein atoms found in this structure.")
        raise KeyError("boom")

    with make_client(runner, dock_per_hour=99) as c:
        a = wait_done(c, c.post("/dock", json=GOOD).json()["job_id"])
        b = wait_done(c, c.post("/dock", json={**GOOD, "ligand_smiles": "CCN"}).json()["job_id"])
        # an errored job is not reused: resubmitting runs it again
        again = c.post("/dock", json=GOOD).json()
    assert a["status"] == "error" and a["error"] == "No protein atoms found in this structure."
    assert b["status"] == "error" and b["error"].startswith("Internal error (KeyError)")
    assert again["job_id"] != a.get("job_id")


@pytest.mark.parametrize("body", [
    {"receptor": {}, "ligand_smiles": "CCO"},
    {"receptor": {"pdb_id": "1HSG", "pdb_text": "x"}, "ligand_smiles": "CCO"},
    {"receptor": {"pdb_id": "ZZZ"}, "ligand_smiles": "CCO"},
    {"receptor": {"pdb_id": "1HSG"}, "ligand_smiles": "C" * 501},
    {"receptor": {"pdb_id": "1HSG"}, "ligand_smiles": "nope"},
    {"receptor": {"pdb_id": "1HSG"}, "ligand_smiles": "CCO", "exhaustiveness": 99},
    {"receptor": {"pdb_id": "1HSG"}, "ligand_smiles": "CCO", "box": {"center": [0, 0], "size": [20, 20, 20]}},
    {"receptor": {"pdb_id": "1HSG"}, "ligand_smiles": "CCO", "engine": "diffdock"},
    {"receptor": {"pdb_text": "REMARK nothing"}, "ligand_smiles": "CCO"},
])
def test_dock_rejects_bad_requests(body):
    with make_client() as c:
        assert c.post("/dock", json=body).status_code == 422


def test_dock_receptor_atom_limit():
    pdb = "\n".join(f"ATOM  {i:5d}  CA  ALA A{i % 9999:4d}    {0:8.3f}{0:8.3f}{0:8.3f}  1.00  0.00           C" for i in range(1, 30))
    with make_client(max_receptor_atoms=10) as c:
        r = c.post("/dock", json={"receptor": {"pdb_text": pdb}, "ligand_smiles": "CCO", "box": {"center": [0, 0, 0], "size": [20, 20, 20]}})
    assert r.status_code == 422 and "limit" in r.json()["detail"]


def test_dock_gnina_unavailable_is_a_clear_503():
    with make_client() as c:  # availability fake: gnina False
        r = c.post("/dock", json={**GOOD, "engine": "gnina"})
    assert r.status_code == 503 and "GNINA" in r.json()["detail"]


def test_unknown_job_is_404():
    with make_client() as c:
        assert c.get("/dock/nope").status_code == 404


def test_unfinished_jobs_are_requeued_after_restart(tmp_path):
    from app.dock.jobs import JobManager

    store = Store(tmp_path / "db.sqlite")
    store.job_insert("abc", "key1", "running", {"x": 1})
    ran = []
    m = JobManager(store, lambda req, d, p: ran.append(req) or {"r": 1}, tmp_path / "w", 1)
    m.start()
    t = time.time()
    while time.time() - t < 3 and store.job_get("abc")["status"] != "done":
        time.sleep(0.02)
    m.stop()
    assert ran == [{"x": 1}] and store.job_get("abc")["status"] == "done"
