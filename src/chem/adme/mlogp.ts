// MLOGP: Moriguchi et al., Chem Pharm Bull 1992, 40, 127 (Table II definitions, Eq. 4) and 1994, 42, 976 (22 drugs with hand-assigned terms, Table I).
// Coefficients are Eq. 4 of the 1992 paper (read from the J-STAGE scan; note BLM is +0.773, not minus).
//   MLOGP = 1.244 CX^0.6 − 1.017 NO^0.9 + 0.406 PRX − 0.145 UB^0.8 + 0.511 HB + 0.268 POL − 2.215 AMP
//           + 0.912 ALK − 0.392 RNG − 3.684 QN + 0.474 NO2 + 1.582 NCS + 0.773 BLM − 1.041
// The term definitions are in the paper only as one-line descriptions. Where those are ambiguous the implementation is fitted so that
// all seven counts printed in the 1994 Table I (CX, NO, PRX, UB, POL, RNG, NO2) are reproduced for its 22 drugs (see mlogp tests, research/adme-v2.md).
import type { Doc } from '../../types';
import type { MainModule, Mol } from '../rdkit';
import { molblockToDoc } from '../molfile';

export type MlogpTerms = { CX: number; NO: number; PRX: number; UB: number; HB: number; POL: number; AMP: number; ALK: number; RNG: number; QN: number; NO2: number; NCS: number; BLM: number };

const CX_WEIGHT: Record<string, number> = { C: 1, F: 0.5, Cl: 1, Br: 1.5, I: 2 };

const SMARTS = {
  nitro: '[NX3;$([N+](=O)[O-]),$(N(=O)=O)](~[OX1])~[OX1]', // all three atoms; N first
  carboxamideN: '[#7X3][CX3]=[OX1]', // one match per N–C(=O) link (a urea carbon gives two)
  sulfonamideN: '[#7X3]S(=O)=O',
  quat: '[NX4+;H0;!$([N+][O-])]',
  nOxide: '[#7+][#8-]', // nitro groups are filtered out afterwards
  isothiocyanate: '[#7X2]=[#6X2]=[#16X1]',
  thiocyanate: '[#16X2][#6X2]#[#7X1]',
  betaLactam: 'O=[#6]1[#6][#6][#7]1',
  aromatic: '[a]',
  // HB: ortho OH with C=O, OH with NH2, NH2 with COOH; 8-OH/NH2 in quinolines, 5/8-OH/NH2 in quinoxalines (paper, Table II). o-Nitrophenol is added ("etc.").
  hb: [
    '[OX2H]c:c[CX3]=[OX1]',
    '[OX2H]c:c[$([N+](=O)[O-]),$(N(=O)=O)]',
    '[OX2H]c:c[NX3;H2]',
    '[NX3;H2]c:c[CX3](=[OX1])[OX2H]',
    '[$([OX2H]),$([NX3;H2])]c1cccc2cccnc12',
    '[$([OX2H]),$([NX3;H2])]c1cccc2nccnc12',
  ],
  // AMP: alpha-amino acid 1.0; aminobenzoic acid (NH2) or pyridinecarboxylic acid 0.5
  alphaAminoAcid: '[NX3;H2,H1;!$(NC=O);!$(N-a)]-[CX4]-C(=O)[OH]',
  aminoBenzoic: [
    '[NX3;H2]-c1ccc(cc1)C(=O)[OH]',
    '[NX3;H2]-c1c(cccc1)C(=O)[OH]',
    '[NX3;H2]-c1cc(ccc1)C(=O)[OH]',
  ],
  pyridineAcid: '[OH]C(=O)[c;$(c1ncccc1),$(c1cnccc1),$(c1ccncc1)]',
};

const qcache = new Map<string, Mol>();
/** All matches (atom index lists) of a SMARTS in `mol`. Queries are parsed once for the session. */
export function matches(R: MainModule, mol: Mol, smarts: string): number[][] {
  let q = qcache.get(smarts);
  if (!q) {
    const p = R.get_qmol(smarts);
    if (!p) throw new Error(`Bad SMARTS: ${smarts}`);
    qcache.set(smarts, (q = p));
  }
  const r = JSON.parse(mol.get_substruct_matches(q)) as { atoms: number[] }[] | Record<string, never>; // "{}" when nothing matches
  return Array.isArray(r) ? r.map((m) => m.atoms) : [];
}

