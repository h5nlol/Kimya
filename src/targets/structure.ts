import type { Doc } from '../types';
import { fragments, parseWithDummies } from '../chem/analyze';
import { subDoc } from '../chem/model';
import { rdkitSync } from '../chem/rdkit';

/** Canonical SMILES of the largest connected fragment of `doc` (salts and counter-ions dropped), or null if RDKit isn't loaded / the structure is invalid. */
export function largestFragmentSmiles(doc: Doc): { smiles: string; fragments: number } | null {
  const R = rdkitSync();
  if (!R || !doc.atoms.length) return null;
  const frags = fragments(doc);
  const biggest = frags.reduce((a, b) => (b.length > a.length ? b : a));
  const sub = frags.length > 1 ? subDoc(doc, biggest.map((i) => doc.atoms[i].id)) : doc;
  const { mol, bad } = parseWithDummies(R, sub, true);
  try {
    return mol && !bad.size ? { smiles: mol.get_smiles(), fragments: frags.length } : null;
  } finally {
    mol?.delete();
  }
}
