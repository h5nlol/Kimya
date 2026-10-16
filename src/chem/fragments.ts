// Ring tools, Table of Radicals (F6) and Template Window (F5) contents. SMILES are parsed lazily by RDKit (rdkit.ts).
import type { Template } from '../types';
import { deleteAtoms } from './model';
import { smilesToDoc } from './rdkit';

export type FragDef = { name: string; smiles: string };

/** Table of Radicals (F6). SMILES with one '*' = attachment point. */
export const RADICALS: FragDef[] = [
  { name: 'Me', smiles: '*C' },
  { name: 'Et', smiles: '*CC' },
  { name: 'iPr', smiles: '*C(C)C' },
  { name: 'tBu', smiles: '*C(C)(C)C' },
  { name: 'Ph', smiles: '*c1ccccc1' },
  { name: 'Bn', smiles: '*Cc1ccccc1' },
  { name: 'OH', smiles: '*O' },
  { name: 'OMe', smiles: '*OC' },
  { name: 'NH2', smiles: '*N' },
  { name: 'NMe2', smiles: '*N(C)C' },
  { name: 'COOH', smiles: '*C(=O)O' },
  { name: 'COOMe', smiles: '*C(=O)OC' },
  { name: 'CHO', smiles: '*C=O' },
  { name: 'Ac', smiles: '*C(=O)C' },
  { name: 'OAc', smiles: '*OC(C)=O' },
  { name: 'NO2', smiles: '*[N+](=O)[O-]' },
  { name: 'CN', smiles: '*C#N' },
  { name: 'CF3', smiles: '*C(F)(F)F' },
  { name: 'SO3H', smiles: '*S(=O)(=O)O' },
  { name: 'SO2NH2', smiles: '*S(=O)(=O)N' },
];

/** Template Window (F5), grouped. Plain SMILES, free-standing. */
export const TEMPLATE_GROUPS: { group: string; items: FragDef[] }[] = [
  {
    group: 'Heterocycles',
    items: [
      { name: 'Pyridine', smiles: 'c1ccncc1' },
      { name: 'Pyrimidine', smiles: 'c1cncnc1' },
      { name: 'Purine', smiles: 'c1ncc2[nH]cnc2n1' },
      { name: 'Indole', smiles: 'c1ccc2[nH]ccc2c1' },
      { name: 'Quinoline', smiles: 'c1ccc2ncccc2c1' },
      { name: 'Imidazole', smiles: 'c1c[nH]cn1' },
      { name: 'Thiophene', smiles: 'c1ccsc1' },
      { name: 'Furan', smiles: 'c1ccoc1' },
      { name: 'Piperidine', smiles: 'C1CCNCC1' },
      { name: 'Piperazine', smiles: 'C1CNCCN1' },
      { name: 'Morpholine', smiles: 'C1COCCN1' },
    ],
  },
  {
    group: 'Drug scaffolds',
    items: [
      { name: 'β-Lactam', smiles: 'O=C1CCN1' },
      { name: 'Penam core', smiles: 'O=C1CC2N1CCS2' },
      { name: 'Steroid core', smiles: 'C1CCC2C(C1)CCC1C2CCC2CCCC12' },
      { name: 'Benzodiazepine core', smiles: 'C1CN=Cc2ccccc2N1' },
      { name: 'Phenothiazine', smiles: 'c1ccc2c(c1)Nc1ccccc1S2' },
    ],
  },
  {
    group: 'Amino acids',
    items: [
      { name: 'Glycine', smiles: 'NCC(=O)O' },
      { name: 'Alanine', smiles: 'N[C@@H](C)C(=O)O' },
      { name: 'Valine', smiles: 'N[C@@H](C(C)C)C(=O)O' },
      { name: 'Leucine', smiles: 'N[C@@H](CC(C)C)C(=O)O' },
      { name: 'Isoleucine', smiles: 'CC[C@H](C)[C@H](N)C(=O)O' },
      { name: 'Proline', smiles: 'OC(=O)[C@@H]1CCCN1' },
      { name: 'Phenylalanine', smiles: 'N[C@@H](Cc1ccccc1)C(=O)O' },
      { name: 'Tryptophan', smiles: 'N[C@@H](Cc1c[nH]c2ccccc12)C(=O)O' },
      { name: 'Methionine', smiles: 'N[C@@H](CCSC)C(=O)O' },
      { name: 'Serine', smiles: 'N[C@@H](CO)C(=O)O' },
      { name: 'Threonine', smiles: 'C[C@@H](O)[C@H](N)C(=O)O' },
      { name: 'Cysteine', smiles: 'N[C@@H](CS)C(=O)O' },
      { name: 'Tyrosine', smiles: 'N[C@@H](Cc1ccc(O)cc1)C(=O)O' },
      { name: 'Asparagine', smiles: 'N[C@@H](CC(N)=O)C(=O)O' },
      { name: 'Glutamine', smiles: 'N[C@@H](CCC(N)=O)C(=O)O' },
      { name: 'Aspartic acid', smiles: 'N[C@@H](CC(=O)O)C(=O)O' },
      { name: 'Glutamic acid', smiles: 'N[C@@H](CCC(=O)O)C(=O)O' },
      { name: 'Lysine', smiles: 'N[C@@H](CCCCN)C(=O)O' },
      { name: 'Arginine', smiles: 'N[C@@H](CCCNC(N)=N)C(=O)O' },
      { name: 'Histidine', smiles: 'N[C@@H](Cc1c[nH]cn1)C(=O)O' },
    ],
  },
];

