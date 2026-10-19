// Model↔screen transform, hit-testing and bond-direction math. y grows downward; angles in radians, atan2(dy, dx).
import { BOND_LEN, PX_PER_UNIT } from '../types';
import type { CanvasObject, Doc, Hover, Selection, TextObject, View } from '../types';

export type Pt = { x: number; y: number };
export type Box4 = { x: number; y: number; w: number; h: number };
export type HandleDir = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
export const HANDLES: HandleDir[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
export const TEXT_LINE_HEIGHT = 1.35;

// Hit radii equal the hover shapes: atom circle r = 0.22·L, bond capsule half-width 0.16·L (L = BOND_LEN), in model units
export const ATOM_R = 0.22 * BOND_LEN;
export const BOND_R = 0.16 * BOND_LEN;
const STEP = Math.PI / 6;
const TAU = Math.PI * 2;

export const toScreen = (v: View, p: Pt): Pt => ({ x: p.x * PX_PER_UNIT * v.zoom + v.x, y: p.y * PX_PER_UNIT * v.zoom + v.y });
export const toModel = (v: View, sx: number, sy: number): Pt => ({ x: (sx - v.x) / (PX_PER_UNIT * v.zoom), y: (sy - v.y) / (PX_PER_UNIT * v.zoom) });
export const polar = (from: Pt, angle: number, len = BOND_LEN): Pt => ({ x: from.x + Math.cos(angle) * len, y: from.y + Math.sin(angle) * len });

/** Label boxes (px, relative to the atom centre, as laid out by labels.ts) at `k` px per model unit. */
export type LabelHits = { boxes: Map<number, { x0: number; y0: number; x1: number; y1: number }>; k: number };

/** Nearest atom within ATOM_R*tol (tol > 1 for touch), or inside its label box + 3 px (grown by tol). */
export function hitAtom(doc: Doc, x: number, y: number, tol = 1, exclude: number[] = [], lab?: LabelHits): number | null {
  let best: number | null = null, bestD = Infinity;
  const r2 = (ATOM_R * tol) ** 2;
  for (const a of doc.atoms) {
    if (exclude.includes(a.id)) continue;
    const d = (a.x - x) ** 2 + (a.y - y) ** 2;
    let hit = d <= r2;
    const bx = lab?.boxes.get(a.id);
    if (!hit && bx && lab) {
      const px = (x - a.x) * lab.k, py = (y - a.y) * lab.k, pad = 3 * tol;
      hit = px >= bx.x0 - pad && px <= bx.x1 + pad && py >= bx.y0 - pad && py <= bx.y1 + pad;
    }
    if (hit && d < bestD) { best = a.id; bestD = d; }
  }
  return best;
}

function segDist(px: number, py: number, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / l2)) : 0;
  return Math.hypot(px - a.x - t * dx, py - a.y - t * dy);
}

/** Touch hit target radius in screen px (44 px targets). */
export const TOUCH_R = 22;

/**
 * Touch hit-test in screen-sized targets: bonds and atoms both reach TOUCH_R px, but an atom only wins within 28% of its
 * shortest bond (so the middle of a bond is always a bond hit, never swallowed by the neighbouring atoms). `k` = px per model unit.
 */
export function hitTestTouch(doc: Doc, x: number, y: number, k: number, lab?: LabelHits): Hover {
  const R = TOUCH_R / k, at = new Map(doc.atoms.map((p) => [p.id, p]));
  const minBond = new Map<number, number>();
  for (const b of doc.bonds) {
    const p = at.get(b.a), q = at.get(b.b);
    if (!p || !q) continue;
    const l = Math.hypot(p.x - q.x, p.y - q.y);
    for (const id of [b.a, b.b]) minBond.set(id, Math.min(minBond.get(id) ?? Infinity, l));
  }
  let ba: number | null = null, bd = Infinity;
  for (const a of doc.atoms) {
    const d = Math.hypot(a.x - x, a.y - y);
    let hit = d <= Math.min(R, 0.28 * (minBond.get(a.id) ?? Infinity));
    const bx = lab?.boxes.get(a.id);
    if (!hit && bx) {
      const px = (x - a.x) * k, py = (y - a.y) * k;
      hit = px >= bx.x0 - 6 && px <= bx.x1 + 6 && py >= bx.y0 - 6 && py <= bx.y1 + 6;
    }
    if (hit && d < bd) { ba = a.id; bd = d; }
  }
  if (ba !== null) return { kind: 'atom', id: ba };
  let best: Hover = null;
  bd = R;
  for (const b of doc.bonds) {
    const p = at.get(b.a), q = at.get(b.b);
    if (!p || !q) continue;
    const d = segDist(x, y, p, q);
    if (d <= bd) { best = { kind: 'bond', id: b.id }; bd = d; }
  }
  return best;
}

