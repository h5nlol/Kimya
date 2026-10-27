// Single-molecule lock (SPEC V1.1-A): which separate structure on the canvas do ADME / Targets / Docking / Smell analyse?
// Pure Doc maths, no RDKit: it must work before the WASM has loaded and in plain vitest.
import type { Doc } from '../types';
import { subDoc } from './model';

/**
 * Counter-ions and solvents that do NOT count as "a structure". A fragment is ignored when it is
 *  - a single heavy atom (Na+, K+, Cl-, Br-, Ca2+, water, ammonium, ...), or
 *  - equal to one of COUNTER_IONS below, compared as a heavy-atom graph: elements and connectivity only, so charge,
 *    protonation (acetate vs acetic acid, sulfate vs hydrogen sulfate), bond orders and resonance drawings do not matter.
 * Source: RDKit's standard SaltRemover list (rdkit/Data/Salts.txt: halides, alkali/alkaline-earth ions, water, nitrate, phosphate,
 * hexafluorophosphate, sulfate, mesylate, tosylate, acetate, trifluoroacetate, formate, maleate/fumarate, tartrate, citrate, succinate,
 * oxalate), plus besylate (benzenesulfonate) and ammonium. If EVERY fragment on the canvas would be ignored (just acetic acid,
 * just water) none is, so the user can still analyse them.
 */
export const COUNTER_IONS: { name: string; smiles: string }[] = [
  { name: 'nitrate', smiles: 'N(=O)(=O)O' },
  { name: 'phosphate', smiles: 'P(=O)(O)(O)O' },
  { name: 'hexafluorophosphate', smiles: 'FP(F)(F)(F)(F)F' },
  { name: 'sulfate', smiles: 'S(=O)(=O)(O)O' },
  { name: 'mesylate', smiles: 'CS(=O)(=O)O' },
  { name: 'besylate', smiles: 'c1ccccc1S(=O)(=O)O' },
  { name: 'tosylate', smiles: 'Cc1ccc(cc1)S(=O)(=O)O' },
  { name: 'acetate', smiles: 'CC(=O)O' },
  { name: 'trifluoroacetate', smiles: 'FC(F)(F)C(=O)O' },
  { name: 'formate', smiles: 'C(=O)O' },
  { name: 'maleate / fumarate', smiles: 'OC(=O)C=CC(=O)O' },
  { name: 'tartrate', smiles: 'OC(=O)C(O)C(O)C(=O)O' },
  { name: 'citrate', smiles: 'OC(=O)CC(O)(C(=O)O)CC(=O)O' },
  { name: 'succinate', smiles: 'OC(=O)CCC(=O)O' },
  { name: 'oxalate', smiles: 'OC(=O)C(=O)O' },
];

type Graph = { els: string[]; edges: [number, number][] };

/** Heavy-atom graph of a SMILES made of the organic subset and bracket atoms; bond orders, charges, stereo and H counts are dropped. */
function parseSmiles(s: string): Graph {
  const g: Graph = { els: [], edges: [] };
  const stack: number[] = [];
  const rings = new Map<string, number>();
  let prev = -1;
  const add = (el: string) => {
    g.els.push(el);
    const i = g.els.length - 1;
    if (prev >= 0) g.edges.push([prev, i]);
    prev = i;
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '(') stack.push(prev);
    else if (c === ')') prev = stack.pop() ?? -1;
    else if (c === '.') prev = -1;
    else if (/\d/.test(c)) {
      const open = rings.get(c);
      if (open === undefined) rings.set(c, prev);
      else { g.edges.push([open, prev]); rings.delete(c); }
    } else if (c === '[') {
      const m = /^\[\d*([A-Z][a-z]?|[a-z])/.exec(s.slice(i));
      add(m ? m[1].toUpperCase() : '*');
      i = s.indexOf(']', i);
    } else if (c === 'C' && s[i + 1] === 'l') { add('Cl'); i++; }
    else if (c === 'B' && s[i + 1] === 'r') { add('Br'); i++; }
    else if (/[A-Z]/.test(c)) add(c);
    else if (/[a-z]/.test(c)) add(c.toUpperCase());
    // bond symbols (- = # : / \) carry no information here
  }
  return g;
}

