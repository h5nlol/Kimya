// Pure OpenChemLib 3D logic (no Worker/DOM): molblock → Mol3D. Used by ocl3d.worker.ts and tests.
// D1: OpenChemLib is used for 3D only; everything else is RDKit.
import * as OCL from 'openchemlib';
import type { Atom3D, Mol3D } from '../types';

/** Resource tables (torsions, MMFF params) must be registered once before ConformerGenerator/ForceFieldMMFF94 (3 ways: url / nodejs / object). */
export async function registerOclResources(source: string | 'nodejs'): Promise<void> {
  if (source === 'nodejs') OCL.Resources.registerFromNodejs();
  else await OCL.Resources.registerFromUrl(source);
}

const MAX_ITS = 2000;
const GAP = 3; // Å between fragment bounding spheres

type Frag = { atoms: { idx: number | null; el: string; p: [number, number, number] }[]; bonds: { a: number; b: number; order: 1 | 2 | 3 }[]; r: number };

/** Embed one connected fragment (explicit H added, conformer, MMFF94s). Coordinates centred on the fragment centroid. */
function embedFragment(frag: OCL.Molecule): Frag {
  let mol = frag;
  if (mol.getAllAtoms() > 1) {
    mol.addImplicitHydrogens();
    const done = new OCL.ConformerGenerator(42).getOneConformerAsMolecule(mol);
    if (!done) throw new Error("Couldn't generate 3D coordinates");
    mol = done;
    try {
      new OCL.ForceFieldMMFF94(mol, 'MMFF94s').minimise({ maxIts: MAX_ITS });
    } catch {
      // ponytail: ions/unusual atoms without MMFF types keep the unminimised conformer
    }
  } else {
    mol.addImplicitHydrogens(); // lone atom (Na+, Cl-, water O): H added below only if neutral valence needs it
    if (mol.getAllAtoms() > 1) {
      const done = new OCL.ConformerGenerator(42).getOneConformerAsMolecule(mol);
      if (!done) throw new Error("Couldn't generate 3D coordinates");
      mol = done;
    }
  }
  const n = mol.getAllAtoms();
  let cx = 0, cy = 0, cz = 0;
  for (let i = 0; i < n; i++) { cx += mol.getAtomX(i); cy += mol.getAtomY(i); cz += mol.getAtomZ(i); }
  cx /= n; cy /= n; cz /= n;
  let r = 0;
  const atoms: Frag['atoms'] = [];
  for (let i = 0; i < n; i++) {
    const p: [number, number, number] = [mol.getAtomX(i) - cx, mol.getAtomY(i) - cy, mol.getAtomZ(i) - cz];
    r = Math.max(r, Math.hypot(...p));
    const map = mol.getAtomMapNo(i);
    atoms.push({ idx: map > 0 ? map - 1 : null, el: mol.getAtomLabel(i), p });
  }
  const bonds: Frag['bonds'] = [];
  for (let b = 0; b < mol.getAllBonds(); b++) {
    bonds.push({ a: mol.getBondAtom(0, b), b: mol.getBondAtom(1, b), order: Math.min(3, Math.max(1, mol.getBondOrder(b))) as 1 | 2 | 3 });
  }
  return { atoms, bonds, r };
}

/**
 * V2000 molblock (2D, wedges) → Mol3D. Atom order: input atoms first (ids = null here, caller maps index→Doc id), then added H.
 * Throws readable errors. `ids[i]` = Doc atom id of input atom i.
 */
export function molblockTo3D(molblock: string, ids: number[]): Mol3D {
  const mol = OCL.Molecule.fromMolfile(molblock); // docToMolblock sets the chiral flag when wedges are drawn
  const n0 = mol.getAllAtoms();
  if (n0 === 0) throw new Error('Nothing to optimise');
  for (let i = 0; i < n0; i++) {
    if (mol.getAtomicNo(i) < 1) throw new Error('Structure has unknown atoms or R-groups');
    if (mol.getOccupiedValence(i) > mol.getMaxValence(i)) throw new Error('Structure has valence errors');
    mol.setAtomMapNo(i, i + 1, false); // survives fragment split + H sorting → maps results back to input order
  }
  const frags = mol.getFragments().map(embedFragment);

  // lay fragments out along x so bounding spheres don't overlap
  let off = 0;
  const offsets = frags.map((f, k) => (off += k === 0 ? f.r : frags[k - 1].r + GAP + f.r));

  const atoms: Atom3D[] = new Array(n0);
  const added: Atom3D[] = [];
  const gIndex: number[][] = []; // fragment atom i → global index (added H get n0 + position)
  frags.forEach((f, k) => {
    gIndex[k] = f.atoms.map((a) => {
      const at: Atom3D = { id: a.idx === null ? null : ids[a.idx], el: a.el, x: a.p[0] + offsets[k], y: a.p[1], z: a.p[2] };
      if (a.idx !== null) { atoms[a.idx] = at; return a.idx; }
      added.push(at);
      return n0 + added.length - 1;
    });
  });
  atoms.push(...added);
  const bonds: Mol3D['bonds'] = frags.flatMap((f, k) => f.bonds.map((b) => ({ a: gIndex[k][b.a], b: gIndex[k][b.b], order: b.order })));
  // centre whole thing on centroid
  const c = atoms.reduce((s, a) => [s[0] + a.x, s[1] + a.y, s[2] + a.z], [0, 0, 0]).map((v) => v / atoms.length);
  for (const a of atoms) { a.x -= c[0]; a.y -= c[1]; a.z -= c[2]; }
  return { atoms, bonds };
}