/** Atoms win over bonds. */
export function hitTest(doc: Doc, x: number, y: number, tol = 1, lab?: LabelHits): Hover {
  const a = hitAtom(doc, x, y, tol, [], lab);
  if (a !== null) return { kind: 'atom', id: a };
  const at = new Map(doc.atoms.map((p) => [p.id, p]));
  let best: Hover = null, bd = BOND_R * tol;
  for (const b of doc.bonds) {
    const p = at.get(b.a), q = at.get(b.b);
    if (!p || !q) continue;
    const d = segDist(x, y, p, q);
    if (d <= bd) { best = { kind: 'bond', id: b.id }; bd = d; }
  }
  return best;
}

/** Drag angle snapped to 30° steps (free = Shift). */
export const snapAngle = (dx: number, dy: number, free = false): number => {
  const a = Math.atan2(dy, dx);
  return free ? a : Math.round(a / STEP) * STEP;
};

/** End point of a new bond of BOND_LEN from `from` toward `to`. */
export const bondEnd = (from: Pt, to: Pt, free = false): Pt => polar(from, snapAngle(to.x - from.x, to.y - from.y, free));

const norm = (a: number) => ((a % TAU) + TAU) % TAU;

/** Angle for the next bond on an atom: bisect the largest gap; degree 0 → up-right; degree 1 → 120° zigzag. */
export function defaultDirection(doc: Doc, atomId: number): number {
  const at = new Map(doc.atoms.map((p) => [p.id, p]));
  const me = at.get(atomId);
  if (!me) return 0;
  const nbrsOf = (id: number) => doc.bonds.flatMap((b) => (b.a === id ? [b.b] : b.b === id ? [b.a] : [])).map((i) => at.get(i)!).filter(Boolean);
  const nbrs = nbrsOf(atomId);
  if (nbrs.length === 0) return -STEP;
  const ang = nbrs.map((n) => Math.atan2(n.y - me.y, n.x - me.x));
  if (nbrs.length === 1) {
    const c1 = ang[0] + (2 * Math.PI) / 3, c2 = ang[0] - (2 * Math.PI) / 3;
    // trans zigzag: new bond on the opposite side of the existing bond from the neighbour's other substituent
    const n = nbrs[0];
    const other = nbrsOf(n.id).find((o) => o.id !== atomId);
    if (!other) return c1;
    const dx = me.x - n.x, dy = me.y - n.y;
    const side = dx * (other.y - n.y) - dy * (other.x - n.x);
    const cross = (c: number) => dx * Math.sin(c) - dy * Math.cos(c);
    return cross(c1) * side < 0 ? c1 : c2;
  }
  const s = ang.map(norm).sort((a, b) => a - b);
  let bestGap = -1, bestAt = 0;
  s.forEach((a, i) => {
    const gap = i === s.length - 1 ? s[0] + TAU - a : s[i + 1] - a;
    if (gap > bestGap) { bestGap = gap; bestAt = a; }
  });
  return norm(bestAt + bestGap / 2);
}

const approxWidth = (t: string, fontSize: number, bold?: boolean): number => {
  const k = bold ? 1.07 : 1;
  return [...t].reduce((w, c) => w + fontSize * k * (/[A-Z*]/.test(c) ? 0.68 : /[a-z]/.test(c) ? 0.52 : /[0-9]/.test(c) ? 0.58 : /\s/.test(c) ? 0.3 : 0.6), 0);
};
let measureCtx: CanvasRenderingContext2D | null | undefined;
const widthCache = new Map<string, number>();

/** Width of one line of text in px. In the browser: real IBM Plex Sans metrics via canvas, so the SVG wrapping matches the
 *  editing textarea. In Node tests, or before the web font has loaded: a rough per-character estimate. */
export function measureTextLine(t: string, fontSize: number, bold?: boolean): number {
  if (typeof document !== 'undefined') {
    const font = `${bold ? 600 : 400} ${fontSize}px "IBM Plex Sans"`;
    try {
      if (measureCtx === undefined) measureCtx = document.createElement('canvas').getContext('2d');
      if (measureCtx && document.fonts?.check(font)) {
        const key = `${font}|${t}`;
        let w = widthCache.get(key);
        if (w === undefined) {
          measureCtx.font = font;
          w = measureCtx.measureText(t).width;
          if (widthCache.size > 5000) widthCache.clear();
          widthCache.set(key, w);
        }
        return w;
      }
    } catch { /* fall back to the estimate */ }
  }
  return approxWidth(t, fontSize, bold);
}

