// Pure, immutable Doc edit ops. No chemistry here (valence etc. is RDKit, M3).
import { BOND_LEN } from '../types';
import type { Atom, Bond, BondStereo, Doc, Template } from '../types';
import { defaultDirection, polar, polyAt, ringApothem, ringPolygon, ringRadius } from '../sketcher/geometry';
import type { Pt } from '../sketcher/geometry';

export const emptyDoc = (): Doc => ({ atoms: [], bonds: [], nextId: 1 });

/** Atoms and bonds share one id counter (doc.nextId). */
export function addAtom(doc: Doc, el: string, x: number, y: number): { doc: Doc; id: number } {
  const id = doc.nextId;
  return { doc: { ...doc, atoms: [...doc.atoms, { id, el, x, y, charge: 0 }], nextId: id + 1 }, id };
}

const samePair = (b: Bond, p: number, q: number) => (b.a === p && b.b === q) || (b.a === q && b.b === p);

/** No duplicate bond between the same pair: returns the existing one. Self-bond → id -1, doc unchanged. */
export function addBond(doc: Doc, a: number, b: number, order: 1 | 2 | 3 = 1, stereo: BondStereo = 'none'): { doc: Doc; id: number } {
  if (a === b) return { doc, id: -1 };
  const old = doc.bonds.find((x) => samePair(x, a, b));
  if (old) return { doc, id: old.id };
  const id = doc.nextId;
  return { doc: { ...doc, bonds: [...doc.bonds, { id, a, b, order, stereo }], nextId: id + 1 }, id };
}

/** Deleting an atom removes its bonds. */
export function deleteAtoms(doc: Doc, ids: number[]): Doc {
  const s = new Set(ids);
  return { ...doc, atoms: doc.atoms.filter((a) => !s.has(a.id)), bonds: doc.bonds.filter((b) => !s.has(b.a) && !s.has(b.b)) };
}

/** Deleting a bond keeps its atoms. */
export function deleteBonds(doc: Doc, ids: number[]): Doc {
  const s = new Set(ids);
  return { ...doc, bonds: doc.bonds.filter((b) => !s.has(b.id)) };
}

export const setElement = (doc: Doc, id: number, el: string): Doc =>
  ({ ...doc, atoms: doc.atoms.map((a) => (a.id === id ? { ...a, el } : a)) });

export const changeCharge = (doc: Doc, id: number, delta: number): Doc =>
  ({ ...doc, atoms: doc.atoms.map((a) => (a.id === id ? { ...a, charge: a.charge + delta } : a)) });

const mapBond = (doc: Doc, id: number, f: (b: Bond) => Bond): Doc =>
  ({ ...doc, bonds: doc.bonds.map((b) => (b.id === id ? f(b) : b)) });

/** 1→2→3→1, stereo reset. */
export const cycleBondOrder = (doc: Doc, id: number): Doc =>
  mapBond(doc, id, (b) => ({ ...b, order: b.order === 3 ? 1 : ((b.order + 1) as 2 | 3), stereo: 'none' }));

export const setBondOrder = (doc: Doc, id: number, order: 1 | 2 | 3): Doc =>
  mapBond(doc, id, (b) => (b.order === order ? b : { ...b, order, stereo: 'none' }));

/** Same stereo on the same bond again → swap a/b (flips wedge direction). */
export const setStereo = (doc: Doc, id: number, stereo: BondStereo): Doc =>
  mapBond(doc, id, (b) => (b.stereo === stereo && stereo !== 'none' ? { ...b, a: b.b, b: b.a } : { ...b, stereo }));

export function translateAtoms(doc: Doc, ids: number[], dx: number, dy: number): Doc {
  const s = new Set(ids);
  return { ...doc, atoms: doc.atoms.map((a) => (s.has(a.id) ? { ...a, x: a.x + dx, y: a.y + dy } : a)) };
}

/** Fragment: the given atoms plus the bonds between them. */
export function subDoc(doc: Doc, ids: number[]): Doc {
  const s = new Set(ids);
  return { atoms: doc.atoms.filter((a) => s.has(a.id)), bonds: doc.bonds.filter((b) => s.has(b.a) && s.has(b.b)), nextId: doc.nextId };
}

/** Appends frag (shifted by dx,dy) with fresh ids; returns the new ids. */
export function mergeDoc(doc: Doc, frag: Doc, dx = 0, dy = 0): { doc: Doc; atomIds: number[]; bondIds: number[] } {
  let next = doc.nextId;
  const map = new Map<number, number>();
  const atoms = frag.atoms.map((a) => { map.set(a.id, next); return { ...a, id: next++, x: a.x + dx, y: a.y + dy }; });
  const bonds = frag.bonds.map((b) => ({ ...b, id: next++, a: map.get(b.a)!, b: map.get(b.b)! }));
  return {
    doc: { atoms: [...doc.atoms, ...atoms], bonds: [...doc.bonds, ...bonds], nextId: next },
    atomIds: atoms.map((a) => a.id),
    bondIds: bonds.map((b) => b.id),
  };
}

