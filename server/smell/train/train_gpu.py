"""Train the OpenPOM MPNN with app/smell (plain PyTorch, GPU) using the protocol of OpenPOM examples/ensemble_cv.ipynb:
5-fold iterative-stratified CV (the folds written by split.py), n models per fold, 62 epochs, batch 128, Adam 1e-3 with
x0.5 every 640 steps (= 20 epochs), loss = sum over tasks of log(1+n_t/n_max)-weighted cross-entropy (OpenPOM's
CustomMultiLabelLoss, reproduced including its logits-as-probabilities quirk) + 1e-5*(L1+L2) on non-bias weights.
Reference venv:  python train_gpu.py <splits_dir> <out_dir> <n_models> [fold ...]   (fold 0 = all data, for the shipped models)
"""
import json
import sys
import time
from pathlib import Path

import numpy as np
import torch
import deepchem as dc
from rdkit import Chem
from sklearn.metrics import roc_auc_score

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from app.smell.features import featurize  # noqa: E402
from app.smell.model import MPNNPOM, collate  # noqa: E402

splits, out, n_models = Path(sys.argv[1]), Path(sys.argv[2]), int(sys.argv[3])
folds = [int(f) for f in sys.argv[4:]] or [1, 2, 3, 4, 5]
dev = "cuda" if torch.cuda.is_available() else "cpu"
EPOCHS, BATCH, WD = 62, 128, 1e-5
_cache: dict[str, dict] = {}


def graphs_of(ids):
    for s in ids:
        if s not in _cache:
            _cache[s] = featurize(Chem.MolFromSmiles(s))
    return [_cache[s] for s in ids]


def loss_fn(logits, y, w_task):
    # OpenPOM feeds the *logits* z as if they were probabilities: CE over [1-z, z] -> softplus(1-2z) for y=1, softplus(2z-1) for y=0
    s = 2 * logits - 1
    ce = torch.where(y > 0.5, torch.nn.functional.softplus(-s), torch.nn.functional.softplus(s))
    return (ce * w_task).sum(1).mean()


def reg(model):
    l1 = l2 = 0.0
    for n, p in model.named_parameters():
        if "bias" not in n:
            l1 = l1 + p.abs().sum()
            l2 = l2 + p.norm(2)
    return WD * (l1 + l2)


def predict(model, graphs):
    model.eval()
    with torch.no_grad():
        return torch.cat([model(*collate(graphs[i:i + 256], dev))[0].cpu() for i in range(0, len(graphs), 256)]).numpy()


def train_one(graphs, y, seed):
    torch.manual_seed(seed)
    np.random.seed(seed)
    model = MPNNPOM().to(dev)
    counts = y.sum(0)
    w_task = torch.log1p(torch.tensor(counts / counts.max(), dtype=torch.float32)).to(dev)
    opt = torch.optim.Adam(model.parameters(), lr=1e-3)
    sched = torch.optim.lr_scheduler.StepLR(opt, 640, 0.5)
    yt = torch.tensor(y, dtype=torch.float32)
    n = len(graphs)
    for _ in range(EPOCHS):
        model.train()
        perm = np.random.permutation(n)
        for i in range(0, n, BATCH):
            idx = perm[i:i + BATCH]
            if len(idx) < 2:
                continue  # BatchNorm needs more than one row
            x, ei, ea, b, ng = collate([graphs[j] for j in idx], dev)
            _, logits, _ = model(x, ei, ea, b, ng)
            loss = loss_fn(logits, yt[idx].to(dev), w_task) + reg(model)
            opt.zero_grad()
            loss.backward()
            opt.step()
            sched.step()
    return model


out.mkdir(parents=True, exist_ok=True)
for fold in folds:
    if fold == 0:
        tr = dc.data.DiskDataset(str(splits / "full")); te = None
    else:
        tr = dc.data.DiskDataset(str(splits / f"fold_{fold}/train_data")); te = dc.data.DiskDataset(str(splits / f"fold_{fold}/cv_data"))
    g_tr = graphs_of(list(tr.ids)); y_tr = np.asarray(tr.y)
    if te is not None:
        g_te = graphs_of(list(te.ids)); y_te = np.asarray(te.y)
    preds, rows = [], []
    for m in range(1, n_models + 1):
        t0 = time.time()
        model = train_one(g_tr, y_tr, seed=1000 * fold + m)
        secs = time.time() - t0
        d = out / f"fold_{fold}"
        d.mkdir(exist_ok=True)
        torch.save(model.state_dict(), d / f"m{m}.pt")
        row = {"fold": fold, "model": m, "seconds": round(secs, 1)}
        if te is not None:
            p = predict(model, g_te)
            preds.append(p)
            row["auc"] = float(roc_auc_score(y_te, p, average="macro"))
            ens = np.mean(preds, 0)
            row["ens_auc_so_far"] = float(roc_auc_score(y_te, ens, average="macro"))
            np.save(d / f"pred_m{m}.npy", p)
        rows.append(row)
        print(json.dumps(row), flush=True)
        del model
        torch.cuda.empty_cache()
    json.dump({"train": len(g_tr), "test": len(g_te) if te is not None else 0, "device": dev, "rows": rows}, open(out / f"fold_{fold}" / "summary.json", "w"))
    if te is not None:
        np.save(out / f"fold_{fold}" / "y_te.npy", y_te)
