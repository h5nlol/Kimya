// ADME tab: drug-likeness rules, PAINS/Brenk structural alerts, BOILED-Egg. All local (RDKit), never calls SwissADME.
// WLOGP = RDKit CrippenClogP (same Wildman-Crippen method). Facts and sources: research/adme.md.
import type { AdmeRule, Adme, AlertHit, Doc, RuleCheck } from '../types';
import { rdkitSync } from './rdkit';
import type { MainModule, Mol } from './rdkit';
import { docToMolblock } from './molfile';
import { subDoc } from './model';
import painsData from './alerts/pains.json';
import brenkData from './alerts/brenk.json';

type AlertSet = { source: string; license: string; patterns: { name: string; smarts: string }[] };

// --- BOILED-Egg (Daina & Zoete, ChemMedChem 2016). x = TPSA, y = WLOGP. ---
export type Ellipse = { cx: number; cy: number; a: number; b: number; theta: number };
/** Egg white: passive GI absorption. */
export const HIA: Ellipse = { cx: 71.051, cy: 2.292, a: 71.0405, b: 4.37, theta: -0.018 };
/** Egg yolk: blood-brain barrier permeation. */
export const BBB: Ellipse = { cx: 38.117, cy: 3.177, a: 41.0304, b: 2.7787, theta: -0.003 };
/** Plot range of the egg. */
export const EGG_X: [number, number] = [-10, 200];
export const EGG_Y: [number, number] = [-4, 8];

/** Normalised rotated-ellipse metric; <= 1 means inside. */
export function ellipseS(e: Ellipse, x: number, y: number): number {
  const dx = x - e.cx, dy = y - e.cy;
  const c = Math.cos(e.theta), s = Math.sin(e.theta);
  const u = dx * c + dy * s, v = -dx * s + dy * c;
  return (u / e.a) ** 2 + (v / e.b) ** 2;
}
export const eggTest = (tpsa: number, wlogp: number) => ({ gi: ellipseS(HIA, tpsa, wlogp) <= 1, bbb: ellipseS(BBB, tpsa, wlogp) <= 1 });

// --- Rules ---
type Vals = { mw: number; wlogp: number; hbd: number; hba: number; mr: number; atoms: number; rotb: number; tpsa: number };
const max = (name: string, value: number, limit: number): RuleCheck => ({ name, value, limit: `≤ ${limit}`, pass: value <= limit });
const range = (name: string, value: number, lo: number, hi: number): RuleCheck => ({ name, value, limit: `${lo}–${hi}`, pass: value >= lo && value <= hi });
const WLOGP = 'WLOGP';

function rules(v: Vals): AdmeRule[] {
  const mk = (id: AdmeRule['id'], name: string, checks: RuleCheck[], allowed: number, why: string): AdmeRule =>
    ({ id, name, checks, why, pass: checks.filter((c) => !c.pass).length <= allowed });
  return [
    mk('lipinski', 'Lipinski (Ro5)', [max('MW', v.mw, 500), max(WLOGP, v.wlogp, 5), max('HBD', v.hbd, 5), max('HBA', v.hba, 10)], 1,
      'Drugs taken by mouth tend to be absorbed poorly when they are too heavy, too greasy or have too many hydrogen-bond donors and acceptors. One miss is allowed.'),
    mk('ghose', 'Ghose', [range('MW', v.mw, 160, 480), range(WLOGP, v.wlogp, -0.4, 5.6), range('MR', v.mr, 40, 130), range('Atoms', v.atoms, 20, 70)], 1,
      'The typical size and lipophilicity window of known drugs: not too small, not too big, not too greasy. One miss is allowed.'),
    mk('veber', 'Veber', [max('Rotatable bonds', v.rotb, 10), max('TPSA', v.tpsa, 140)], 0,
      'Floppy molecules (many rotatable bonds) with a large polar surface are poorly absorbed after oral dosing, whatever their weight.'),
    mk('egan', 'Egan', [max(WLOGP, v.wlogp, 5.88), max('TPSA', v.tpsa, 131.6)], 0,
      'A simple boundary on lipophilicity and polar surface area that separates well-absorbed from poorly-absorbed compounds in the gut.'),
  ];
}

// --- Structural alerts ---
const queries = new Map<string, Mol | null>(); // parsed SMARTS, kept for the session (about 580 small objects)
export const alertStats = { pains: 0, brenk: 0, failed: [] as string[] };

function query(R: MainModule, set: 'PAINS' | 'Brenk', name: string, smarts: string): Mol | null {
  const key = `${set}:${name}:${smarts}`;
  if (!queries.has(key)) {
    let q: Mol | null = null;
    try { q = R.get_qmol(smarts); } catch { /* counted below */ }
    if (q) alertStats[set === 'PAINS' ? 'pains' : 'brenk']++;
    else alertStats.failed.push(`${set} ${name}`);
    queries.set(key, q);
  }
  return queries.get(key) ?? null;
}

