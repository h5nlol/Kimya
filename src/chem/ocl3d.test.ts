import { beforeAll, describe, expect, it } from 'vitest';
import type { Doc, Mol3D } from '../types';
import { analyze } from './analyze';
import { docToMolblock } from './molfile';
import { molblockTo3D, registerOclResources } from './ocl3d';
import { getRDKit, smilesToDoc } from './rdkit';

beforeAll(() => registerOclResources('nodejs'));

const embed = (doc: Doc): Mol3D => molblockTo3D(docToMolblock(doc), doc.atoms.map((a) => a.id));
const dist = (m: Mol3D, i: number, j: number) => Math.hypot(m.atoms[i].x - m.atoms[j].x, m.atoms[i].y - m.atoms[j].y, m.atoms[i].z - m.atoms[j].z);

/** det[(N-c),(COOH-c),(CH3-c)] for alanine's stereocentre; > 0 ⇔ N→COOH→CH3 counter-clockwise seen with H away ⇔ (S). */
function alanineVolume(m: Mol3D, doc: Doc): number {
  const el = (i: number) => doc.atoms[i].el;
  const c = doc.atoms.findIndex((_, i) => el(i) === 'C' && m.bonds.filter((b) => b.a === i || b.b === i).length === 4);
  const nb = m.bonds.filter((b) => b.a === c || b.b === c).map((b) => (b.a === c ? b.b : b.a));
  const N = nb.find((i) => m.atoms[i].el === 'N')!;
  const carboxyl = nb.find((i) => m.atoms[i].el === 'C' && m.bonds.some((b) => (b.a === i || b.b === i) && m.atoms[b.a === i ? b.b : b.a].el === 'O'))!;
  const me = nb.find((i) => m.atoms[i].el === 'C' && i !== carboxyl)!;
  const v = (i: number) => [m.atoms[i].x - m.atoms[c].x, m.atoms[i].y - m.atoms[c].y, m.atoms[i].z - m.atoms[c].z];
  const [a, b, d] = [v(N), v(carboxyl), v(me)];
  return a[0] * (b[1] * d[2] - b[2] * d[1]) - a[1] * (b[0] * d[2] - b[2] * d[0]) + a[2] * (b[0] * d[1] - b[1] * d[0]);
}

describe('molblockTo3D', () => {
  it('aspirin: 21 atoms, ids kept in order, sane C-C bonds', async () => {
    const { doc } = await smilesToDoc('CC(=O)Oc1ccccc1C(=O)O');
    const m = embed(doc);
    expect(m.atoms).toHaveLength(21);
    expect(m.atoms.slice(0, 13).map((a) => a.id)).toEqual(doc.atoms.map((a) => a.id));
    expect(m.atoms.slice(0, 13).map((a) => a.el)).toEqual(doc.atoms.map((a) => a.el));
    expect(m.atoms.slice(13).every((a) => a.id === null && a.el === 'H')).toBe(true);
    const cc = m.bonds.filter((b) => m.atoms[b.a].el === 'C' && m.atoms[b.b].el === 'C');
    expect(cc.length).toBeGreaterThan(6);
    for (const b of cc) expect(dist(m, b.a, b.b)).toBeGreaterThan(1.35), expect(dist(m, b.a, b.b)).toBeLessThan(1.55);
    expect(m.bonds).toHaveLength(21); // 13 heavy-atom bonds - 0 + 8 C-H/O-H
    const cx = m.atoms.reduce((s, a) => s + a.x, 0) / 21;
    expect(Math.abs(cx)).toBeLessThan(1e-6);
  });

  it('L-alanine / D-alanine keep chirality from the 2D wedges', async () => {
    const R = await getRDKit();
    const L = (await smilesToDoc('N[C@@H](C)C(=O)O')).doc;
    const D = (await smilesToDoc('N[C@H](C)C(=O)O')).doc;
    const cipL = [...analyze(R, L).atoms.values()].find((a) => a.cip)!.cip;
    const cipD = [...analyze(R, D).atoms.values()].find((a) => a.cip)!.cip;
    expect([cipL, cipD]).toEqual(['S', 'R']);
    const vL = alanineVolume(embed(L), L), vD = alanineVolume(embed(D), D);
    expect(vL * vD).toBeLessThan(0);
    expect(vL).toBeGreaterThan(0); // (S)
  });

  it('salt: fragments laid apart, ion order preserved', async () => {
    const { doc } = await smilesToDoc('[Na+].CC(=O)[O-]');
    const m = embed(doc);
    expect(m.atoms.slice(0, 5).map((a) => a.el)).toEqual(['Na', 'C', 'C', 'O', 'O']);
    for (let i = 1; i < m.atoms.length; i++) expect(dist(m, 0, i)).toBeGreaterThan(2.5);
  });

  it('valence errors are reported', () => {
    const doc: Doc = {
      atoms: [{ id: 1, el: 'C', x: 0, y: 0, charge: 0 }, ...[2, 3, 4, 5, 6].map((id) => ({ id, el: 'C', x: id, y: id % 2, charge: 0 }))],
      bonds: [2, 3, 4, 5, 6].map((id) => ({ id: 10 + id, a: 1, b: id, order: 1 as const, stereo: 'none' as const })),
      nextId: 20,
    };
    expect(() => embed(doc)).toThrow('valence');
  });
});