const hash = (s: string): string => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};

/** Weisfeiler-Lehman fingerprint of an element-labelled graph. Equal for isomorphic graphs; for the tiny graphs here, practically only for those. */
function graphKey({ els, edges }: Graph): string {
  const adj: number[][] = els.map(() => []);
  for (const [a, b] of edges) { adj[a].push(b); adj[b].push(a); }
  let lab = els.slice();
  for (let r = 0; r < Math.min(els.length, 6); r++) {
    const cur = lab;
    lab = cur.map((l, i) => hash(`${l}(${adj[i].map((j) => cur[j]).sort().join(',')})`));
  }
  return `${els.length}:${lab.slice().sort().join('.')}`;
}

let counterKeys: Set<string> | null = null;
const counterIonKeys = () => (counterKeys ??= new Set(COUNTER_IONS.map((c) => graphKey(parseSmiles(c.smiles)))));

export interface Fragment {
  /** Atom ids of the fragment. */
  ids: number[];
  /** Heavy (non-H) atoms. */
  heavy: number;
  /** A counter-ion / solvent: shown greyed, never analysed. */
  ignored: boolean;
}

/** Separate structures of the doc (connected components with at least one heavy atom, drawing order), flagged when they are counter-ions. */
export function classifyFragments(doc: Doc): Fragment[] {
  const parent = new Map<number, number>(doc.atoms.map((a) => [a.id, a.id]));
  const find = (i: number): number => { while (parent.get(i) !== i) { parent.set(i, parent.get(parent.get(i)!)!); i = parent.get(i)!; } return i; };
  for (const b of doc.bonds) if (parent.has(b.a) && parent.has(b.b)) parent.set(find(b.a), find(b.b));
  const groups = new Map<number, number[]>();
  for (const a of doc.atoms) { const r = find(a.id); (groups.get(r) ?? groups.set(r, []).get(r)!).push(a.id); }
  const byId = new Map(doc.atoms.map((a) => [a.id, a]));
  const keys = counterIonKeys();
  const frags: Fragment[] = [];
  for (const ids of groups.values()) {
    const heavyIds = ids.filter((i) => byId.get(i)!.el !== 'H');
    if (!heavyIds.length) continue;
    let ignored = heavyIds.length === 1;
    if (!ignored && heavyIds.length <= 13) {
      const at = new Map(heavyIds.map((id, k) => [id, k]));
      const edges: [number, number][] = [];
      for (const b of doc.bonds) { const p = at.get(b.a), q = at.get(b.b); if (p !== undefined && q !== undefined) edges.push([p, q]); }
      ignored = keys.has(graphKey({ els: heavyIds.map((id) => byId.get(id)!.el), edges }));
    }
    frags.push({ ids, heavy: heavyIds.length, ignored });
  }
  if (frags.length && frags.every((f) => f.ignored)) for (const f of frags) f.ignored = false;
  return frags;
}

export type SelectionIds = { atoms: number[]; bonds: number[] };

/** The counted structure the selection points at: the only one if there is just one, else the single one that a selected atom or bond belongs to. */
export function pickFragment(doc: Doc, frags: Fragment[], selection: SelectionIds): Fragment | null {
  const counted = frags.filter((f) => !f.ignored);
  if (counted.length === 1) return counted[0];
  if (counted.length === 0) return null;
  const owner = new Map<number, Fragment>();
  for (const f of counted) for (const id of f.ids) owner.set(id, f);
  const touched = new Set<Fragment>();
  const touch = (id: number) => { const f = owner.get(id); if (f) touched.add(f); };
  selection.atoms.forEach(touch);
  const bonds = new Set(selection.bonds);
  for (const b of doc.bonds) if (bonds.has(b.id)) { touch(b.a); touch(b.b); }
  return touched.size === 1 ? [...touched][0] : null;
}

