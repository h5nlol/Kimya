// Pen layer maths (Q3): Ramer–Douglas–Peucker, segment distances for the eraser, smoothed stroke path. Pure; no React.
import type { Stroke } from '../types';

type P = { x: number; y: number };

/** Distance from point p to segment a–b. */
export function segDist(p: P, a: P, b: P): number {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

const cross = (o: P, a: P, b: P) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

/** Shortest distance between segments a–b and c–d (0 when they cross). */
export function segSegDist(a: P, b: P, c: P, d: P): number {
  const d1 = cross(a, b, c), d2 = cross(a, b, d), d3 = cross(c, d, a), d4 = cross(c, d, b);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  return Math.min(segDist(a, c, d), segDist(b, c, d), segDist(c, a, b), segDist(d, a, b));
}

/** Ramer–Douglas–Peucker on a flat [x0,y0,x1,y1,...] polyline; `eps` in the same units. Keeps both end points. */
export function simplify(pts: number[], eps: number): number[] {
  const n = pts.length / 2;
  if (n <= 2) return pts.slice();
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    const a = { x: pts[2 * i], y: pts[2 * i + 1] }, b = { x: pts[2 * j], y: pts[2 * j + 1] };
    let best = -1, bd = eps;
    for (let k = i + 1; k < j; k++) {
      const d = segDist({ x: pts[2 * k], y: pts[2 * k + 1] }, a, b);
      if (d > bd) { bd = d; best = k; }
    }
    if (best >= 0) { keep[best] = 1; stack.push([i, best], [best, j]); }
  }
  const out: number[] = [];
  for (let k = 0; k < n; k++) if (keep[k]) out.push(pts[2 * k], pts[2 * k + 1]);
  return out;
}

/** True when the eraser segment a→b (model units) touches the stroke: distance to any stroke segment ≤ width/2 + r. */
export function strokeHit(s: Stroke, a: P, b: P, r: number): boolean {
  const lim = s.width / 2 + r, p = s.pts, n = p.length / 2;
  if (n === 1) return segDist({ x: p[0], y: p[1] }, a, b) <= lim;
  for (let i = 0; i + 1 < n; i++) {
    if (segSegDist(a, b, { x: p[2 * i], y: p[2 * i + 1] }, { x: p[2 * i + 2], y: p[2 * i + 3] }) <= lim) return true;
  }
  return false;
}

/** Ids of the strokes touched by the eraser segment a→b. */
export const strokesHit = (strokes: Stroke[], a: P, b: P, r: number): number[] => strokes.filter((s) => strokeHit(s, a, b, r)).map((s) => s.id);

/** SVG path of a stroke at `k` px per model unit: quadratic curves through the segment mid points (smooth, passes the end points). A dot gets a zero-ish segment so round caps show. */
export function strokePath(pts: number[], k: number): string {
  const n = pts.length / 2;
  if (n === 0) return '';
  const X = (i: number) => +(pts[2 * i] * k).toFixed(2), Y = (i: number) => +(pts[2 * i + 1] * k).toFixed(2);
  if (n === 1 || (n === 2 && X(0) === X(1) && Y(0) === Y(1))) return `M${X(0)},${Y(0)}l0.01,0`;
  let d = `M${X(0)},${Y(0)}`;
  for (let i = 1; i < n - 1; i++) d += `Q${X(i)},${Y(i)} ${+((X(i) + X(i + 1)) / 2).toFixed(2)},${+((Y(i) + Y(i + 1)) / 2).toFixed(2)}`;
  return d + `L${X(n - 1)},${Y(n - 1)}`;
}

/** Bounding box of a stroke in model units, grown by half its width. */
export function strokeBox(s: Stroke): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < s.pts.length; i += 2) {
    x0 = Math.min(x0, s.pts[i]); x1 = Math.max(x1, s.pts[i]);
    y0 = Math.min(y0, s.pts[i + 1]); y1 = Math.max(y1, s.pts[i + 1]);
  }
  const h = s.width / 2;
  return { x0: x0 - h, y0: y0 - h, x1: x1 + h, y1: y1 + h };
}
