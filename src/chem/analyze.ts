// RDKit-derived facts about a Doc: implicit H, CIP (R/S, E/Z), valence errors, molecular properties.
import { useEffect, useMemo, useState } from 'react';
import type { Analysis, AtomInfo, Doc, MolProps } from '../types';
import { getRDKit, rdkitSync } from './rdkit';
import type { MainModule, Mol } from './rdkit';
import { docToMolblock } from './molfile';
import { tpsaWithSP } from './adme/tpsa';

const NO_HS = JSON.stringify({ removeHs: false }); // keep atom order = doc order

/**
 * Parse `doc` with RDKit. Atoms with valence errors are found with RDKit's own rules: get_mol fails and logs
 * "Explicit valence for atom # N ..." (0-based); that atom is swapped for a dummy and the parse retried.
 * Returns the mol (caller deletes it; null if it still fails) and the bad atom indices.
 */
export function parseWithDummies(R: MainModule, doc: Doc, removeHs = false): { mol: Mol | null; bad: Set<number> } {
  const bad = new Set<number>();
  const log = R.set_log_capture('rdApp.error');
  try {
    for (let i = 0; i <= doc.atoms.length; i++) {
      log?.clear_buffer();
      const mol = R.get_mol(docToMolblock(doc, bad), removeHs ? '{}' : NO_HS);
      if (mol) return { mol, bad };
      const before = bad.size;
      for (const m of (log?.get_buffer() ?? '').matchAll(/Explicit valence for atom # (\d+)/g)) bad.add(+m[1]);
      if (bad.size === before) break; // failure RDKit did not pin on an atom
    }
    return { mol: null, bad };
  } finally {
    log?.delete();
  }
}

/** Hill order: C, H first, then alphabetical; without carbon everything is alphabetical. */
const hill = (counts: Map<string, number>) => {
  const els = [...counts.keys()].sort((x, y) => x.localeCompare(y));
  return counts.has('C') ? ['C', ...(counts.has('H') ? ['H'] : []), ...els.filter((e) => e !== 'C' && e !== 'H')] : els;
};
const chargeSuffix = (c: number) => (c === 0 ? '' : c > 0 ? (c === 1 ? '+' : `${c}+`) : c === -1 ? '–' : `${-c}–`);

const masses = new Map<string, number>();
/** Standard atomic weight of an element, read from RDKit (amw of the bare atom), cached. */
function atomicWeight(R: MainModule, el: string): number {
  let w = masses.get(el);
  if (w === undefined) {
    const m = R.get_mol(`[${el}]`, NO_HS);
    w = m ? (JSON.parse(m.get_descriptors()).amw as number) : 0;
    m?.delete();
    masses.set(el, w);
  }
  return w;
}

/** Connected components of the doc as lists of atom indices, in order of first atom. */
export function fragments(doc: Doc): number[][] {
  const idx = new Map(doc.atoms.map((a, i) => [a.id, i]));
  const parent = doc.atoms.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (const b of doc.bonds) {
    const p = idx.get(b.a), q = idx.get(b.b);
    if (p !== undefined && q !== undefined) parent[find(p)] = find(q);
  }
  const groups = new Map<number, number[]>();
  doc.atoms.forEach((_, i) => (groups.get(find(i)) ?? groups.set(find(i), []).get(find(i))!).push(i));
  return [...groups.values()];
}

function propsOf(R: MainModule, doc: Doc, h: number[]): MolProps | null {
  const mol = R.get_mol(docToMolblock(doc)); // default: plain H atoms folded into their neighbour
  if (!mol) return null;
  try {
    const d = JSON.parse(mol.get_descriptors()) as Record<string, number>;
    const total = new Map<string, number>();
    const parts = fragments(doc).map((frag) => {
      const c = new Map<string, number>();
      let q = 0;
      for (const i of frag) {
        const a = doc.atoms[i];
        q += a.charge;
        if (a.el !== '*') c.set(a.el, (c.get(a.el) ?? 0) + 1);
        if (h[i]) c.set('H', (c.get('H') ?? 0) + h[i]);
      }
      for (const [e, n] of c) total.set(e, (total.get(e) ?? 0) + n);
      return hill(c).map((e) => e + (c.get(e)! > 1 ? c.get(e) : '')).join('') + chargeSuffix(q);
    });
    const wsum = [...total].reduce((s, [e, n]) => s + n * atomicWeight(R, e), 0);
    const mw = d.amw, hbd = d.lipinskiHBD, hba = d.lipinskiHBA, clogp = d.CrippenClogP;
    const violations = [mw > 500 && 'MW > 500', clogp > 5 && 'cLogP > 5', hbd > 5 && 'HBD > 5', hba > 10 && 'HBA > 10'].filter(Boolean) as string[];
    const inchi = mol.get_inchi();
    return {
      formula: parts.join('.'), mw, exactMw: d.exactmw,
      composition: hill(total).map((el) => ({ el, pct: wsum ? (total.get(el)! * atomicWeight(R, el) * 100) / wsum : 0 })),
      clogp, tpsa: tpsaWithSP(R, mol, d.tpsa), hbd, hba, rotb: d.NumRotatableBonds,
      lipinski: { pass: violations.length <= 1, violations },
      smiles: mol.get_smiles(), inchi, inchikey: inchi ? R.get_inchikey_for_inchi(inchi) : '',
    };
  } finally {
    mol.delete();
  }
}

/** Analysis of `doc`; chirality comes from the 2D wedges (molblock with coords), valence/H/CIP/descriptors from RDKit. */
export function analyze(R: MainModule, doc: Doc): Analysis {
  const out: Analysis = { atoms: new Map(), bondCip: new Map(), errors: 0, props: null };
  if (!doc.atoms.length) return out;
  const { mol, bad } = parseWithDummies(R, doc);
  out.errors = bad.size || (mol ? 0 : 1);
  const h = doc.atoms.map(() => 0);
  if (mol) {
    try {
      const j = JSON.parse(mol.get_json()).molecules[0] as { atoms: { impHs?: number }[] };
      j.atoms.forEach((a, i) => { h[i] = a.impHs ?? 0; });
      const tags = JSON.parse(mol.get_stereo_tags()) as { CIP_atoms: [number, string][]; CIP_bonds: [number, number, string][] };
      const cip = new Map<number, 'R' | 'S'>();
      for (const [i, t] of tags.CIP_atoms) if (/^\((R|S)\)$/.test(t)) cip.set(i, t[1] as 'R' | 'S');
      doc.atoms.forEach((a, i) => {
        const info: AtomInfo = { h: bad.has(i) ? 0 : h[i], error: bad.has(i) };
        const c = cip.get(i);
        if (c) info.cip = c;
        out.atoms.set(a.id, info);
      });
      const at = new Map(doc.atoms.map((a, i) => [a.id, i]));
      const pair = new Map(doc.bonds.map((b) => [`${at.get(b.a)},${at.get(b.b)}`, b.id]));
      for (const [p, q, t] of tags.CIP_bonds) {
        const id = pair.get(`${p},${q}`) ?? pair.get(`${q},${p}`);
        if (id !== undefined && /^\((E|Z)\)$/.test(t)) out.bondCip.set(id, t[1] as 'E' | 'Z');
      }
    } finally {
      mol.delete();
    }
  } else {
    doc.atoms.forEach((a, i) => out.atoms.set(a.id, { h: 0, error: bad.has(i) }));
  }
  if (out.errors === 0) out.props = propsOf(R, doc, h);
  return out;
}

/** Analysis for `doc`, recomputed when it changes; null until RDKit has loaded (loading starts on first use). */
export function useAnalysis(doc: Doc): Analysis | null {
  const [R, setR] = useState(rdkitSync);
  useEffect(() => {
    if (!R) getRDKit().then(setR, () => {});
  }, [R]);
  return useMemo(() => {
    if (!R) return null;
    try { return analyze(R, doc); } catch { return null; }
  }, [R, doc]);
}
