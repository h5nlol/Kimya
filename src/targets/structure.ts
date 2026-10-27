import type { Doc } from '../types';
import { parseWithDummies } from '../chem/analyze';
import { largestFragment } from '../chem/target';
import { rdkitSync } from '../chem/rdkit';

/** Canonical SMILES of the structure to look up (counter-ions and solvents dropped; the UI passes the selected one, otherwise the largest), or null if RDKit isn't loaded / the structure is invalid. */
export function largestFragmentSmiles(doc: Doc): { smiles: string; fragments: number } | null {
  const R = rdkitSync();
  if (!R || !doc.atoms.length) return null;
  const { doc: sub, count } = largestFragment(doc);
  const { mol, bad } = parseWithDummies(R, sub, true);
  try {
    return mol && !bad.size ? { smiles: mol.get_smiles(), fragments: count } : null;
  } finally {
    mol?.delete();
  }
}