/** Smallest set of smallest rings (atom lists): Horton candidates (shortest cycles through each root) reduced to an independent set over GF(2). */
export function smallestRings(n: number, edges: [number, number][]): number[][] {
  const adj: number[][] = Array.from({ length: n }, () => []);
  const eid = new Map<number, number>();
  edges.forEach(([a, b], k) => { adj[a].push(b); adj[b].push(a); eid.set(a * n + b, k); eid.set(b * n + a, k); });
  const seen = new Array<boolean>(n).fill(false);
  let comps = 0;
  for (let s = 0; s < n; s++) {
    if (seen[s]) continue;
    comps++;
    const st = [s]; seen[s] = true;
    while (st.length) for (const w of adj[st.pop()!]) if (!seen[w]) { seen[w] = true; st.push(w); }
  }
  const mu = edges.length - n + comps;
  if (mu <= 0) return [];
  const cands = new Map<string, { atoms: number[]; mask: bigint }>();
  for (let v = 0; v < n; v++) {
    const par = new Array<number>(n).fill(-2);
    par[v] = -1;
    const q = [v];
    for (let h = 0; h < q.length; h++) for (const w of adj[q[h]]) if (par[w] === -2) { par[w] = q[h]; q.push(w); }
    const path = (x: number) => { const p: number[] = []; for (let c = x; c !== -1; c = par[c]) p.push(c); return p; }; // x … v
    for (const [x, y] of edges) {
      if (par[x] === -2 || par[y] === -2 || par[x] === y || par[y] === x) continue; // unreachable, or a tree edge
      const px = path(x), py = path(y);
      const inX = new Set(px);
      if (py.some((a) => a !== v && inX.has(a))) continue; // paths must only meet at the root
      const atoms = [...px.reverse(), ...path(y).slice(0, -1)];
      let mask = 0n; // the cycle as an edge set: v…x, the edge x–y, y…v
      for (let i = 0; i < atoms.length; i++) mask ^= 1n << BigInt(eid.get(atoms[i] * n + atoms[(i + 1) % atoms.length])!);
      const key = mask.toString(16);
      if (!cands.has(key)) cands.set(key, { atoms, mask });
    }
  }
  const sorted = [...cands.values()].sort((a, b) => a.atoms.length - b.atoms.length);
  const basis = new Map<number, bigint>(); // highest bit → vector
  const out: number[][] = [];
  for (const c of sorted) {
    let x = c.mask;
    while (x !== 0n) {
      const hb = x.toString(2).length;
      const b = basis.get(hb);
      if (b === undefined) { basis.set(hb, x); out.push(c.atoms); break; }
      x ^= b;
    }
    if (out.length === mu) break;
  }
  return out;
}

