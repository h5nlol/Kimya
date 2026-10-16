// RDKit-backed Doc operations; all return null if RDKit isn't loaded yet (they are synchronous once it is).
import type { Analysis, Bond, BondStereo, Doc } from '../types';
import { BOND_LEN } from '../types';
import { defaultDirection, polar } from '../sketcher/geometry';
import { addAtom, addBond } from './model';
import { fragments, parseWithDummies } from './analyze';
import { molblockToDoc } from './molfile';
import { rdkitSync } from './rdkit';

/** Clean Structure (F9): RDKit 2D coords for the fragments containing `atomIds` (all if empty); keeps each fragment's centre. */
export function cleanDoc(doc: Doc, atomIds: number[]): Doc | null {
  const R = rdkitSync();
  if (!R) return null;
  const want = new Set(atomIds);
  const atoms = [...doc.atoms];
  const bonds = [...doc.bonds];
  const bondAt = new Map(bonds.map((b, i) => [b.id, i]));
  for (const frag of fragments(doc)) {
    if (want.size && !frag.some((i) => want.has(doc.atoms[i].id))) continue;
    const ids = frag.map((i) => doc.atoms[i].id);
    const inFrag = new Set(ids);
    const sub: Doc = { atoms: frag.map((i) => doc.atoms[i]), bonds: doc.bonds.filter((b) => inFrag.has(b.a) && inFrag.has(b.b)), nextId: doc.nextId };
    const { mol } = parseWithDummies(R, sub);
    if (!mol) continue;
    let fresh: Doc;
    try {
      mol.set_new_coords();
      fresh = molblockToDoc(mol.get_molblock());
    } finally {
      mol.delete();
    }
    // same atom order and bond set; recentre on the old centroid
    const mean = (xs: number[]) => xs.reduce((p, q) => p + q, 0) / (xs.length || 1);
    const dx = mean(sub.atoms.map((a) => a.x)) - mean(fresh.atoms.map((a) => a.x));
    const dy = mean(sub.atoms.map((a) => a.y)) - mean(fresh.atoms.map((a) => a.y));
    frag.forEach((di, k) => { atoms[di] = { ...atoms[di], x: fresh.atoms[k].x + dx, y: fresh.atoms[k].y + dy }; });
    // re-read the wedges: RDKit picks which bonds to wedge (narrow end on the stereocentre)
    const at = new Map(ids.map((id, k) => [id, k + 1]));
    const wedge = new Map<string, { from: number; st: BondStereo }>();
    for (const b of fresh.bonds) wedge.set(`${Math.min(b.a, b.b)},${Math.max(b.a, b.b)}`, { from: b.a, st: b.stereo });
    for (const b of sub.bonds) {
      const pa = at.get(b.a)!, pb = at.get(b.b)!;
      const w = wedge.get(`${Math.min(pa, pb)},${Math.max(pa, pb)}`);
      if (!w) continue;
      const old = bonds[bondAt.get(b.id)!];
      const stereo = w.st === 'none' && old.stereo === 'either' ? 'either' : w.st;
      bonds[bondAt.get(b.id)!] = w.from === pa || w.st === 'none' ? { ...old, stereo } : { ...old, a: old.b, b: old.a, stereo };
    }
  }
  return { ...doc, atoms, bonds };
}

/** Add Explicit Hydrogens: implicit H → H atoms placed geometrically. */
export function addExplicitHs(doc: Doc, a: Analysis): Doc {
  let d = doc;
  for (const atom of doc.atoms) {
    const n = a.atoms.get(atom.id)?.h ?? 0;
    for (let k = 0; k < n; k++) {
      const p = polar(d.atoms.find((x) => x.id === atom.id)!, defaultDirection(d, atom.id), BOND_LEN);
      const r = addAtom(d, 'H', p.x, p.y);
      d = addBond(r.doc, atom.id, r.id).doc;
    }
  }
  return d;
}

/** Remove Explicit Hydrogens: drops plain H atoms bonded to one heavy atom. */
export function removeExplicitHs(doc: Doc): Doc {
  const el = new Map(doc.atoms.map((a) => [a.id, a]));
  const deg = new Map<number, Bond[]>();
  for (const b of doc.bonds) for (const i of [b.a, b.b]) (deg.get(i) ?? deg.set(i, []).get(i)!).push(b);
  const plainH = (id: number) => {
    const a = el.get(id);
    return !!a && a.el === 'H' && a.charge === 0 && a.isotope === undefined && deg.get(id)?.length === 1;
  };
  const drop = new Set<number>();
  for (const a of doc.atoms) {
    if (!plainH(a.id)) continue;
    const b = deg.get(a.id)![0];
    const other = b.a === a.id ? b.b : b.a;
    if (el.get(other)?.el !== 'H') drop.add(a.id);
  }
  if (!drop.size) return doc;
  const bonds = doc.bonds.map((b) => ({ ...b }));
  // a wedge on a removed H describes the stereocentre: hand it (inverted) to a plain bond so the implicit H keeps the sense
  for (const id of drop) {
    const hb = bonds.find((b) => b.a !== b.b && (b.a === id || b.b === id))!;
    if ((hb.stereo !== 'up' && hb.stereo !== 'down') || hb.a === id) continue;
    const c = hb.a;
    const rest = bonds.filter((b) => b !== hb && (b.a === c || b.b === c) && !drop.has(b.a === c ? b.b : b.a));
    if (rest.length !== 3 || rest.some((b) => b.stereo !== 'none' && b.a === c)) continue;
    const t = rest.find((b) => b.stereo === 'none');
    if (!t) continue;
    if (t.a !== c) { t.b = t.a; t.a = c; }
    t.stereo = hb.stereo === 'up' ? 'down' : 'up';
  }
  return { ...doc, atoms: doc.atoms.filter((a) => !drop.has(a.id)), bonds: bonds.filter((b) => !drop.has(b.a) && !drop.has(b.b)) };
}

/** Generate Structure from SMILES / molblock text → Doc with 2D coords centred on origin, or null if unparseable. InChI input is not supported by RDKit MinimalLib (null). */
export function parseStructure(text: string): Doc | null {
  const R = rdkitSync();
  const t = text.trim();
  if (!R || !t || /^InChI=/i.test(t)) return null;
  const block = /M {2}END/.test(t);
  const log = R.set_log_capture('rdApp.error');
  try {
    const mol = R.get_mol(block ? text : t.split(/\s+/)[0], block ? JSON.stringify({ removeHs: false }) : '{}');
    if (!mol) return null;
    try {
      if (!mol.get_num_atoms()) return null;
      if (mol.has_coords() !== 2) mol.set_new_coords();
      return molblockToDoc(mol.get_molblock());
    } finally {
      mol.delete();
    }
  } catch {
    return null;
  } finally {
    log?.delete();
  }
}

/** Canonical SMILES of `doc` (for the system clipboard on Copy), or null. */
export function docToSmiles(doc: Doc): string | null {
  const R = rdkitSync();
  if (!R || !doc.atoms.length) return null;
  const { mol, bad } = parseWithDummies(R, doc, true);
  try {
    return mol && !bad.size ? mol.get_smiles() : null;
  } finally {
    mol?.delete();
  }
}

/** True once RDKit is loaded (ops above work synchronously after that). */
export function rdkitReady(): boolean { return rdkitSync() !== null; }
