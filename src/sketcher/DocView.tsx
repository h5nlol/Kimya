// Pure, non-interactive renderer shared by Canvas, template shadows and thumbnails.
import { useMemo, useSyncExternalStore } from 'react';
import type { CSSProperties } from 'react';
import { PX_PER_UNIT } from '../types';
import type { Analysis, Bond, ColorScheme, Doc } from '../types';
import { atomColor2D } from '../chem/colors';
import { HANDLES, handlePoints, objectBox, ringCentroids, sideOf, TEXT_LINE_HEIGHT, wrapText } from './geometry';
import { strokeBox, strokePath } from './pen';
import { hasContent } from '../chem/model';
import { bondPx, chargeText, exitT, labelBox, labelFontSize, layoutLabels } from './labels';

// chemistry text stays LTR even inside an RTL page
const LTR = { dir: 'ltr' };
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
  /** Resize handles on selected objects (Select and Text tools only). */
  handles?: boolean;
};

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
  // ACS-1996-like proportions: everything is a fraction of the on-screen bond length L
  const L = bondPx(scale);
  const lw = Math.max(1.5, 0.04 * L);
  const fs = labelFontSize(scale);
  const dbl = 0.09 * L;          // non-ring double bond: centred pair at ±dbl
  const tri = 0.14 * L;          // triple bond: outer lines at ±tri
  const ringOff = 0.18 * L;      // ring double bond: inner line offset toward the ring centre
  const ringInset = 0.12 * L;    // ... and shortened at each end
  const wedgeHalf = 0.09 * L;    // wedge: 0.18·L wide at the wide end

  const { atomMap, adj, rings } = useMemo(() => {
    const atomMap = new Map(doc.atoms.map((a) => [a.id, a]));
    const adj = new Map<number, number[]>();
    for (const b of doc.bonds) {
      adj.set(b.a, [...(adj.get(b.a) ?? []), b.b]);
      adj.set(b.b, [...(adj.get(b.b) ?? []), b.a]);
    }
    return { atomMap, adj, rings: ringCentroids(doc) };
  }, [doc]);

  const labels = useMemo(() => layoutLabels(doc, analysis, fs), [doc, analysis, fs]);

  const S = (p: { x: number; y: number }) => ({ x: p.x * scale, y: p.y * scale });
  const stroke = { stroke: 'var(--bond)', strokeWidth: lw, strokeLinecap: 'round' as const };
  /** How far a bond leaving `a` along the unit vector (dx, dy) stops short of the atom centre: clear of the whole label by ~0.1·L. */
  const trim = (a: { id: number }, dx: number, dy: number, order: number) => {
    const lab = labels.get(a.id);
    if (!lab) return 0;
    const pad = 0.1 * L + (order === 3 ? tri : order === 2 ? dbl : 0);
    return Math.max(0, ...lab.rects.map((r) => exitT(r, dx, dy, pad)));
  };

  /** Bond endpoints in px: true atom centres A0/B0 and the label-trimmed A/B (shared by the bond and its hover/selection capsule). */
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
    const { A0, B0, len0, ux, uy, ta, tb, k, A, B } = e;
    const nx = -uy, ny = ux;
    const len = Math.hypot(B.x - A.x, B.y - A.y) || 1;
    /** line parallel to the trimmed axis at offset o, inset i1/i2 from the trimmed ends */
    const ln = (o: number, i1 = 0, i2 = i1, key = 0) => (
      <line key={key} x1={A.x + ux * i1 + nx * o} y1={A.y + uy * i1 + ny * o} x2={B.x - ux * i2 + nx * o} y2={B.y - uy * i2 + ny * o} style={stroke} />
    );
    // wedge half-width grows linearly from the true atom A0; s = distance from A0
    const wAt = (s: number) => wedgeHalf * (s / len0);
    if (b.stereo === 'up') {
      const w1 = wAt(ta * k), w2 = wAt(len0 - tb * k);
      return <polygon points={`${A.x + nx * w1},${A.y + ny * w1} ${B.x + nx * w2},${B.y + ny * w2} ${B.x - nx * w2},${B.y - ny * w2} ${A.x - nx * w1},${A.y - ny * w1}`} style={{ fill: 'var(--bond)', stroke: 'var(--bond)', strokeWidth: lw * 0.5, strokeLinejoin: 'round' }} />;
    }
    if (b.stereo === 'down') {
      const n = Math.max(4, Math.round(len / (0.1 * L)));
      return (
        <g>{Array.from({ length: n }, (_, i) => {
          const t = (i + 1) / n, w = wAt(ta * k + len * t), cx = A.x + ux * len * t, cy = A.y + uy * len * t;
          return <line key={i} x1={cx + nx * w} y1={cy + ny * w} x2={cx - nx * w} y2={cy - ny * w} style={{ ...stroke, strokeLinecap: 'butt', strokeWidth: lw * 0.8 }} />;
        })}</g>
      );
    }
    if (b.stereo === 'either') {
      const n = Math.max(6, Math.round(len / (0.06 * L)));
      let d = `M${A.x},${A.y}`;
      for (let i = 1; i <= n; i++) {
        const t = i / n, o = i === n ? 0 : (i % 2 ? 1 : -1) * 0.07 * L;
        d += ` L${A.x + ux * len * t + nx * o},${A.y + uy * len * t + ny * o}`;
      }
      return <path d={d} style={{ ...stroke, fill: 'none', strokeLinejoin: 'round' }} />;
    }
    if (b.order === 1) return ln(0);
    if (b.order === 3) return <g>{ln(0, 0, 0, 0)}{ln(tri, 0, 0, 1)}{ln(-tri, 0, 0, 2)}</g>;
    // double bond in a ring: main line on the axis, shorter line toward the ring centroid (always inside the ring)
    const ctr = rings.get(b.id);
    if (ctr) {
      const side = sideOf(A0, B0, ctr);
      const inset = Math.min(ringInset, len * 0.3);
      return <g>{ln(0, 0, 0, 0)}{ln(side * ringOff, inset, inset, 1)}</g>;
    }
    // every other double bond (terminal =O / =CH2 included): centred pair
    return <g>{ln(dbl, 0, 0, 0)}{ln(-dbl, 0, 0, 1)}</g>;
  };

  /** Hover / selection outline: a stadium around the bond (centre to centre minus label trim). */
  const capsule = (b: Bond, pre = '') => {
    const e = ends(b);
    if (!e) return null;
    const { A, B } = e, w = 0.32 * L, len = Math.hypot(B.x - A.x, B.y - A.y), mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2;
    const ang = (Math.atan2(B.y - A.y, B.x - A.x) * 180) / Math.PI;
    return <rect key={`${pre}c${b.id}`} x={mx - len / 2 - w / 2} y={my - w / 2} width={len + w} height={w} rx={w / 2} transform={`rotate(${ang} ${mx} ${my})`} />;
  };
  /** Hover / selection outline of an atom: a circle (no label) or a rounded rect hugging the label + 3 px. */
  const atomShape = (a: { id: number; x: number; y: number }, pre = '') => {
    const P = S(a), lab = labels.get(a.id);
    if (!lab) return <circle key={`${pre}a${a.id}`} cx={P.x} cy={P.y} r={0.22 * L} />;
    const bx = labelBox(lab);
    return <rect key={`${pre}a${a.id}`} x={P.x + bx.x0 - 3} y={P.y + bx.y0 - 3} width={bx.x1 - bx.x0 + 6} height={bx.y1 - bx.y0 + 6} rx={4} />;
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
      const r = lab ? Math.max(...lab.rects.map((q) => exitT(q, dx, dy, 0))) + 0.22 * L : 0.42 * L;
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
      const o = -(side || -1) * (ringOff + 0.1 * L);
      notes.push({ key: `b${b.id}`, x: (A.x + B.x) / 2 - uy * o, y: (A.y + B.y) / 2 + ux * o, text: `(${ez})` });
    }
  }

  const hasHover = !!(marks?.hovAtoms?.size || marks?.hovBonds?.size);
  const selShapes = marks?.selAtoms?.size || marks?.selBonds?.size
    ? (layer: string) => [
        ...doc.bonds.filter((b) => marks.selBonds?.has(b.id)).map((b) => capsule(b, layer)),
        ...doc.atoms.filter((a) => marks.selAtoms?.has(a.id)).map((a) => atomShape(a, layer)),
      ]
    : null;

  return (
    <g>
      {/* Selection: one silhouette for all selected shapes (3 px accent stroke, then a canvas-coloured fill hides the inner half and the
          overlaps, then the wash as a single group so it never darkens where shapes overlap). Hover outlines come on top. All under the bonds. */}
      {selShapes && (
        <g style={{ pointerEvents: 'none' }}>
          <g style={{ fill: 'none', stroke: 'var(--accent)', strokeWidth: 3 }}>{selShapes('o')}</g>
          <g style={{ fill: 'var(--canvas-bg)', stroke: 'none' }}>{selShapes('b')}</g>
          <g style={{ fill: 'var(--accent)', stroke: 'none', opacity: 'var(--selection-alpha)' } as CSSProperties}>{selShapes('w')}</g>
        </g>
      )}
      {hasHover && (
        <g style={{ fill: 'none', stroke: 'var(--accent)', strokeWidth: 2, pointerEvents: 'none' }}>
          {doc.bonds.filter((b) => marks?.hovBonds?.has(b.id)).map((b) => capsule(b))}
          {doc.atoms.filter((a) => marks?.hovAtoms?.has(a.id)).map((a) => atomShape(a))}
        </g>
      )}
      {doc.bonds.map((b) => <g key={b.id}>{bondShape(b)}</g>)}
      {/* valence-error rings, labels */}
      {doc.atoms.map((a) => {
        const P = S(a);
        const lab = labels.get(a.id);
        const col = a.color || scheme !== 'cpk' ? atomColor2D(scheme, a.el, a.color, colors.bg, colors.text) : cssColor(a.el);
        const t = { ...LTR, dominantBaseline: 'central' as const, style: { fill: col, fontFamily: 'inherit' } };
        return (
          <g key={a.id}>
            {analysis?.atoms.get(a.id)?.error && <circle cx={P.x} cy={P.y} r={0.27 * L} style={{ fill: 'none', stroke: 'var(--danger)', strokeWidth: 1.5 }} />}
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
        <text key={n.key} x={n.x} y={n.y} {...LTR} textAnchor="middle" dominantBaseline="central" fontSize={Math.max(10, 0.24 * L)} style={{ fill: 'var(--text-2)', fontFamily: 'inherit', fontStyle: 'italic', pointerEvents: 'none' }}>{n.text}</text>
      ))}
      {/* free canvas objects (Text + Picture) */}
      {(doc.objects ?? []).map((o) => {
        const b = objectBox(o);
        const ox = b.x * scale, oy = b.y * scale, ow = b.w * scale, oh = b.h * scale;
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
          </g>
        );
      })}
      {/* pen layer: above atoms, bonds, text and pictures; only transient UI (selection outline + handles) comes after it */}
      {(doc.strokes ?? []).length > 0 && (
        <g data-layer="strokes" style={{ pointerEvents: 'none' }}>
          {doc.strokes!.map((s) => (
            <path key={`s${s.id}`} data-stroke-id={s.id} d={strokePath(s.pts, scale)} style={{ fill: 'none', stroke: s.color, strokeWidth: Math.max(0.5, s.width * scale), strokeLinecap: 'round', strokeLinejoin: 'round' }} />
          ))}
        </g>
      )}
      {(marks?.selObjects?.size || marks?.hovObjects?.size) ? (doc.objects ?? []).map((o) => {
        const sel = !!marks?.selObjects?.has(o.id), hov = !!marks?.hovObjects?.has(o.id);
        if (!sel && !hov) return null;
        const b = objectBox(o);
        const ox = b.x * scale, oy = b.y * scale, ow = b.w * scale, oh = b.h * scale;
        return (
          <g key={`m${o.id}`} style={{ pointerEvents: 'none' }}>
            {hov && !sel && (
              <rect x={ox - 2} y={oy - 2} width={ow + 4} height={oh + 4} rx={4} style={{ fill: 'none', stroke: 'var(--hover)', strokeWidth: 2, pointerEvents: 'none' }} />
            )}
            {sel && (
              <>
                <rect x={ox} y={oy} width={ow} height={oh} style={{ fill: 'none', stroke: 'var(--accent)', strokeWidth: 1, pointerEvents: 'none' }} />
                {marks?.handles && HANDLES.map((dir) => {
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
      }) : null}
    </g>
  );
}

/** viewBox string that fits `doc` drawn at `scale`, with `pad` px margin (plus room for labels). */
export function fitViewBox(doc: Doc, scale: number, pad = 8): string {
  if (!hasContent(doc)) return '0 0 100 100';
  const xs = doc.atoms.map((a) => a.x * scale), ys = doc.atoms.map((a) => a.y * scale);
  for (const o of doc.objects ?? []) {
    const b = objectBox(o);
    xs.push(b.x * scale, (b.x + b.w) * scale);
    ys.push(b.y * scale, (b.y + b.h) * scale);
  }
  for (const s of doc.strokes ?? []) {
    const b = strokeBox(s);
    xs.push(b.x0 * scale, b.x1 * scale);
    ys.push(b.y0 * scale, b.y1 * scale);
  }
  const p = pad + 8;
  const x0 = Math.min(...xs) - p, y0 = Math.min(...ys) - p;
  return `${x0} ${y0} ${Math.max(...xs) + p - x0} ${Math.max(...ys) + p - y0}`;
}
