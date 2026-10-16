import { beforeAll, describe, expect, it } from 'vitest';
import type { Doc } from '../types';
import { analyze } from './analyze';
import { addExplicitHs, cleanDoc, docToSmiles, parseStructure, rdkitReady, removeExplicitHs } from './ops';
import { getRDKit, smilesToDoc } from './rdkit';

let R: Awaited<ReturnType<typeof getRDKit>>;
beforeAll(async () => { R = await getRDKit(); });
const cipOf = (d: Doc) => [...analyze(R, d).atoms.values()].map((i) => i.cip).filter(Boolean);
/** deterministic scramble of coordinates (ruins the layout, keeps the wedges' meaning only loosely) */
const scramble = (d: Doc): Doc => ({ ...d, atoms: d.atoms.map((a, i) => ({ ...a, x: a.x * 0.4 + Math.sin(i * 7) * 2, y: a.y * 0.4 + Math.cos(i * 5) * 2 })) });

describe('ops', () => {
  it('rdkitReady after load', () => expect(rdkitReady()).toBe(true));

  it('cleanDoc keeps atom count and the CIP of a wedge-defined centre', async () => {
    for (const [smi, cip] of [['C[C@@H](C(=O)O)N', 'S'], ['C[C@H](C(=O)O)N', 'R'], ['N[C@@H](Cc1ccccc1)C(=O)O', 'S']]) {
      const { doc } = await smilesToDoc(smi);
      const moved = { ...doc, atoms: doc.atoms.map((a, i) => ({ ...a, x: a.x + (i % 3) * 0.3 + 7, y: a.y - i * 0.2 + 3 })) };
      const out = cleanDoc(moved, [])!;
      expect(out.atoms).toHaveLength(doc.atoms.length);
      expect(out.bonds.map((b) => b.order)).toEqual(doc.bonds.map((b) => b.order));
      expect(cipOf(out), smi).toEqual([cip]);
      const mx = (d: Doc) => d.atoms.reduce((s, a) => s + a.x, 0) / d.atoms.length;
      expect(mx(out)).toBeCloseTo(mx(moved), 6);
    }
  });

  it('cleanDoc only touches the fragments containing the atoms', async () => {
    const { doc } = await smilesToDoc('CCO.CCN');
    const d = scramble(doc);
    const first = d.atoms.slice(0, 3).map((a) => a.id);
    const out = cleanDoc(d, [first[0]])!;
    expect(out.atoms.slice(3)).toEqual(d.atoms.slice(3));
    expect(out.atoms.slice(0, 3)).not.toEqual(d.atoms.slice(0, 3));
    const b = out.bonds.find((x) => x.a === first[0])!;
    const p = out.atoms.find((a) => a.id === b.a)!, q = out.atoms.find((a) => a.id === b.b)!;
    expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeCloseTo(1.5, 1);
  });

  it('cleanDoc survives a valence error', async () => {
    const { doc } = await smilesToDoc('CC(C)(C)C');
    const bad = { ...doc, atoms: [...doc.atoms, { id: 90, el: 'C', x: 9, y: 9, charge: 0 }, { id: 91, el: 'C', x: 9, y: 9, charge: 0 }], bonds: [...doc.bonds, { id: 92, a: 2, b: 90, order: 1 as const, stereo: 'none' as const }, { id: 93, a: 2, b: 91, order: 1 as const, stereo: 'none' as const }] };
    expect(cleanDoc(bad, [])!.atoms).toHaveLength(bad.atoms.length);
  });

  it('add then remove explicit H restores the atom count and the stereo', async () => {
    for (const smi of ['C[C@@H](C(=O)O)N', 'CC(=O)Oc1ccccc1C(=O)O', 'C/C=C/C']) {
      const { doc } = await smilesToDoc(smi);
      const a = analyze(R, doc);
      const withH = addExplicitHs(doc, a);
      const hs = [...a.atoms.values()].reduce((s, i) => s + i.h, 0);
      expect(withH.atoms).toHaveLength(doc.atoms.length + hs);
      expect(withH.atoms.filter((x) => x.el === 'H')).toHaveLength(hs);
      expect(analyze(R, withH).errors).toBe(0);
      expect(analyze(R, withH).props!.formula).toBe(a.props!.formula);
      const back = removeExplicitHs(withH);
      expect(back.atoms).toHaveLength(doc.atoms.length);
      expect(back.bonds).toHaveLength(doc.bonds.length);
      expect(cipOf(back)).toEqual(cipOf(doc));
      expect([...analyze(R, back).bondCip.values()]).toEqual([...a.bondCip.values()]);
    }
  });

  it('removeExplicitHs keeps stereo when the wedge was on the H', async () => {
    const { doc } = await smilesToDoc('C[C@@H](C(=O)O)N');
    const c = doc.atoms[1];
    const a = analyze(R, doc);
    const withH = addExplicitHs(doc, a);
    const h = withH.atoms.find((x) => x.el === 'H' && withH.bonds.some((b) => b.a === c.id && b.b === x.id))!;
    for (const st of ['up', 'down'] as const) {
      const d: Doc = { ...withH, bonds: withH.bonds.map((b) => (b.a === c.id && b.stereo !== 'none' ? { ...b, stereo: 'none' as const } : b.b === h.id || b.a === h.id ? { ...b, a: c.id, b: h.id, stereo: st } : b)) };
      expect(cipOf(d)).toHaveLength(1);
      expect(cipOf(removeExplicitHs(d))).toEqual(cipOf(d));
    }
  });

  it('parseStructure: SMILES, molblock, InChI, junk', async () => {
    const d = parseStructure('CC(=O)Oc1ccccc1C(=O)O aspirin')!;
    expect(d.atoms).toHaveLength(13);
    const { doc } = await smilesToDoc('C[C@@H](C(=O)O)N');
    const mb = (await import('./molfile')).docToMolblock(doc);
    const m = parseStructure(mb)!;
    expect(m.atoms).toHaveLength(6);
    expect(cipOf(m)).toEqual(['S']);
    expect(parseStructure('InChI=1S/C2H6O/c1-2-3/h3H,2H2,1H3')).toBeNull();
    expect(parseStructure('not a smiles (((')).toBeNull();
    expect(parseStructure('C(C)(C)(C)(C)C')).toBeNull();
    expect(parseStructure('  ')).toBeNull();
  });

  it('docToSmiles', async () => {
    expect(docToSmiles((await smilesToDoc('OCC')).doc)).toBe('CCO');
    expect(docToSmiles({ atoms: [], bonds: [], nextId: 1 })).toBeNull();
  });
});
