"""CI deploy gate: read the finished /dock result (JSON) from /tmp/dock_result.json and check the redock of MK1 into 1HSG.
Run inside the built image:  docker exec -i smoke python - < server/ci/dock_check.py   (see .github/workflows/server.yml)"""
import json
import sys

sys.path.insert(0, "/home/user/app")
from tests.test_slow import MK1_SMILES, crystal_ligand, rmsd_in_place  # noqa: E402
from app.dock.rcsb import fetch_pdb_text  # noqa: E402

res = json.load(open("/tmp/dock_result.json"))
ref = crystal_ligand(fetch_pdb_text("1HSG"), "MK1", MK1_SMILES)
rms = [rmsd_in_place(p["sdf"], ref) for p in res["poses"]]
print(f"scoring={res['scoring']} top score={res['poses'][0]['score_kcal']} kcal/mol, RMSD top-1={rms[0]:.2f} A, best of 3={min(rms[:3]):.2f} A")
print("warnings:", res.get("warnings"))
# Deploy gate = "the pipeline is intact" (receptor, box, ligand prep, Vina, pose export): a pose within 2 A must be among the top 3,
# and the top pose must not be far off. How often top-1 is right is measured by the 12-drug benchmark (bench/), not here:
# indinavir has 14 rotatable bonds and Vina's top-1 moves between about 1 and 2.5 A with the thread count.
if min(rms[:3]) > 2.0 or rms[0] > 3.0:
    sys.exit(f"GATE FAILED: top-1 RMSD {rms[0]:.2f} A (limit 3), best of top 3 {min(rms[:3]):.2f} A (limit 2)")
print("dock gate OK")
