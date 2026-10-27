---
title: Kimya Analysis Server
sdk: docker
app_port: 7860
pinned: false
short_description: ADME (RDKit, ADMET-AI) and docking (Vina, AutoDock4Zn, GNINA, PLIP) for the Kimya chemistry editor
---

# Kimya analysis server

The trusted-tool backend of Kimya (SPEC.md section B1). Every number comes from an established, citable program;
nothing here is a home-made formula. The browser keeps drawing, quick local properties, 3D and Mol*; this server
adds the validated ADME numbers and docking.

Python 3.11, FastAPI, one Dockerfile, port 7860, runs as uid 1000 (what Hugging Face Spaces requires).
This file doubles as the Space README (the block above is the Space configuration).

## Endpoints

JSON in, JSON out. Errors are `{"detail": "..."}` with HTTP 422 (bad input), 429 (rate limit, `Retry-After` set),
503 (engine not installed on this server) or 404 (unknown job).

### `GET /health`
```json
{"version": "1.1.0",
 "tools": {"rdkit": "2026.3.6", "admet_ai": "2.0.1", "dimorphite_dl": "2.1.0", "meeko": "0.8.0", "vina": "1.2.7",
           "plip": "3.0.1", "pdbfixer": "1.12.0", "openmm": "8.6.1", "gnina": "1.3.3", "autogrid4": "4.2.9", "...": "..."}}
```
A tool is listed only if it is installed and runs; `gnina` is absent when GNINA is not available, `vina` is absent
on Windows. `/health` is open and returns versions only. The server does not accept connections until the ADMET-AI models are loaded,
so a cold start looks like a slow first request, never a half-working server.

### `POST /adme` `{"smiles": "CC(C)Cc1ccc(cc1)C(C)C(=O)O"}`
```json
{"input": {"smiles": "...", "canonical": "..."},
 "species74": [{"smiles": "CC(C)Cc1ccc(C(C)C(=O)[O-])cc1"}],
 "species74_source": {"tool": "Dimorphite-DL", "version": "2.1.0", "citation": "...", "doi": "...", "url": "..."},
 "values": [{"group": "Physicochemical", "key": "tpsa", "label": "TPSA (with S and P)", "value": 37.3, "unit": "A^2",
             "kind": "computed", "note": "...",
             "source": {"tool": "RDKit", "version": "2026.03.6", "citation": "...", "doi": "10.1021/jm000942e", "url": "https://doi.org/..."}}],
 "warnings": []}
```
`kind` is `computed` (RDKit), `model` (ADMET-AI) or `experimental` (PubChem).

| Source | Values (`key`) |
|---|---|
| RDKit | `mw`, `exact_mass`, `heavy_atoms`, `aromatic_heavy_atoms`, `fsp3`, `rotatable_bonds`, `hba`, `hbd` (Lipinski definition), `hba_rdkit`, `hbd_rdkit`, `tpsa` (S and P included), `logp` (Crippen), `mr` (Crippen) |
| Dimorphite-DL | `species74`: ionisation states in pH 6.4 to 8.4 |
| ADMET-AI | `admetai_<TDC column>`: Caco2_Wang, HIA_Hou, Bioavailability_Ma, Solubility_AqSolDB, Lipophilicity_AstraZeneca, Pgp_Broccatelli, BBB_Martins, PPBR_AZ, CYP1A2/2C19/2C9/2D6/3A4_Veith, hERG, AMES, DILI, ClinTox, LD50_Zhu. Units are the model's own (probability, log(mol/L), %, ...). The ML models run on the neutral largest fragment; a warning says so when that differs from the input |
| PubChem | `pubchem_xlogp3` (deposited XLOGP3), `pubchem_exp_logp`, `pubchem_exp_solubility` (mg/L). Only when the compound is in PubChem; the `source.url` is the compound page. Median of the values PubChem lists; a note gives the count and range |

A PubChem failure is a `warnings` entry, never an error, and such a response is not cached.

