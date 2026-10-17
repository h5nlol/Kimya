// Text for the info popovers: what the value is, how it is computed here, and the primary reference. Details: research/adme-v2.md.
export type Info = { what: string; cite: string };

const SWISS = 'Daina A, Michielin O, Zoete V. Sci Rep 2017, 7, 42717 (SwissADME).';
const WC = 'Wildman SA, Crippen GM. J Chem Inf Comput Sci 1999, 39, 868–873.';
const NOT_HERE = 'This value comes from a SwissADME-only model that cannot be reproduced in the browser, so none is shown rather than a made-up number.';

export const INFO: Record<string, Info> = {
  formula: { what: 'Molecular formula of the drawn structure (largest fragment), hydrogens included.', cite: 'Hill order.' },
  mw: { what: 'Average molecular weight in g/mol. Radar axis SIZE (150–500).', cite: 'Computed with RDKit from standard atomic weights.' },
  heavy: { what: 'Number of non-hydrogen atoms.', cite: 'Counted with RDKit.' },
  arom: { what: 'Number of heavy atoms that belong to an aromatic ring. Used in ESOL (aromatic proportion).', cite: 'RDKit aromaticity model.' },
  fsp3: { what: 'Fraction of carbons that are sp3 (saturated). Higher means a less flat molecule. Radar axis INSATU (≥ 0.25).', cite: 'Lovering F, Bikker J, Humblet C. J Med Chem 2009, 52, 6752–6756.' },
  rotb: { what: 'Single, non-ring bonds between two non-terminal heavy atoms (amide C–N excluded). Fewer is less floppy. Radar axis FLEX (≤ 9).', cite: 'Veber DF et al. J Med Chem 2002, 45, 2615–2623. RDKit strict definition.' },
  hba: { what: 'Hydrogen-bond acceptors: nitrogen, oxygen and fluorine atoms, as SwissADME counts them.', cite: 'Lipinski CA et al. Adv Drug Deliv Rev 1997, 23, 3–25.' },
  hbd: { what: 'Hydrogen-bond donors: N–H and O–H groups.', cite: 'Lipinski CA et al. Adv Drug Deliv Rev 1997, 23, 3–25.' },
  mr: { what: 'Molar refractivity, a measure of volume and polarizability (Wildman–Crippen atom contributions).', cite: WC },
  tpsa: { what: 'Topological polar surface area: surface of polar atoms (N and O with their hydrogens), summed from fragment contributions. Radar axis POLAR (20–130 Å²). S and P are not counted, which can make sulfur drugs read lower than SwissADME.', cite: 'Ertl P, Rohde B, Selzer P. J Med Chem 2000, 43, 3714–3717.' },

  wlogp: { what: 'Atom-additive octanol/water logP (Wildman–Crippen). Same method as RDKit’s Crippen logP. Used on the BOILED-Egg plot and in the Ghose and Egan filters.', cite: WC },
  mlogp: { what: 'Moriguchi logP: a 13-term regression on counts of carbons, halogens, N/O atoms, unsaturation, proximity effects and a few structural flags. Re-created here from the published equation: other structures can differ from SwissADME by a few tenths.', cite: 'Moriguchi I et al. Chem Pharm Bull 1992, 40, 127–130; 1994, 42, 976–978.' },
  consensus: { what: 'Mean of the logP methods that can be computed here (WLOGP and MLOGP). SwissADME averages five methods, so values differ slightly. This value feeds ESOL, Ali, the radar LIPO axis, Muegge, leadlikeness and skin permeation.', cite: SWISS },
  ilogp: { what: 'iLOGP is a physics-based free-energy method that needs SwissADME’s own solvation code.', cite: 'Daina A, Michielin O, Zoete V. J Chem Inf Model 2014, 54, 3284–3301. ' + NOT_HERE },
  xlogp3: { what: 'XLOGP3 is an atom-additive method with a large parameter set and corrections that are not published in a reusable form.', cite: 'Cheng T et al. J Chem Inf Model 2007, 47, 2140–2148. ' + NOT_HERE },
  silicoslogp: { what: 'SILICOS-IT logP comes from a proprietary fragment model.', cite: 'Proprietary Silicos-it model. ' + NOT_HERE },

  esol: { what: 'Estimated aqueous solubility from logP, molecular weight, rotatable bonds and aromatic proportion: logS = 0.16 − 0.63 logP − 0.0062 MW + 0.066 RB − 0.74 AP. Here logP is the consensus logP; the original and SwissADME use other logP methods, so values can differ by a few tenths.', cite: 'Delaney JS. J Chem Inf Comput Sci 2004, 44, 1000–1005.' },
  ali: { what: 'Solubility from logP and polar surface area: logS = −1.0377 logP − 0.0210 TPSA + 0.4488. Here logP is the consensus logP.', cite: 'Ali J et al. J Chem Inf Model 2012, 52, 420–428.' },
  silicossol: { what: 'SILICOS-IT solubility is a proprietary fragment model.', cite: 'Proprietary Silicos-it model. ' + NOT_HERE },
  solclass: { what: 'Class from log S (mol/L): Insoluble below −10, Poorly to −6, Moderately to −4, Soluble to −2, Very soluble to 0, Highly soluble above.', cite: SWISS },

  gi: { what: 'Passive gastrointestinal absorption predicted from the BOILED-Egg: High when the point (TPSA, WLOGP) lies inside the white.', cite: 'Daina A, Zoete V. ChemMedChem 2016, 11, 1117–1121.' },
  bbb: { what: 'Blood–brain barrier permeation predicted from the BOILED-Egg: Yes when the point lies inside the yolk.', cite: 'Daina A, Zoete V. ChemMedChem 2016, 11, 1117–1121.' },
  pgp: { what: 'P-glycoprotein substrate status is a SwissADME support-vector-machine model trained on Metrabase data.', cite: SWISS + ' ' + NOT_HERE },
  cyp: { what: 'Cytochrome P450 inhibition is a SwissADME support-vector-machine model trained on PubChem data (Veith et al. 2009).', cite: SWISS + ' ' + NOT_HERE },
  kp: { what: 'Skin permeability coefficient: log Kp = 0.71 log P − 0.0061 MW − 6.3 (cm/s). More negative means less permeant. Here logP is the consensus logP; SwissADME uses XLOGP3.', cite: 'Potts RO, Guy RH. Pharm Res 1992, 9, 663–669.' },

  lipinski: { what: 'Rule of five: oral absorption is likely poor when two or more of MW > 500, logP > 4.15 (MLOGP), H-bond donors > 5, acceptors > 10. One miss is allowed.', cite: 'Lipinski CA et al. Adv Drug Deliv Rev 1997, 23, 3–25. Lipophilicity limit as used by SwissADME (Moriguchi).' },
  ghose: { what: 'Typical size and lipophilicity window of known drugs: MW 160–480, WLOGP −0.4 to 5.6, MR 40–130, 20–70 atoms (hydrogens included). One miss is allowed.', cite: 'Ghose AK, Viswanadhan VN, Wendoloski JJ. J Comb Chem 1999, 1, 55–68.' },
  veber: { what: 'Rotatable bonds ≤ 10 and TPSA ≤ 140 Å²: floppy, polar molecules are absorbed poorly after oral dosing. No misses allowed.', cite: 'Veber DF et al. J Med Chem 2002, 45, 2615–2623.' },
  egan: { what: 'WLOGP ≤ 5.88 and TPSA ≤ 131.6 Å²: a boundary between well and poorly absorbed compounds. No misses allowed.', cite: 'Egan WJ, Merz KM, Baldwin JJ. J Med Chem 2000, 43, 3867–3877.' },
  muegge: { what: 'Bayer’s drug-likeness filter: MW 200–600, logP −2 to 5, TPSA ≤ 150, ≤ 7 rings, > 4 carbons, > 1 heteroatom, ≤ 15 rotatable bonds, HBA ≤ 10, HBD ≤ 5. Here logP is the consensus logP. No misses allowed.', cite: 'Muegge I, Heald SL, Brittelli D. J Med Chem 2001, 44, 1841–1846.' },
  bioscore: { what: 'Probability that the compound has at least 10% oral bioavailability in rat (or measurable Caco-2 permeability): 0.11, 0.17, 0.55, 0.56 or 0.85, from rule-of-five compliance, TPSA and whether the molecule is an anion.', cite: 'Martin YC. J Med Chem 2005, 48, 3164–3170.' },

  pains: { what: 'Substructures that tend to show up as false positives in lab assays (pan-assay interference).', cite: 'Baell JB, Holloway GA. J Med Chem 2010, 53, 2719–2740.' },
  brenk: { what: 'Substructures that are unwanted for toxicity, reactivity or poor pharmacokinetics.', cite: 'Brenk R et al. ChemMedChem 2008, 3, 435–444.' },
  leadlike: { what: 'Lead-likeness: MW 250–350, logP ≤ 3.5, rotatable bonds ≤ 7. Leads should be smaller and less greasy than drugs so they have room to grow. Here logP is the consensus logP.', cite: 'Teague SJ et al. Angew Chem Int Ed 1999, 38, 3743–3748.' },
  sa: { what: 'The synthetic accessibility score needs unfolded Morgan fragment counts and a 600,000-entry fragment-score table that the browser build of RDKit cannot provide.', cite: 'Ertl P, Schuffenhauer A. J Cheminform 2009, 1, 8. ' + NOT_HERE },

  radar: { what: 'Six properties against the optimal zone for oral bioavailability: LIPO logP −0.7 to 5.0, SIZE MW 150–500, POLAR TPSA 20–130, INSOLU log S ≥ −6, INSATU Fsp3 ≥ 0.25, FLEX ≤ 9 rotatable bonds. Inside the grey zone on every axis suggests drug-like oral bioavailability.', cite: SWISS },
  egg: { what: 'BOILED-Egg: TPSA against WLOGP. The white predicts passive GI absorption, the yolk blood–brain barrier permeation.', cite: 'Daina A, Zoete V. ChemMedChem 2016, 11, 1117–1121.' },
};
