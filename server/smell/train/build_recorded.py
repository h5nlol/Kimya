"""Build server/smell/recorded.json from the OpenPOM dataset CSV (curated_GS_LF_merged_4983.csv).

Key = RDKit canonical SMILES without stereochemistry; value = the odor words recorded for it (Good Scents + Leffingwell).
Usage: python smell/train/build_recorded.py <csv> [out.json]"""
import csv
import json
import sys
from pathlib import Path

from rdkit import Chem, RDLogger

RDLogger.DisableLog("rdApp.*")
src = Path(sys.argv[1])
out = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(__file__).resolve().parents[1] / "recorded.json"
data: dict[str, list[str]] = {}
with src.open(newline="", encoding="utf8") as f:
    r = csv.DictReader(f)
    words = [c for c in r.fieldnames if c not in ("nonStereoSMILES", "descriptors")]
    for row in r:
        m = Chem.MolFromSmiles(row["nonStereoSMILES"])
        if m is None:
            continue
        key = Chem.MolToSmiles(m, isomericSmiles=False)
        labels = sorted({w for w in words if row[w].strip() in ("1", "1.0")})
        if labels:
            data[key] = sorted(set(data.get(key, [])) | set(labels))
out.write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False, sort_keys=True), encoding="utf8")
print(len(data), "molecules ->", out, out.stat().st_size, "bytes")
