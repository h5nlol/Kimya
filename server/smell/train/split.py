"""Make the 5 CV folds exactly like OpenPOM examples/ensemble_cv.ipynb (IterativeStratifiedSplitter order=2, k=5).
Run in the reference venv (deepchem 2.8 + dgl 2.2.1 + torch 2.1.2): python split.py <csv> <outdir>"""
import sys
import deepchem as dc
from openpom.feat.graph_featurizer import GraphFeaturizer
from openpom.utils.data_utils import IterativeStratifiedSplitter
from tasks import TASKS

csv, out = sys.argv[1], sys.argv[2]
loader = dc.data.CSVLoader(tasks=TASKS, feature_field="nonStereoSMILES", featurizer=GraphFeaturizer())
ds = loader.create_dataset(inputs=[csv])
print("dataset", len(ds), "tasks", len(ds.tasks))
k = 5
dirs = [""] * 2 * k
for f in range(k):
    dirs[2 * f] = f"{out}/fold_{f+1}/train_data"
    dirs[2 * f + 1] = f"{out}/fold_{f+1}/cv_data"
IterativeStratifiedSplitter(order=2).k_fold_split(dataset=ds, k=k, directories=dirs)
ds.move(f"{out}/full") if False else None
dc.data.DiskDataset.from_numpy(ds.X, ds.y, ds.w, ds.ids, data_dir=f"{out}/full")
print("done")
