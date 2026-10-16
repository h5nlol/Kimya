import { describe, expect, it } from 'vitest';
import { BOND_LEN } from '../types';
import type { Doc } from '../types';
import * as M from '../chem/model';
import * as G from './geometry';

const deg = (r: number) => ((r * 180) / Math.PI + 360) % 360;
const at = (doc: Doc, el: string, x: number, y: number) => M.addAtom(doc, el, x, y);

/** Centre atom 1 at the origin with neighbours at the given angles (degrees). */
function star(angles: number[]) {
  let doc = M.emptyDoc();
  const c = at(doc, 'C', 0, 0);
  doc = c.doc;
  for (const a of angles) {
    const p = G.polar({ x: 0, y: 0 }, (a * Math.PI) / 180);
    const n = at(doc, 'C', p.x, p.y);
    doc = M.addBond(n.doc, c.id, n.id).doc;
  }
  return { doc, id: c.id };
}

describe('geometry', () => {
  it('transform round-trips', () => {
    const v = { x: 30, y: 40, zoom: 2 };
    const p = G.toModel(v, G.toScreen(v, { x: 1.5, y: -2 }).x, G.toScreen(v, { x: 1.5, y: -2 }).y);
    expect(p.x).toBeCloseTo(1.5);
    expect(p.y).toBeCloseTo(-2);
  });

  it('snaps angles to 30° unless free', () => {
    expect(deg(G.snapAngle(1, 0.3))).toBeCloseTo(30 * Math.round(deg(Math.atan2(0.3, 1)) / 30));
    expect(deg(G.snapAngle(1, 0.5))).toBeCloseTo(30);
    expect(deg(G.snapAngle(0, 1))).toBeCloseTo(90);
    expect(G.snapAngle(1, 0.3, true)).toBeCloseTo(Math.atan2(0.3, 1));
    const e = G.bondEnd({ x: 0, y: 0 }, { x: 5, y: 0.2 });
    expect(Math.hypot(e.x, e.y)).toBeCloseTo(BOND_LEN);
    expect(e.y).toBeCloseTo(0);
  });

  it('default direction: degree 0, 1, 2', () => {
    const d0 = star([]);
    expect(deg(G.defaultDirection(d0.doc, d0.id))).toBeCloseTo(330);
    const d1 = star([0]); // neighbour to the right → new bond 120° away
    expect(deg(G.defaultDirection(d1.doc, d1.id))).toBeCloseTo(120);
    const d2 = star([0, 120]); // largest gap is 120°→360°, bisector 240°
    expect(deg(G.defaultDirection(d2.doc, d2.id))).toBeCloseTo(240);
  });

  it('degree 1 zigzags (trans) along a chain', () => {
    // p0(-1.5..) chain: m - n - a, then the new bond should continue the zigzag
    let doc = M.emptyDoc();
    const m = at(doc, 'C', 0, 0); doc = m.doc;
    const n = at(doc, 'C', 1.3, -0.75); doc = n.doc; // up-right
    const a = at(doc, 'C', 2.6, 0); doc = a.doc;     // down-right
    doc = M.addBond(doc, m.id, n.id).doc;
    doc = M.addBond(doc, n.id, a.id).doc;
    const dir = G.defaultDirection(doc, a.id);
    expect(deg(dir)).toBeCloseTo(330, 0); // up-right again
  });

  it('hit-test: atoms beat bonds, tolerance widens', () => {
    const { doc } = star([0]);
    expect(G.hitTest(doc, 0.1, 0.1)).toEqual({ kind: 'atom', id: 1 });
    expect(G.hitTest(doc, 0.75, 0.2)).toEqual({ kind: 'bond', id: 3 });
    expect(G.hitTest(doc, 0.75, 0.45)).toBeNull();
    expect(G.hitTest(doc, 0.75, 0.45, 2)).toEqual({ kind: 'bond', id: 3 });
    expect(G.hitTest(doc, 0.5, 0.2, 1)).toEqual({ kind: 'bond', id: 3 }); // near the atom edge but outside its 0.35 radius
  });

  it('rect select takes atoms inside and bonds between them', () => {
    const { doc } = star([0, 120]);
    const s = G.rectSelect(doc, { x: -0.5, y: -0.5 }, { x: 2, y: 0.5 });
    expect(s.atoms).toHaveLength(2);
    expect(s.bonds).toHaveLength(1);
  });
});

