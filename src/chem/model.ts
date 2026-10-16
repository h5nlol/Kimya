// Pure, immutable Doc edit ops. No chemistry here (valence etc. is RDKit, M3).
import { BOND_LEN } from '../types';
import type { Atom, Bond, BondStereo, CanvasObject, Doc, ImageObject, Template, TextObject } from '../types';
import { defaultDirection, objectBox, polar, polyAt, ringApothem, ringPolygon, ringRadius } from '../sketcher/geometry';
import type { HandleDir, Pt } from '../sketcher/geometry';

export const emptyDoc = (): Doc => ({ atoms: [], bonds: [], nextId: 1 });

/** Anything drawn at all (chemistry, text/pictures or pen strokes). */
export const hasContent = (doc: Doc): boolean => doc.atoms.length > 0 || (doc.objects?.length ?? 0) > 0 || (doc.strokes?.length ?? 0) > 0;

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

/** Fragment: the given atoms plus the bonds between them, and any requested objects. */
export function subDoc(doc: Doc, ids: number[], objectIds: number[] = []): Doc {
  const s = new Set(ids), os = new Set(objectIds);
  const objects = (doc.objects ?? []).filter((o) => os.has(o.id));
  return {
    atoms: doc.atoms.filter((a) => s.has(a.id)),
    bonds: doc.bonds.filter((b) => s.has(b.a) && s.has(b.b)),
    nextId: doc.nextId,
    ...(objects.length ? { objects } : {}),
  };
}

