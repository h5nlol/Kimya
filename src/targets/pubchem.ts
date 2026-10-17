// Fallback similarity search when ChEMBL's own endpoint fails or is slow: PubChem PUG-REST fastsimilarity_2d (CORS-enabled).
// PubChem returns CIDs without scores, so the Tanimoto is computed here (RDKit Morgan r2, 2048 bits), and the hits are then
// mapped to ChEMBL ids by InChIKey (chembl.ts moleculesByKeys).
import { fetchCached } from '../net/fetchCached';
import type { Mol } from '../chem/rdkit';
import { moleculesByKeys } from './chembl';
import type { Hit } from './chembl';

const PUG = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound';
const MAX_CIDS = 150;

export const FP_BITS = 2048;

/** Tanimoto of two '0'/'1' fingerprint strings of equal length (what RDKit's get_morgan_fp returns). */
export function tanimoto(a: string, b: string): number {
  let both = 0, either = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a.charCodeAt(i) === 49, y = b.charCodeAt(i) === 49;
    if (x && y) both++;
    if (x || y) either++;
  }
  return either ? both / either : 0;
}

export const morganBits = (mol: Mol): string => mol.get_morgan_fp(JSON.stringify({ radius: 2, nBits: FP_BITS }));

type Sig = { signal?: AbortSignal };

/** Similar molecules from PubChem (>= 70 % by PubChem's own measure), scored locally, best 50 that exist in ChEMBL. */
export async function pubchemSimilar(
  smiles: string,
  fpOf: (smiles: string) => string | null,
  queryFp: string,
  { signal }: Sig = {},
): Promise<Hit[]> {
  const ids = await fetchCached<{ IdentifierList?: { CID: number[] } }>(
    `${PUG}/fastsimilarity_2d/smiles/${encodeURIComponent(smiles)}/cids/JSON?Threshold=70&MaxRecords=${MAX_CIDS}`, { ttlDays: 7, signal });
  const cids = ids.IdentifierList?.CID ?? [];
  if (!cids.length) return [];
  const props = await fetchCached<{ PropertyTable: { Properties: { CID: number; InChIKey: string; ConnectivitySMILES: string }[] } }>(
    `${PUG}/cid/${cids.join(',')}/property/InChIKey,ConnectivitySMILES/JSON`, { ttlDays: 7, signal });
  const sim = new Map<string, number>(); // InChIKey → Tanimoto
  for (const p of props.PropertyTable.Properties) {
    const fp = fpOf(p.ConnectivitySMILES);
    if (fp) sim.set(p.InChIKey, tanimoto(queryFp, fp));
  }
  const best = [...sim].sort((a, b) => b[1] - a[1]).slice(0, 100).map(([k]) => k);
  const mapped = await moleculesByKeys(best, { signal });
  return mapped.map((m) => ({ id: m.id, parent: m.parent, sim: sim.get(m.key) ?? 0 })).sort((a, b) => b.sim - a.sim);
}
