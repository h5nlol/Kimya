import type { Doc } from '../types';

/** What the tutorial remembers when a step starts, to tell "the user did it" from "it was already so". */
export type Snapshot = { bonds: number; rings: number; hist: number; pane3d: boolean };
export type Live = Snapshot & { propsVisible: boolean };

/** Independent rings in the Doc: bonds - atoms + connected components (cyclomatic number). */
export function ringCount(doc: Doc): number {
  const parent = new Map<number, number>();
  const find = (x: number): number => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(x, r);
    return r;
  };
  for (const a of doc.atoms) parent.set(a.id, a.id);
  let comps = doc.atoms.length;
  for (const b of doc.bonds) {
    const ra = parent.has(b.a) ? find(b.a) : -1, rb = parent.has(b.b) ? find(b.b) : -1;
    if (ra >= 0 && rb >= 0 && ra !== rb) { parent.set(ra, rb); comps--; }
  }
  return doc.bonds.length - doc.atoms.length + comps;
}

export const snapshot = (doc: Doc, hist: number, pane3d: boolean): Snapshot =>
  ({ bonds: doc.bonds.length, rings: ringCount(doc), hist, pane3d });

/** Steps: 0 draw a bond, 1 make a ring, 2 check properties, 3 open 3D. Edits must be new history entries (a File > Open load resets history). */
export function stepDone(step: number, base: Snapshot, cur: Live): boolean {
  switch (step) {
    case 0: return cur.bonds > base.bonds && cur.hist > base.hist;
    case 1: return cur.rings > base.rings && cur.hist > base.hist;
    case 2: return cur.propsVisible;
    case 3: return cur.pane3d;
    default: return false;
  }
}