/** Word-wrap `text` to fit within `maxWidthPx` (at `fontSize` px). Preserves explicit newlines. */
export function wrapText(text: string, maxWidthPx: number, fontSize: number, bold?: boolean): string[] {
  const limit = Math.max(fontSize, maxWidthPx);
  const out: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    if (!para) { out.push(''); continue; }
    const words = para.split(' ');
    let cur = '';
    for (const word of words) {
      const cand = cur ? `${cur} ${word}` : word;
      if (!cur && measureTextLine(word, fontSize, bold) > limit) {
        let chunk = '';
        for (const ch of word) {
          if (chunk && measureTextLine(chunk + ch, fontSize, bold) > limit) { out.push(chunk); chunk = ch; }
          else chunk += ch;
        }
        cur = chunk;
      } else if (cur && measureTextLine(cand, fontSize, bold) > limit) {
        out.push(cur);
        cur = word;
      } else {
        cur = cand;
      }
    }
    out.push(cur);
  }
  return out.length ? out : [''];
}

/** Height of a text object in model units based on its wrapped lines and fontSize. */
export function textHeightUnits(o: Pick<TextObject, 'text' | 'w' | 'fontSize' | 'bold'>): number {
  const lines = wrapText(o.text || ' ', o.w * PX_PER_UNIT, o.fontSize, o.bold);
  return Math.max(o.fontSize * 1.4, lines.length * o.fontSize * TEXT_LINE_HEIGHT) / PX_PER_UNIT;
}

/** Bounding box of a canvas object in model units. */
export function objectBox(o: CanvasObject): Box4 {
  return o.kind === 'image' ? { x: o.x, y: o.y, w: o.w, h: o.h } : { x: o.x, y: o.y, w: o.w, h: textHeightUnits(o) };
}

/** The 8 resize handle centres (4 corners + 4 sides) for `box` in model units. */
export function handlePoints(box: Box4): Record<HandleDir, Pt> {
  const { x, y, w, h } = box, mx = x + w / 2, my = y + h / 2, r = x + w, b = y + h;
  return {
    nw: { x, y }, n: { x: mx, y }, ne: { x: r, y }, e: { x: r, y: my },
    se: { x: r, y: b }, s: { x: mx, y: b }, sw: { x, y: b }, w: { x, y: my },
  };
}

/** Closest handle of `box` within `tolModel` model units, or null. A point inside the box only counts within `tolInside`
 *  (default: the same), so big touch targets reach outward without swallowing the body of a small box. */
export function hitHandle(box: Box4, x: number, y: number, tolModel: number, tolInside = tolModel): HandleDir | null {
  const pts = handlePoints(box);
  const inside = x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h;
  const tol = inside ? Math.min(tolModel, tolInside) : tolModel;
  let best: HandleDir | null = null, bd = tol * tol;
  for (const dir of HANDLES) {
    const p = pts[dir], d = (p.x - x) ** 2 + (p.y - y) ** 2;
    if (d <= bd) { best = dir; bd = d; }
  }
  return best;
}

/** Topmost canvas object whose box contains (x, y) (with optional `pad` in model units), or null. */
export function hitObject(doc: Doc, x: number, y: number, pad = 0): CanvasObject | null {
  const objs = doc.objects ?? [];
  for (let i = objs.length - 1; i >= 0; i--) {
    const o = objs[i], b = objectBox(o);
    if (x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - pad && y <= b.y + b.h + pad) return o;
  }
  return null;
}

/** Atoms inside the rectangle, bonds with both atoms inside, and objects inside/overlapping the rectangle. */
export function rectSelect(doc: Doc, a: Pt, b: Pt): Selection {
  const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
  const inside = new Set(doc.atoms.filter((p) => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1).map((p) => p.id));
  const objects = (doc.objects ?? []).filter((o) => {
    const box = objectBox(o), cx = box.x + box.w / 2, cy = box.y + box.h / 2;
    return (o.x >= x0 && o.x <= x1 && o.y >= y0 && o.y <= y1) || (cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1);
  }).map((o) => o.id);
  return { atoms: [...inside], bonds: doc.bonds.filter((x) => inside.has(x.a) && inside.has(x.b)).map((x) => x.id), objects };
}

const DEG = Math.PI / 180;

/** Regular n-gon vertices around `centre`, first vertex at `start` radians (y down, so angles run clockwise). */
export function polyAt(n: number, centre: Pt, start: number, side = BOND_LEN): Pt[] {
  const R = side / (2 * Math.sin(Math.PI / n));
  return Array.from({ length: n }, (_, k) => polar(centre, start + (2 * Math.PI * k) / n, R));
}