### `POST /smell` `{"smiles": "COc1cc(C=O)ccc1O"}`
```json
{"input": {"smiles": "...", "canonical": "..."},
 "descriptors": [{"name": "sweet", "probability": 0.8715}, {"name": "vanilla", "probability": 0.8632}, "... 138 words, highest first"],
 "model": {"kind": "model", "ensemble_size": 5, "note": "...", "source": {"tool": "...", "citation": "...", "doi": "..."}},
 "warnings": []}
```
When the structure (largest fragment, canonical SMILES without stereo) is in the Good Scents / Leffingwell dataset, the response also has
`"recorded": ["animal", "floral", "fruity"]` and `"recorded_source"` (lookup: `smell/recorded.json`, 4983 molecules, built by `smell/train/build_recorded.py`
from `curated_GS_LF_merged_4983.csv`). These are the labels perfumers recorded, not a prediction.

Odor prediction: an OpenPOM-style message-passing network (plain PyTorch port, 5-model ensemble, weights in `smell/models/`, loaded at start-up)
trained on the Leffingwell and Good Scents Company fragrance data (138 odor words, multi-label). Each probability is the chance that an expert
would use that word, not an intensity. Trained on fragrance molecules, so it can be wrong for drugs. 503 if the weights are not installed.
`KIMYA_SMELL_PER_MIN` (default 30) limits requests per IP per minute.