describe('ring double bonds', () => {
  const key = (p: G.Pt) => `${(p.x + 0).toFixed(3).replace('-0.000', '0.000')},${(p.y + 0).toFixed(3).replace('-0.000', '0.000')}`;
  /** Fused-ring fixture: rings as vertex lists; atoms merged by coordinates; `doubles` = [ring, edge] pairs. */
  function build(rings: G.Pt[][], doubles: [number, number][]) {
    let doc = M.emptyDoc();
    const ids = new Map<string, number>();
    const idOf = (p: G.Pt) => {
      if (!ids.has(key(p))) { const r = at(doc, 'C', p.x, p.y); doc = r.doc; ids.set(key(p), r.id); }
      return ids.get(key(p))!;
    };
    const bonds = new Map<string, number>();
    const edge = (r: number, e: number) => {
      const a = idOf(rings[r][e]), b = idOf(rings[r][(e + 1) % rings[r].length]);
      return [a, b] as const;
    };
    rings.forEach((ring, r) => ring.forEach((_, e) => {
      const [a, b] = edge(r, e), k = a < b ? `${a}-${b}` : `${b}-${a}`;
      if (!bonds.has(k)) { const res = M.addBond(doc, a, b); doc = res.doc; bonds.set(k, res.id); }
    }));
    const dbl = doubles.map(([r, e]) => {
      const [a, b] = edge(r, e), k = a < b ? `${a}-${b}` : `${b}-${a}`;
      const id = bonds.get(k)!;
      doc = { ...doc, bonds: doc.bonds.map((x) => (x.id === id ? { ...x, order: 2 as const } : x)) };
      return { id, a, b, r };
    });
    return { doc, dbl };
  }
  const centroid = (ps: G.Pt[]) => ({ x: ps.reduce((s, p) => s + p.x, 0) / ps.length, y: ps.reduce((s, p) => s + p.y, 0) / ps.length });
  /** Regular polygon sharing edge e of `ring` on the far side. */
  function fuse(ring: G.Pt[], e: number, n: number): G.Pt[] {
    const p = ring[e], q = ring[(e + 1) % ring.length], c = centroid(ring);
    const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
    const apo = G.ringApothem(n);
    const d = Math.hypot(mid.x - c.x, mid.y - c.y);
    const nc = { x: mid.x + ((mid.x - c.x) / d) * apo, y: mid.y + ((mid.y - c.y) / d) * apo };
    const start = Math.atan2(p.y - nc.y, p.x - nc.x);
    // pick the winding that visits q second
    for (const dir of [1, -1]) {
      const R = G.ringRadius(n);
      const pts = Array.from({ length: n }, (_, k) => ({ x: nc.x + Math.cos(start + (dir * 2 * Math.PI * k) / n) * R, y: nc.y + Math.sin(start + (dir * 2 * Math.PI * k) / n) * R }));
      if (key(pts[1]) === key(q)) return pts;
    }
    throw new Error('fuse');
  }
  const six = G.polyAt(6, { x: 0, y: 0 }, -Math.PI / 2);

  it('benzene: all three double bonds point at the centre', () => {
    const { doc, dbl } = build([six], [[0, 0], [0, 2], [0, 4]]);
    const m = G.ringCentroids(doc);
    for (const d of dbl) expect(m.get(d.id)!.x).toBeCloseTo(0), expect(m.get(d.id)!.y).toBeCloseTo(0);
  });

  it('naphthalene, indole, purine: each ring double bond points to its own (smallest) ring', () => {
    const six2 = fuse(six, 1, 6);
    const nap = build([six, six2], [[0, 0], [0, 2], [1, 3], [1, 5], [0, 1]]);
    const mn = G.ringCentroids(nap.doc);
    for (const d of nap.dbl.slice(0, 4)) {
      const want = centroid([six, six2][d.r]);
      expect(key(mn.get(d.id)!)).toBe(key(want));
    }
    // fusion bond (ring 0 edge 1) is in two equal rings: picks the side with more atoms, still a real ring centroid
    const f = mn.get(nap.dbl[4].id)!;
    expect([key(centroid(six)), key(centroid(six2))]).toContain(key(f));

    const five = fuse(six, 1, 5); // indole: 6+5
    const ind = build([six, five], [[0, 0], [0, 2], [1, 3], [0, 1]]);
    const mi = G.ringCentroids(ind.doc);
    expect(key(mi.get(ind.dbl[0].id)!)).toBe(key(centroid(six)));
    expect(key(mi.get(ind.dbl[2].id)!)).toBe(key(centroid(five)));
    expect(key(mi.get(ind.dbl[3].id)!)).toBe(key(centroid(five))); // shared bond → smaller ring

    const five2 = fuse(six, 3, 5); // purine-like: 6+5 on the other edge, double bond on 5-ring far edge
    const pur = build([six, five2], [[1, 1], [1, 2], [0, 5]]);
    const mp = G.ringCentroids(pur.doc);
    expect(key(mp.get(pur.dbl[0].id)!)).toBe(key(centroid(five2)));
    expect(key(mp.get(pur.dbl[1].id)!)).toBe(key(centroid(five2)));
    expect(key(mp.get(pur.dbl[2].id)!)).toBe(key(centroid(six)));
    // and the drawn offset side (sideOf) agrees with the centroid side
    for (const d of [...ind.dbl, ...pur.dbl]) {
      const doc = ind.dbl.includes(d) ? ind.doc : pur.doc;
      const p = doc.atoms.find((x) => x.id === d.a)!, q = doc.atoms.find((x) => x.id === d.b)!;
      const c = (ind.dbl.includes(d) ? mi : mp).get(d.id)!;
      expect(G.sideOf(p, q, c)).not.toBe(0);
    }
  });

  it('non-ring double bonds are not reported', () => {
    let doc = M.emptyDoc();
    const a = at(doc, 'C', 0, 0); doc = a.doc;
    const b = at(doc, 'O', 1.5, 0); doc = b.doc;
    doc = M.addBond(doc, a.id, b.id, 2).doc;
    expect(G.ringCentroids(doc).size).toBe(0);
  });
});
