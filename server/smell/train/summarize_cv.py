"""Mean CV ROC-AUC (macro over the 138 descriptors, per fold, as in OpenPOM's ensemble_cv.ipynb) from train_gpu.py output.
python summarize_cv.py <cv_dir>  -> prints a table and writes <cv_dir>/cv_summary.json"""
import json
import sys
from pathlib import Path

import numpy as np
from sklearn.metrics import roc_auc_score

cv = Path(sys.argv[1])
per_model, ens = {}, {}
for f in range(1, 6):
    d = cv / f"fold_{f}"
    if not (d / "y_te.npy").exists():
        continue
    y = np.load(d / "y_te.npy")
    preds = [np.load(p) for p in sorted(d.glob("pred_m*.npy"), key=lambda p: int(p.stem.split("_m")[1]))]
    for i, p in enumerate(preds, 1):
        per_model.setdefault(i, []).append(roc_auc_score(y, p, average="macro"))
    for k in range(1, len(preds) + 1):
        ens.setdefault(k, []).append(roc_auc_score(y, np.mean(preds[:k], 0), average="macro"))
out = {
    "folds": len(next(iter(ens.values()))),
    "single_model_mean_auc": float(np.mean([v for vs in per_model.values() for v in vs])),
    "per_model_mean_auc": {str(i): float(np.mean(v)) for i, v in per_model.items()},
    "ensemble_mean_auc_by_size": {str(k): float(np.mean(v)) for k, v in ens.items()},
    "ensemble_auc_by_size_and_fold": {str(k): [float(x) for x in v] for k, v in ens.items()},
}
json.dump(out, open(cv / "cv_summary.json", "w"), indent=1)
print(json.dumps(out, indent=1))
