// ADME tab: drug-likeness rules, PAINS/Brenk structural alerts, BOILED-Egg. All local (RDKit), never calls SwissADME.
// WLOGP = RDKit CrippenClogP (same Wildman-Crippen method). Facts and sources: research/adme.md, research/adme-v2.md (formulas).
import type { AdmeRule, Adme, AlertHit, Doc, RuleCheck } from '../types';
import { rdkitSync } from './rdkit';
import type { MainModule, Mol } from './rdkit';
import { docToMolblock } from './molfile';
import { subDoc } from './model';
import { aliLogS, bioavailabilityScore, esolLogS, leadlike, potts, radarAxes, solubility } from './adme/formulas';
import { matches, mlogp } from './adme/mlogp';
import { tpsaWithSP } from './adme/tpsa';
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
type Vals = { mw: number; wlogp: number; mlogp: number; logp: number; hbd: number; hba: number; mr: number; atoms: number; rotb: number; tpsa: number; rings: number; carbons: number; hetero: number };
const max = (name: string, value: number, limit: number): RuleCheck => ({ name, value, limit: `≤ ${limit}`, pass: value <= limit });
const min = (name: string, value: number, limit: number): RuleCheck => ({ name, value, limit: `≥ ${limit}`, pass: value >= limit });
const range = (name: string, value: number, lo: number, hi: number): RuleCheck => ({ name, value, limit: `${lo}–${hi}`, pass: value >= lo && value <= hi });
const WLOGP = 'WLOGP';