/** Circumradius / apothem of a regular n-gon with the given side. */
export const ringRadius = (n: number, side = BOND_LEN) => side / (2 * Math.sin(Math.PI / n));
export const ringApothem = (n: number, side = BOND_LEN) => side / (2 * Math.tan(Math.PI / n));

/** Ring outline for free placement: side = BOND_LEN, vertex up (flat sides for the square), rotated clockwise by rotationDeg. */
export function ringPolygon(size: number, centre: Pt, rotationDeg = 0): Pt[] {
  return polyAt(size, centre, (size === 4 ? -Math.PI / 4 : -Math.PI / 2) + rotationDeg * DEG);
}

/** Zigzag from start along the drag direction (30° snap unless shift). Bonds = round(len / (BOND_LEN·cos30°)), min 1; returns bonds+1 points. */
export function chainPoints(start: Pt, end: Pt, shift = false): Pt[] {
  const dx = end.x - start.x, dy = end.y - start.y;
  const axis = snapAngle(dx, dy, shift);
  const step = BOND_LEN * Math.cos(STEP);
  const n = Math.max(1, Math.round(Math.hypot(dx, dy) / step));
  const pts: Pt[] = [start];
  for (let k = 0; k < n; k++) pts.push(polar(pts[k], axis + (k % 2 ? STEP : -STEP)));
  return pts;
}

/** Sign (±1, 0 on the axis) of which side of the directed line a→b the point c lies on; matches DocView's normal n = (-uy, ux). */
export const sideOf = (a: Pt, b: Pt, c: Pt): number => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));

const RING_MAX_PATH = 8; // ring size <= 9

/**
 * For every double bond that lies in a ring (size <= 9), the centroid of the smallest ring containing it.
 * Bonds shared by two equally small rings use the ring whose centroid is on the side of the bond with more atoms.
 * Non-ring double bonds are absent from the map. Pure: memoise per doc in the caller.
 */
export function ringCentroids(doc: Doc): Map<number, Pt> {
  const at = new Map(doc.atoms.map((p) => [p.id, p]));
  const nbrs = new Map<number, { to: number; bond: number }[]>();
  for (const b of doc.bonds) {
    if (!at.has(b.a) || !at.has(b.b)) continue;
    (nbrs.get(b.a) ?? nbrs.set(b.a, []).get(b.a)!).push({ to: b.b, bond: b.id });
    (nbrs.get(b.b) ?? nbrs.set(b.b, []).get(b.b)!).push({ to: b.a, bond: b.id });
  }
  const out = new Map<number, Pt>();
  for (const bond of doc.bonds) {
    if (bond.order !== 2) continue;
    const pa = at.get(bond.a), pb = at.get(bond.b);
    if (!pa || !pb) continue;
    // BFS from b (not through this bond) → shortest ring path length
    const dist = new Map<number, number>([[bond.b, 0]]);
    for (let q = [bond.b]; q.length;) {
      const next: number[] = [];
      for (const u of q) {
        const d = dist.get(u)!;
        if (d >= RING_MAX_PATH) continue;
        for (const e of nbrs.get(u) ?? []) if (e.bond !== bond.id && !dist.has(e.to)) { dist.set(e.to, d + 1); next.push(e.to); }
      }
      q.length = 0; q.push(...next);
    }
    const L = dist.get(bond.a);
    if (L === undefined) continue;
    // enumerate all shortest paths a → b (length L), each one a candidate ring
    const rings: number[][] = [];
    const walk = (u: number, path: number[]) => {
      if (rings.length > 8) return;
      const left = L - (path.length - 1);
      if (left === 0) { if (u === bond.b) rings.push(path); return; }
      for (const e of nbrs.get(u) ?? []) {
        if (e.bond === bond.id || path.includes(e.to)) continue;
        if (dist.get(e.to) === left - 1) walk(e.to, [...path, e.to]);
      }
    };
    walk(bond.a, [bond.a]);
    const cands = rings.map((r) => {
      const ps = r.map((i) => at.get(i)!);
      const c = { x: ps.reduce((s, p) => s + p.x, 0) / ps.length, y: ps.reduce((s, p) => s + p.y, 0) / ps.length };
      return { c, side: sideOf(pa, pb, c) };
    }).filter((r) => r.side !== 0);
    if (!cands.length) continue;
    let best = cands[0];
    if (cands.some((r) => r.side !== best.side)) {
      let pos = 0, neg = 0;
      for (const p of doc.atoms) { const s = sideOf(pa, pb, p); if (s > 0) pos++; else if (s < 0) neg++; }
      const want = pos >= neg ? 1 : -1;
      best = cands.find((r) => r.side === want) ?? best;
    }
    out.set(bond.id, best.c);
  }
  return out;
}
