import { describe, expect, it } from 'vitest';
import { SWATCHES, atomColor2D, atomColor3D, contrast, withAtomColor } from './colors';
import themeCss from '../theme.css?raw';

const WHITE = '#ffffff', INK = '#18181b', DARK_BG = '#121214', LIGHT_TEXT = '#f4f4f5';
const els = ['C', 'H', 'N', 'O', 'S', 'P', 'F', 'Cl', 'Br', 'I', 'Na'];

describe('colors', () => {
  it('nudges low-contrast Jmol / RasMol colours to >= 4.5:1 on both canvases', () => {
    expect(contrast('#ffffff', WHITE)).toBeCloseTo(1);
    for (const scheme of ['jmol', 'rasmol'] as const) {
      for (const el of els) {
        expect(contrast(atomColor2D(scheme, el, undefined, WHITE, INK), WHITE)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(atomColor2D(scheme, el, undefined, DARK_BG, LIGHT_TEXT), DARK_BG)).toBeGreaterThanOrEqual(4.5); // WCAG AA for 13-15 px labels (review p2: Jmol N was 3.3:1 on dark)
      }
    }
    // Jmol hydrogen is white: on a white canvas it must have been darkened
    const h = atomColor2D('jmol', 'H', undefined, WHITE, INK);
    expect(h).not.toBe('#ffffff');
    expect(contrast(h, WHITE)).toBeGreaterThanOrEqual(3);
    // colours that already pass are untouched
    expect(atomColor2D('jmol', 'N', undefined, WHITE, INK).toLowerCase()).toBe('#3050f8');
  });

  it('CPK 2D equals the theme.css --el-* values (light and dark)', () => {
    const blocks = [...themeCss.matchAll(/(:root\s*\{[^}]*\}|html\[data-theme="dark"\]\s*\{[^}]*\})/g)].map((m) => m[1]);
    const vars = (block: string) => new Map([...block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
    const light = vars(blocks[0]), dark = vars(blocks.find((b) => b.startsWith('html'))!);
    for (const el of ['N', 'O', 'S', 'P', 'F', 'Cl', 'Br', 'I']) {
      expect(atomColor2D('cpk', el, undefined, light.get('--canvas-bg')!, light.get('--text')!)).toBe(light.get(`--el-${el}`));
      expect(atomColor2D('cpk', el, undefined, dark.get('--canvas-bg')!, dark.get('--text')!)).toBe(dark.get(`--el-${el}`));
    }
    expect(atomColor2D('cpk', 'C', undefined, WHITE, INK)).toBe(INK);
    expect(atomColor2D('cpk', 'Na', undefined, DARK_BG, LIGHT_TEXT)).toBe(LIGHT_TEXT);
  });

  it('standard Jmol / Rasmol values', () => {
    expect(atomColor3D('jmol', 'C').toLowerCase()).toBe('#909090');
    expect(atomColor3D('jmol', 'S').toLowerCase()).toBe('#ffff30');
    expect(atomColor3D('rasmol', 'O').toLowerCase()).toBe('#f00000');
    expect(atomColor3D('rasmol', 'I').toLowerCase()).toBe('#a020f0');
  });

  it('override wins in 2D and 3D, in every scheme', () => {
    for (const scheme of ['cpk', 'jmol', 'rasmol', 'mono'] as const) {
      expect(atomColor2D(scheme, 'O', '#0d9488', WHITE, INK)).toBe('#0d9488');
      expect(atomColor3D(scheme, 'O', '#0d9488')).toBe('#0d9488');
    }
  });

  it('monochrome: 2D = text colour, 3D = greys with hydrogen lightest', () => {
    for (const el of els) expect(atomColor2D('mono', el, undefined, WHITE, INK)).toBe(INK);
    const grey = (c: string) => { const n = parseInt(c.slice(1), 16); return (n >> 16) === ((n >> 8) & 255) && (n >> 16) === (n & 255); };
    const lum = (c: string) => parseInt(c.slice(1, 3), 16);
    for (const el of els) expect(grey(atomColor3D('mono', el))).toBe(true);
    for (const el of els.filter((e) => e !== 'H')) expect(lum(atomColor3D('mono', 'H'))).toBeGreaterThan(lum(atomColor3D('mono', el)));
  });

  it('CPK 3D keeps the old viewer palette', () => {
    expect(atomColor3D('cpk', 'C', undefined, false)).toBe('#7d8085');
    expect(atomColor3D('cpk', 'H', undefined, true)).toBe('#f4f4f5');
    expect(atomColor3D('cpk', 'Xx')).toBe('#b07cc6');
  });

  it('swatches: 12, readable on both canvases', () => {
    expect(SWATCHES).toHaveLength(12);
    for (const s of SWATCHES) {
      expect(contrast(s.hex, WHITE)).toBeGreaterThanOrEqual(3);
      expect(contrast(s.hex, DARK_BG)).toBeGreaterThanOrEqual(3);
    }
  });

  it('withAtomColor sets, resets, and returns the same doc when nothing changes', () => {
    const doc = { atoms: [{ id: 1, el: 'C', x: 0, y: 0, charge: 0 }, { id: 2, el: 'O', x: 1, y: 0, charge: 0 }], bonds: [], nextId: 3 };
    const red = withAtomColor(doc, [2], '#dc2626');
    expect(red.atoms[1].color).toBe('#dc2626');
    expect(red.atoms[0]).toBe(doc.atoms[0]);
    expect(withAtomColor(red, [2], '#dc2626')).toBe(red);
    const back = withAtomColor(red, [1, 2], undefined);
    expect('color' in back.atoms[1]).toBe(false);
    expect(withAtomColor(doc, [1], undefined)).toBe(doc);
  });
});
