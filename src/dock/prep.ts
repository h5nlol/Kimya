// Docking preparation: structure parsing (PDB + mmCIF), box, receptor PDBQT (polar H), ligand PDBQT (typing + torsion tree).
// Pure TypeScript; the only engine dependencies are the OpenChemLib conformer (embed3d) and RDKit aromaticity.
// Vina ignores partial charges, so every PDBQT charge column is 0.000 (SPEC P5).

import type { Doc, Mol3D } from '../types';
import { largestFragment } from '../chem/adme';
import { embed3d } from '../chem/embed3d';
import { getRDKit } from '../chem/rdkit';
import type { DockingAtom, DockingBox, LigandPrep, ReceptorAtom, ReceptorPrep, RefLigand } from './types';
import {
  type InputAtom,
  type Vec3,
  generateResiduePolarH,
  getReceptorAdType,
  METAL_RESIDUES,
  STANDARD_RESIDUES,
  vDist,
} from './templates';
import { graphFromCoords } from './rmsd';

/** AutoDock types this Webina build accepts. It crashes (opaque C++ exception) on anything else, and metal/halogen names are case-sensitive. */
export const VINA_AD_TYPES = new Set([
  'C', 'A', 'N', 'NA', 'OA', 'SA', 'S', 'HD', 'P', 'F', 'Cl', 'Br', 'I', 'Zn', 'Mg', 'Mn', 'Ca', 'Fe',
]);

/** Throw a readable error if a PDBQT contains an atom type Vina would crash on. */
export function assertVinaTypes(pdbqt: string, what: string): void {
  for (const line of pdbqt.split('\n')) {
    if (!line.startsWith('ATOM') && !line.startsWith('HETATM')) continue;
    const t = line.substring(77, 79).trim();
    if (!VINA_AD_TYPES.has(t)) throw new Error(`${what}: atom type "${t}" is not supported by the docking engine.`);
  }
}

/** Padding + clamp from SPEC P5: bounding box of the co-crystal ligand + 4.5 Å per face, each side clamped to 16–26 Å. */
export function computeDockingBox(coords: Array<{ x: number; y: number; z: number }>, padding = 4.5): DockingBox {
  if (coords.length === 0) return { center: [0, 0, 0], size: [20, 20, 20] };
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const c of coords) {
    const p = [c.x, c.y, c.z];
    for (let k = 0; k < 3; k++) {
      if (p[k] < lo[k]) lo[k] = p[k];
      if (p[k] > hi[k]) hi[k] = p[k];
    }
  }
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  const clamp = (v: number) => Math.max(16, Math.min(26, Math.round(v * 10) / 10));
  return {
    center: [r3((lo[0] + hi[0]) / 2), r3((lo[1] + hi[1]) / 2), r3((lo[2] + hi[2]) / 2)],
    size: [clamp(hi[0] - lo[0] + 2 * padding), clamp(hi[1] - lo[1] + 2 * padding), clamp(hi[2] - lo[2] + 2 * padding)],
  };
}

/** Distance from a point to an axis-aligned box (0 inside). */
function distPointToBox(pos: Vec3, box: DockingBox): number {
  const d = [0, 1, 2].map((k) => Math.max(0, Math.abs(pos[k] - box.center[k]) - box.size[k] / 2));
  return Math.hypot(d[0], d[1], d[2]);
}

/** One PDBQT ATOM record (fixed columns; type in 78-79). Sequence numbers and serials are clipped so the coordinate columns can never shift. */
export function formatPdbqtAtom(
  recordType: 'ATOM  ' | 'HETATM',
  serial: number,
  name: string,
  resName: string,
  chain: string,
  resSeq: number,
  x: number,
  y: number,
  z: number,
  charge = 0.0,
  adType = 'C',
): string {
  const padName = name.length >= 4 ? name.slice(0, 4) : ` ${name}`.padEnd(4, ' ');
  const f8 = (v: number) => v.toFixed(3).padStart(8, ' ');
  const q = `${charge >= 0 ? '+' : ''}${charge.toFixed(3)}`.padStart(6, ' ');
  return (
    `${recordType}${String(serial).padStart(5, ' ').slice(-5)} ${padName} ${resName.padEnd(3, ' ').slice(0, 3)} ` +
    `${(chain || 'A').slice(0, 1)}${String(resSeq).padStart(4, ' ').slice(-4)}    ${f8(x)}${f8(y)}${f8(z)}  1.00  0.00    ${q} ${adType.padEnd(2, ' ').slice(0, 2)}`
  );
}

