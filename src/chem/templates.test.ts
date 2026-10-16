import { describe, expect, it } from 'vitest';
import { BOND_LEN } from '../types';
import type { Doc } from '../types';
import * as M from './model';
import { RADICALS, RINGS, TEMPLATE_GROUPS, loadFragment } from './fragments';
import { smilesToDoc } from './rdkit';
import { chainPoints, ringPolygon } from '../sketcher/geometry';

const benzene = RINGS[0], cyclohexane = RINGS[1];
const doubles = (d: Doc) => d.bonds.filter((b) => b.order === 2).length;
const maxDoublesPerAtom = (d: Doc) => {
  const c = new Map<number, number>();
  for (const b of d.bonds) if (b.order === 2) { c.set(b.a, (c.get(b.a) ?? 0) + 1); c.set(b.b, (c.get(b.b) ?? 0) + 1); }
  return Math.max(0, ...c.values());
};

describe('RDKit fragments', () => {
  it('every radical parses with exactly one dummy', async () => {
    for (const r of RADICALS) {
      const { doc, dummy } = await smilesToDoc(r.smiles);
      expect(doc.atoms.length, r.name).toBeGreaterThan(1);
      expect(doc.atoms.filter((a) => a.el === '*'), r.name).toHaveLength(1);
      expect(dummy, r.name).not.toBeNull();
    }
  }, 60_000);

  it('every template parses', async () => {
    expect(TEMPLATE_GROUPS.flatMap((g) => g.items)).toHaveLength(36);
    for (const g of TEMPLATE_GROUPS) for (const t of g.items) {
      const { doc, dummy } = await smilesToDoc(t.smiles);
      expect(doc.atoms.length, t.name).toBeGreaterThanOrEqual(1);
      expect(dummy, t.name).toBeNull();
    }
  }, 60_000);

  it('converts coords: bond length, centring, kekulé, charges, wedges', async () => {
    const { doc } = await smilesToDoc('c1ccccc1');
    expect(doc.atoms).toHaveLength(6);
    expect(doc.bonds.filter((b) => b.order === 2)).toHaveLength(3);
    for (const b of doc.bonds) {
      const p = doc.atoms.find((a) => a.id === b.a)!, q = doc.atoms.find((a) => a.id === b.b)!;
      expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeCloseTo(BOND_LEN, 3);
    }
    const nitro = (await smilesToDoc('C[N+](=O)[O-]')).doc;
    expect(nitro.atoms.map((a) => a.charge).sort()).toEqual([-1, 0, 1, 0].sort());
    const ala = (await smilesToDoc('N[C@@H](C)C(=O)O')).doc;
    expect(ala.bonds.some((b) => b.stereo === 'up' || b.stereo === 'down')).toBe(true);
  });

  it('loadFragment: radical loses its dummy, attach set, cached', async () => {
    const t = await loadFragment(RADICALS[6]); // OH
    expect(t.kind === 'frag' && t.attach !== null && t.doc.atoms.length === 1).toBe(true);
    expect(await loadFragment(RADICALS[6])).toBe(t);
    const ph = await loadFragment(RADICALS[4]);
    expect(ph.kind === 'frag' && ph.doc.atoms.length === 6).toBe(true);
  });

  it('attachFrag puts the attach atom one bond from the host, pointing away', async () => {
    const t = await loadFragment(RADICALS[4]);
    if (t.kind !== 'frag') throw new Error();
    const host = M.addAtom(M.emptyDoc(), 'C', 0, 0);
    const d = M.attachFrag(host.doc, t, host.id, { x: 0, y: 0 });
    expect(d.atoms).toHaveLength(7);
    expect(d.bonds).toHaveLength(7);
    const link = d.bonds.find((b) => b.a === host.id || b.b === host.id)!;
    const other = d.atoms.find((a) => a.id === (link.a === host.id ? link.b : link.a))!;
    expect(Math.hypot(other.x, other.y)).toBeCloseTo(BOND_LEN, 6);
    // ring centre is further from the host than the attach atom
    const ring = d.atoms.filter((a) => a.id !== host.id);
    const cx = ring.reduce((s, a) => s + a.x, 0) / 6, cy = ring.reduce((s, a) => s + a.y, 0) / 6;
    expect(Math.hypot(cx, cy)).toBeGreaterThan(BOND_LEN);
  });
});

