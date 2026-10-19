// Q4: ACS-style proportions, hover/selection hit areas, dark-mode contrast.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BOND_LEN, PX_PER_UNIT } from '../types';
import type { Doc } from '../types';
import * as M from '../chem/model';
import { toSVG } from '../io/export';
import * as G from './geometry';
import { labelBox, labelFontSize, layoutLabels } from './labels';

const L = BOND_LEN * PX_PER_UNIT;

function benzene(): Doc {
  let doc = M.emptyDoc();
  const pts = G.ringPolygon(6, { x: 0, y: 0 });
  const ids = pts.map((p) => { const r = M.addAtom(doc, 'C', p.x, p.y); doc = r.doc; return r.id; });
  ids.forEach((id, i) => { doc = M.addBond(doc, id, ids[(i + 1) % 6], i % 2 ? 1 : 2).doc; });
  return doc;
}

describe('Q4 drawing', () => {
  it('default bond length is 50 px', () => expect(L).toBeCloseTo(50));

  it('hit radii match the hover shapes (atom 0.22 L, bond capsule half-width 0.16 L)', () => {
    expect(G.ATOM_R * PX_PER_UNIT).toBeCloseTo(0.22 * L);
    expect(G.BOND_R * PX_PER_UNIT).toBeCloseTo(0.16 * L);
  });

  it('a pointer inside an atom label box hits that atom, atoms win over bonds near the ends', () => {
    let doc = M.emptyDoc();
    const c = M.addAtom(doc, 'C', 0, 0); doc = c.doc;
    const o = M.addAtom(doc, 'O', BOND_LEN, 0); doc = o.doc;
    const bd = M.addBond(doc, c.id, o.id); doc = bd.doc;
    const k = PX_PER_UNIT, fs = labelFontSize(k);
    const box = labelBox(layoutLabels(doc, null, fs).get(o.id)!);
    const lab = { boxes: new Map([[o.id, box]]), k };
    // just inside the label's left edge but farther than ATOM_R from the centre in model units
    const x = BOND_LEN + (box.x0 + 1) / k;
    if (-(box.x0) / k > G.ATOM_R) {
      expect(G.hitTest(doc, x, 0, 1, lab)).toEqual({ kind: 'atom', id: o.id });
    }
    // near either end of the bond the atom wins; mid-bond is the bond
    expect(G.hitTest(doc, 0.1, 0.05, 1, lab)).toEqual({ kind: 'atom', id: c.id });
    expect(G.hitTest(doc, BOND_LEN / 2, 0.1, 1, lab)).toEqual({ kind: 'bond', id: bd.id });
    expect(G.hitTest(doc, BOND_LEN / 2, G.BOND_R * 1.3, 1, lab)).toBeNull();
  });

  it('SVG export: line width 0.04 L, ring double bond inner line 0.18 L in and shortened 0.12 L, label font 0.36 L', () => {
    const svg = toSVG(benzene());
    const lines = [...svg.matchAll(/<line x1="([-\d.e]+)" y1="([-\d.e]+)" x2="([-\d.e]+)" y2="([-\d.e]+)" style="[^"]*stroke-width:([\d.]+)/g)]
      .map((m) => ({ len: Math.hypot(+m[3] - +m[1], +m[4] - +m[2]), w: +m[5] }));
    expect(lines.length).toBe(9); // 6 bonds + 3 inner lines
    for (const l of lines) expect(l.w).toBeCloseTo(Math.max(1.5, 0.04 * L));
    const full = lines.filter((l) => Math.abs(l.len - L) < 0.5).length, inner = lines.filter((l) => Math.abs(l.len - (L - 2 * 0.12 * L)) < 0.5).length;
    expect(full).toBe(6);
    expect(inner).toBe(3);
    expect(labelFontSize(PX_PER_UNIT)).toBeCloseTo(0.36 * L);
    expect(svg).not.toContain('var(--');
  });

  it('exports carry no hover or selection shapes', () => {
    const svg = toSVG(benzene());
    expect(svg).not.toMatch(/opacity:0\.2/);
    expect(svg).not.toContain('pointer-events');
  });
});

// WCAG contrast of the canvas bond colour and the accent against the canvas background, parsed from theme.css
function tokens(block: string) {
  const out = new Map<string, string>();
  for (const m of block.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})/g)) out.set(m[1], m[2]);
  return out;
}
const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

describe('Q4 contrast', () => {
  const css = readFileSync('src/theme.css', 'utf8');
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media')));
  const dark = tokens(css.slice(css.indexOf('html[data-theme="dark"]'), css.indexOf('/* ---------- base')));
  for (const [name, t] of [['light', light], ['dark', dark]] as const) {
    it(`${name}: bond and accent ≥ 4.5:1 on the canvas`, () => {
      expect(contrast(t.get('bond')!, t.get('canvas-bg')!)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.get('accent')!, t.get('canvas-bg')!)).toBeGreaterThanOrEqual(4.5);
    });
  }
});

describe('touch hit-test (44 px targets)', () => {
  const k = PX_PER_UNIT;
  const doc = benzene();
  const [p, q] = [doc.atoms[0], doc.atoms[1]];
  const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
  const ux = (q.x - p.x) / BOND_LEN, uy = (q.y - p.y) / BOND_LEN;
  it('the middle of a bond is a bond hit, also 20 px off the line', () => {
    expect(G.hitTestTouch(doc, mid.x, mid.y, k)?.kind).toBe('bond');
    expect(G.hitTestTouch(doc, mid.x - (uy * 20) / k, mid.y + (ux * 20) / k, k)?.kind).toBe('bond');
  });
  it('atoms win only near the ends', () => {
    expect(G.hitTestTouch(doc, p.x + (ux * 8) / k, p.y + (uy * 8) / k, k)).toEqual({ kind: 'atom', id: p.id });
    expect(G.hitTestTouch(doc, p.x + (ux * 20) / k, p.y + (uy * 20) / k, k)?.kind).toBe('bond');
  });
  it('misses beyond 22 px', () => {
    expect(G.hitTestTouch(doc, mid.x, mid.y + 5 / k, k)).not.toBeNull();
    expect(G.hitTestTouch(doc, 0, 0, k)).toBeNull();
  });
});
