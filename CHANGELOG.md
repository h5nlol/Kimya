# Changelog

## 1.1 (2026-10-28)

- **Smell prediction.** A new Smell tab next to ADME and Targets guesses how a molecule smells: the five most likely odor words as bars with probabilities, and all 138 on request. It uses an OpenPOM-style graph network (Lee et al., Science 2023; MIT) retrained on the Leffingwell and Good Scents Company fragrance data, and runs on the Kimya analysis server (`POST /smell`). It was trained on fragrance molecules, so it can be wrong for drugs.
- **Single-molecule analysis.** ADME, Targets, Docking and Smell analyse one structure at a time. With several structures drawn, select the one you want; counter-ions and solvents are ignored and greyed on the canvas.
- Introduction window: "New in 1.1" note and a Smell tutorial page, in English and Arabic.

## 1.0

Browser-based chemical structure editor and analysis workspace for pharmacy students: ChemSketch-style 2D drawing (rings, templates, radicals, stereo, text, pictures, pen), RDKit validation and properties, 3D conformers, ADME and drug-likeness with a BOILED-Egg plot and a trusted server analysis, target prediction from ChEMBL, RCSB protein viewing, docking (in the browser and on the server with GNINA), import and export (MOL, SDF, SMILES, SVG, PNG), local saving, and an introduction with a tutorial in English and Arabic.