function rules(v: Vals): AdmeRule[] {
  const mk = (id: AdmeRule['id'], name: string, checks: RuleCheck[], allowed: number, why: string): AdmeRule => {
    const violations = checks.filter((c) => !c.pass).length;
    return { id, name, checks, why, violations, pass: violations <= allowed };
  };
  return [
    mk('lipinski', 'Lipinski (Ro5)', [max('MW', v.mw, 500), max('MLOGP', v.mlogp, 4.15), max('HBD', v.hbd, 5), max('HBA', v.hba, 10)], 1,
      'Drugs taken by mouth tend to be absorbed poorly when they are too heavy, too greasy or have too many hydrogen-bond donors and acceptors. One miss is allowed.'),
    mk('ghose', 'Ghose', [range('MW', v.mw, 160, 480), range(WLOGP, v.wlogp, -0.4, 5.6), range('MR', v.mr, 40, 130), range('Atoms', v.atoms, 20, 70)], 1,
      'The typical size and lipophilicity window of known drugs: not too small, not too big, not too greasy. One miss is allowed.'),
    mk('veber', 'Veber', [max('Rotatable bonds', v.rotb, 10), max('TPSA', v.tpsa, 140)], 0,
      'Floppy molecules (many rotatable bonds) with a large polar surface are poorly absorbed after oral dosing, whatever their weight.'),
    mk('egan', 'Egan', [max(WLOGP, v.wlogp, 5.88), max('TPSA', v.tpsa, 131.6)], 0,
      'A simple boundary on lipophilicity and polar surface area that separates well-absorbed from poorly-absorbed compounds in the gut.'),
    mk('muegge', 'Muegge', [range('MW', v.mw, 200, 600), range('logP', v.logp, -2, 5), max('TPSA', v.tpsa, 150), max('Rings', v.rings, 7), min('Carbons', v.carbons, 5),
      min('Heteroatoms', v.hetero, 2), max('Rotatable bonds', v.rotb, 15), max('HBA', v.hba, 10), max('HBD', v.hbd, 5)], 0,
      'Screens out building blocks and clutter: a drug-like molecule has some size, a few heteroatoms, a modest polar surface and not too many rings or rotatable bonds.'),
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

/** Hill-order formula of a doc's heavy atoms plus `h` hydrogens, with a charge suffix. */
function formulaOf(doc: Doc, h: number): string {
  const c = new Map<string, number>();
  let q = 0;
  for (const a of doc.atoms) { if (a.el !== 'H') c.set(a.el, (c.get(a.el) ?? 0) + 1); q += a.charge; }
  if (h) c.set('H', h);
  const rest = [...c.keys()].filter((e) => e !== 'C' && e !== 'H').sort();
  const order = c.has('C') ? ['C', ...(c.has('H') ? ['H'] : []), ...rest] : [...c.keys()].sort();
  const sign = q === 0 ? '' : (q > 0 ? '+' : '–') + (Math.abs(q) > 1 ? Math.abs(q) : '');
  return order.map((e) => e + (c.get(e)! > 1 ? c.get(e) : '')).join('') + sign;
}

/** A charged atom with no oppositely charged neighbour (nitro and N-oxide pairs do not count): the molecule is an ion or a salt form, not a neutral molecule. */
export function hasIonicCharge(doc: Doc): boolean {
  const charge = new Map(doc.atoms.map((a) => [a.id, a.charge]));
  const paired = new Set<number>();
  for (const b of doc.bonds) {
    const x = charge.get(b.a) ?? 0, y = charge.get(b.b) ?? 0;
    if (x * y < 0) { paired.add(b.a); paired.add(b.b); }
  }
  return doc.atoms.some((a) => a.charge !== 0 && !paired.has(a.id));
}

const ACIDS = ['[CX3](=O)[OX2H1,OX1-]', '[SX4](=O)(=O)[OX2H1,OX1-]', '[PX4](=O)[OX2H1,OX1-]', '[nH]1nnnc1', 'c1nn[nH]n1', 'C(=O)[NH]S(=O)(=O)'];
const BASES = ['[NX3;!$(NC=[O,S,N]);!$(N-a);!$(N-[SX4]);!$(N-[#7,#8]);!$(N-C=C);!$(N-C#N)]([#6])', '[NX4+;!$([N+][O-])]', '[NX3;!$(NC=O)][CX3]=[NX2;!$(N-a)]'];
/** Anion at pH 7.4 for the bioavailability score: more acidic groups (carboxylic, sulfonic, phosphonic, tetrazole, acylsulfonamide) than basic ones (amines, amidines). */
function isAnion(R: MainModule, mol: Mol): boolean {
  const count = (list: string[]) => list.reduce((s, q) => s + matches(R, mol, q).length, 0);
  return count(ACIDS) > count(BASES);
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
    const mlog = mlogp(R, mol, d.NumRings);
    const logp = (d.CrippenClogP + mlog) / 2; // consensus of the methods computed here
    const hba = d.lipinskiHBA + doc.atoms.filter((a) => a.el === 'F').length; // SwissADME counts F as an acceptor
    const heavy = d.NumHeavyAtoms;
    const aromHeavy = matches(R, mol, '[a]').length;
    const v: Vals = {
      mw: d.amw, wlogp: d.CrippenClogP, mlogp: mlog, logp, hbd: d.lipinskiHBD, hba,
      mr: d.CrippenMR, atoms: d.NumAtoms, rotb: d.NumRotatableBonds, tpsa: tpsaWithSP(R, mol, d.tpsa),
      rings: d.NumRings, carbons: heavy - d.NumHeteroatoms, hetero: d.NumHeteroatoms,
    };
    const rl = rules(v);
    const esolS = esolLogS(logp, v.mw, v.rotb, heavy ? aromHeavy / heavy : 0);

    const ids = doc.atoms.map((a) => a.id);
    const toHit = (set: AlertHit['set']) => (m: { name: string; idx: number[] }): AlertHit => ({ set, name: m.name, atoms: m.idx.map((i) => ids[i]) });
    const brenk = matchAll(R, plain, 'Brenk', brenkData as AlertSet, ids.length).map(toHit('Brenk'));
    // 386 of the 480 PAINS patterns query explicit H, so they only match a molecule that has explicit H
    plain.add_hs_in_place();
    const pains = matchAll(R, plain, 'PAINS', painsData as AlertSet, ids.length).map(toHit('PAINS'));

    const out: Adme = {
      smiles, wlogp: v.wlogp, tpsa: v.tpsa, mr: v.mr, rules: rl, alerts: [...pains, ...brenk], egg: eggTest(v.tpsa, v.wlogp),
      charged: hasIonicCharge(doc), formula: formulaOf(doc, d.NumAtoms - heavy), mw: v.mw, heavy, aromHeavy, fsp3: d.FractionCSP3, rotb: v.rotb, hba, hbd: v.hbd,
      mlogp: mlog, consensus: logp,
      esol: solubility(esolS, v.mw), ali: solubility(aliLogS(logp, v.tpsa), v.mw), logKp: potts(logp, v.mw),
      bioscore: bioavailabilityScore(rl[0].pass, isAnion(R, mol), v.tpsa), leadlike: leadlike(v.mw, logp, v.rotb),
      radar: radarAxes({ logp, mw: v.mw, tpsa: v.tpsa, esolLogS: esolS, fsp3: d.FractionCSP3, rotb: v.rotb }),
    };
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
    cache.set(key, out);
    return out;
  } finally {
    mol.delete();
    plain.delete();
  }
}
