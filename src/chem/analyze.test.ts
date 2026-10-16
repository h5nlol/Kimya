import { describe, expect, it } from 'vitest';
import type { Doc } from '../types';
import { analyze } from './analyze';
import { docToMolblock, molblockToDoc } from './molfile';
import { getRDKit, smilesToDoc } from './rdkit';
import * as M from './model';

const run = async (smiles: string) => {
  const { doc } = await smilesToDoc(smiles);
  return { doc, a: analyze(await getRDKit(), doc) };
};
const chain = (els: string[]): Doc => {
  let d = M.emptyDoc();
  const ids: number[] = [];
  els.forEach((el, i) => { const r = M.addAtom(d, el, i * 1.3, (i % 2) * 0.75); d = r.doc; ids.push(r.id); });
  for (let i = 1; i < ids.length; i++) d = M.addBond(d, ids[i - 1], ids[i]).doc;
  return d;
};

describe('molfile', () => {
  it('round-trips atoms, bonds, charges, isotopes, wedges', async () => {
    const { doc } = await smilesToDoc('C[C@@H](C(=O)[O-])[13NH3+]');
    const back = molblockToDoc(docToMolblock(doc));
    expect(back.atoms.map((a) => [a.el, a.charge, a.isotope])).toEqual(doc.atoms.map((a) => [a.el, a.charge, a.isotope]));
    expect(back.bonds.map((b) => [b.a, b.b, b.order, b.stereo])).toEqual(doc.bonds.map((b) => [b.a, b.b, b.order, b.stereo]));
    expect(doc.bonds.some((b) => b.stereo !== 'none')).toBe(true);
    expect(doc.atoms.some((a) => a.isotope === 13)).toBe(true);
    back.atoms.forEach((a, i) => { expect(a.x).toBeCloseTo(doc.atoms[i].x, 3); expect(a.y).toBeCloseTo(doc.atoms[i].y, 3); });
  });
});

describe('analyze', () => {
  it('aspirin properties', async () => {
    const { a } = await run('CC(=O)Oc1ccccc1C(=O)O');
    const p = a.props!;
    expect(a.errors).toBe(0);
    expect(p.formula).toBe('C9H8O4');
    expect(p.mw).toBeCloseTo(180.16, 2);
    expect(p.exactMw).toBeCloseTo(180.042, 2);
    expect(p.lipinski).toEqual({ pass: true, violations: [] });
    expect(p.hbd).toBe(1);
    expect(p.hba).toBe(4);
    expect(p.inchikey).toBe('BSYNRYMUTXBXSQ-UHFFFAOYSA-N');
    expect(p.inchi.startsWith('InChI=1S/C9H8O4')).toBe(true);
    expect(p.composition.map((c) => c.el)).toEqual(['C', 'H', 'O']);
    expect(p.composition[0].pct).toBeCloseTo(60.0, 0);
    expect(p.composition.reduce((s, c) => s + c.pct, 0)).toBeCloseTo(100, 6);
  });

  it('formula: charges and fragments', async () => {
    const R = await getRDKit();
    expect(analyze(R, (await smilesToDoc('[Na+].CC(=O)[O-]')).doc).props!.formula).toBe('Na+.C2H3O2–');
    expect(analyze(R, (await smilesToDoc('[NH4+]')).doc).props!.formula).toBe('H4N+');
    expect(analyze(R, (await smilesToDoc('[O-2]')).doc).props!.formula).toBe('O2–');
  });

  it('pentavalent carbon is flagged', async () => {
    const R = await getRDKit();
    const d = chain(['C', 'C', 'C']);
    let doc = d;
    for (const el of ['C', 'C', 'C']) { const r = M.addAtom(doc, el, 5, 5); doc = M.addBond(r.doc, d.atoms[1].id, r.id).doc; }
    const a = analyze(R, doc);
    expect(a.errors).toBe(1);
    expect(a.atoms.get(d.atoms[1].id)!.error).toBe(true);
    expect(a.props).toBeNull();
    expect([...a.atoms.values()].filter((x) => x.error)).toHaveLength(1);
  });

  it('two bad atoms are both flagged', async () => {
    const R = await getRDKit();
    const { doc } = await smilesToDoc('CC(C)(C)CC(C)(C)C');
    const bad = [doc.atoms[1].id, doc.atoms[5].id];
    let d = doc;
    for (const id of bad) { const r = M.addAtom(d, 'C', 9, 9); d = M.addBond(M.addAtom(r.doc, 'C', 9, 9).doc, id, r.id).doc; d = M.addBond(d, id, d.atoms[d.atoms.length - 1].id).doc; }
    const a = analyze(R, d);
    expect(a.errors).toBe(2);
    expect(bad.every((id) => a.atoms.get(id)!.error)).toBe(true);
    expect(a.props).toBeNull();
  });

  it('CIP from wedges: L-alanine S, D-alanine R, (E)- and (Z)-but-2-ene', async () => {
    const L = await run('C[C@@H](C(=O)O)N');
    expect([...L.a.atoms.values()].filter((i) => i.cip).map((i) => i.cip)).toEqual(['S']);
    const D = await run('C[C@H](C(=O)O)N');
    expect([...D.a.atoms.values()].find((i) => i.cip)!.cip).toBe('R');
    expect([...(await run('C/C=C/C')).a.bondCip.values()]).toEqual(['E']);
    expect([...(await run(String.raw`C/C=C\C`)).a.bondCip.values()]).toEqual(['Z']);
  });

  it('implicit H counts', async () => {
    const { doc, a } = await run('CCO');
    expect(a.atoms.get(doc.atoms[2].id)!.h).toBe(1);
    expect(a.atoms.get(doc.atoms[0].id)!.h).toBe(3);
    const n = await run('[NH4+]');
    expect(n.a.atoms.get(n.doc.atoms[0].id)!.h).toBe(4);
  });
});