/** What the analysis panels work on: a structure, or a locked state because several structures are drawn and none (or more than one) is selected. */
export type AnalysisTarget =
  | { status: 'ready'; doc: Doc; atomIds: number[]; /** counted structures on the canvas */ count: number }
  | { status: 'locked'; count: number };

/** The doc handed to the panels for fragment `f`: the doc itself when it is the only thing drawn (keeps identity), else just that structure. */
export function fragmentDoc(doc: Doc, f: Fragment): Doc {
  return f.ids.length === doc.atoms.length ? doc : subDoc(doc, f.ids);
}

export function resolveTarget(doc: Doc, selection: SelectionIds): AnalysisTarget {
  const frags = classifyFragments(doc);
  const count = frags.filter((f) => !f.ignored).length;
  if (count === 0) return { status: 'ready', doc, atomIds: [], count };
  const f = pickFragment(doc, frags, selection);
  return f ? { status: 'ready', doc: fragmentDoc(doc, f), atomIds: f.ids, count } : { status: 'locked', count };
}

/** A substance as weighed: one counted structure plus the counter-ion / solvent fragments drawn nearest to it (diclofenac + Na+ = one). */
export interface Substance { ids: number[]; counted: Fragment }

export function groupSubstances(doc: Doc, frags: Fragment[] = classifyFragments(doc)): Substance[] {
  const subs: Substance[] = frags.filter((f) => !f.ignored).map((f) => ({ ids: f.ids.slice(), counted: f }));
  if (!subs.length) return subs;
  const byId = new Map(doc.atoms.map((a) => [a.id, a]));
  const pts = (ids: number[]) => ids.map((i) => byId.get(i)!);
  for (const ion of frags.filter((f) => f.ignored)) {
    let best = subs[0], bestD = Infinity;
    if (subs.length > 1) {
      const p = pts(ion.ids);
      for (const s of subs) for (const a of pts(s.counted.ids)) for (const b of p) {
        const d = (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
        if (d < bestD) { bestD = d; best = s; }
      }
    }
    best.ids.push(...ion.ids);
  }
  return subs;
}

/** What the Properties tab shows: nothing drawn, one substance, a locked state (2+ substances, no selection), or a mixture (selection spans 2+). */
export type PropertiesScope =
  | { status: 'empty' }
  | { status: 'single'; doc: Doc; /** substances on the canvas */ count: number }
  | { status: 'locked'; count: number }
  | { status: 'mixture'; doc: Doc; n: number };

export function propertiesScope(doc: Doc, selection: SelectionIds): PropertiesScope {
  const subs = groupSubstances(doc);
  if (!subs.length) return { status: 'empty' };
  const sub = (s: Substance) => (s.ids.length === doc.atoms.length ? doc : subDoc(doc, s.ids));
  if (subs.length === 1) return { status: 'single', doc: sub(subs[0]), count: 1 };
  const owner = new Map<number, Substance>();
  for (const s of subs) for (const id of s.ids) owner.set(id, s);
  const touched = new Set<Substance>();
  const touch = (id: number) => { const s = owner.get(id); if (s) touched.add(s); };
  selection.atoms.forEach(touch);
  const bonds = new Set(selection.bonds);
  for (const b of doc.bonds) if (bonds.has(b.id)) { touch(b.a); touch(b.b); }
  if (touched.size === 0) return { status: 'locked', count: subs.length };
  const list = [...touched];
  if (list.length === 1) return { status: 'single', doc: sub(list[0]), count: subs.length };
  return { status: 'mixture', doc: subDoc(doc, list.flatMap((s) => s.ids)), n: list.length };
}

/** Non-UI fallback (benchmarks, scripts): the structure to analyse when nobody selected one: the counted fragment with the most heavy atoms (first on a tie). */
export function largestFragment(doc: Doc): { doc: Doc; count: number } {
  const frags = classifyFragments(doc);
  const counted = frags.filter((f) => !f.ignored);
  if (!counted.length) return { doc, count: 1 };
  const best = counted.reduce((m, f) => (f.heavy > m.heavy ? f : m));
  return { doc: fragmentDoc(doc, best), count: counted.length };
}
