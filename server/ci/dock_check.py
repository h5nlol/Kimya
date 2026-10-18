"""CI deploy gate: read the finished /dock result (JSON) from /tmp/dock_result.json and check the redock of MK1 into 1HSG.
Run inside the built image:  docker exec -i smoke python - gnina < server/ci/dock_check.py   (see .github/workflows/server.yml)
Optional argument: the engine the job must report (default: any)."""
import json
import sys

sys.path.insert(0, "/home/user/app")
from tests.test_slow import MK1_SMILES, crystal_ligand, rmsd_in_place  # noqa: E402
from app.dock.rcsb import fetch_pdb_text  # noqa: E402

res = json.load(open("/tmp/dock_result.json"))
ref = crystal_ligand(fetch_pdb_text("1HSG"), "MK1", MK1_SMILES)
rms = [rmsd_in_place(p["sdf"], ref) for p in res["poses"]]
top = res["poses"][0]
print(f"engine={res['engine']} scoring={res['scoring']} top Vina score={top['score_kcal']} kcal/mol, CNN pose score={top.get('cnn_score')}, "
      f"RMSD top-1={rms[0]:.2f} A, best of 3={min(rms[:3]):.2f} A")
if len(sys.argv) > 1 and res["engine"] != sys.argv[1]:
    sys.exit(f"GATE FAILED: the job ran with engine {res['engine']}, expected {sys.argv[1]}")
print("warnings:", res.get("warnings"))
# Deploy gate: the top pose of the MK1 / 1HSG redock must be within 2 A (the best of the top 3 is printed for information).
if rms[0] > 2.0:
    sys.exit(f"GATE FAILED: top-1 RMSD {rms[0]:.2f} A > 2 A")
print("dock gate OK")
