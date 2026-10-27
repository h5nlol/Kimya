"""Train OpenPOM MPNN models with the exact hyper-parameters of OpenPOM examples/ensemble_cv.ipynb (62 epochs, batch 128,
Adam 1e-3 halved every 640 steps). Reference venv, CPU (DGL has no CUDA build for Windows).
python train.py <splits_dir> <out_dir> <fold 1..5 | 0=all data> <first_model> <n_models> [threads]"""
import sys, time, json
import numpy as np
import torch
import deepchem as dc
from sklearn.metrics import roc_auc_score
from openpom.feat.graph_featurizer import GraphConvConstants
from openpom.utils.data_utils import get_class_imbalance_ratio
from openpom.models.mpnn_pom import MPNNPOMModel
from tasks import TASKS

splits, out, fold, first, n = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), int(sys.argv[5])
torch.set_num_threads(int(sys.argv[6]) if len(sys.argv) > 6 else 4)
NB_EPOCH = 62
if fold == 0:
    train = dc.data.DiskDataset(f"{splits}/full"); test = None; name = "full"
else:
    train = dc.data.DiskDataset(f"{splits}/fold_{fold}/train_data"); test = dc.data.DiskDataset(f"{splits}/fold_{fold}/cv_data"); name = f"fold_{fold}"
ratios = get_class_imbalance_ratio(train)
for i in range(first, first + n):
    torch.manual_seed(1000 * fold + i); np.random.seed(1000 * fold + i)
    lr = dc.models.optimizers.ExponentialDecay(initial_rate=0.001, decay_rate=0.5, decay_steps=32 * 20, staircase=True)
    mdir = f"{out}/{name}/m{i}"
    model = MPNNPOMModel(n_tasks=len(TASKS), batch_size=128, learning_rate=lr, class_imbalance_ratio=ratios,
        loss_aggr_type="sum", node_out_feats=100, edge_hidden_feats=75, edge_out_feats=100, num_step_message_passing=5,
        mpnn_residual=True, message_aggregator_type="sum", mode="classification",
        number_atom_features=GraphConvConstants.ATOM_FDIM, number_bond_features=GraphConvConstants.BOND_FDIM,
        n_classes=1, readout_type="set2set", num_step_set2set=3, num_layer_set2set=2, ffn_hidden_list=[392, 392],
        ffn_embeddings=256, ffn_activation="relu", ffn_dropout_p=0.12, ffn_dropout_at_input_no_act=False,
        weight_decay=1e-5, self_loop=False, optimizer_name="adam", log_frequency=32, model_dir=mdir, device_name="cpu")
    t0 = time.time()
    loss = model.fit(train, nb_epoch=NB_EPOCH, max_checkpoints_to_keep=1, deterministic=False, restore=False)
    secs = time.time() - t0
    model.save_checkpoint()
    info = {"fold": fold, "model": i, "train_seconds": secs, "loss": float(loss)}
    if test is not None:
        p = model.predict(test)
        np.save(f"{mdir}/cv_pred.npy", p)
        info["auc_macro"] = float(roc_auc_score(test.y, p, average="macro"))
    json.dump(info, open(f"{mdir}/info.json", "w"))
    print(json.dumps(info), flush=True)
    del model