describe('ring placement', () => {
  const empty = M.emptyDoc();

  it('ringPolygon side = BOND_LEN', () => {
    for (const n of [3, 4, 5, 6, 7]) {
      const p = ringPolygon(n, { x: 3, y: -2 }, 17);
      expect(p).toHaveLength(n);
      expect(Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y)).toBeCloseTo(BOND_LEN, 9);
    }
  });

  it('free benzene: 6 atoms, 6 bonds, 3 doubles; cyclohexane none', () => {
    const d = M.placeRingFree(empty, benzene, { x: 0, y: 0 }, 0).doc;
    expect([d.atoms.length, d.bonds.length, doubles(d)]).toEqual([6, 6, 3]);
    expect(doubles(M.placeRingFree(empty, cyclohexane, { x: 0, y: 0 }).doc)).toBe(0);
  });

  it('fuse benzene on any benzene bond → naphthalene', () => {
    const b = M.placeRingFree(empty, benzene, { x: 0, y: 0 }).doc;
    for (const bond of b.bonds) {
      const d = M.fuseRing(b, benzene, bond.id).doc;
      expect([d.atoms.length, d.bonds.length, doubles(d)], `bond ${bond.id}`).toEqual([10, 11, 5]);
      expect(maxDoublesPerAtom(d)).toBe(1);
      // the new ring is on the far side: no overlapping atoms
      for (const p of d.atoms) for (const q of d.atoms) if (p.id < q.id) expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThan(1);
    }
  });

  it('fusing a third ring onto naphthalene avoids the existing rings', () => {
    let d = M.placeRingFree(empty, benzene, { x: 0, y: 0 }).doc;
    d = M.fuseRing(d, benzene, d.bonds[0].id).doc;
    const free = d.bonds.find((b) => d.bonds.filter((x) => x.a === b.a || x.b === b.a).length === 2 && d.bonds.filter((x) => x.a === b.b || x.b === b.b).length === 2)!;
    const e = M.fuseRing(d, benzene, free.id).doc;
    expect(e.atoms).toHaveLength(14);
    expect(maxDoublesPerAtom(e)).toBe(1);
  });

  it('spiro shares one atom', () => {
    const c = M.placeRingFree(empty, cyclohexane, { x: 0, y: 0 }).doc;
    const d = M.attachRing(c, cyclohexane, c.atoms[0].id, true).doc;
    expect([d.atoms.length, d.bonds.length]).toEqual([11, 12]);
  });

  it('attachRing adds one extra bond and a full ring', () => {
    const c = M.placeRingFree(empty, cyclohexane, { x: 0, y: 0 }).doc;
    const d = M.attachRing(c, benzene, c.atoms[0].id, false).doc;
    expect([d.atoms.length, d.bonds.length, doubles(d)]).toEqual([12, 13, 3]);
    const lone = M.addAtom(empty, 'C', 0, 0);
    const e = M.attachRing(lone.doc, cyclohexane, lone.id, false).doc;
    expect([e.atoms.length, e.bonds.length]).toEqual([7, 7]);
  });

  it('ring closure merges coincident atoms', () => {
    const a = M.placeRingFree(empty, cyclohexane, { x: 0, y: 0 }).doc;
    const b = M.placeRingFree(a, cyclohexane, { x: 0, y: 0 }).doc; // exactly on top
    expect([b.atoms.length, b.bonds.length]).toEqual([6, 6]);
  });
});

describe('chain, flip, rotate', () => {
  it('chainPoints bond count and zigzag', () => {
    const step = BOND_LEN * Math.cos(Math.PI / 6);
    expect(chainPoints({ x: 0, y: 0 }, { x: 5 * step, y: 0 })).toHaveLength(6);
    expect(chainPoints({ x: 0, y: 0 }, { x: 0.1, y: 0 })).toHaveLength(2); // min 1 bond
    const p = chainPoints({ x: 0, y: 0 }, { x: 3 * step, y: 0 });
    for (let i = 0; i + 1 < p.length; i++) expect(Math.hypot(p[i].x - p[i + 1].x, p[i].y - p[i + 1].y)).toBeCloseTo(BOND_LEN, 9);
    expect(p[2].y).toBeCloseTo(0, 9); // axis kept
    expect(p[1].y).not.toBeCloseTo(0);
  });

  it('addChain starts at an existing atom and merges onto the end atom', () => {
    const s = M.addAtom(M.emptyDoc(), 'C', 0, 0);
    const step = BOND_LEN * Math.cos(Math.PI / 6);
    const pts = chainPoints({ x: 0, y: 0 }, { x: 3 * step, y: 0 });
    const d = M.addChain(s.doc, pts, s.id, null);
    expect([d.atoms.length, d.bonds.length]).toEqual([4, 3]);
    const t = M.addAtom(s.doc, "N", pts[3].x, pts[3].y);
    const e = M.addChain(t.doc, pts, s.id, t.id);
    expect(e.atoms).toHaveLength(4);
    expect(e.bonds).toHaveLength(3);
  });

  const wedge = (): Doc => {
    let d = M.emptyDoc();
    const a = M.addAtom(d, 'C', 0, 0); d = a.doc;
    const b = M.addAtom(d, 'C', 1.5, 0); d = b.doc;
    d = M.addBond(d, a.id, b.id, 1, 'up').doc;
    return d;
  };

  it('flip mirrors and swaps wedges', () => {
    const d = wedge();
    const f = M.flipDoc(d, [], 'leftRight');
    expect(f.atoms.map((a) => a.x)).toEqual([1.5, 0]);
    expect(f.bonds[0].stereo).toBe('down');
    expect(M.flipDoc(f, [], 'topBottom').bonds[0].stereo).toBe('up');
    // selection: wedge bond with only one end selected keeps its stereo
    expect(M.flipDoc(d, [d.atoms[0].id], 'leftRight').bonds[0].stereo).toBe('up');
  });

  it('rotate90 x4 is identity', () => {
    const d = M.placeRingFree(M.emptyDoc(), benzene, { x: 1, y: 2 }).doc;
    let r = d;
    for (let i = 0; i < 4; i++) r = M.rotate90(r, []);
    r.atoms.forEach((a, i) => { expect(Math.abs(a.x - d.atoms[i].x)).toBeLessThan(1e-9); expect(Math.abs(a.y - d.atoms[i].y)).toBeLessThan(1e-9); });
    const once = M.rotate90(wedge(), []);
    expect(once.atoms[1].y).toBeGreaterThan(once.atoms[0].y); // right → down = clockwise on screen
  });
});