### `POST /dock`
```json
{"receptor": {"pdb_id": "1HSG"},
 "ligand_smiles": "CC(C)(C)NC(=O)[C@@H]1CN(...)",
 "cocrystal_ligand": "MK1",
 "box": {"center": [11.6, 22.5, 5.9], "size": [24, 19, 18]},
 "seed": 42, "exhaustiveness": 8, "engine": "auto"}
```
`receptor` is `{pdb_id}` or `{pdb_text}`. `box` wins over `cocrystal_ligand`; with neither, the server centres the box on
the largest drug-like hetero group in the file, and fails with a clear message if there is none. `exhaustiveness` is 1 to 32.
`engine` is `auto` (the default), `gnina` or `vina`. `auto` = GNINA (Vina-style search + CNN rescoring, poses ranked by CNN pose score) when it is installed,
including at zinc sites (on the 13 Astex Diverse Set complexes with zinc in the box GNINA put the top pose within 2 A for 10, AutoDock4Zn for 5 and, with another seed, 0; a `gnina` job with zinc in the box carries a warning); `engine: "vina"` still runs AutoDock4Zn (the AutoDock-Vina project's own zinc procedure) at a zinc site; without GNINA, `auto` means `vina`. `result.engine` says what ran. Returns `{"job_id", "status", "position"}` at once (15 ms).

An identical job (same receptor, ligand, box, seed, exhaustiveness, engine, tool versions) returns the existing job,
with its `result` if it is done, and does not count against the rate limit.

### `GET /dock/{job_id}`
`{"status": "queued"|"running"|"done"|"error", "position"?, "stage"?, "result"?, "error"?}`

* `position`: 1 = next to run (the running job is not counted).
* `stage`: fetching receptor, preparing receptor, preparing ligand, docking, interactions.
* The job queue is in memory (SQLite inside the container): when the app scales to zero or restarts, unfinished jobs and finished results are gone and the id answers 404 ("Unknown job id ... Submit the job again."). Resubmitting an identical request is safe.
* `error` is a sentence for the student (bad ligand, ligand not in the entry, receptor too big, GNINA failed ...). Internal bugs read
  `Internal error (TypeName): ...`. A failed job is never reused: submitting it again runs it again.

`result`:
```json
{"engine": "vina", "scoring": "vina|ad4zn|gnina",
 "poses": [{"rank": 1, "score_kcal": -11.2, "cnn_score": 0.83, "sdf": "<V2000 mol block>\n$$$$\n"}],
 "interactions": [[{"type": "hydrogen_bond", "residue": "ASP25", "chain": "A", "distance": 2.93, "ligand_atoms": [16]}], [], []],
 "prep_log": [{"step": "fix", "tool": "PDBFixer", "version": "1.12.0", "detail": "..."}],
 "citations": [{"tool": "Meeko", "version": "0.8.0", "citation": "...", "doi": "...", "url": "https://doi.org/..."}],
 "box": {"center": [...], "size": [...]}, "ligand": {"smiles": "...", "smiles_docked": "..."},
 "receptor": {"atoms": 1514, "metals": [], "pdb_id": "1HSG"}, "warnings": []}
```
* `interactions[i]` belongs to `poses[i]`; the top 3 poses are analysed, the rest are `[]`.
* Interaction `type`: `hydrogen_bond`, `hydrophobic`, `salt_bridge`, `pi_stacking`, `pi_cation`, `halogen_bond`, `water_bridge`, `metal_complex`.
  `ligand_atoms` are 1-based atom numbers in that pose's SDF. Extra fields: `resname`, `resnr`, `ligand_xyz`, `protein_xyz` (points for Mol* distance lines).
* Poses include hydrogens (V2000). `score_kcal` is the engine's score (for GNINA: the Vina-style `minimizedAffinity`). For GNINA the poses are ranked by
  `cnn_score` (CNN pose score, 0 to 1, higher = more likely a good pose; what the GNINA papers use to pick the pose) and each pose also has `cnn_affinity`
  (GNINA's predicted affinity as pK = -log10 K, so 8.9 = 1.3 nM) and `cnn_affinity_kcal` (= -1.3642 x pK, the same as a free energy at 298 K).
* `warnings` is shown to the student: e.g. zinc in the box but no AutoGrid, cofactors left out, PLIP failure.

## What runs, step by step

| Step | Tool | Notes |
|---|---|---|
| Fetch | RCSB `files.rcsb.org` | PDB format, or mmCIF converted with gemmi for entries that have no PDB file |
| Clean | Kimya filter | first model, first altloc, input hydrogens dropped; waters, crystallisation additives (port of `src/protein/additives.ts`), the bound ligand and unknown hetero groups removed; **metals Zn, Mg, Fe, Mn, Ca, Cu kept**; modified residues PDBFixer knows (MSE ...) become standard |
| Cofactors | Kimya filter | HEM, NAD/NAP/NDP, FAD/FMN, SAM/SAH, ATP/ADP ... (list in `app/dock/additives.py`) with an atom within 8 A of the box are **kept** (the group the box was built around is not). They bypass PDBFixer/OpenMM (no templates) and are appended to the receptor as crystal HETATM records without hydrogens. **GNINA** reads them as they are (its CNN and Vina terms are atom-type based; no template needed). **Vina / AutoDock4Zn**: Meeko 0.8 builds a residue template for each unknown non-covalent hetero group from the PDB Chemical Component Dictionary (`files.rcsb.org/ligands`, hydrogens and Gasteiger charges included; this is Meeko's documented route, not ours) so NADPH, ADP, FAD ... enter the PDBQT. Meeko cannot do metal centres: heme (HEM) and Fe-S clusters stay out of the Vina receptor and a warning says so. PLIP still sees the protein only |
| Repair | PDBFixer + OpenMM `Modeller.addHydrogens` (pH 7.4) | missing heavy atoms added, chain gaps left as gaps. His/Cys bound to a metal (< 2.7 A) get the variant without a proton on the binding atom, so no hydrogen points into the zinc |
| Hydrogens / Meeko retry | seeded | PDBFixer and OpenMM place atoms with random numbers; both are seeded with the job seed so the same job gives the same receptor. If Meeko still cannot template a residue (a hydrogen landed on a neighbour), hydrogens are placed again with the next seed, up to 5 attempts, and the prep log says so. A C-terminal OXT that PDBFixer put within 2.2 A of the C-alpha is removed |
| Receptor PDBQT | Meeko `mk_prepare_receptor --read_pdb` (Vina / AutoDock4Zn only) | residues Meeko cannot template are deleted on a retry and the log says so. GNINA reads the hydrogenated PDB and skips this step (it failed for about 1 entry in 5 on the Astex set) |
| Ligand | Dimorphite-DL (pH 7.4) -> RDKit ETKDGv3 + MMFF94 (UFF fallback) -> Meeko | seeded |
| Box | `computeDockingBox` port | co-crystal ligand bounding box + 4.5 A per face, each side clamped to 16-26 A. If an entry holds several copies of the ligand, the copy with the most protein contacts is used |
| Vina | `vina` 1.2.7 Python bindings | seeded; 9 poses |
| Zinc | If a Zn atom lies inside the box: AutoDock4Zn exactly as the official AutoDock-Vina "docking with zinc metalloproteins" page: `zinc_pseudo.py` (vendored, unchanged) -> GPF (same keywords as `prepare_gpf4zn.py`, written by us because that script needs the ADFR suite) -> `autogrid4` -> Vina `sf_name="ad4"` on the maps. Without `autogrid4` it falls back to plain Vina and says so in `warnings` |
| GNINA | `gnina` 1.3.3 (official release binary) on CPU (`--no_gpu`), explicit box, `--cnn_scoring rescore` (GNINA's default: Vina-style Monte Carlo search, the final poses are rescored by the default CNN ensemble), `--pose_sort_order CNNscore`, exhaustiveness and seed from the request, 9 poses | the image carries the binary and the NVIDIA runtime libraries it is linked against (see Image size) |
| Interactions | PLIP 3.0.1 | each pose is written as residue `LIG` (chain Z) after the prepared receptor; top 3 poses |

Deliberate limits (all visible to the user): no loop modelling; cofactors are kept but get no hydrogens of their own in the GNINA receptor
(their H-bond donors are therefore typed as non-donors), and heme is left out of the Vina receptor, with a warning; the ligand's protonation state
comes from Dimorphite-DL, so a sulfonamide such as acetazolamide is docked neutral.

## Limits and abuse protection

* SMILES at most 500 characters, at most 200 heavy atoms; receptor at most 15 000 non-water atoms (`pdb_text` at most 3 MB). A larger PDB entry is cut down to the chains that have an atom within 10 A of the box (COX-2 dimer, neuraminidase tetramer), with a warning; if that is still too big the job fails.
* Per client IP: 30 `/adme` requests per minute, `KIMYA_DOCK_PER_HOUR` (default 6) new docking jobs per hour (identical cached jobs are free).
  For a benchmark run raise it on the app and put it back afterwards: `az containerapp update -g kimya-rg -n kimya-server --set-env-vars KIMYA_DOCK_PER_HOUR=100`, then `... =6`.
  Because the Space is private and reached through the Vercel proxy, the proxy should send the browser's address in the
  `X-Kimya-Client-Ip` header (header name configurable); without it the limit applies per proxy IP, i.e. to the whole class.
* Results are cached in SQLite, keyed by SHA-256 of the canonical inputs plus the versions of the tools involved
  (upgrading a tool never serves stale numbers). ADME results and finished docking jobs are cached.
* Concurrency: one docking worker by default (`KIMYA_WORKERS`). One web process only: the queue and the limiter live in memory.
* Isolation: every docking job runs in its own child process (`python -m app.dock.worker`, `app/dock/isolated.py`). A native crash (OpenBabel, OpenMM, Vina), an out-of-memory kill or a Vina call that holds the GIL for minutes therefore cannot take the web server down or freeze `/dock/{id}`; the job ends with a clear error ("The calculation stopped unexpectedly (signal SIGABRT). Submit the job again ...") and the stack (faulthandler) goes to the server log. The child is the preferred victim of the kernel OOM killer (`oom_score_adj` 1000). `KIMYA_CPUS` defaults to the container's CPU quota, not the host's core count.
* CORS: `https://*.vercel.app`, `http://localhost:5173`, plus `KIMYA_ORIGINS`.

## Current protections (what stands between the internet and the server)

1. **API key.** The Azure app only answers requests that carry `X-Kimya-Key` (`KIMYA_API_KEY`, kept in `server/.env.local` locally and as a secret on Vercel and Azure). The browser never sees it: it calls the same-origin Vercel proxy `api/_kimya-proxy.ts` (`/api/kimya/*`), which adds the key. The proxy forwards only `/health`, `/adme`, `/smell`, `/dock` and `/dock/{id}`, with a 25 s timeout.
2. **Origin check in the proxy.** A request whose `Origin` (or, when the browser sends none, `Referer`) host is not `kimya.site`, `www.kimya.site`, a `kimya-*.vercel.app` preview (or the deployment's own `VERCEL_URL`) or `localhost` gets 403. This keeps other websites from spending our quota through their visitors' browsers; a script can still forge the header, so the key and the limits below are the real protection.
3. **Per-IP limits.** The proxy sends the browser's address as `X-Kimya-Client-Ip`; the server limits per IP: `/adme` and `/smell` per minute, new docking jobs per hour (see above), and a 429 with `Retry-After` when exceeded.
4. **Cache.** Results are cached by SHA-256 of the canonical inputs plus tool versions, so repeating a request costs nothing and does not count against the dock limit.
5. **Scale to zero and budget alert.** The Azure Container App scales to zero when idle (a cold start takes 1 to 3 minutes; the web client shows "Waking the server" and retries on its own for about 3.5 minutes), and an Azure budget alert on the resource group flags spend early.

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `KIMYA_ORIGINS` | empty | extra allowed CORS origins, comma separated (the production domain) |
| `KIMYA_WORKERS` | 1 | parallel docking jobs |
| `KIMYA_CPUS` | cores the container may use (cgroup quota) | CPU threads per docking job |
| `KIMYA_ADME_PER_MIN` | 30 | `/adme` requests per IP per minute |
| `KIMYA_DOCK_PER_HOUR` | 6 | new docking jobs per IP per hour |
| `KIMYA_CLIENT_IP_HEADER` | `x-kimya-client-ip` | header that carries the real client IP (set by our own proxy) |
| `KIMYA_PROXY_HOPS` | 1 | proxies in front of the app, for `X-Forwarded-For` when the header above is absent |
| `KIMYA_MAX_SMILES` | 500 | |
| `KIMYA_MAX_RECEPTOR_ATOMS` | 15000 | |
| `KIMYA_PUBCHEM` | 1 | set 0 to switch off the PubChem lookups (offline server) |
| `KIMYA_WARM_ADMET` | 1 | load ADMET-AI at start-up (set 0 only for tests) |
| `KIMYA_DATA_DIR` | `./data` (`/home/user/data` in the image) | SQLite file and scratch space |
| `KIMYA_AUTOGRID`, `KIMYA_GNINA` | `autogrid4`, `gnina` | binary names or paths |
| `KIMYA_GNINA_TIMEOUT` | 1800 | seconds before a GNINA run is stopped |
| `KIMYA_API_KEY` | empty | shared key: when set, every route except `GET /health` needs header `X-Kimya-Key` (401 otherwise). Empty = open (local only) |

The only secret is `KIMYA_API_KEY`. The Vercel function (and `server/.env.local` for `vite dev`) holds it and sends it as `X-Kimya-Key`.
The `X-Kimya-Client-Ip` header is trusted only when that key matched.

## Tools, versions, citations

Versions are pinned in `requirements.txt` / `constraints.txt` (the tested set). All DOIs were checked against Crossref on 2026-10-18.

| Tool | Version | Citation |
|---|---|---|
| RDKit | 2026.03.6 | rdkit.org; Crippen: Wildman & Crippen 1999, doi:10.1021/ci990307l; TPSA: Ertl et al. 2000, doi:10.1021/jm000942e; Lipinski 1997, doi:10.1016/S0169-409X(96)00423-1; ETKDGv3: Wang et al. 2020, doi:10.1021/acs.jcim.0c00025; MMFF94: Halgren 1996, doi:10.1002/(SICI)1096-987X(199604)17:5/6<490::AID-JCC1>3.0.CO;2-P |
| ADMET-AI (Chemprop 2.3.1, CPU torch 2.14.1) | 2.0.1 | Swanson et al., Bioinformatics 2024, doi:10.1093/bioinformatics/btae416. Training sets from Therapeutics Data Commons (Huang et al. 2021, doi:10.48550/arXiv.2102.09548); the per-endpoint source papers are in each value's `source.citation` |
| Dimorphite-DL | 2.1.0 | Ropp et al., J Cheminform 2019, doi:10.1186/s13321-019-0336-9 |
| PubChem (XLogP3, experimental) | PUG-REST / PUG-View | Kim et al., Nucleic Acids Res 2023, doi:10.1093/nar/gkac956; XLOGP3: Cheng et al. 2007, doi:10.1021/ci700257y |
| PDBFixer / OpenMM | 1.12.0 / 8.6.1 | Eastman et al., PLoS Comput Biol 2017, doi:10.1371/journal.pcbi.1005659 |
| Meeko | 0.8.0 (LGPL-2.1) | Santos-Martins et al., J Chem Inf Model 2025, doi:10.1021/acs.jcim.5c02271 |
| AutoDock Vina | 1.2.7 (Apache-2.0) | Eberhardt et al., J Chem Inf Model 2021, doi:10.1021/acs.jcim.1c00203; Trott & Olson 2010, doi:10.1002/jcc.21334 |
| AutoDock4Zn force field, `zinc_pseudo.py`, `AD4Zn.dat` | from the AutoDock-Vina repository (vendored in `app/dock/`) | Santos-Martins et al., J Chem Inf Model 2014, doi:10.1021/ci500209e. (`research/trusted-tools.md` gives the wrong DOI `ct4010787`.) |
| AutoGrid4 | 4.2.9, compiled in the image (GPL-2.0+) | Morris et al., J Comput Chem 2009, doi:10.1002/jcc.21256 |
| GNINA | 1.3.3 static binary (Apache-2.0) | McNutt et al., J Cheminform 2025, doi:10.1186/s13321-025-00973-x; GNINA 1.0: doi:10.1186/s13321-021-00522-2 |
| PLIP | 3.0.1 (GPL-2.0) | Adasme et al., Nucleic Acids Res 2021, doi:10.1093/nar/gkab294 |
| OpenBabel (`openbabel-wheel`, with InChI) | 3.1.1.23 | needed by PLIP. The PyPI `openbabel` package has no InChI on Windows; the manylinux wheel does |

## Run locally

Python 3.11. On Windows everything except the docking engines runs (the `vina` wheel and the `gnina` / `autogrid4` binaries are Linux only; PLIP also needs InChI-enabled OpenBabel, which is Linux only).

```bash
cd server
python -m venv .venv
.venv/Scripts/python -m pip install torch==2.14.1+cpu --index-url https://download.pytorch.org/whl/cpu   # Linux: .venv/bin/python
.venv/Scripts/python -m pip install -r requirements.txt -c constraints.txt   # 'vina' fails to build on Windows: install the rest without it
.venv/Scripts/python -m pip install --no-deps plip==3.0.1
.venv/Scripts/python -m uvicorn app.wsgi:app --port 7860
```
The first start takes about 30 s (ADMET-AI loads). Open `http://localhost:7860/docs` for the interactive API.
The frontend dev server proxies `/api/kimya/*` to `KIMYA_SERVER_URL`; point that at `http://localhost:7860` to use a local server.

### Tests

```bash
.venv/Scripts/python -m pytest                              # 39 fast offline tests (about 2 s): ADME shape, cache key, box, queue, limits, CORS, parsers, GPF
.venv/Scripts/python -m pytest -m "slow or network"         # real ADMET-AI, PubChem, RCSB download + receptor prep with PDBFixer/Meeko (about 25 s)
.venv/Scripts/python -m pytest -m "slow and linux_only"     # real docking; in the container: docker run ... pytest -m "slow and linux_only"
```
The `linux_only` tests are skipped on Windows and run on the Space (or any Linux box with the image):
redock of MK1 into 1HSG within 2 A with interaction check (Asp25/Asp29/Gly27 hydrogen bonds), acetazolamide into carbonic anhydrase II
(3HS4) with AutoDock4Zn, and a GNINA redock.

## Deploy to Azure Container Apps

Hosting (SPEC B1): Azure Container Apps in `germanywestcentral`, scale-to-zero, **one replica** (the job queue and the rate limiter live in memory).
The image is built in Azure Container Registry from this folder. The browser never calls the server: the Vercel function `api/kimya/[...path].ts`
is the only client, and it sends the shared key `X-Kimya-Key`.

```bash
# one time (example names; use your own)
az group create -n kimya-rg -l germanywestcentral
az acr create -g kimya-rg -n kimyaacr --sku Basic
az containerapp env create -g kimya-rg -n kimya-env -l germanywestcentral

# every build, from the repository root: uploads server/ only (.env.local and .venv are excluded by server/.dockerignore)
az acr build -r kimyaacr -t kimya-server:$(git rev-parse --short HEAD) server/

# first deploy: create the app. Keep the key: the same value goes into Vercel (KIMYA_API_KEY) and server/.env.local.
KEY=$(openssl rand -hex 32)
az containerapp create -g kimya-rg -n kimya-server --environment kimya-env \
  --image kimyaacr.azurecr.io/kimya-server:<tag> --registry-server kimyaacr.azurecr.io \
  --target-port 7860 --ingress external --min-replicas 0 --max-replicas 1 --cpu 2 --memory 4Gi \
  --secrets kimya-api-key="$KEY" --env-vars KIMYA_API_KEY=secretref:kimya-api-key

# later deploys
az containerapp update -g kimya-rg -n kimya-server --image kimyaacr.azurecr.io/kimya-server:<new-tag>
```

* The app needs pull rights on the registry (a managed identity with the AcrPull role; see the Azure Container Apps docs).
* Consumption plans allow up to 4 vCPU and 8 GiB per container. The Space was sized for 16 GB, so watch memory on the first docking run.
* Scale-to-zero: the first request after an idle period waits for the container to start and ADMET-AI to load. The SQLite cache in the container is lost on scale-down; it only saves time.
* Vercel project (Production and Preview): `KIMYA_SERVER_URL` = `https://` + the app's address
  (`az containerapp show -g kimya-rg -n kimya-server --query properties.configuration.ingress.fqdn -o tsv`), and `KIMYA_API_KEY` = `$KEY`.
  `KIMYA_SERVER_URL` has no default: while it is empty the proxy answers 503.
* Local `vite dev`: `KIMYA_SERVER_URL` and `KIMYA_API_KEY` from the environment, or put `KIMYA_API_KEY=...` in the gitignored `server/.env.local`.

A university server uses the same image: `docker build -t kimya-server server/ && docker run -p 7860:7860 -e KIMYA_WORKERS=4 -e KIMYA_CPUS=2 -e KIMYA_API_KEY=... -v kimya-data:/home/user/data kimya-server`.

### Image size (estimate)

Measured in the Azure registry (compressed layers): 0.59 GB without GNINA (about 1.8 GB on disk: Python slim 0.15 GB, site-packages about 1.5 GB of which CPU torch 0.55 GB),
3.28 GB with GNINA 1.3.3 (about 5.8 GB on disk: the 2.06 GB binary plus about 1.9 GB of NVIDIA runtime libraries, see below). `--build-arg INSTALL_GNINA=0` gives the small image
(`/health` then lists no `gnina`, and `engine: "auto"` means Vina).

GNINA's release binary (`gnina.cuda12.8.static`) is linked against NVIDIA's CUDA 12 runtime libraries (cuDNN 9, cuBLAS, cuSPARSE, cuFFT, cuSOLVER, nvJitLink) even for CPU use; it runs
with `--no_gpu` on a host without a GPU or driver as soon as those libraries can be found. The Dockerfile gets them from NVIDIA's PyPI wheels (pinned), keeps only the seven that
the binary lists as dependencies and drops cuDNN's engine libraries (1.2 GB, `dlopen`ed only for a GPU call). The binary's SHA-256 is checked, and the build fails if `gnina --version` does not start.

### Untested until the first build

Done since (see `bench/REPORT.md` section 8): the Linux-only tools all run in the image (Vina, AutoGrid4 + AutoDock4Zn, GNINA, PLIP) and the 12-drug redocking benchmark was
run against the deployed server twice (Vina; GNINA default). Result: top-1 within 2 A for 6/12 (Vina) and 7/12 (GNINA), best of 3 for 8/12 and 9/12. The original goal
(at least 10 of 12 top-1 poses within 2 A, acetazolamide included) is **not met**. The deploy gate (`server/ci/dock_check.py`) redocks MK1 into 1HSG with the default engine
(GNINA, top-1 within 2 A, about 3.8 minutes on the runner at 2 CPUs / 4 GiB).

## OPERA (NIEHS/EPA): not included

Checked 2026-10-18 (GitHub `NIEHS/OPERA`, release v2.9.6, models Mansouri et al., J Cheminform 2018, doi:10.1186/s13321-018-0263-1).
OPERA ships as MATLAB-compiled installers (`OPERA2.9_CL.tar.xz` 1.1 GB, `_UI` 1.1 GB, `_CL_Par` 1.0 GB, Windows zips about 1.0 to 1.1 GB, Python/C/Java
libraries `libOPERA2.9_*` 1.1 GB). The installer then downloads and installs the MATLAB Runtime on first use (several more GB), and it uses PaDEL (Java).
That is 5 GB or more on top of a 2 to 4 GB image, an interactive installer inside a Docker build, and an unattended download of a third-party runtime at build time.
It does not fit a free Space reliably, so logP, logS and pKa are not provided by OPERA for now. Replacements already in place: Crippen logP (RDKit), ADMET-AI
Lipophilicity (AstraZeneca) and Solubility (AqSolDB) models, PubChem XLogP3 and experimental logP/solubility. For a university server with spare disk,
OPERA could run as a second container (`OPERA2.9_CL` called on a SMILES file); the `/adme` code has no dependency on it.

## Contract changes

Compared with the plain text of SPEC.md B1 (all additive unless marked):

* Auth (Azure deployment): `X-Kimya-Key` on every route except `GET /health`, which returns versions only (no `ready`).
* `POST /adme`: extra top-level `species74_source`; values may carry `note`; `source` carries `url` (and ADMET-AI values `dataset_doi`). RDKit keys:
  `mw, exact_mass, heavy_atoms, aromatic_heavy_atoms, fsp3, rotatable_bonds, hba, hbd, hba_rdkit, hbd_rdkit, tpsa, logp, mr`
  (`hba`/`hbd` = Lipinski definition, the `_rdkit` pair = RDKit definition). `species74[].fraction` is never sent: Dimorphite-DL does not compute fractions.
* `POST /dock`: 422 for bad input right away (bad SMILES, bad PDB id, too many atoms, bad box), 503 if the engine is not installed, 429 when rate limited.
  An identical request returns the existing job (including `result` when done). Extra optional request limits: `exhaustiveness` 1 to 32.
* `GET /dock/{id}`: `position` is 1-based among waiting jobs. 404 for unknown ids.
* `result`: `prep_log` entries are `{step, tool, version, detail}`; `citations` entries are `{tool, version, citation, doi, url}`;
  `interactions` has one array per pose (top 3 filled, the rest `[]`); interaction rows have extras (`resname`, `resnr`, `ligand_xyz`, `protein_xyz`);
  extra `box`, `ligand`, `receptor`, `warnings`.
* Deviation: **cofactors are not kept** in the docked receptor (SPEC says "keep metals and cofactors"); see "Deliberate limits".
* Rate limiting is per `X-Kimya-Client-Ip` (set by the Vercel proxy), falling back to the proxy's address.

## Updating pins

```bash
.venv/Scripts/python -m pip install -U <package>   # then run all test groups above
.venv/Scripts/python -m pip freeze                  # copy into constraints.txt (drop Windows-only packages; keep vina, plip out of it)
```
