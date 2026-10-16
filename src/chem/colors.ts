// Atom colour schemes: scheme x element -> hex. One source of truth for 2D (DocView), 3D (Viewer3D) and exports.
import type { ColorScheme, Doc } from '../types';

export const SCHEMES: { id: ColorScheme; label: string }[] = [
  { id: 'cpk', label: 'CPK' },
  { id: 'jmol', label: 'Jmol' },
  { id: 'rasmol', label: 'Rasmol' },
  { id: 'mono', label: 'Monochrome' },
];

// ---------- 2D / 3D tables ----------

const lower = (t: Record<string, string>) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v.toLowerCase()]));

/** CPK, 2D: the theme.css --el-* values (light / dark). C and H use the label colour; other elements use the text colour. */
const CPK_2D_LIGHT: Record<string, string> = { N: '#2563eb', O: '#dc2626', S: '#a16207', P: '#c2580c', F: '#15803d', Cl: '#15803d', Br: '#8a3b20', I: '#7e22ce' };
const CPK_2D_DARK: Record<string, string> = { N: '#60a5fa', O: '#f87171', S: '#eab308', P: '#fb923c', F: '#4ade80', Cl: '#4ade80', Br: '#d98a6a', I: '#c084fc' };
export const CPK_2D = { light: CPK_2D_LIGHT, dark: CPK_2D_DARK };

/** CPK, 3D: slightly desaturated so the molecule sits quietly in the neutral UI (the old Viewer3D tables). */
const CPK_3D_LIGHT: Record<string, string> = {
  H: '#c9ccd1', C: '#7d8085', N: '#4a62d0', O: '#dc2626', S: '#cdb83a', P: '#d9873a', F: '#6dbb6d', Cl: '#4fa94f', Br: '#9c5a3a', I: '#7c44a0', Na: '#8a6fd0',
};
const CPK_3D_DARK: Record<string, string> = { ...CPK_3D_LIGHT, H: '#f4f4f5', C: '#7c818a', N: '#6f86e8', O: '#f87171' };
const CPK_3D_DEFAULT = '#b07cc6';

/** Jmol element colours (jmol.colors). */
const JMOL: Record<string, string> = lower({
  H: '#FFFFFF', He: '#D9FFFF', Li: '#CC80FF', Be: '#C2FF00', B: '#FFB5B5', C: '#909090', N: '#3050F8', O: '#FF0D0D', F: '#90E050', Ne: '#B3E3F5',
  Na: '#AB5CF2', Mg: '#8AFF00', Al: '#BFA6A6', Si: '#F0C8A0', P: '#FF8000', S: '#FFFF30', Cl: '#1FF01F', Ar: '#80D1E3',
  K: '#8F40D4', Ca: '#3DFF00', Sc: '#E6E6E6', Ti: '#BFC2C7', V: '#A6A6AB', Cr: '#8A99C7', Mn: '#9C7AC7', Fe: '#E06633', Co: '#F090A0', Ni: '#50D050',
  Cu: '#C88033', Zn: '#7D80B0', Ga: '#C28F8F', Ge: '#668F8F', As: '#BD80E3', Se: '#FFA100', Br: '#A62929', Kr: '#5CB8D1',
  Rb: '#702EB0', Sr: '#00FF00', Ag: '#C0C0C0', Cd: '#FFD98F', In: '#A67573', Sn: '#668080', Sb: '#9E63B5', Te: '#D47A00', I: '#940094', Xe: '#429EB0',
  Cs: '#57178F', Ba: '#00C900', Pt: '#D0D0E0', Au: '#FFD123', Hg: '#B8B8D0', Pb: '#575961', Bi: '#9E4FB5',
});
const JMOL_DEFAULT = '#FF1493';

/** RasMol CPK colours. */
const RASMOL: Record<string, string> = lower({
  C: '#C8C8C8', O: '#F00000', H: '#FFFFFF', N: '#8F8FFF', S: '#FFC832', Cl: '#00FF00', B: '#00FF00', P: '#FFA500', Fe: '#FFA500', Ba: '#FFA500',
  Na: '#0000FF', Mg: '#228B22', Zn: '#A52A2A', Cu: '#A52A2A', Ni: '#A52A2A', Br: '#A52A2A', I: '#A020F0', F: '#DAA520', Si: '#DAA520', Au: '#DAA520',
  Ca: '#808090', Al: '#808090', Ag: '#808090', Pt: '#808090', Cr: '#808090', Mn: '#808090', Ti: '#808090', Sn: '#808090', Pb: '#808090',
  Li: '#B22222',
});
const RASMOL_DEFAULT = '#FF1493';

/** Monochrome 3D: greys, hydrogen lightest. */
const MONO_3D: Record<string, string> = { H: '#d4d4d4', C: '#737373', N: '#5c5c5c', O: '#404040' };
const MONO_3D_DEFAULT = '#8a8a8a';

