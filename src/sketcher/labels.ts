// Atom label layout shared by DocView (drawing, bond trimming, hover shapes) and Canvas (hit-testing).
import { BOND_LEN } from '../types';
import type { Analysis, Doc } from '../types';

export type Rect = { x0: number; y0: number; x1: number; y1: number };
/** Label layout in px relative to the atom centre. `rects` is the union the bonds must stay out of. */
export type Lab = { wSym: number; side: 1 | -1; h: number; sub: string; rects: Rect[]; chargeAt: number; isoAt: number };

/** Bond length in px at `scale` px per model unit. Every drawing proportion (ACS-1996 style) is a fraction of this. */
export const bondPx = (scale: number) => BOND_LEN * scale;
/** Label font size: 0.36·L, never below 9 px so thumbnails stay legible. */
export const labelFontSize = (scale: number) => Math.max(9, 0.36 * bondPx(scale));

/** Rough text width (IBM Plex Sans): capitals, lowercase, digits and signs. */
export const tw = (t: string, size: number) => [...t].reduce((w, c) => w + size * (/[A-Z*]/.test(c) ? 0.68 : /[a-z]/.test(c) ? 0.52 : /[0-9]/.test(c) ? 0.58 : 0.6), 0);

export const chargeText = (c: number) => (c > 0 ? (c === 1 ? '+' : `${c}+`) : c === -1 ? '–' : `${-c}–`);

/** Distance along the unit ray (ux, uy) from the origin at which it leaves `r` grown by `pad`; 0 if it misses it. */
export function exitT(r: Rect, ux: number, uy: number, pad: number): number {
  let lo = -Infinity, hi = Infinity;
  for (const [u, a, b] of [[ux, r.x0 - pad, r.x1 + pad], [uy, r.y0 - pad, r.y1 + pad]] as const) {
    if (Math.abs(u) < 1e-9) { if (a > 0 || b < 0) return 0; continue; }
    const t1 = a / u, t2 = b / u;
    lo = Math.max(lo, Math.min(t1, t2));
    hi = Math.min(hi, Math.max(t1, t2));
  }
  return hi > Math.max(lo, 0) ? hi : 0;
}

/** Label per atom that has one (heteroatoms, charged/isotopic, isolated; with analysis also terminal carbons). */
export function layoutLabels(doc: Doc, analysis: Analysis | null | undefined, fs: number): Map<number, Lab> {
  const atomMap = new Map(doc.atoms.map((a) => [a.id, a]));
  const adj = new Map<number, number[]>();
  for (const b of doc.bonds) {
    adj.set(b.a, [...(adj.get(b.a) ?? []), b.b]);
    adj.set(b.b, [...(adj.get(b.b) ?? []), b.a]);
  }
  const out = new Map<number, Lab>();
  const yh = fs * 0.5;
  for (const a of doc.atoms) {
    const nb = adj.get(a.id) ?? [];
    const info = analysis?.atoms.get(a.id);
    if (!(a.el !== 'C' || nb.length === 0 || a.charge !== 0 || a.isotope !== undefined || (analysis && nb.length === 1))) continue;
    const h = info && !info.error ? info.h : 0;
    const sub = h > 1 ? String(h) : '';
    const wSym = tw(a.el, fs), wH = h ? tw('H', fs) + tw(sub, fs * 0.7) : 0;
    // H goes on the side with more room: the side bonds lean away from (right on a tie, like "OH")
    const dirs = nb.map((id) => { const q = atomMap.get(id)!; const d = Math.hypot(q.x - a.x, q.y - a.y) || 1; return (q.x - a.x) / d; });
    const lean = Math.max(-1, ...dirs) - Math.max(-1, ...dirs.map((x) => -x)); // >0: bonds go right
    const side: 1 | -1 = !nb.length ? (/^(O|S|Se|F|Cl|Br|I)$/.test(a.el) ? -1 : 1) : lean > 0.05 ? -1 : 1;
    const right = wSym / 2 + (side > 0 ? wH : 0), left = -wSym / 2 - (side < 0 ? wH : 0);
    const rects: Rect[] = [{ x0: -wSym / 2, y0: -yh, x1: wSym / 2, y1: yh }];
    if (h) rects.push({ x0: side > 0 ? wSym / 2 : left, x1: side > 0 ? right : -wSym / 2, y0: -yh, y1: sub ? yh * 1.25 : yh });
    if (a.charge !== 0) rects.push({ x0: right, x1: right + 1 + tw(chargeText(a.charge), fs * 0.7), y0: -fs * 0.95, y1: -fs * 0.2 });
    if (a.isotope !== undefined) rects.push({ x0: left - 1 - tw(String(a.isotope), fs * 0.7), x1: left, y0: -fs * 0.95, y1: -fs * 0.2 });
    out.set(a.id, { wSym, side, h, sub, rects, chargeAt: right + 1, isoAt: left - 1 });
  }
  return out;
}

/** Bounding box of a label's rects (px, relative to the atom centre). */
export const labelBox = (lab: Lab): Rect => ({
  x0: Math.min(...lab.rects.map((r) => r.x0)), x1: Math.max(...lab.rects.map((r) => r.x1)),
  y0: Math.min(...lab.rects.map((r) => r.y0)), y1: Math.max(...lab.rects.map((r) => r.y1)),
});