const ring = (name: string, size: 3 | 4 | 5 | 6 | 7, aromatic = false) => ({ kind: 'ring' as const, size, aromatic, name });
/** Ring tools, in toolbar order. */
export const RINGS: Extract<Template, { kind: 'ring' }>[] = [
  ring('Benzene', 6, true), ring('Cyclohexane', 6), ring('Cyclopentane', 5),
  ring('Cyclopropane', 3), ring('Cyclobutane', 4), ring('Cycloheptane', 7),
];

const cache = new Map<string, Promise<Template>>();

/** SMILES → frag Template via RDKit 2D coords (lazy-loads RDKit). Cached per smiles.
 *  With a '*': the dummy is removed, `attach` = its neighbour, and the doc is rotated so the removed bond entered the attach atom
 *  from the left (-x) — attachFrag() relies on that. Without: free-standing, attach = null. */
export function loadFragment(def: FragDef): Promise<Template> {
  let p = cache.get(def.smiles);
  if (!p) {
    p = smilesToDoc(def.smiles).then(({ doc, dummy }): Template => {
      if (dummy === null) return { kind: 'frag', name: def.name, doc, attach: null };
      const nb = doc.bonds.find((b) => b.a === dummy || b.b === dummy);
      const attach = nb ? (nb.a === dummy ? nb.b : nb.a) : null;
      const at = doc.atoms.find((a) => a.id === attach), du = doc.atoms.find((a) => a.id === dummy)!;
      let atoms = doc.atoms;
      if (at) {
        const th = -Math.atan2(at.y - du.y, at.x - du.x), co = Math.cos(th), si = Math.sin(th);
        atoms = atoms.map((a) => ({ ...a, x: at.x + (a.x - at.x) * co - (a.y - at.y) * si, y: at.y + (a.x - at.x) * si + (a.y - at.y) * co }));
      }
      const kept = deleteAtoms({ ...doc, atoms }, [dummy]);
      const xs = kept.atoms.map((a) => a.x), ys = kept.atoms.map((a) => a.y);
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      const d = { ...kept, atoms: kept.atoms.map((a) => ({ ...a, x: a.x - cx, y: a.y - cy })) };
      return { kind: 'frag', name: def.name, doc: d, attach };
    });
    p.catch(() => cache.delete(def.smiles)); // allow retry
    cache.set(def.smiles, p);
  }
  return p;
}
