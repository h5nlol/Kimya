import { describe, expect, it } from 'vitest';
import * as M from './model';

const two = () => {
  const a = M.addAtom(M.emptyDoc(), 'C', 0, 0);
  const b = M.addAtom(a.doc, 'O', 1.5, 0);
  const bond = M.addBond(b.doc, a.id, b.id);
  return { doc: bond.doc, a: a.id, b: b.id, bond: bond.id };
};

describe('model', () => {
  it('adds atoms and bonds with unique ids, no duplicate bonds', () => {
    const { doc, a, b, bond } = two();
    expect(new Set([a, b, bond]).size).toBe(3);
    const again = M.addBond(doc, b, a);
    expect(again.id).toBe(bond);
    expect(again.doc.bonds).toHaveLength(1);
    expect(M.addBond(doc, a, a).id).toBe(-1);
  });

  it('deleting an atom removes its bonds; deleting a bond keeps atoms', () => {
    const { doc, a, bond } = two();
    const d1 = M.deleteAtoms(doc, [a]);
    expect(d1.atoms).toHaveLength(1);
    expect(d1.bonds).toHaveLength(0);
    const d2 = M.deleteBonds(doc, [bond]);
    expect(d2.atoms).toHaveLength(2);
    expect(d2.bonds).toHaveLength(0);
  });

  it('cycles bond order 1→2→3→1 and resets stereo', () => {
    const { doc, bond } = two();
    let d = M.setStereo(doc, bond, 'up');
    d = M.cycleBondOrder(d, bond);
    expect(d.bonds[0]).toMatchObject({ order: 2, stereo: 'none' });
    d = M.cycleBondOrder(M.cycleBondOrder(d, bond), bond);
    expect(d.bonds[0].order).toBe(1);
  });

  it('same stereo twice flips direction', () => {
    const { doc, a, b, bond } = two();
    const d1 = M.setStereo(doc, bond, 'up');
    expect(d1.bonds[0]).toMatchObject({ stereo: 'up', a, b });
    const d2 = M.setStereo(d1, bond, 'up');
    expect(d2.bonds[0]).toMatchObject({ stereo: 'up', a: b, b: a });
  });

  it('charge, element, translate', () => {
    const { doc, a } = two();
    expect(M.changeCharge(doc, a, 1).atoms[0].charge).toBe(1);
    expect(M.setElement(doc, a, 'N').atoms[0].el).toBe('N');
    expect(M.translateAtoms(doc, [a], 1, 2).atoms[0]).toMatchObject({ x: 1, y: 2 });
  });

  it('subDoc keeps only internal bonds; mergeDoc remaps ids', () => {
    const { doc, a, b } = two();
    const c = M.addAtom(doc, 'N', 3, 0);
    const d = M.addBond(c.doc, b, c.id);
    expect(M.subDoc(d.doc, [a, b]).bonds).toHaveLength(1);
    expect(M.subDoc(d.doc, [a, c.id]).bonds).toHaveLength(0);
    const frag = M.subDoc(d.doc, [a, b]);
    const r = M.mergeDoc(d.doc, frag, 5, 5);
    expect(r.doc.atoms).toHaveLength(5);
    const newBond = r.doc.bonds.find((x) => x.id === r.bondIds[0])!;
    expect(r.atomIds).toContain(newBond.a);
    expect(r.atomIds).toContain(newBond.b);
    expect(r.doc.atoms.find((x) => x.id === r.atomIds[0])).toMatchObject({ x: 5, y: 5 });
    expect(new Set(r.doc.atoms.map((x) => x.id)).size).toBe(5);
  });

  it('mergeAtoms rewires bonds and drops dupes/self-bonds', () => {
    const { doc, a, b } = two();
    const c = M.addAtom(doc, 'N', 3, 0);
    const d = M.addBond(c.doc, b, c.id).doc;
    const e = M.addBond(d, a, c.id).doc; // triangle a-b, b-c, a-c
    const m = M.mergeAtoms(e, c.id, a); // c → a: b-c becomes b-a (dupe of a-b), a-c self-bond
    expect(m.atoms.map((x) => x.id)).toEqual([a, b]);
    expect(m.bonds).toHaveLength(1);
  });
});