/** Each alert that matches, once, with its matched heavy-atom indices (indices below `limit`; added H are dropped). */
function matchAll(R: MainModule, mol: Mol, set: 'PAINS' | 'Brenk', data: AlertSet, limit: number): { name: string; idx: number[] }[] {
  const seen = new Set<string>();
  const out: { name: string; idx: number[] }[] = [];
  for (const p of data.patterns) {
    if (seen.has(p.name)) continue;
    const q = query(R, set, p.name, p.smarts);
    if (!q) continue;
    const m = JSON.parse(mol.get_substruct_match(q)) as { atoms?: number[] };
    if (m.atoms?.length) {
      seen.add(p.name);
      out.push({ name: p.name, idx: [...new Set(m.atoms.filter((i) => i < limit))] });
    }
  }
  return out;
}

const cache = new Map<string, Adme>();
const CACHE_MAX = 50;

/** Connected components (atom ids) that contain at least one heavy atom, in drawing order. Atoms bonded to nothing are their own component. */
function fragments(doc: Doc): number[][] {
  const parent = new Map<number, number>(doc.atoms.map((a) => [a.id, a.id]));
  const find = (i: number): number => { while (parent.get(i) !== i) { parent.set(i, parent.get(parent.get(i)!)!); i = parent.get(i)!; } return i; };
  for (const b of doc.bonds) if (parent.has(b.a) && parent.has(b.b)) parent.set(find(b.a), find(b.b));
  const groups = new Map<number, number[]>();
  for (const a of doc.atoms) { const r = find(a.id); groups.set(r, [...(groups.get(r) ?? []), a.id]); }
  const heavy = new Set(doc.atoms.filter((a) => a.el !== 'H').map((a) => a.id));
  return [...groups.values()].filter((ids) => ids.some((i) => heavy.has(i)));
}

/** The structure ADME analyses: the fragment with the most heavy atoms (first one on a tie), and how many fragments there are. */
export function largestFragment(doc: Doc): { doc: Doc; count: number } {
  const frags = fragments(doc);
  if (frags.length < 2) return { doc, count: Math.max(frags.length, 1) };
  const heavy = new Map(doc.atoms.map((a) => [a.id, a.el !== 'H']));
  const size = (ids: number[]) => ids.filter((i) => heavy.get(i)).length;
  const best = frags.reduce((m, f) => (size(f) > size(m) ? f : m));
  return { doc: subDoc(doc, best), count: frags.length };
}

/** Analyze button: rules, PAINS/Brenk alerts, BOILED-Egg. Null if RDKit isn't loaded or the doc is empty/invalid.
 *  A mixture or salt is reduced to its largest fragment first; alert atom ids are still ids of the original doc. */
export function analyzeAdme(full: Doc): Adme | null {
  const R = rdkitSync();
  if (!R || !full.atoms.length) return null;
  const doc = largestFragment(full).doc;
  const block = docToMolblock(doc);
  const plain = R.get_mol(block, JSON.stringify({ removeHs: false })); // atom i = doc atom i
  if (!plain) return null;
  const mol = R.get_mol(block); // folds plain H atoms away: descriptors and canonical SMILES
  if (!mol) { plain.delete(); return null; }
  try {
    const smiles = mol.get_smiles();
    const key = `${smiles}\n${doc.atoms.map((a) => a.id).join(',')}`; // alert atom ids depend on the atom order too
    const hit = cache.get(key);
    if (hit) return hit;

    const d = JSON.parse(mol.get_descriptors()) as Record<string, number>;
    const v: Vals = {
      mw: d.amw, wlogp: d.CrippenClogP, hbd: d.lipinskiHBD, hba: d.lipinskiHBA,
      mr: d.CrippenMR, atoms: d.NumAtoms, rotb: d.NumRotatableBonds, tpsa: d.tpsa,
    };

    const ids = doc.atoms.map((a) => a.id);
    const toHit = (set: AlertHit['set']) => (m: { name: string; idx: number[] }): AlertHit => ({ set, name: m.name, atoms: m.idx.map((i) => ids[i]) });
    const brenk = matchAll(R, plain, 'Brenk', brenkData as AlertSet, ids.length).map(toHit('Brenk'));
    // 386 of the 480 PAINS patterns query explicit H, so they only match a molecule that has explicit H
    plain.add_hs_in_place();
    const pains = matchAll(R, plain, 'PAINS', painsData as AlertSet, ids.length).map(toHit('PAINS'));

    const out: Adme = { smiles, wlogp: v.wlogp, tpsa: v.tpsa, mr: v.mr, rules: rules(v), alerts: [...pains, ...brenk], egg: eggTest(v.tpsa, v.wlogp) };
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
    cache.set(key, out);
    return out;
  } finally {
    mol.delete();
    plain.delete();
  }
}