/** Appends frag (shifted by dx,dy) with fresh ids; returns the new ids. */
export function mergeDoc(doc: Doc, frag: Doc, dx = 0, dy = 0): { doc: Doc; atomIds: number[]; bondIds: number[]; objectIds: number[] } {
  let next = doc.nextId;
  const map = new Map<number, number>();
  const atoms = frag.atoms.map((a) => { map.set(a.id, next); return { ...a, id: next++, x: a.x + dx, y: a.y + dy }; });
  const bonds = frag.bonds.map((b) => ({ ...b, id: next++, a: map.get(b.a)!, b: map.get(b.b)! }));
  const objects = (frag.objects ?? []).map((o) => ({ ...o, id: next++, x: o.x + dx, y: o.y + dy }));
  const allObjects = [...(doc.objects ?? []), ...objects];
  return {
    doc: { ...doc, atoms: [...doc.atoms, ...atoms], bonds: [...doc.bonds, ...bonds], nextId: next, ...(allObjects.length ? { objects: allObjects } : {}) },
    atomIds: atoms.map((a) => a.id),
    bondIds: bonds.map((b) => b.id),
    objectIds: objects.map((o) => o.id),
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

// ---- pen layer (Q3): freehand strokes, above everything; edited only with the pen / eraser ----

/** Add a stroke (ids shared with atoms/bonds/objects). */
export function addStroke(doc: Doc, pts: number[], color: string, width: number): { doc: Doc; id: number } {
  const id = doc.nextId;
  return { doc: { ...doc, strokes: [...(doc.strokes ?? []), { id, pts, color, width }], nextId: id + 1 }, id };
}

/** Remove the strokes with these ids (same Doc when none match). */
export function eraseStrokes(doc: Doc, ids: number[]): Doc {
  if (!ids.length || !doc.strokes?.length) return doc;
  const s = new Set(ids), strokes = doc.strokes.filter((x) => !s.has(x.id));
  if (strokes.length === doc.strokes.length) return doc;
  const { strokes: _drop, ...rest } = doc;
  return strokes.length ? { ...doc, strokes } : rest;
}

export const clearStrokes = (doc: Doc): Doc => eraseStrokes(doc, (doc.strokes ?? []).map((x) => x.id));

// ---- free canvas objects (ChemSketch Draw mode subset: Text + Picture) ----

export const DEFAULT_TEXT_W = 4.5;
export const DEFAULT_FONT_SIZE = 15;
const MIN_TEXT_W = 1.0;
const MIN_IMG_SIZE = 0.4;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Add any CanvasObject (sharing doc.nextId with atoms and bonds). */
export function addObject(doc: Doc, obj: Omit<TextObject, 'id'> | Omit<ImageObject, 'id'>): { doc: Doc; id: number } {
  const id = doc.nextId;
  const item = { ...obj, id } as CanvasObject;
  return { doc: { ...doc, objects: [...(doc.objects ?? []), item], nextId: id + 1 }, id };
}

export function addText(
  doc: Doc, x: number, y: number, text = '',
  opts?: Partial<Pick<TextObject, 'w' | 'fontSize' | 'bold' | 'align' | 'color'>>,
): { doc: Doc; id: number } {
  return addObject(doc, {
    kind: 'text', x, y,
    w: Math.max(MIN_TEXT_W, opts?.w ?? DEFAULT_TEXT_W),
    text,
    fontSize: clamp(opts?.fontSize ?? DEFAULT_FONT_SIZE, 6, 200),
    ...(opts?.bold ? { bold: opts.bold } : {}),
    ...(opts?.align ? { align: opts.align } : {}),
    ...(opts?.color ? { color: opts.color } : {}),
  });
}

export function addImage(doc: Doc, x: number, y: number, w: number, h: number, src: string, name?: string): { doc: Doc; id: number } {
  return addObject(doc, {
    kind: 'image', x, y,
    w: Math.max(MIN_IMG_SIZE, w),
    h: Math.max(MIN_IMG_SIZE, h),
    src,
    ...(name ? { name } : {}),
  });
}

/** Update fields on a TextObject (clamps fontSize to 6–200; removes color when set to undefined). */
export function updateText(doc: Doc, id: number, patch: Partial<Omit<TextObject, 'id' | 'kind'>>): Doc {
  if (!doc.objects?.length) return doc;
  let changed = false;
  const objects = doc.objects.map((o) => {
    if (o.id !== id || o.kind !== 'text') return o;
    const next: TextObject = { ...o, ...patch };
    if (patch.fontSize !== undefined) next.fontSize = clamp(Math.round(patch.fontSize), 6, 200);
    if (patch.w !== undefined) next.w = Math.max(MIN_TEXT_W, patch.w);
    if ('color' in patch && !patch.color) delete next.color;
    if (
      next.x === o.x && next.y === o.y && next.w === o.w && next.text === o.text &&
      next.fontSize === o.fontSize && next.bold === o.bold && next.align === o.align && next.color === o.color
    ) return o;
    changed = true;
    return next;
  });
  return changed ? { ...doc, objects } : doc;
}

export function deleteObjects(doc: Doc, ids: number[]): Doc {
  if (!ids.length || !doc.objects?.length) return doc;
  const s = new Set(ids);
  const objects = doc.objects.filter((o) => !s.has(o.id));
  if (objects.length === doc.objects.length) return doc;
  return { ...doc, objects };
}

export function translateObjects(doc: Doc, ids: number[], dx: number, dy: number): Doc {
  if (!ids.length || !doc.objects?.length || (!dx && !dy)) return doc;
  const s = new Set(ids);
  let changed = false;
  const objects = doc.objects.map((o) => {
    if (!s.has(o.id)) return o;
    changed = true;
    return { ...o, x: o.x + dx, y: o.y + dy };
  });
  return changed ? { ...doc, objects } : doc;
}

/**
 * Resize a canvas object by dragging one of its 8 handles by (dx, dy) in model units.
 * - Images: corners keep aspect ratio (unless `freeAspect` / Shift), sides stretch.
 * - Text: side handles change wrap width `w`; corner handles scale `fontSize` proportionally (6–200 px) and `w` with it.
 */
export function resizeObject(doc: Doc, id: number, handle: HandleDir, dx: number, dy: number, freeAspect = false): Doc {
  if (!doc.objects?.length) return doc;
  const idx = doc.objects.findIndex((o) => o.id === id);
  if (idx < 0) return doc;
  const o = doc.objects[idx];
  const isCorner = handle.length === 2;
  const hasW = handle.includes('w'), hasE = handle.includes('e'), hasN = handle.includes('n'), hasS = handle.includes('s');

  let updated: CanvasObject = o;
  if (o.kind === 'image') {
    const ar = o.h > 0 ? o.w / o.h : 1;
    let w = o.w, h = o.h;
    if (hasE) w = Math.max(MIN_IMG_SIZE, o.w + dx);
    if (hasW) w = Math.max(MIN_IMG_SIZE, o.w - dx);
    if (hasS) h = Math.max(MIN_IMG_SIZE, o.h + dy);
    if (hasN) h = Math.max(MIN_IMG_SIZE, o.h - dy);
    if (isCorner && !freeAspect) {
      const sx = w / (o.w || 1), sy = h / (o.h || 1);
      const scale = Math.abs(dx / (o.w || 1)) >= Math.abs(dy / (o.h || 1)) ? sx : sy;
      w = Math.max(MIN_IMG_SIZE, o.w * scale);
      h = Math.max(MIN_IMG_SIZE, w / ar);
    }
    const x = hasW ? o.x + (o.w - w) : o.x;
    const y = hasN ? o.y + (o.h - h) : o.y;
    updated = { ...o, x, y, w, h };
  } else {
    const box = objectBox(o);
    if (!isCorner && (hasE || hasW)) {
      const w = Math.max(MIN_TEXT_W, hasE ? o.w + dx : o.w - dx);
      updated = { ...o, x: hasW ? o.x + (o.w - w) : o.x, w };
    } else if (!isCorner) {
      // top / bottom handle: scale the font by the height change (same as a corner, anchored on the opposite edge)
      const hRaw = Math.max(0.2, hasS ? box.h + dy : box.h - dy);
      const fontSize = clamp(Math.round(o.fontSize * (hRaw / (box.h || 1))), 6, 200);
      const k = fontSize / (o.fontSize || 1);
      const h = box.h * k;
      updated = { ...o, y: hasN ? o.y + (box.h - h) : o.y, w: Math.max(MIN_TEXT_W, o.w * k), fontSize };
    } else {
      const wRaw = Math.max(0.2, hasE ? o.w + dx : o.w - dx);
      const hRaw = Math.max(0.2, hasS ? box.h + dy : box.h - dy);
      const sx = wRaw / (o.w || 1), sy = hRaw / (box.h || 1);
      const ratio = Math.abs(dx / (o.w || 1)) >= Math.abs(dy / (box.h || 1)) ? sx : sy;
      const fontSize = clamp(Math.round(o.fontSize * ratio), 6, 200);
      const k = fontSize / (o.fontSize || 1);
      const w = Math.max(MIN_TEXT_W, o.w * k);
      const h = box.h * k;
      const x = hasW ? o.x + (o.w - w) : o.x;
      const y = hasN ? o.y + (box.h - h) : o.y;
      updated = { ...o, x, y, w, fontSize };
    }
  }
  const objects = [...doc.objects];
  objects[idx] = updated;
  return { ...doc, objects };
}

/** Edit › Bring to Front: move the given object ids to the end of `doc.objects`. */
export function bringToFront(doc: Doc, ids: number[]): Doc {
  if (!ids.length || (doc.objects?.length ?? 0) < 2) return doc;
  const s = new Set(ids);
  const rest = doc.objects!.filter((o) => !s.has(o.id));
  const picked = doc.objects!.filter((o) => s.has(o.id));
  if (!picked.length || !rest.length) return doc;
  const objects = [...rest, ...picked];
  if (objects.every((o, i) => o.id === doc.objects![i].id)) return doc;
  return { ...doc, objects };
}

/** Edit › Send to Back: move the given object ids to the start of `doc.objects`. */
export function sendToBack(doc: Doc, ids: number[]): Doc {
  if (!ids.length || (doc.objects?.length ?? 0) < 2) return doc;
  const s = new Set(ids);
  const picked = doc.objects!.filter((o) => s.has(o.id));
  const rest = doc.objects!.filter((o) => !s.has(o.id));
  if (!picked.length || !rest.length) return doc;
  const objects = [...picked, ...rest];
  if (objects.every((o, i) => o.id === doc.objects![i].id)) return doc;
  return { ...doc, objects };
}