/** Drop atom `from` onto `to`: rewire its bonds to `to`, drop self-bonds and duplicates, remove `from`. */
export function mergeAtoms(doc: Doc, from: number, to: number): Doc {
  if (from === to) return doc;
  const bonds: Bond[] = [];
  for (const b of doc.bonds) {
    const n = { ...b, a: b.a === from ? to : b.a, b: b.b === from ? to : b.b };
    if (n.a === n.b || bonds.some((x) => samePair(x, n.a, n.b))) continue;
    bonds.push(n);
  }
  return { ...doc, atoms: doc.atoms.filter((a) => a.id !== from), bonds };
}

// ---- rings, fragments, chains, flip/rotate (pure) ----

export type RingT = Extract<Template, { kind: 'ring' }>;
export type FragT = Extract<Template, { kind: 'frag' }>;

const MERGE_R = 0.3;
const pairBond = (doc: Doc, p: number, q: number) => doc.bonds.find((b) => samePair(b, p, q));

/** Adds polygon `pts` as C atoms + bonds (plus optional bond from `host` to vertex 0), merges vertices that land on old atoms,
 *  then Kekulé-assigns doubles on the NEW bonds when aromatic. Returns the ring atom ids in vertex order. */
function buildRing(doc: Doc, pts: Pt[], aromatic: boolean, host?: number): { doc: Doc; atomIds: number[] } {
  const oldAtoms = doc.atoms, oldBonds = new Set(doc.bonds.map((b) => b.id));
  let d = doc;
  const ids = pts.map((p) => { const r = addAtom(d, 'C', p.x, p.y); d = r.doc; return r.id; });
  ids.forEach((id, k) => { d = addBond(d, id, ids[(k + 1) % ids.length]).doc; });
  if (host !== undefined) d = addBond(d, host, ids[0]).doc;
  const near = (id: number): Atom | undefined => {
    const a = d.atoms.find((x) => x.id === id)!;
    let best: Atom | undefined, bd = MERGE_R ** 2;
    for (const o of oldAtoms) { const e = (o.x - a.x) ** 2 + (o.y - a.y) ** 2; if (e <= bd) { best = o; bd = e; } }
    return best;
  };
  const ring = ids.map((id) => {
    const o = near(id);
    if (!o) return id;
    d = mergeAtoms(d, id, o.id);
    return o.id;
  });
  if (aromatic) {
    const blocked = new Set<number>();
    for (const b of d.bonds) if (b.order > 1) { blocked.add(b.a); blocked.add(b.b); }
    const n = ring.length, edge = (k: number) => pairBond(d, ring[k], ring[(k + 1) % n]);
    const isNew = (k: number) => { const b = edge(k); return !!b && !oldBonds.has(b.id); };
    let s = 0;
    for (let k = 0; k < n; k++) if (!isNew((k + n - 1) % n) && isNew(k)) { s = k; break; } // start right after an existing edge
    const dbl = new Set<number>();
    for (let j = 0; j < n; j++) {
      const k = (s + j) % n, b = edge(k);
      if (b && isNew(k) && !blocked.has(b.a) && !blocked.has(b.b)) { dbl.add(b.id); blocked.add(b.a); blocked.add(b.b); }
    }
    d = { ...d, bonds: d.bonds.map((b) => (dbl.has(b.id) ? { ...b, order: 2 } : b)) };
  }
  return { doc: d, atomIds: ring };
}

/** New ring centred on `at`, rotated clockwise by rot degrees. */
export const placeRingFree = (doc: Doc, ring: RingT, at: Pt, rot = 0) =>
  buildRing(doc, ringPolygon(ring.size, at, rot), ring.aromatic);

/** Non-spiro: single bond from the atom along its default new-bond direction to a ring vertex, ring extends away.
 *  Spiro: ring shares the atom, oriented away from its neighbours. */
export function attachRing(doc: Doc, ring: RingT, atomId: number, spiro: boolean) {
  const me = doc.atoms.find((a) => a.id === atomId);
  if (!me) return { doc, atomIds: [] as number[] };
  const th = defaultDirection(doc, atomId), R = ringRadius(ring.size);
  const first = spiro ? me : polar(me, th);
  const centre = polar(first, th, R);
  return buildRing(doc, polyAt(ring.size, centre, th + Math.PI), ring.aromatic, spiro ? undefined : atomId);
}

