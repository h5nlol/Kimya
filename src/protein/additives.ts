// Which HETATM components are "the drug" (co-crystal ligand) and which are not. One list, used by the binding-site picker,
// the Dock default box and the info-card / search tags.

/**
 * Crystallisation additives, buffers, cryoprotectants, precipitants, spectator ions and glycans (PDB chemical-component ids).
 * Source: the usual "ligand exclusion" lists of PDB tooling (e.g. RCSB/PDBe ligand-of-interest filters, PLIP/Fpocket skip lists)
 * plus the common crystallisation-screen components. They are real heteroatoms in the file but never the bound drug: a
 * binding site or docking box around citrate (6Y3C / COX-1) is meaningless. Cofactors (HEM, FAD, NAD, ATP...) are NOT here.
 */
export const ADDITIVES: ReadonlySet<string> = new Set([
  // water
  'HOH', 'DOD', 'WAT', 'H2O',
  // ions
  'NA', 'K', 'CL', 'BR', 'IOD', 'MG', 'CA', 'ZN', 'MN', 'CD', 'NI', 'CU', 'FE', 'CO', 'SR', 'CS', 'RB', 'LI', 'F',
  'NH4', 'NO3', 'SO4', 'PO4', 'SCN', 'AZI', 'CO3', 'BCT',
  // polyols, PEGs, organic solvents / precipitants
  'GOL', 'EDO', 'PEG', 'PGE', 'PG4', '1PE', 'P6G', 'PG0', '2PE', 'MPD', 'DMS', 'IPA', 'BU3', 'ETF',
  // organic acids and buffers
  'ACT', 'ACY', 'FMT', 'CIT', 'FLC', 'TLA', 'TAR', 'MLI', 'SUC', 'TRS', 'EPE', 'MES', 'BME', 'IMD', 'CAC', 'BTB', 'MOH', 'EOH',
  // reducing agents, detergents
  'DTT', 'DTD', 'TCE', 'BOG', 'LDA', 'DDQ', 'OCT', 'SDS',
  // glycans (decoration of the protein, not a binder)
  'NAG', 'NDG', 'MAN', 'BMA', 'FUC', 'GAL', 'GLC', 'SIA', 'XYP',
]);

/** Cofactors / prosthetic groups: real bound molecules, selectable, but a drug-like ligand is preferred when the entry has one. */
export const COFACTORS: ReadonlySet<string> = new Set([
  'HEM', 'HEC', 'HEA', 'HEB', 'FAD', 'FMN', 'NAD', 'NAI', 'NAP', 'NDP', 'ATP', 'ADP', 'AMP', 'ANP', 'GTP', 'GDP', 'GNP', 'SAM', 'SAH',
  'COA', 'PLP', 'TPP', 'SF4', 'FES', 'CLA', 'BCL', 'PQQ', 'B12', 'F43', 'MGD', 'CHL',
]);

export const isAdditive = (comp: string) => ADDITIVES.has(comp.toUpperCase());
export const isCofactor = (comp: string) => COFACTORS.has(comp.toUpperCase());

/** Stable sort: drug-like ligands first, cofactors after (so HEM + a drug picks the drug). */
export function preferDrugLike<T extends { comp: string }>(list: readonly T[]): T[] {
  return [...list.filter((l) => !isCofactor(l.comp)), ...list.filter((l) => isCofactor(l.comp))];
}