// ---------- colour maths ----------

type RGB = [number, number, number];

/** #rgb / #rrggbb / rgb(r, g, b) -> [r,g,b] (0-255), or null. */
export function parseColor(s: string): RGB | null {
  const t = s.trim();
  const h = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(t);
  if (h) {
    const v = h[1].length === 3 ? [...h[1]].map((c) => c + c).join('') : h[1];
    return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
  }
  const r = /^rgba?\(\s*(\d+(?:\.\d+)?)[ ,]+(\d+(?:\.\d+)?)[ ,]+(\d+(?:\.\d+)?)/i.exec(t);
  return r ? [+r[1], +r[2], +r[3]] : null;
}
const hex = (c: RGB) => '#' + c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');

/** WCAG relative luminance. */
export function luminance(c: RGB): number {
  const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** WCAG contrast ratio of two #hex / rgb() colours (1..21). */
export function contrast(a: string, b: string): number {
  const x = luminance(parseColor(a) ?? [0, 0, 0]), y = luminance(parseColor(b) ?? [255, 255, 255]);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Move `color` toward `toward` in 5 % steps until it has at least `min`:1 contrast on `bg`. Colours that already pass are returned unchanged. */
export function ensureContrast(color: string, bg: string, toward: string, min = 3): string {
  const c = parseColor(color), t = parseColor(toward);
  if (!c || !t || contrast(color, bg) >= min) return color;
  for (let k = 1; k <= 20; k++) {
    const m = hex(c.map((v, i) => v + (t[i] - v) * (k / 20)) as RGB);
    if (contrast(m, bg) >= min) return m;
  }
  return toward;
}

// ---------- lookups ----------

const isDark = (bg: string) => luminance(parseColor(bg) ?? [255, 255, 255]) < 0.4;

/** Raw scheme colour for 3D. `override` (per-atom hex) wins. `dark` only matters for CPK (it has a dark-theme variant). */
export function atomColor3D(scheme: ColorScheme, el: string, override?: string, dark = false): string {
  if (override) return override;
  switch (scheme) {
    case 'jmol': return JMOL[el] ?? JMOL_DEFAULT;
    case 'rasmol': return RASMOL[el] ?? RASMOL_DEFAULT;
    case 'mono': return MONO_3D[el] ?? MONO_3D_DEFAULT;
    default: return (dark ? CPK_3D_DARK : CPK_3D_LIGHT)[el] ?? CPK_3D_DEFAULT;
  }
}

/** Label colour for 2D: the scheme colour (or the per-atom override), nudged toward `textColor` until it has 3:1 contrast on `canvasBg`.
 *  CPK keeps C/H and unlisted elements in the text colour (as --atom-label / --el-other do); Monochrome is `textColor` throughout. */
export function atomColor2D(scheme: ColorScheme, el: string, override: string | undefined, canvasBg: string, textColor: string): string {
  let base: string;
  if (override) base = override;
  else if (scheme === 'mono') return textColor;
  else if (scheme === 'cpk') base = (isDark(canvasBg) ? CPK_2D_DARK : CPK_2D_LIGHT)[el] ?? textColor;
  else base = atomColor3D(scheme, el);
  // Label text must reach WCAG AA (4.5:1) wherever we choose the colour (Jmol / RasMol); CPK tokens and the student's own swatches keep the 3:1 floor they were designed to.
  return ensureContrast(base, canvasBg, textColor, override || scheme === 'cpk' ? 3 : 4.5);
}

/** The 12 per-atom override swatches. Every one has at least 3:1 contrast on both the light (#ffffff) and dark (#121214) canvas. */
export const SWATCHES: { name: string; hex: string }[] = [
  { name: 'Red', hex: '#dc2626' }, { name: 'Orange', hex: '#ea580c' }, { name: 'Brown', hex: '#b45309' }, { name: 'Lime', hex: '#65a30d' },
  { name: 'Green', hex: '#16a34a' }, { name: 'Teal', hex: '#0d9488' }, { name: 'Cyan', hex: '#0891b2' }, { name: 'Blue', hex: '#2563eb' },
  { name: 'Indigo', hex: '#6366f1' }, { name: 'Purple', hex: '#9333ea' }, { name: 'Pink', hex: '#db2777' }, { name: 'Grey', hex: '#78716c' },
];

/** Doc with `color` set (or removed when undefined) on the atoms in `ids`. Returns the same Doc object if nothing changes. */
export function withAtomColor(doc: Doc, ids: number[], color: string | undefined): Doc {
  const set = new Set(ids);
  let changed = false;
  const atoms = doc.atoms.map((a) => {
    if (!set.has(a.id) || a.color === color) return a;
    changed = true;
    if (color) return { ...a, color };
    const { color: _drop, ...rest } = a;
    return rest;
  });
  return changed ? { ...doc, atoms } : doc;
}