/** Ring sharing the bond, built on the side with fewer atoms near the would-be ring centre. */
export function fuseRing(doc: Doc, ring: RingT, bondId: number) {
  const bond = doc.bonds.find((b) => b.id === bondId);
  const u = bond && doc.atoms.find((a) => a.id === bond.a), v = bond && doc.atoms.find((a) => a.id === bond.b);
  if (!bond || !u || !v) return { doc, atomIds: [] as number[] };
  const L = Math.hypot(v.x - u.x, v.y - u.y) || BOND_LEN;
  const ex = (v.x - u.x) / L, ey = (v.y - u.y) / L, mx = (u.x + v.x) / 2, my = (u.y + v.y) / 2;
  const h = ringApothem(ring.size, L), R = ringRadius(ring.size, L);
  const centres = [1, -1].map((s) => ({ x: mx - ey * h * s, y: my + ex * h * s }));
  const crowd = (c: Pt) => doc.atoms.filter((a) => a.id !== u.id && a.id !== v.id && Math.hypot(a.x - c.x, a.y - c.y) < R * 1.15).length;
  const c = crowd(centres[0]) <= crowd(centres[1]) ? centres[0] : centres[1];
  const au = Math.atan2(u.y - c.y, u.x - c.x), av = Math.atan2(v.y - c.y, v.x - c.x);
  const sgn = Math.sin(av - au) > 0 ? 1 : -1; // direction that walks u → v
  const pts = Array.from({ length: ring.size }, (_, k) => polar(c, au + (sgn * 2 * Math.PI * k) / ring.size, R));
  return buildRing(doc, pts, ring.aromatic);
}

const rotatedAtoms = (atoms: Atom[], c: Pt, th: number): Atom[] => {
  const co = Math.cos(th), si = Math.sin(th);
  return atoms.map((a) => ({ ...a, x: c.x + (a.x - c.x) * co - (a.y - c.y) * si, y: c.y + (a.x - c.x) * si + (a.y - c.y) * co }));
};

/** Frag with an attach atom + a canvas atom: bond them, frag pointing away along the atom's default direction.
 *  Otherwise free-standing, centred at `at`, rotated clockwise by rotDeg.
 *  loadFragment() stores attach frags with the removed '*' bond entering from the left (-x), so "away" = +x rotated to the bond direction. */
export function attachFrag(doc: Doc, frag: FragT, atomId: number | null, at: Pt, rotDeg = 0): Doc {
  const host = atomId === null ? undefined : doc.atoms.find((a) => a.id === atomId);
  const att = frag.attach === null ? undefined : frag.doc.atoms.find((a) => a.id === frag.attach);
  if (host && att) {
    const th = defaultDirection(doc, host.id), p = polar(host, th);
    const atoms = rotatedAtoms(frag.doc.atoms, att, th);
    const ra = atoms.find((a) => a.id === att.id)!;
    const r = mergeDoc(doc, { ...frag.doc, atoms }, p.x - ra.x, p.y - ra.y);
    return addBond(r.doc, host.id, r.atomIds[frag.doc.atoms.findIndex((a) => a.id === att.id)]).doc;
  }
  const atoms = rotatedAtoms(frag.doc.atoms, { x: 0, y: 0 }, (rotDeg * Math.PI) / 180);
  return mergeDoc(doc, { ...frag.doc, atoms }, at.x, at.y).doc;
}

/** Chain of C atoms along `pts`. Starts at existing atom `from` if given (pts[0] ignored); the last point merges onto `to`. */
export function addChain(doc: Doc, pts: Pt[], from: number | null, to: number | null): Doc {
  let d = doc, prev = from;
  const made: number[] = [];
  pts.forEach((p, i) => {
    if (i === 0 && from !== null) return;
    const r = addAtom(d, 'C', p.x, p.y);
    d = r.doc; made.push(r.id);
    if (prev !== null) d = addBond(d, prev, r.id).doc;
    prev = r.id;
  });
  if (to !== null && made.length && to !== from) d = mergeAtoms(d, made[made.length - 1], to);
  return d;
}

const centroid = (atoms: Atom[]): Pt => ({
  x: atoms.reduce((s, a) => s + a.x, 0) / atoms.length, y: atoms.reduce((s, a) => s + a.y, 0) / atoms.length,
});

/** Mirror the atoms in `ids` (all when empty) about their centroid; up/down wedges between them swap. */
export function flipDoc(doc: Doc, ids: number[], axis: 'leftRight' | 'topBottom'): Doc {
  const s = ids.length ? new Set(ids) : new Set(doc.atoms.map((a) => a.id));
  const sel = doc.atoms.filter((a) => s.has(a.id));
  if (!sel.length) return doc;
  const c = centroid(sel);
  const sw = (t: BondStereo): BondStereo => (t === 'up' ? 'down' : t === 'down' ? 'up' : t);
  return {
    ...doc,
    atoms: doc.atoms.map((a) => (!s.has(a.id) ? a : axis === 'leftRight' ? { ...a, x: 2 * c.x - a.x } : { ...a, y: 2 * c.y - a.y })),
    bonds: doc.bonds.map((b) => (s.has(b.a) && s.has(b.b) ? { ...b, stereo: sw(b.stereo) } : b)),
  };
}

/** 90° clockwise (on screen) about the centroid of `ids` (all when empty). */
export function rotate90(doc: Doc, ids: number[]): Doc {
  const s = ids.length ? new Set(ids) : new Set(doc.atoms.map((a) => a.id));
  const sel = doc.atoms.filter((a) => s.has(a.id));
  if (!sel.length) return doc;
  const c = centroid(sel);
  return { ...doc, atoms: doc.atoms.map((a) => (s.has(a.id) ? { ...a, x: c.x - (a.y - c.y), y: c.y + (a.x - c.x) } : a)) };
}
