"""Reference venv (torch 2.1 + dgl 2.2.1 + deepchem 2.8 + openpom): prove that app/smell (plain PyTorch) reproduces OpenPOM.
 1. features: every SMILES of the dataset gives identical arrays to openpom.feat.graph_featurizer.GraphFeaturizer;
 2. network: a checkpoint shipped in the OpenPOM repo, loaded into both implementations, gives the same probabilities.
python check_equivalence.py <openpom_repo_dir> <csv>"""
import sys
from pathlib import Path

import numpy as np
import torch
from rdkit import Chem
from rdkit.Chem import rdmolfiles, rdmolops

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # server/
from app.smell.features import featurize  # noqa: E402
from app.smell.model import MPNNPOM, collate  # noqa: E402
from openpom.feat.graph_featurizer import GraphFeaturizer, GraphConvConstants  # noqa: E402
from openpom.models.mpnn_pom import MPNNPOMModel  # noqa: E402
from tasks import TASKS  # noqa: E402
import pandas as pd  # noqa: E402

repo, csv = Path(sys.argv[1]), sys.argv[2]
smiles = pd.read_csv(csv)["nonStereoSMILES"].tolist()

# 1. features
ref = GraphFeaturizer()
bad = 0
for s in smiles:
    mol = Chem.MolFromSmiles(s)
    g = ref.featurize([s])[0]
    # DeepChem renumbers atoms canonically before featurising; do the same to compare array for array
    order = rdmolfiles.CanonicalRankAtoms(mol)
    mine = featurize(rdmolops.RenumberAtoms(mol, [int(i) for i in order]))
    ok = (np.array_equal(g.node_features, mine["x"]) and np.array_equal(g.edge_index, mine["edge_index"])
          and np.array_equal(g.edge_features, mine["edge_attr"]))
    bad += not ok
print(f"features: {len(smiles) - bad}/{len(smiles)} molecules identical")

# 2. network, on 300 molecules (shipped OpenPOM checkpoint experiments_1)
sub = smiles[:300]
dc_model = MPNNPOMModel(n_tasks=138, batch_size=128, learning_rate=0.001, class_imbalance_ratio=[1.0] * 138, loss_aggr_type="sum",
    node_out_feats=100, edge_hidden_feats=75, edge_out_feats=100, num_step_message_passing=5, mpnn_residual=True,
    message_aggregator_type="sum", mode="classification", number_atom_features=GraphConvConstants.ATOM_FDIM,
    number_bond_features=GraphConvConstants.BOND_FDIM, n_classes=1, readout_type="set2set", num_step_set2set=3,
    num_layer_set2set=2, ffn_hidden_list=[392, 392], ffn_embeddings=256, ffn_activation="relu", ffn_dropout_p=0.12,
    ffn_dropout_at_input_no_act=False, weight_decay=1e-5, self_loop=False, optimizer_name="adam", device_name="cpu")
ck = repo / "models/ensemble_models/experiments_1/checkpoint2.pt"
dc_model.restore(str(ck))
import deepchem as dc
ds = dc.data.NumpyDataset(X=ref.featurize(sub), ids=sub)
p_ref = dc_model.predict(ds)

state = torch.load(ck, map_location="cpu")["model_state_dict"]
mine = MPNNPOM()
print("load:", mine.load_state_dict(state, strict=True))
mine.eval()
graphs = [featurize(Chem.MolFromSmiles(s)) for s in sub]
with torch.no_grad():
    p_mine = torch.cat([mine(*collate(graphs[i:i + 64]))[0] for i in range(0, len(graphs), 64)]).numpy()
print("network: max |diff| =", float(np.abs(p_ref - p_mine).max()), " mean |diff| =", float(np.abs(p_ref - p_mine).mean()),
      " (probabilities, 300 molecules x 138)")
