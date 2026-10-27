"""OpenPOM's MPNNPOM in plain PyTorch. Architecture and parameter names match openpom.models.mpnn_pom.MPNNPOM (DGL) so a
DeepChem checkpoint's `model_state_dict` loads here directly; train/check_equivalence.py verifies the outputs agree.

Defaults are the hyper-parameters of OpenPOM examples/ensemble_cv.ipynb."""
from __future__ import annotations

import torch
from torch import nn

from .features import ATOM_FDIM, BOND_FDIM


class NNConv(nn.Module):
    """Edge-conditioned convolution (Gilmer et al.): message = W(edge) @ h_src, summed at the destination, + residual + bias."""

    def __init__(self, dim: int, edge_in: int, edge_hidden: int):
        super().__init__()
        self.edge_func = nn.Sequential(nn.Linear(edge_in, edge_hidden), nn.ReLU(), nn.Linear(edge_hidden, dim * dim))
        self.bias = nn.Parameter(torch.zeros(dim))
        self.dim = dim

    def edge_weights(self, edge_attr: torch.Tensor) -> torch.Tensor:
        return self.edge_func(edge_attr).view(-1, self.dim, self.dim)

    def forward(self, h, src, dst, w):
        msg = torch.bmm(h[src].unsqueeze(1), w).squeeze(1)  # (E, dim)
        out = torch.zeros_like(h).index_add_(0, dst, msg)
        return out + h + self.bias


class MPNN(nn.Module):
    def __init__(self, node_in, edge_in, dim, edge_hidden, steps):
        super().__init__()
        self.project_node_feats = nn.Sequential(nn.Linear(node_in, dim), nn.ReLU())
        self.gnn_layer = NNConv(dim, edge_in, edge_hidden)
        self.gru = nn.GRU(dim, dim)
        self.steps = steps

    def forward(self, x, src, dst, edge_attr):
        h = self.project_node_feats(x)
        hidden = h.unsqueeze(0)
        w = self.gnn_layer.edge_weights(edge_attr)  # identical at every step, so computed once
        for _ in range(self.steps):
            h = torch.relu(self.gnn_layer(h, src, dst, w))
            h, hidden = self.gru(h.unsqueeze(0), hidden)
            h = h.squeeze(0)
        return h


class Set2Set(nn.Module):
    def __init__(self, dim, iters, layers):
        super().__init__()
        self.lstm = nn.LSTM(2 * dim, dim, layers)
        self.dim, self.iters, self.layers = dim, iters, layers

    def forward(self, feat, batch, n_graphs):
        h = (feat.new_zeros(self.layers, n_graphs, self.dim), feat.new_zeros(self.layers, n_graphs, self.dim))
        q_star = feat.new_zeros(n_graphs, 2 * self.dim)
        for _ in range(self.iters):
            q, h = self.lstm(q_star.unsqueeze(0), h)
            q = q.view(n_graphs, self.dim)
            e = (feat * q[batch]).sum(-1, keepdim=True)
            mx = torch.full((n_graphs, 1), float("-inf"), dtype=e.dtype, device=e.device).scatter_reduce(0, batch.unsqueeze(1), e, "amax")
            ex = torch.exp(e - mx[batch])
            den = torch.zeros(n_graphs, 1, dtype=e.dtype, device=e.device).index_add_(0, batch, ex)
            readout = torch.zeros(n_graphs, self.dim, dtype=e.dtype, device=e.device).index_add_(0, batch, feat * (ex / den[batch]))
            q_star = torch.cat([q, readout], -1)
        return q_star


class FFN(nn.Module):
    """Linear -> BatchNorm -> ReLU -> dropout per hidden layer; `emb` is the pre-norm penultimate layer (the 256-d odor map)."""

    def __init__(self, d_in, hidden, d_out, dropout):
        super().__init__()
        dims = [d_in, *hidden]
        self.linears = nn.ModuleList([nn.Linear(a, b) for a, b in zip(dims[:-1], dims[1:])] + [nn.Linear(hidden[-1], d_out)])
        self.batchnorms = nn.ModuleList([nn.BatchNorm1d(d) for d in hidden])
        self.drop = nn.Dropout(dropout)

    def forward(self, x):
        n = len(self.linears)
        for i in range(n - 2):
            x = self.drop(torch.relu(self.batchnorms[i](self.linears[i](x))))
        emb = self.linears[n - 2](x)
        x = self.drop(torch.relu(self.batchnorms[n - 2](emb)))
        return emb, self.linears[-1](x)


class MPNNPOM(nn.Module):
    def __init__(self, n_tasks=138, dim=100, edge_hidden=75, edge_out=100, steps=5, s2s_iters=3, s2s_layers=2,
                 ffn_hidden=(392, 392, 256), dropout=0.12):
        super().__init__()
        self.mpnn = MPNN(ATOM_FDIM, BOND_FDIM, dim, edge_hidden, steps)
        self.project_edge_feats = nn.Sequential(nn.Linear(BOND_FDIM, edge_out), nn.ReLU())
        self.readout_set2set = Set2Set(dim + edge_out, s2s_iters, s2s_layers)
        self.ffn = FFN(2 * (dim + edge_out), list(ffn_hidden), n_tasks, dropout)

    def forward(self, x, edge_index, edge_attr, batch, n_graphs):
        """Returns (probabilities, logits, embeddings)."""
        src, dst = edge_index[0], edge_index[1]
        h = self.mpnn(x, src, dst, edge_attr)
        msg = torch.cat([h[src], self.project_edge_feats(edge_attr)], 1)  # per bond: source atom + bond embedding
        node = torch.zeros(h.shape[0], msg.shape[1], dtype=h.dtype, device=h.device).index_add_(0, dst, msg)
        emb, logits = self.ffn(self.readout_set2set(node, batch, n_graphs))
        return torch.sigmoid(logits), logits, emb


def collate(graphs: list[dict], device="cpu"):
    """Merge featurised molecules into one batch -> (x, edge_index, edge_attr, batch, n_graphs)."""
    xs, eis, eas, bs, off = [], [], [], [], 0
    for i, g in enumerate(graphs):
        n = g["x"].shape[0]
        xs.append(torch.from_numpy(g["x"]))
        eis.append(torch.from_numpy(g["edge_index"]) + off)
        eas.append(torch.from_numpy(g["edge_attr"]))
        bs.append(torch.full((n,), i, dtype=torch.long))
        off += n
    return (torch.cat(xs).to(device), torch.cat(eis, 1).to(device), torch.cat(eas).to(device),
            torch.cat(bs).to(device), len(graphs))