/** The 13 Moriguchi terms for a molecule (RDKit `mol` with implicit H) whose molblock is `doc`. `_numRings` is accepted for compatibility and unused. */
export function mlogpTerms(R: MainModule, mol: Mol, doc: Doc, _numRings?: number): MlogpTerms {
  const n = doc.atoms.length;
  const idx = new Map(doc.atoms.map((a, i) => [a.id, i]));
  const el = doc.atoms.map((a) => a.el);
  const bonds = doc.bonds.map((b) => ({ a: idx.get(b.a)!, b: idx.get(b.b)!, order: b.order }));
  const nbr: number[][] = Array.from({ length: n }, () => []);
  const hasDouble = new Array<boolean>(n).fill(false);
  for (const b of bonds) {
    nbr[b.a].push(b.b); nbr[b.b].push(b.a);
    if (b.order === 2) { hasDouble[b.a] = true; hasDouble[b.b] = true; }
  }
  const m = (s: string) => matches(R, mol, s);
  const arom = new Set(m(SMARTS.aromatic).map((x) => x[0]));
  const isNO = (i: number) => el[i] === 'N' || el[i] === 'O';

  // CX, NO
  const CX = el.reduce((s, e) => s + (CX_WEIGHT[e] ?? 0), 0);
  const NO = el.filter((e) => e === 'N' || e === 'O').length;

  // PRX: N/O–N/O bond 2; N/O–A–N/O (A = C, S, P) 1 per pair, +1 for a carbon with a double bond (acid, ester, amide, amidine, aromatic N–C–N);
  // −1 per amide N–C(=O) link and per sulfonamide N–S link.
  let PRX = 0;
  for (const b of bonds) if (isNO(b.a) && isNO(b.b)) PRX += 2;
  for (let a = 0; a < n; a++) {
    if (!['C', 'S', 'P'].includes(el[a])) continue;
    const xs = nbr[a].filter(isNO);
    const pairs = (xs.length * (xs.length - 1)) / 2;
    PRX += pairs;
    // aromatic carbon: by Kekulé form the double bond could sit on either side, so ask for two ring heteroatoms instead (imidazole C2, pyrimidine C2)
    const unsaturated = arom.has(a) ? xs.filter((x) => arom.has(x)).length >= 2 : hasDouble[a];
    if (pairs > 0 && el[a] === 'C' && unsaturated) PRX += 1;
  }
  PRX -= m(SMARTS.carboxamideN).length + m(SMARTS.sulfonamideN).length;

  // UB: multiple bonds (aromatic rings count their Kekulé double bonds, a triple bond counts 1), semi-polar bonds (N-oxide, sulfoxide); not those of nitro groups
  const nitro = m(SMARTS.nitro);
  const inNitro = (a: number, b: number) => nitro.some((t) => t.includes(a) && t.includes(b));
  const semiPolar = (a: number, b: number) => {
    const [p, q] = doc.atoms[a].charge > 0 && doc.atoms[b].charge < 0 ? [a, b] : [b, a];
    return doc.atoms[p].charge > 0 && doc.atoms[q].charge < 0 && el[q] === 'O' && ['N', 'S', 'P'].includes(el[p]);
  };
  const UB = bonds.filter((b) => !inNitro(b.a, b.b) && (b.order > 1 || (b.order === 1 && semiPolar(b.a, b.b)))).length;

  // Rings: benzene and rings condensed to it are free when they are aromatic, hydrocarbon, or conjugated hetero rings without sp3 carbon (phenothiazine, benzothiadiazine)
  const rings = smallestRings(n, bonds.map((b): [number, number] => [b.a, b.b]));
  const isBenzene = (r: number[]) => r.length === 6 && r.every((i) => el[i] === 'C' && arom.has(i));
  const sp2Hetero = (r: number[]) =>
    r.some((i) => el[i] !== 'C') && r.some((i) => !arom.has(i)) && r.every((i) => el[i] !== 'C' || arom.has(i) || hasDouble[i] || bonds.some((b) => b.order === 3 && (b.a === i || b.b === i)));
  const free = rings.map(isBenzene);
  for (let changed = true; changed;) {
    changed = false;
    rings.forEach((r, k) => {
      if (free[k] || !(r.every((i) => arom.has(i)) || r.every((i) => el[i] === 'C') || sp2Hetero(r))) return;
      if (rings.some((o, j) => free[j] && o.filter((i) => r.includes(i)).length >= 2)) { free[k] = true; changed = true; }
    });
  }
  const RNG = free.some((f) => !f) ? 1 : 0;
  const conjugatedRingAtoms = new Set(rings.filter((r, k) => free[k] && !r.every((i) => arom.has(i)) && !r.every((i) => el[i] === 'C')).flat());

  // POL: aromatic substituents (not Ar–CX2– (sp3 carbon with at most one non-C/H neighbour besides the ring) and not Ar–CX=C<), at most 4
  const polarSubstituent = (i: number, j: number) => {
    if (el[j] !== 'C') return true;
    const others = nbr[j].filter((k) => k !== i);
    const orderOf = (k: number) => bonds.find((b) => (b.a === j && b.b === k) || (b.b === j && b.a === k))!.order;
    const hetero = (ks: number[]) => ks.filter((k) => el[k] !== 'C').length;
    if (others.every((k) => orderOf(k) === 1)) return hetero(others) > 1; // CX2–
    const dbl = others.filter((k) => orderOf(k) === 2 && el[k] === 'C');
    if (dbl.length === 1 && hetero(others.filter((k) => k !== dbl[0])) === 0) return false; // CX=C<
    return true;
  };
  let POL = 0;
  for (const i of arom) {
    for (const j of nbr[i]) {
      if (arom.has(j) || conjugatedRingAtoms.has(j)) continue;
      if (polarSubstituent(i, j)) POL++;
    }
  }
  POL = Math.min(POL, 4);

  const HB = SMARTS.hb.some((s) => m(s).length) ? 1 : 0;
  const AMP = m(SMARTS.alphaAminoAcid).length ? 1 : SMARTS.aminoBenzoic.some((s) => m(s).length) || m(SMARTS.pyridineAcid).length ? 0.5 : 0;
  const hydrocarbon = el.every((e) => e === 'C');
  const ALK = hydrocarbon && arom.size === 0 && UB <= 1 && !bonds.some((b) => b.order === 3) ? 1 : 0; // alkane, alkene, cycloalkane, cycloalkene
  const QN = m(SMARTS.quat).length ? 1 : m(SMARTS.nOxide).some((t) => !nitro.some((x) => x.includes(t[0]))) ? 0.5 : 0;
  const NCS = m(SMARTS.isothiocyanate).length ? 1 : m(SMARTS.thiocyanate).length ? 0.5 : 0;

  return { CX, NO, PRX, UB, HB, POL, AMP, ALK, RNG, QN, NO2: nitro.length, NCS, BLM: m(SMARTS.betaLactam).length ? 1 : 0 };
}

export function mlogpFromTerms(t: MlogpTerms): number {
  return 1.244 * t.CX ** 0.6 - 1.017 * t.NO ** 0.9 + 0.406 * t.PRX - 0.145 * t.UB ** 0.8 + 0.511 * t.HB + 0.268 * t.POL - 2.215 * t.AMP
    + 0.912 * t.ALK - 0.392 * t.RNG - 3.684 * t.QN + 0.474 * t.NO2 + 1.582 * t.NCS + 0.773 * t.BLM - 1.041;
}

/** MLOGP of an RDKit molecule (implicit H; the molblock RDKit writes is Kekulé). */
export function mlogp(R: MainModule, mol: Mol, _numRings?: number): number {
  return mlogpFromTerms(mlogpTerms(R, mol, molblockToDoc(mol.get_molblock())));
}
