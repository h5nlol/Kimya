// Pure, non-interactive renderer shared by Canvas, template shadows and thumbnails.
import { useMemo, useSyncExternalStore } from 'react';
import { BOND_LEN, PX_PER_UNIT } from '../types';
import type { Analysis, Bond, ColorScheme, Doc } from '../types';
import { atomColor2D } from '../chem/colors';
import { HANDLES, handlePoints, objectBox, ringCentroids, sideOf, TEXT_LINE_HEIGHT, wrapText } from './geometry';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
// chemistry text stays LTR even inside an RTL page
const LTR = { dir: 'ltr' };
const chargeText = (c: number) => (c > 0 ? (c === 1 ? '+' : `${c}+`) : c === -1 ? '–' : `${-c}–`);
/** CPK without an override: the theme's own CSS variables (live with the theme, identical to before the colour schemes existed). */
const cssColor = (el: string) => (el === 'C' || el === 'H' ? 'var(--atom-label)' : `var(--el-${el}, var(--el-other))`);

/** Canvas background + text colour that label colours are checked against. */
export type CanvasColors = { bg: string; text: string };

// canvas colours from the computed CSS vars, re-read once per theme change (data-theme attribute or OS scheme)
let themeVersion = 0, cached: { v: number; c: CanvasColors } | null = null, themeWatching = false;
const themeListeners = new Set<() => void>();
function watchTheme() {
  if (themeWatching) return;
  themeWatching = true;
  const bump = () => { themeVersion++; themeListeners.forEach((l) => l()); };
  new MutationObserver(bump).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', bump);
}
const subscribeTheme = (l: () => void) => { watchTheme(); themeListeners.add(l); return () => { themeListeners.delete(l); }; };
const themeSnapshot = () => themeVersion;
export function readCanvasColors(): CanvasColors {
  if (cached?.v === themeVersion) return cached.c;
  const root = document.documentElement, cs = getComputedStyle(root), t = root.dataset.theme;
  const dark = t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  const c = { bg: cs.getPropertyValue('--canvas-bg').trim() || (dark ? '#121214' : '#ffffff'), text: cs.getPropertyValue('--text').trim() || (dark ? '#f4f4f5' : '#18181b') };
  cached = { v: themeVersion, c };
  return c;
}

/** Selection / hover halos drawn under the bonds and behind the labels. Optional; thumbnails omit it. */
export type Marks = {
  selAtoms?: Set<number>; selBonds?: Set<number>; hovAtoms?: Set<number>; hovBonds?: Set<number>;
  selObjects?: Set<number>; hovObjects?: Set<number>; editingObjectId?: number | null;
};

type Rect = { x0: number; y0: number; x1: number; y1: number };
/** Label layout in px relative to the atom centre. `rects` is the union the bonds must stay out of. */
type Lab = { wSym: number; side: 1 | -1; h: number; sub: string; rects: Rect[]; chargeAt: number; isoAt: number };

/** Rough text width (IBM Plex Sans): capitals, lowercase, digits and signs. */
const tw = (t: string, size: number) => [...t].reduce((w, c) => w + size * (/[A-Z*]/.test(c) ? 0.68 : /[a-z]/.test(c) ? 0.52 : /[0-9]/.test(c) ? 0.58 : 0.6), 0);

/** Distance along the unit ray (ux, uy) from the origin at which it leaves `r` grown by `pad`; 0 if it misses it. */
function exitT(r: Rect, ux: number, uy: number, pad: number): number {
  let lo = -Infinity, hi = Infinity;
  for (const [u, a, b] of [[ux, r.x0 - pad, r.x1 + pad], [uy, r.y0 - pad, r.y1 + pad]] as const) {
    if (Math.abs(u) < 1e-9) { if (a > 0 || b < 0) return 0; continue; }
    const t1 = a / u, t2 = b / u;
    lo = Math.max(lo, Math.min(t1, t2));
    hi = Math.min(hi, Math.max(t1, t2));
  }
  return hi > Math.max(lo, 0) ? hi : 0;
}

/** Direction (radians) bisecting the largest gap between the given angles; away from everything if there are none. */
function freeDirection(angles: number[]): number {
  if (!angles.length) return -Math.PI / 2;
  const s = angles.map((a) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)).sort((p, q) => p - q);
  let best = -1, at = 0;
  s.forEach((a, i) => {
    const gap = (i === s.length - 1 ? s[0] + 2 * Math.PI : s[i + 1]) - a;
    if (gap > best) { best = gap; at = a + gap / 2; }
  });
  return at;
}