/* ------------------------------------------------------------------ parsing */

const num = (s: string | undefined, d = 0) => {
  const v = parseFloat(s ?? '');
  return Number.isFinite(v) ? v : d;
};

function parseCif(text: string): InputAtom[] {
  const atoms: InputAtom[] = [];
  const lines = text.split('\n');
  let k = 0;
  while (k < lines.length && !lines[k].startsWith('_atom_site.')) k++;
  const cols: string[] = [];
  while (k < lines.length && lines[k].startsWith('_atom_site.')) cols.push(lines[k++].trim().slice(11));
  if (!cols.length) return atoms;
  const ix = (...names: string[]) => {
    for (const n of names) {
      const i = cols.indexOf(n);
      if (i >= 0) return i;
    }
    return -1;
  };
  const I = {
    grp: ix('group_PDB'), id: ix('id'), name: ix('label_atom_id', 'auth_atom_id'), alt: ix('label_alt_id'),
    res: ix('label_comp_id', 'auth_comp_id'), chain: ix('auth_asym_id', 'label_asym_id'), seq: ix('auth_seq_id', 'label_seq_id'),
    ins: ix('pdbx_PDB_ins_code'), x: ix('Cartn_x'), y: ix('Cartn_y'), z: ix('Cartn_z'), el: ix('type_symbol'), model: ix('pdbx_PDB_model_num'),
  };
  const unq = (s: string | undefined) => (s ?? '').replace(/^["']|["']$/g, '');
  const blank = (s: string) => s === '.' || s === '?' || s === '';
  let model0: string | undefined;
  const firstAlt = new Map<string, string>();
  for (; k < lines.length; k++) {
    const line = lines[k];
    if (!line || line[0] === '#' || line[0] === '_' || line.startsWith('loop_') || line.startsWith('data_')) break;
    const t = line.includes('"') || line.includes("'") ? (line.match(/'[^']*'(?=\s|$)|"[^"]*"(?=\s|$)|\S+/g) ?? []) : line.trim().split(/\s+/);
    if (t.length < cols.length) continue;
    if (I.model >= 0) {
      model0 ??= t[I.model];
      if (t[I.model] !== model0) continue;
    }
    const name = unq(t[I.name]);
    const resName = unq(t[I.res]);
    const chain = unq(t[I.chain]) || 'A';
    const resSeq = Math.trunc(num(t[I.seq], 1));
    const ins = I.ins >= 0 && !blank(t[I.ins]) ? t[I.ins] : '';
    const alt = I.alt >= 0 && !blank(t[I.alt]) ? t[I.alt] : '';
    if (alt) {
      const key = `${chain}:${resSeq}${ins}`;
      const first = firstAlt.get(key) ?? alt;
      firstAlt.set(key, first);
      if (alt !== first) continue;
    }
    const el = (I.el >= 0 ? unq(t[I.el]) : name.slice(0, 1)).replace(/[^A-Za-z]/g, '').toUpperCase();
    atoms.push({
      serial: Math.trunc(num(t[I.id], atoms.length + 1)), name, resName, chain, resSeq, ins,
      x: num(t[I.x]), y: num(t[I.y]), z: num(t[I.z]), el, isHet: t[I.grp] === 'HETATM',
    });
  }
  return atoms;
}

function parsePdb(text: string): InputAtom[] {
  const atoms: InputAtom[] = [];
  const firstAlt = new Map<string, string>();
  for (const line of text.split('\n')) {
    if (line.startsWith('ENDMDL')) break; // first model only
    const isHet = line.startsWith('HETATM');
    if (!isHet && !line.startsWith('ATOM  ')) continue;
    const name = line.substring(12, 16).trim();
    const chain = line.substring(21, 22).trim() || 'A';
    const resSeq = Math.trunc(num(line.substring(22, 26), 1));
    const ins = line.substring(26, 27).trim();
    const alt = line.substring(16, 17).trim();
    if (alt) {
      const key = `${chain}:${resSeq}${ins}`;
      const first = firstAlt.get(key) ?? alt;
      firstAlt.set(key, first);
      if (alt !== first) continue;
    }
    const el = (line.substring(76, 78).trim() || name.replace(/[^A-Za-z]/g, '').slice(0, 1)).toUpperCase();
    atoms.push({
      serial: Math.trunc(num(line.substring(6, 11), atoms.length + 1)), name, resName: line.substring(17, 20).trim(), chain, resSeq, ins,
      x: num(line.substring(30, 38)), y: num(line.substring(38, 46)), z: num(line.substring(46, 54)), el, isHet,
    });
  }
  return atoms;
}

/** PDB or mmCIF text → atoms of the first model, first alternate location only. */
export function parseProteinAtoms(structureText: string): InputAtom[] {
  return structureText.includes('_atom_site.') ? parseCif(structureText) : parsePdb(structureText);
}

/* ----------------------------------------------------------------- receptor */

const atomsOf = (s: string | InputAtom[]) => (typeof s === 'string' ? parseProteinAtoms(s) : s);
const resKey = (a: InputAtom) => `${a.chain}:${a.resSeq}${a.ins ?? ''}`;

/**
 * Receptor: protein chains (+ single-ion metals), no waters / ligands / hydrogens, polar H added from residue templates (D6),
 * cropped to residues with any atom within `cropRadius` Å of the box.
 */
export function prepareReceptor(structure: string | InputAtom[], box?: DockingBox, cropRadius = 12): ReceptorPrep {
  const all = atomsOf(structure);
  const residues = new Map<string, InputAtom[]>();
  const metals: InputAtom[] = [];
  for (const a of all) {
    if (a.el === 'H' || a.el === 'D') continue;
    const res = a.resName.toUpperCase();
    if (a.isHet && METAL_RESIDUES.has(res) && a.el === res) { metals.push(a); continue; }
    if (!STANDARD_RESIDUES.has(res)) continue;
    const key = resKey(a);
    const list = residues.get(key);
    if (list) list.push(a); else residues.set(key, [a]);
  }

  // Residues in chain order; the predecessor of each residue gives the backbone C that fixes its amide H
  const byChain = new Map<string, InputAtom[][]>();
  for (const list of residues.values()) {
    const c = list[0].chain;
    const arr = byChain.get(c);
    if (arr) arr.push(list); else byChain.set(c, [list]);
  }
  const ordered: Array<{ list: InputAtom[]; prevC?: Vec3 }> = [];
  for (const chain of [...byChain.keys()].sort()) {
    const lists = byChain.get(chain)!.sort((p, q) => p[0].resSeq - q[0].resSeq || (p[0].ins ?? '').localeCompare(q[0].ins ?? ''));
    lists.forEach((list, i) => {
      let prevC: Vec3 | undefined;
      const c = i > 0 ? lists[i - 1].find((a) => a.name === 'C') : undefined;
      const n = list.find((a) => a.name === 'N');
      if (c && n && vDist([c.x, c.y, c.z], [n.x, n.y, n.z]) < 2.0) prevC = [c.x, c.y, c.z];
      ordered.push({ list, prevC });
    });
  }

  const kept = ordered.filter(({ list }) => !box || list.some((a) => distPointToBox([a.x, a.y, a.z], box) <= cropRadius));

  // Disulfide cystines have no thiol H
  const sgs = kept.flatMap(({ list }) => list.filter((a) => a.resName.toUpperCase() === 'CYS' && a.name === 'SG'));
  const bridged = (a: InputAtom) => sgs.some((b) => b !== a && vDist([a.x, a.y, a.z], [b.x, b.y, b.z]) < 2.6);

  const lines: string[] = [];
  const atoms: ReceptorAtom[] = [];
  let serial = 1;
  const push = (rec: 'ATOM  ' | 'HETATM', a: InputAtom, name: string, x: number, y: number, z: number, adType: string, el: string) => {
    lines.push(formatPdbqtAtom(rec, serial, name, a.resName, a.chain, a.resSeq, x, y, z, 0, adType));
    atoms.push({ ...a, serial: serial++, name, x, y, z, el, adType });
  };
  for (const { list, prevC } of kept) {
    const first = list[0];
    for (const a of list) push('ATOM  ', a, a.name, a.x, a.y, a.z, getReceptorAdType(a.resName, a.name, a.el), a.el);
    const byName = new Map(list.map((a) => [a.name.toUpperCase(), a]));
    for (const h of generateResiduePolarH(first.resName, byName, prevC)) {
      if (h.name === 'HG' && first.resName.toUpperCase() === 'CYS' && list.some((a) => a.name === 'SG' && bridged(a))) continue;
      push('ATOM  ', first, h.name, h.pos[0], h.pos[1], h.pos[2], 'HD', 'H');
    }
  }
  for (const m of metals) {
    if (box && distPointToBox([m.x, m.y, m.z], box) > cropRadius) continue;
    push('HETATM', m, m.name, m.x, m.y, m.z, getReceptorAdType(m.resName, m.name, m.el), m.el);
  }
  return { pdbqt: lines.join('\n') + '\n', atoms, atomCount: atoms.length, residueCount: kept.length };
}

/* ------------------------------------------------------ co-crystal ligands */

const NOT_LIGANDS = new Set(['HOH', 'WAT', 'DOD', 'H2O', 'SO4', 'PO4', 'GOL', 'EDO', 'PEG', 'ACT', 'DMS', 'NA', 'CL', 'K', 'MG', 'ZN', 'CA', 'MN', 'FE', 'CD', 'NI', 'CU', 'BR', 'IOD']);

/** Distinct co-crystal ligand ids (largest first): HETATM groups of at least 6 heavy atoms that are not water, ions or common additives. */
export function listCoCrystalLigands(structure: string | InputAtom[]): string[] {
  const size = new Map<string, number>();
  for (const a of atomsOf(structure)) {
    if (!a.isHet || a.el === 'H' || NOT_LIGANDS.has(a.resName.toUpperCase())) continue;
    const k = `${a.resName}|${resKey(a)}`;
    size.set(k, (size.get(k) ?? 0) + 1);
  }
  const best = new Map<string, number>();
  for (const [k, n] of size) {
    const id = k.split('|')[0];
    best.set(id, Math.max(best.get(id) ?? 0, n));
  }
  return [...best].filter(([, n]) => n >= 6).sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

/** The first complete instance of a co-crystal ligand (heavy atoms) with its docking box; null if the id is absent. */
export function findCoCrystalLigand(structure: string | InputAtom[], resName: string): RefLigand | null {
  const want = resName.toUpperCase();
  const groups = new Map<string, InputAtom[]>();
  for (const a of atomsOf(structure)) {
    if (!a.isHet || a.el === 'H' || a.resName.toUpperCase() !== want) continue;
    const k = resKey(a);
    const g = groups.get(k);
    if (g) g.push(a); else groups.set(k, [a]);
  }
  if (!groups.size) return null;
  const grp = [...groups.values()].reduce((m, g) => (g.length > m.length ? g : m));
  return {
    resName: grp[0].resName, chain: grp[0].chain, resSeq: grp[0].resSeq,
    atoms: grp.map((a) => ({ name: a.name, el: a.el, x: a.x, y: a.y, z: a.z })),
    box: computeDockingBox(grp, 4.5),
  };
}

/* ------------------------------------------------------------------- ligand */

const SUPPORTED_EL = new Set(['C', 'N', 'O', 'S', 'P', 'F', 'CL', 'BR', 'I', 'H']);
const PROPER: Record<string, string> = { CL: 'Cl', BR: 'Br' };

/** RDKit aromaticity of a 3D molecule (atom i = Mol3D atom i); null if RDKit cannot sanitise it (typing then falls back to aliphatic C). */
export async function aromaticFlags(mol: Mol3D): Promise<boolean[] | null> {
  try {
    const R = await getRDKit();
    const f = (v: number) => v.toFixed(4).padStart(10, ' ');
    const rows = [
      '', '  Kimya'.padEnd(20) + '3D', '',
      `${String(mol.atoms.length).padStart(3)}${String(mol.bonds.length).padStart(3)}  0  0  0  0  0  0  0  0999 V2000`,
      ...mol.atoms.map((a) => `${f(a.x)}${f(a.y)}${f(a.z)} ${a.el.padEnd(3)} 0  0  0  0  0  0  0  0  0  0  0  0`),
      ...mol.bonds.map((b) => `${String(b.a + 1).padStart(3)}${String(b.b + 1).padStart(3)}${String(b.order).padStart(3)}  0`),
      'M  END',
    ];
    const m = R.get_mol(rows.join('\n'), JSON.stringify({ removeHs: false }));
    if (!m) return null;
    const q = R.get_qmol('[a]');
    if (!q) { m.delete(); return null; }
    try {
      const flags = new Array<boolean>(mol.atoms.length).fill(false);
      for (const hit of JSON.parse(m.get_substruct_matches(q)) as Array<{ atoms: number[] }>) flags[hit.atoms[0]] = true;
      return flags;
    } finally {
      q.delete();
      m.delete();
    }
  } catch {
    return null;
  }
}

/**
 * 3D molecule (with explicit H) → Vina ligand: polar H kept as HD, C–H dropped, AutoDock types, ROOT = largest rigid fragment,
 * one BRANCH per rotatable bond (single, acyclic, between non-terminal heavy atoms, not amide-like, not next to a triple bond).
 */
export function mol3dToLigand(mol: Mol3D, aromatic?: boolean[] | null): LigandPrep {
  const n = mol.atoms.length;
  const el = mol.atoms.map((a) => a.el.toUpperCase());
  const bad = el.find((e) => !SUPPORTED_EL.has(e));
  if (bad) throw new Error(`Docking does not support ${mol.atoms.find((a) => a.el.toUpperCase() === bad)!.el} atoms (supported: C N O S P F Cl Br I).`);
  const nbr: number[][] = Array.from({ length: n }, () => []);
  const order = new Map<string, number>();
  const key = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);
  for (const b of mol.bonds) { nbr[b.a].push(b.b); nbr[b.b].push(b.a); order.set(key(b.a, b.b), b.order); }

  const keep = el.map((e, i) => e !== 'H' || nbr[i].some((j) => ['N', 'O', 'S'].includes(el[j])));
  const idx = new Map<number, number>(); // mol3d index → kept index
  const ids: number[] = [];
  keep.forEach((k, i) => { if (k) { idx.set(i, ids.length); ids.push(i); } });
  const m = ids.length;
  const adj: number[][] = ids.map((i) => nbr[i].filter((j) => keep[j]).map((j) => idx.get(j)!));
  const ord = (a: number, b: number) => order.get(key(ids[a], ids[b])) ?? 1;
  const E = ids.map((i) => el[i]);
  const heavyDeg = adj.map((l) => l.filter((j) => E[j] !== 'H').length);
  const hasH = adj.map((l) => l.some((j) => E[j] === 'H'));

  const adType = ids.map((orig, i) => {
    switch (E[i]) {
      case 'C': return aromatic?.[orig] ? 'A' : 'C';
      case 'N': return !hasH[i] && heavyDeg[i] <= 2 ? 'NA' : 'N'; // pyridine-type / imine / nitrile N accepts; amines and NH do not
      case 'O': return 'OA';
      case 'S': return 'SA';
      case 'H': return 'HD';
      default: return PROPER[E[i]] ?? E[i];
    }
  });

  // Rotatable bonds
  const isBridge = (u: number, v: number) => {
    const seen = new Set<number>([u]);
    const q = adj[u].filter((x) => x !== v);
    q.forEach((x) => seen.add(x));
    while (q.length) {
      const c = q.pop()!;
      if (c === v) return false;
      for (const x of adj[c]) if (!seen.has(x)) { seen.add(x); q.push(x); }
    }
    return true;
  };
  const sp = (a: number) => adj[a].some((x) => ord(a, x) === 3) || adj[a].filter((x) => ord(a, x) === 2).length >= 2;
  const amideLike = (c: number, nn: number) =>
    E[c] === 'C' && E[nn] === 'N' && adj[c].some((x) => ord(c, x) === 2 && (E[x] === 'O' || E[x] === 'S'));
  const rot = new Set<string>();
  for (let u = 0; u < m; u++) {
    for (const v of adj[u]) {
      if (u > v || ord(u, v) !== 1 || heavyDeg[u] < 2 || heavyDeg[v] < 2 || E[u] === 'H' || E[v] === 'H') continue;
      if (sp(u) || sp(v) || amideLike(u, v) || amideLike(v, u) || !isBridge(u, v)) continue;
      rot.add(key(u, v));
    }
  }

  // Rigid components
  const comp = new Array<number>(m).fill(-1);
  const comps: number[][] = [];
  for (let s = 0; s < m; s++) {
    if (comp[s] >= 0) continue;
    const c = comps.length;
    const list = [s];
    comp[s] = c;
    for (let h = 0; h < list.length; h++) {
      for (const x of adj[list[h]]) if (comp[x] < 0 && !rot.has(key(list[h], x))) { comp[x] = c; list.push(x); }
    }
    comps.push(list);
  }
  const root = comps.reduce((best, c, i) => (c.length > comps[best].length ? i : best), 0);

  // Emit the tree; serials follow output order, and a branch's first atom is the far end of its rotatable bond
  const serial = new Array<number>(m).fill(0);
  const order_: number[] = [];
  const out: string[] = [];
  const emitAtoms = (c: number, first?: number) => {
    const list = first === undefined ? comps[c] : [first, ...comps[c].filter((x) => x !== first)];
    for (const a of list) {
      serial[a] = order_.length + 1;
      order_.push(a);
      const p = mol.atoms[ids[a]];
      out.push(formatPdbqtAtom('ATOM  ', serial[a], `${E[a]}${serial[a]}`, 'LIG', 'A', 1, p.x, p.y, p.z, 0, adType[a]));
    }
  };
  const done = new Array<boolean>(comps.length).fill(false);
  const branches = (c: number) => {
    for (const a of comps[c]) {
      for (const b of adj[a]) {
        if (!rot.has(key(a, b)) || done[comp[b]]) continue;
        done[comp[b]] = true;
        out.push(`BRANCH ${String(serial[a]).padStart(3)} ${String(order_.length + 1).padStart(3)}`);
        emitAtoms(comp[b], b);
        branches(comp[b]);
        out.push(`ENDBRANCH ${String(serial[a]).padStart(3)} ${String(serial[b]).padStart(3)}`);
      }
    }
  };
  out.push('ROOT');
  done[root] = true;
  emitAtoms(root);
  out.push('ENDROOT');
  branches(root);
  out.push(`TORSDOF ${rot.size}`);

  const atoms: DockingAtom[] = order_.map((a, i) => {
    const p = mol.atoms[ids[a]];
    return { serial: i + 1, name: `${E[a]}${i + 1}`, resName: 'LIG', chain: 'A', resSeq: 1, x: p.x, y: p.y, z: p.z, el: E[a], adType: adType[a] };
  });
  const bonds: Array<[number, number]> = [];
  for (let a = 0; a < m; a++) for (const b of adj[a]) if (a < b) bonds.push([serial[a] - 1, serial[b] - 1]);
  return { pdbqt: out.join('\n') + '\n', atoms, bonds, torsdof: rot.size };
}

/**
 * Drawing → Vina ligand: largest fragment → OpenChemLib conformer + MMFF94s with H (in a worker) → typing and torsion tree.
 * The conformer is only a starting point: Vina randomises position, orientation and torsions.
 */
export async function docToLigandPdbqt(doc: Doc): Promise<LigandPrep> {
  const frag = largestFragment(doc).doc;
  if (frag.atoms.length === 0) throw new Error('Draw a molecule first.');
  let mol: Mol3D;
  try {
    mol = await embed3d(frag);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(msg === 'superseded' ? 'Another 3D job replaced the ligand preparation. Try again.' : msg);
  }
  return mol3dToLigand(mol, await aromaticFlags(mol));
}

/** Heavy-atom graph of a prepared ligand pose (bonds from the prep, coordinates from the pose atoms). */
export function ligandHeavyGraph(atoms: DockingAtom[], bonds: Array<[number, number]>) {
  const heavy = atoms.map((_, i) => i).filter((i) => atoms[i].adType !== 'HD');
  const pos = new Map(heavy.map((i, k) => [i, k]));
  const adj: number[][] = heavy.map(() => []);
  for (const [a, b] of bonds) {
    const p = pos.get(a), q = pos.get(b);
    if (p !== undefined && q !== undefined) { adj[p].push(q); adj[q].push(p); }
  }
  return { el: heavy.map((i) => atoms[i].el), xyz: heavy.map((i) => [atoms[i].x, atoms[i].y, atoms[i].z] as Vec3), adj };
}

/** Reference graph for RMSD: crystal heavy atoms, bonds perceived from distances. */
export function refHeavyGraph(ref: RefLigand) {
  return graphFromCoords(ref.atoms.map((a) => a.el), ref.atoms.map((a) => [a.x, a.y, a.z] as Vec3));
}
