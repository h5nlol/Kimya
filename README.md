# Kimya

Kimya is a free, browser-based chemical structure editor and analysis workspace for pharmacy students. Everything runs in the browser with no backend and no account required.

## Features

- **2D Structure Drawing**: ChemSketch-style tools for atoms, bonds, chains, charges, stereo wedges, rings (place, attach, spiro, fuse), Table of Radicals (F6), and Template Window (F5) with drug scaffolds and amino acids.
- **RDKit Validation & Properties**: Live valence checking, R/S and E/Z stereo descriptors, 2D coordinate cleanup (F9), molecular formula, molecular weight, monoisotopic mass, elemental composition, cLogP, TPSA, HBD/HBA, rotatable bonds, Lipinski Rule of 5, SMILES, InChI, and InChIKey.
- **3D Molecular Viewer**: In-browser 3D conformer generation and MMFF94s force-field optimization in a Web Worker, interactive Balls and Sticks and Spacefill modes, atom colour schemes (CPK, Jmol, Rasmol, Monochrome, per-atom overrides), and bidirectional 2D/3D atom picking.
- **ADME & Drug-Likeness**: Local evaluation of Lipinski, Ghose, Veber, and Egan rules, PAINS (480 SMARTS) and Brenk (102 SMARTS) structural alerts with canvas highlighting, and an interactive BOILED-Egg plot (GI absorption and BBB permeation).
- **Target Prediction**: SwissTargetPrediction-style, from public data only: finds similar compounds in ChEMBL (PubChem as a fallback), reads their measured activities, and ranks protein targets with UniProt and ChEMBL links, target class and a similarity-evidence bar. Species filter, class breakdown, CSV export. Validated on approved drugs (see the panel footer).
- **Smell Prediction** (1.1): guesses how a molecule smells (top odor words with probabilities) with an OpenPOM-style model on the analysis server; trained on fragrance molecules, so it may be inaccurate for drugs.
- **Protein Viewer**: RCSB PDB search and interactive 3D protein visualization with cartoon, molecular surface, co-crystal ligand, and 5 Å binding-site residue views.
- **Import, Export & Local Storage**: Open and export MOL (V2000), SDF, SMILES, SVG, and PNG; automatic local saving in IndexedDB; a first-visit introduction and illustrated tutorial window in English and Arabic.

## Development

```sh
npm install
npm run dev
npm run check
```

- `npm install` — install dependencies
- `npm run dev` — start the Vite development server at `http://localhost:5173`
- `npm run check` — run TypeScript type-checking (`tsc -b`) and the Vitest test suite (`vitest run`)
- `npm run build` — build the production bundle into `dist/`

## Third-Party Credits & Licences

- **RDKit (`@rdkit/rdkit`)** — BSD-3-Clause
- **OpenChemLib (`openchemlib`)** — BSD-3-Clause
- **Three.js (`three`)** — MIT
- **Mol\* (`molstar`)** — MIT
- **RDKit PAINS & Brenk SMARTS Alert Filters** — BSD-3-Clause
- **IBM Plex Sans & IBM Plex Sans Arabic (`@fontsource/ibm-plex-sans*`)** — SIL Open Font License 1.1 (OFL-1.1)
- **Lucide Icons (`lucide-react`)** — ISC
- **Webina 1.0.5 / AutoDock Vina 1.2.3 (WebAssembly, vendored in `public/vendor/webina/`)** — Apache-2.0 (Durrant Lab, University of Pittsburgh; AutoDock Vina by The Scripps Research Institute). Cite Trott & Olson, J. Comput. Chem. 2010; Eberhardt et al., J. Chem. Inf. Model. 2021; Kochnev et al., Bioinformatics 2020.
- **OpenPOM (Barsainyan, Kumar, Saha, Schmuker) / Principal Odor Map (Lee et al., Science 2023)** — MIT. The Smell model is a plain-PyTorch port of the OpenPOM network, retrained by the author; weights in `server/smell/models/`.
- **coi-serviceworker (`public/coi-serviceworker.js`)** — MIT (Guido Zuidhof)

## Data Attributions

- **RCSB Protein Data Bank (RCSB PDB)** — Protein structure metadata and BinaryCIF coordinate files accessed via RCSB PDB Search and Data APIs (https://www.rcsb.org).
- **ChEMBL (EMBL-EBI)** — Compound similarity, bioactivity, and target data provided by the ChEMBL database at EMBL-EBI (https://www.ebi.ac.uk/chembl). ChEMBL data is licensed CC BY-SA 3.0.
- **Leffingwell PMP and The Good Scents Company** — odor labels used to train the Smell model, via Sanchez-Lengeling et al., arXiv:1910.10685. Leffingwell data is CC BY-NC; the Smell feature is therefore non-commercial.
- **PubChem (NCBI)** — Fallback 2D similarity search and structure identifiers through PUG-REST (https://pubchem.ncbi.nlm.nih.gov); public-domain data. Target links go to UniProt (https://www.uniprot.org, CC BY 4.0).

## Licence

MIT — Copyright (c) 2026 h5n. See [LICENSE](LICENSE).

Two exceptions, set out in [LICENSE](LICENSE): the odour model weights (`server/smell/models/`) and `server/smell/recorded.json` are derived from the Leffingwell (CC BY-NC) and Good Scents odour datasets and are for non-commercial research and education only; third-party components keep their own licences (above).