/** Renders bonds + labels of `doc` into an SVG <g>, in model units scaled by `scale` px/unit (origin at 0,0).
 *  With `analysis`: implicit-H labels (OH, NH2, H3C), valence-error rings and (with `showStereo`) R/S + E/Z descriptors. */
export type DocViewProps = {
  doc: Doc; scale: number; marks?: Marks; analysis?: Analysis | null; showStereo?: boolean;
  /** Atom colour scheme (default 'cpk'). A per-atom `color` always wins. */
  scheme?: ColorScheme;
  /** Explicit canvas colours (export, tests). Omitted: read from the computed CSS vars once per theme. */
  colors?: CanvasColors;
};

export function DocView(props: DocViewProps) {
  return props.colors ? <DocViewBody {...props} colors={props.colors} /> : <ThemedDocView {...props} />;
}

function ThemedDocView(props: DocViewProps) {
  useSyncExternalStore(subscribeTheme, themeSnapshot, themeSnapshot);
  return <DocViewBody {...props} colors={readCanvasColors()} />;
}

function DocViewBody({ doc, scale, marks, analysis, showStereo, scheme = 'cpk', colors }: DocViewProps & { colors: CanvasColors }) {
  const zoom = scale / PX_PER_UNIT;
  const lw = clamp(1.6 * zoom, 1, 3.2);
  const fs = 15 * clamp(zoom, 0.7, 1.8);
  const sp = Math.max(3, 0.11 * BOND_LEN * scale);

  const { atomMap, adj, rings } = useMemo(() => {
    const atomMap = new Map(doc.atoms.map((a) => [a.id, a]));
    const adj = new Map<number, number[]>();
    for (const b of doc.bonds) {
      adj.set(b.a, [...(adj.get(b.a) ?? []), b.b]);
      adj.set(b.b, [...(adj.get(b.b) ?? []), b.a]);
    }
    return { atomMap, adj, rings: ringCentroids(doc) };
  }, [doc]);

  /** Label per atom that has one (heteroatoms, charged/isotopic, isolated; with analysis also terminal carbons). */
  const labels = useMemo(() => {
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
  }, [doc, adj, atomMap, analysis, fs]);

  const S = (p: { x: number; y: number }) => ({ x: p.x * scale, y: p.y * scale });
  const stroke = { stroke: 'var(--bond)', strokeWidth: lw, strokeLinecap: 'round' as const };
  const showLabel = (a: { id: number }) => labels.has(a.id);
  /** How far a bond leaving `a` along the unit vector (dx, dy) stops short of the atom centre: clear of the whole label. */
  const trim = (a: { id: number }, dx: number, dy: number, order: number) => {
    const lab = labels.get(a.id);
    if (!lab) return 0;
    const pad = Math.max(4, fs * 0.28) + (order === 3 ? sp : order === 2 ? sp / 2 : 0);
    return Math.max(0, ...lab.rects.map((r) => exitT(r, dx, dy, pad)));
  };

  /** Bond endpoints in px: true atom centres A0/B0 and the label-trimmed A/B (shared by the bond and its halo). */
  const ends = (b: Bond) => {
    const pa = atomMap.get(b.a), pb = atomMap.get(b.b);
    if (!pa || !pb) return null;
    const A0 = S(pa), B0 = S(pb);
    const len0 = Math.hypot(B0.x - A0.x, B0.y - A0.y) || 1;
    const ux = (B0.x - A0.x) / len0, uy = (B0.y - A0.y) / len0;
    const ta = trim(pa, ux, uy, b.order), tb = trim(pb, -ux, -uy, b.order);
    // trimmed endpoints; if labels would swallow the bond keep a minimal stub
    const k = ta + tb > len0 * 0.9 ? (len0 * 0.9) / (ta + tb) : 1;
    const A = { x: A0.x + ux * ta * k, y: A0.y + uy * ta * k }, B = { x: B0.x - ux * tb * k, y: B0.y - uy * tb * k };
    return { pa, pb, A0, B0, len0, ux, uy, ta, tb, k, A, B };
  };

  const bondShape = (b: Bond) => {
    const e = ends(b);
    if (!e) return null;
    const { pa, pb, A0, B0, len0, ux, uy, ta, tb, k, A, B } = e;
    const nx = -uy, ny = ux, la = showLabel(pa), lb = showLabel(pb);
    const len = Math.hypot(B.x - A.x, B.y - A.y) || 1;
    /** line parallel to the trimmed axis at offset o, inset i1/i2 from the trimmed ends */
    const ln = (o: number, i1 = 0, i2 = i1, key = 0) => (
      <line key={key} x1={A.x + ux * i1 + nx * o} y1={A.y + uy * i1 + ny * o} x2={B.x - ux * i2 + nx * o} y2={B.y - uy * i2 + ny * o} style={stroke} />
    );
    // wedge width grows linearly from the true atom A0; s = distance from A0
    const wAt = (s: number) => sp * 1.1 * (s / len0);
    if (b.stereo === 'up') {
      const w1 = wAt(ta * k), w2 = wAt(len0 - tb * k);
      return <polygon points={`${A.x + nx * w1},${A.y + ny * w1} ${B.x + nx * w2},${B.y + ny * w2} ${B.x - nx * w2},${B.y - ny * w2} ${A.x - nx * w1},${A.y - ny * w1}`} style={{ fill: 'var(--bond)' }} />;
    }
    if (b.stereo === 'down') {
      const n = Math.max(4, Math.round(len / 5));
      return (
        <g>{Array.from({ length: n }, (_, i) => {
          const t = (i + 1) / n, w = wAt(ta * k + len * t), cx = A.x + ux * len * t, cy = A.y + uy * len * t;
          return <line key={i} x1={cx + nx * w} y1={cy + ny * w} x2={cx - nx * w} y2={cy - ny * w} style={{ ...stroke, strokeWidth: lw * 0.8 }} />;
        })}</g>
      );
    }
    if (b.stereo === 'either') {
      const n = Math.max(6, Math.round(len / 3));
      let d = `M${A.x},${A.y}`;
      for (let i = 1; i <= n; i++) {
        const t = i / n, o = i === n ? 0 : (i % 2 ? 1 : -1) * sp * 0.6;
        d += ` L${A.x + ux * len * t + nx * o},${A.y + uy * len * t + ny * o}`;
      }
      return <path d={d} style={{ ...stroke, fill: 'none', strokeLinejoin: 'round' }} />;
    }
    if (b.order === 1) return ln(0);
    if (b.order === 3) return <g>{ln(0, 0, 0, 0)}{ln(sp, 0, 0, 1)}{ln(-sp, 0, 0, 2)}</g>;
    // double bond in a ring: main line on the axis, shorter line toward the ring centroid (always inside the ring)
    const ctr = rings.get(b.id);
    if (ctr) {
      const side = sideOf(A0, B0, ctr), inset = 0.15 * len;
      return <g>{ln(0, 0, 0, 0)}{ln(side * sp, inset, inset, 1)}</g>;
    }
    // terminal double bond (C=O style): centred pair
    if ((adj.get(pa.id)?.length ?? 0) <= 1 || (adj.get(pb.id)?.length ?? 0) <= 1) return <g>{ln(sp / 2, 0, 0, 0)}{ln(-sp / 2, 0, 0, 1)}</g>;
    // other chain double bonds: second line toward the side with more neighbours; centred pair when balanced
    let side = 0;
    for (const [from, other] of [[pa, b.b], [pb, b.a]] as const) {
      for (const c of adj.get(from.id) ?? []) {
        if (c === other) continue;
        const q = atomMap.get(c);
        if (q) side += Math.sign((q.x - from.x) * (-uy) + (q.y - from.y) * ux);
      }
    }
    side = Math.sign(side);
    return side ? <g>{ln(0, 0, 0, 0)}{ln(side * sp, la ? 0 : sp, lb ? 0 : sp, 1)}</g> : <g>{ln(sp / 2, 0, 0, 0)}{ln(-sp / 2, 0, 0, 1)}</g>;
  };

  /** R/S next to stereocentres, E/Z beside double-bond midpoints: in the free space (largest gap / side without substituents). */
  const notes: { key: string; x: number; y: number; text: string }[] = [];
  if (showStereo && analysis) {
    for (const a of doc.atoms) {
      const cip = analysis.atoms.get(a.id)?.cip;
      if (!cip) continue;
      const P = S(a);
      const ang = (adj.get(a.id) ?? []).map((id) => { const q = S(atomMap.get(id)!); return Math.atan2(q.y - P.y, q.x - P.x); });
      const th = freeDirection(ang), dx = Math.cos(th), dy = Math.sin(th);
      const lab = labels.get(a.id);
      const r = lab ? Math.max(...lab.rects.map((q) => exitT(q, dx, dy, 0))) + 9 : 17;
      notes.push({ key: `a${a.id}`, x: P.x + dx * r, y: P.y + dy * r, text: `(${cip})` });
    }
    for (const b of doc.bonds) {
      const ez = analysis.bondCip.get(b.id), pa = atomMap.get(b.a), pb = atomMap.get(b.b);
      if (!ez || !pa || !pb) continue;
      const A = S(pa), B = S(pb), len = Math.hypot(B.x - A.x, B.y - A.y) || 1;
      const ux = (B.x - A.x) / len, uy = (B.y - A.y) / len;
      const ctr = rings.get(b.id);
      let side = ctr ? sideOf(pa, pb, ctr) : 0; // the side the second bond line is drawn on
      if (!ctr) {
        for (const [from, other] of [[pa, b.b], [pb, b.a]] as const) {
          for (const c of adj.get(from.id) ?? []) {
            const q = atomMap.get(c);
            if (c !== other && q) side += Math.sign((q.x - from.x) * -uy + (q.y - from.y) * ux);
          }
        }
        side = Math.sign(side);
      }
      const o = -(side || -1) * 11;
      notes.push({ key: `b${b.id}`, x: (A.x + B.x) / 2 - uy * o, y: (A.y + B.y) / 2 + ux * o, text: `(${ez})` });
    }
  }

  return (
    <g>
      {/* bond halos */}
      {doc.bonds.map((b) => {
        const sel = !!marks?.selBonds?.has(b.id), h = !!marks?.hovBonds?.has(b.id);
        const e = sel || h ? ends(b) : null;
        if (!e) return null;
        const { A, B } = e;
        return <line key={`h${b.id}`} x1={A.x} y1={A.y} x2={B.x} y2={B.y} style={{ stroke: sel ? 'var(--selection)' : 'var(--hover)', strokeWidth: sel ? lw + 6 : 6, strokeLinecap: 'round' }} />;
      })}
      {doc.bonds.map((b) => <g key={b.id}>{bondShape(b)}</g>)}
      {/* atom halos, valence-error rings, labels */}
      {doc.atoms.map((a) => {
        const P = S(a);
        const sel = !!marks?.selAtoms?.has(a.id), h = !!marks?.hovAtoms?.has(a.id);
        const lab = labels.get(a.id);
        const box = lab && { x0: Math.min(...lab.rects.map((r) => r.x0)), x1: Math.max(...lab.rects.map((r) => r.x1)), y0: Math.min(...lab.rects.map((r) => r.y0)), y1: Math.max(...lab.rects.map((r) => r.y1)) };
        const col = a.color || scheme !== 'cpk' ? atomColor2D(scheme, a.el, a.color, colors.bg, colors.text) : cssColor(a.el);
        const t = { ...LTR, dominantBaseline: 'central' as const, style: { fill: col, fontFamily: 'inherit' } };
        return (
          <g key={a.id}>
            {(sel || h) && (box
              ? <rect x={P.x + box.x0 - 3} y={P.y + box.y0 - 3} width={box.x1 - box.x0 + 6} height={box.y1 - box.y0 + 6} rx={4} style={{ fill: sel ? 'var(--selection)' : 'none', stroke: 'var(--accent)', strokeWidth: 1.5 }} />
              : <circle cx={P.x} cy={P.y} r={7} style={{ fill: sel ? 'var(--selection)' : 'none', stroke: 'var(--accent)', strokeWidth: 1.5 }} />)}
            {analysis?.atoms.get(a.id)?.error && <circle cx={P.x} cy={P.y} r={10} style={{ fill: 'none', stroke: 'var(--danger)', strokeWidth: 1.5 }} />}
            {lab && (
              <>
                <text x={P.x} y={P.y} {...t} textAnchor="middle" fontSize={fs}>{a.el}</text>
                {lab.h > 0 && (
                  <text x={P.x + (lab.side > 0 ? lab.wSym / 2 : -lab.wSym / 2)} y={P.y} {...t} textAnchor={lab.side > 0 ? 'start' : 'end'} fontSize={fs}>
                    H{lab.sub && <tspan dy={fs * 0.28} fontSize={fs * 0.7}>{lab.sub}</tspan>}
                  </text>
                )}
                {a.charge !== 0 && <text x={P.x + lab.chargeAt} y={P.y - fs * 0.45} {...t} textAnchor="start" fontSize={fs * 0.7}>{chargeText(a.charge)}</text>}
                {a.isotope !== undefined && <text x={P.x + lab.isoAt} y={P.y - fs * 0.45} {...t} textAnchor="end" fontSize={fs * 0.7}>{a.isotope}</text>}
              </>
            )}
          </g>
        );
      })}
      {notes.map((n) => (
        <text key={n.key} x={n.x} y={n.y} {...LTR} textAnchor="middle" dominantBaseline="central" fontSize={10} style={{ fill: 'var(--text-2)', fontFamily: 'inherit', fontStyle: 'italic', pointerEvents: 'none' }}>{n.text}</text>
      ))}
      {/* free canvas objects (Text + Picture) */}
      {(doc.objects ?? []).map((o) => {
        const b = objectBox(o);
        const ox = b.x * scale, oy = b.y * scale, ow = b.w * scale, oh = b.h * scale;
        const sel = !!marks?.selObjects?.has(o.id), hov = !!marks?.hovObjects?.has(o.id);
        const editing = marks?.editingObjectId === o.id;
        return (
          <g key={`o${o.id}`} data-object-id={o.id} data-object-kind={o.kind}>
            {o.kind === 'image' ? (
              <image href={o.src} x={ox} y={oy} width={ow} height={oh} preserveAspectRatio="none" />
            ) : !editing && (
              (() => {
                const lines = wrapText(o.text, o.w * PX_PER_UNIT, o.fontSize, o.bold);
                const tfs = o.fontSize * zoom, lh = tfs * TEXT_LINE_HEIGHT;
                const align = o.align ?? 'left';
                const tx = align === 'center' ? ox + ow / 2 : align === 'right' ? ox + ow : ox;
                const anchor = align === 'center' ? 'middle' : align === 'right' ? 'end' : 'start';
                const col = o.color || scheme !== 'cpk' ? atomColor2D(scheme, 'C', o.color, colors.bg, colors.text) : 'var(--atom-label)';
                return (
                  <text
                    x={tx}
                    y={oy}
                    {...LTR}
                    textAnchor={anchor}
                    fontSize={tfs}
                    fontWeight={o.bold ? 600 : undefined}
                    style={{ fill: col, fontFamily: 'inherit', fontWeight: o.bold ? 600 : undefined }}
                  >
                    {lines.map((ln, idx) => (
                      <tspan key={idx} x={tx} dy={idx === 0 ? tfs * 0.88 : lh}>{ln || ' '}</tspan>
                    ))}
                  </text>
                );
              })()
            )}
            {hov && !sel && (
              <rect x={ox - 2} y={oy - 2} width={ow + 4} height={oh + 4} rx={4} style={{ fill: 'none', stroke: 'var(--hover)', strokeWidth: 2, pointerEvents: 'none' }} />
            )}
            {sel && (
              <>
                <rect x={ox} y={oy} width={ow} height={oh} style={{ fill: 'none', stroke: 'var(--accent)', strokeWidth: 1, pointerEvents: 'none' }} />
                {HANDLES.map((dir) => {
                  const hp = handlePoints(b)[dir];
                  const hx = hp.x * scale, hy = hp.y * scale;
                  return (
                    <rect
                      key={dir}
                      data-handle={dir}
                      x={hx - 4}
                      y={hy - 4}
                      width={8}
                      height={8}
                      style={{ fill: 'var(--surface)', stroke: 'var(--accent)', strokeWidth: 1 }}
                    />
                  );
                })}
              </>
            )}
          </g>
        );
      })}
    </g>
  );
}

/** viewBox string that fits `doc` drawn at `scale`, with `pad` px margin (plus room for labels). */
export function fitViewBox(doc: Doc, scale: number, pad = 8): string {
  if (!doc.atoms.length && !(doc.objects?.length)) return '0 0 100 100';
  const xs = doc.atoms.map((a) => a.x * scale), ys = doc.atoms.map((a) => a.y * scale);
  for (const o of doc.objects ?? []) {
    const b = objectBox(o);
    xs.push(b.x * scale, (b.x + b.w) * scale);
    ys.push(b.y * scale, (b.y + b.h) * scale);
  }
  const p = pad + 8;
  const x0 = Math.min(...xs) - p, y0 = Math.min(...ys) - p;
  return `${x0} ${y0} ${Math.max(...xs) + p - x0} ${Math.max(...ys) + p - y0}`;
}
