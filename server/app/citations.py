"""Citations for every tool and training set. All DOIs were checked against Crossref (2026-10-18).

Note: research/trusted-tools.md lists wrong DOIs for AutoDock4Zn (ct4010787) and XLOGP3 (ci700007x);
the correct ones are below.
"""
from __future__ import annotations

C: dict[str, tuple[str, str | None]] = {
    "rdkit": ("RDKit: open-source cheminformatics software. https://www.rdkit.org", None),
    "crippen": ("Wildman SA, Crippen GM. Prediction of physicochemical parameters by atomic contributions. J Chem Inf Comput Sci 1999, 39, 868-873.", "10.1021/ci990307l"),
    "tpsa": ("Ertl P, Rohde B, Selzer P. Fast calculation of molecular polar surface area as a sum of fragment-based contributions. J Med Chem 2000, 43, 3714-3717.", "10.1021/jm000942e"),
    "lipinski": ("Lipinski CA, Lombardo F, Dominy BW, Feeney PJ. Experimental and computational approaches to estimate solubility and permeability in drug discovery and development settings. Adv Drug Deliv Rev 1997, 23, 3-25.", "10.1016/S0169-409X(96)00423-1"),
    "fsp3": ("Lovering F, Bikker J, Humblet C. Escape from Flatland: increasing saturation as an approach to improving clinical success. J Med Chem 2009, 52, 6752-6756.", "10.1021/jm901241e"),
    "dimorphite": ("Ropp PJ, Kaminsky JC, Yablonski S, Durrant JD. Dimorphite-DL: an open-source program for enumerating the ionization states of drug-like small molecules. J Cheminform 2019, 11, 14.", "10.1186/s13321-019-0336-9"),
    "admet_ai": ("Swanson K, Walther P, Leitz J, Mukherjee S, Wu JC, Shivnaraine RV, Zou J. ADMET-AI: a machine learning ADMET platform for evaluation of large-scale chemical libraries. Bioinformatics 2024, 40, btae416.", "10.1093/bioinformatics/btae416"),
    "tdc": ("Huang K, et al. Therapeutics Data Commons: machine learning datasets and tasks for drug discovery and development. NeurIPS Datasets and Benchmarks 2021.", "10.48550/arXiv.2102.09548"),
    "pubchem": ("Kim S, et al. PubChem 2023 update. Nucleic Acids Res 2023, 51, D1373-D1380.", "10.1093/nar/gkac956"),
    "xlogp3": ("Cheng T, et al. Computation of octanol-water partition coefficients by guiding an additive model with knowledge. J Chem Inf Model 2007, 47, 2140-2148. Value as deposited in PubChem.", "10.1021/ci700257y"),
    "etkdg3": ("Wang S, Witek J, Landrum GA, Riniker S. Improving conformer generation for small rings and macrocycles based on distance geometry and experimental torsional-angle preferences. J Chem Inf Model 2020, 60, 2044-2058.", "10.1021/acs.jcim.0c00025"),
    "mmff94": ("Halgren TA. Merck molecular force field. I. Basis, form, scope, parameterization, and performance of MMFF94. J Comput Chem 1996, 17, 490-519.", "10.1002/(SICI)1096-987X(199604)17:5/6<490::AID-JCC1>3.0.CO;2-P"),
    "meeko": ("Santos-Martins D, et al. Meeko: molecule parametrization and software interoperability for docking and beyond. J Chem Inf Model 2025.", "10.1021/acs.jcim.5c02271"),
    "vina": ("Eberhardt J, Santos-Martins D, Tillack AF, Forli S. AutoDock Vina 1.2.0: new docking methods, expanded force field, and Python bindings. J Chem Inf Model 2021, 61, 3891-3898.", "10.1021/acs.jcim.1c00203"),
    "vina_orig": ("Trott O, Olson AJ. AutoDock Vina: improving the speed and accuracy of docking with a new scoring function, efficient optimization, and multithreading. J Comput Chem 2010, 31, 455-461.", "10.1002/jcc.21334"),
    "ad4zn": ("Santos-Martins D, Forli S, Ramos MJ, Olson AJ. AutoDock4Zn: an improved AutoDock force field for small-molecule docking to zinc metalloproteins. J Chem Inf Model 2014, 54, 2371-2379.", "10.1021/ci500209e"),
    "autogrid": ("Morris GM, et al. AutoDock4 and AutoDockTools4: automated docking with selective receptor flexibility. J Comput Chem 2009, 30, 2785-2791.", "10.1002/jcc.21256"),
    "gnina": ("McNutt AT, et al. GNINA 1.3: the next increment in molecular docking with deep learning. J Cheminform 2025.", "10.1186/s13321-025-00973-x"),
    "gnina1": ("McNutt AT, et al. GNINA 1.0: molecular docking with deep learning. J Cheminform 2021, 13, 43.", "10.1186/s13321-021-00522-2"),
    "plip": ("Adasme MF, et al. PLIP 2021: expanding the scope of the protein-ligand interaction profiler to DNA and RNA. Nucleic Acids Res 2021, 49, W530-W534.", "10.1093/nar/gkab294"),
    "openmm": ("Eastman P, et al. OpenMM 7: rapid development of high performance algorithms for molecular dynamics. PLoS Comput Biol 2017, 13, e1005659. (PDBFixer is part of the OpenMM project.)", "10.1371/journal.pcbi.1005659"),
    "rcsb": ("Berman HM, et al. The Protein Data Bank. Nucleic Acids Res 2000, 28, 235-242. Structures from https://www.rcsb.org", "10.1093/nar/28.1.235"),
    # training sets of the ADMET-AI (TDC) endpoints
    "ds_caco2": ("Wang NN, et al. ADME properties evaluation in drug discovery: prediction of Caco-2 cell permeability using a combination of NSGA-II and boosting. J Chem Inf Model 2016, 56, 763-773.", "10.1021/acs.jcim.5b00642"),
    "ds_hia": ("Hou T, Wang J, Zhang W, Xu X. ADME evaluation in drug discovery. 7. Prediction of oral absorption by correlation and classification. J Chem Inf Model 2007, 47, 208-218.", "10.1021/ci600343x"),
    "ds_bioav": ("Ma CY, Yang SY, Zhang H, Xiang ML, Huang Q, Wei YQ. Prediction models of human plasma protein binding rate and oral bioavailability derived by using GA-CG-SVM method. J Pharm Biomed Anal 2008, 47, 677-682.", "10.1016/j.jpba.2008.03.023"),
    "ds_aqsol": ("Sorkun MC, Khetan A, Er S. AqSolDB, a curated reference set of aqueous solubility and 2D descriptors for a diverse set of compounds. Sci Data 2019, 6, 143.", "10.1038/s41597-019-0151-1"),
    "ds_az": ("AstraZeneca deposited data set (ChEMBL document CHEMBL3301361): lipophilicity and plasma protein binding. https://www.ebi.ac.uk/chembl/", None),
    "ds_bbb": ("Martins IF, Teixeira AL, Pinheiro L, Falcao AO. A Bayesian approach to in silico blood-brain barrier penetration modeling. J Chem Inf Model 2012, 52, 1686-1697.", "10.1021/ci300124c"),
    "ds_pgp": ("Broccatelli F, et al. A novel approach for predicting P-glycoprotein (ABCB1) inhibition using molecular interaction fields. J Med Chem 2011, 54, 1740-1751.", "10.1021/jm101421d"),
    "ds_cyp": ("Veith H, et al. Comprehensive characterization of cytochrome P450 isozyme selectivity across chemical libraries. Nat Biotechnol 2009, 27, 1050-1055.", "10.1038/nbt.1581"),
    "ds_herg": ("Wang S, et al. ADMET evaluation in drug discovery. 16. Predicting hERG blockers by combining multiple pharmacophores and machine learning approaches. Mol Pharm 2016, 13, 2855-2866.", "10.1021/acs.molpharmaceut.6b00471"),
    "ds_ames": ("Xu C, et al. In silico prediction of chemical Ames mutagenicity. J Chem Inf Model 2012, 52, 2840-2847.", "10.1021/ci300400a"),
    "ds_dili": ("Xu Y, et al. Deep learning for drug-induced liver injury. J Chem Inf Model 2015, 55, 2085-2093.", "10.1021/acs.jcim.5b00238"),
    "ds_clintox": ("Gayvert KM, Madhukar NS, Elemento O. A data-driven approach to predicting successes and failures of clinical trials. Cell Chem Biol 2016, 23, 1294-1301.", "10.1016/j.chembiol.2016.07.023"),
    "ds_ld50": ("Zhu H, et al. Quantitative structure-activity relationship modeling of rat acute toxicity by oral exposure. Chem Res Toxicol 2009, 22, 1913-1921.", "10.1021/tx900189p"),
}


def cite(key: str) -> tuple[str, str | None]:
    return C[key]


_FALLBACK_URL = {"rdkit": "https://www.rdkit.org", "ds_az": "https://www.ebi.ac.uk/chembl/"}


def url_for(key: str) -> str | None:
    """Link for a citation: the DOI resolver, else a project page."""
    doi = C[key][1]
    return f"https://doi.org/{doi}" if doi else _FALLBACK_URL.get(key)
