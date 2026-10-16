// Doc ↔ MDL V2000 molfile text. Pure (no RDKit): atom order = doc.atoms order, bond order = doc.bonds order.
// Our y grows downward, molfile y grows upward: the picture is identical, so wedge sense is unchanged.
import { BOND_LEN } from '../types';
import type { Bond, BondStereo, Doc } from '../types';

const STEREO_CODE: Record<BondStereo, number> = { none: 0, up: 1, down: 6, either: 4 };
const CODE_STEREO: Record<number, BondStereo> = { 1: 'up', 6: 'down', 4: 'either' };
const isDummy = (el: string) => el === 'R' || el === '*' || el === 'R#';
const num = (n: number, w: number) => String(n).padStart(w);

/** Doc → V2000 molblock. `dummy` = atom indices (into doc.atoms) written as '*' atoms (used to isolate valence errors). */
export function docToMolblock(doc: Doc, dummy?: ReadonlySet<number>): string {
  const idx = new Map(doc.atoms.map((a, i) => [a.id, i + 1]));
  const bonds = doc.bonds.filter((b) => idx.has(b.a) && idx.has(b.b));
  // chiral flag 1 when wedges are drawn: they mean absolute stereo (OpenChemLib reads 0 as racemic)
  const chiral = bonds.some((b) => b.stereo === 'up' || b.stereo === 'down') ? 1 : 0;
  const out = ['', '  Kimya', '', `${num(doc.atoms.length, 3)}${num(bonds.length, 3)}  0  0${num(chiral, 3)}  0  0  0  0  0999 V2000`];
  doc.atoms.forEach((a, i) => {
    const sym = dummy?.has(i) || a.el === 'R#' || a.el === 'R' ? '*' : a.el;
    out.push(`${a.x.toFixed(4).padStart(10)}${(-a.y).toFixed(4).padStart(10)}${(0).toFixed(4).padStart(10)} ${sym.padEnd(3)} 0  0  0  0  0  0  0  0  0  0  0  0`);
  });
  for (const b of bonds) out.push(`${num(idx.get(b.a)!, 3)}${num(idx.get(b.b)!, 3)}${num(b.order, 3)}${num(STEREO_CODE[b.stereo], 3)}`);
  const props = (tag: string, pairs: [number, number][]) => {
    for (let i = 0; i < pairs.length; i += 8) {
      const part = pairs.slice(i, i + 8);
      out.push(`M  ${tag}${num(part.length, 3)}${part.map(([k, v]) => ` ${num(k, 3)} ${num(v, 3)}`).join('')}`);
    }
  };
  props('CHG', doc.atoms.flatMap((a, i): [number, number][] => (a.charge && !dummy?.has(i) ? [[i + 1, a.charge]] : [])));
  props('ISO', doc.atoms.flatMap((a, i): [number, number][] => (a.isotope !== undefined && !dummy?.has(i) ? [[i + 1, a.isotope]] : [])));
  out.push('M  END');
  return out.join('\n') + '\n';
}

const LEGACY_CHARGE = [0, 3, 2, 1, 0, -1, -2, -3];

/**
 * V2000 molblock → Doc (model units, y down, bbox-centred on origin, median bond = BOND_LEN).
 * Atom ids are 1..na, bond ids na+1..na+nb. Wedges: 1 up, 6 down, 4 either; the narrow end is bond.a.
 */
export function molblockToDoc(text: string): Doc {
  const lines = text.split(/\r?\n/);
  const na = +lines[3].slice(0, 3), nb = +lines[3].slice(3, 6);
  if (!Number.isFinite(na) || !Number.isFinite(nb)) throw new Error('Not a V2000 molblock');
  const raw = Array.from({ length: na }, (_, i) => {
    const l = lines[4 + i];
    return {
      x: parseFloat(l.slice(0, 10)), y: -parseFloat(l.slice(10, 20)), el: l.slice(31, 34).trim(),
      charge: LEGACY_CHARGE[+l.slice(36, 39) || 0] ?? 0, isotope: undefined as number | undefined,
    };
  });
  for (const l of lines) {
    if (!l.startsWith('M  CHG') && !l.startsWith('M  ISO')) continue;
    const t = l.trim().split(/\s+/).slice(3).map(Number);
    for (let i = 0; i + 1 < t.length; i += 2) {
      const a = raw[t[i] - 1];
      if (!a) continue;
      if (l.startsWith('M  CHG')) a.charge = t[i + 1]; else a.isotope = t[i + 1];
    }
  }
  const bondsRaw = Array.from({ length: nb }, (_, i) => {
    const l = lines[4 + na + i];
    return { a: +l.slice(0, 3) - 1, b: +l.slice(3, 6) - 1, o: +l.slice(6, 9), st: CODE_STEREO[+l.slice(9, 12)] ?? 'none' };
  });
  const len = bondsRaw.map((b) => Math.hypot(raw[b.a].x - raw[b.b].x, raw[b.a].y - raw[b.b].y)).sort((p, q) => p - q);
  const med = len.length ? len[len.length >> 1] : 1;
  const k = med > 1e-6 ? BOND_LEN / med : 1;
  const xs = raw.map((a) => a.x * k), ys = raw.map((a) => a.y * k);
  const cx = na ? (Math.min(...xs) + Math.max(...xs)) / 2 : 0, cy = na ? (Math.min(...ys) + Math.max(...ys)) / 2 : 0;
  const atoms = raw.map((a, i) => ({
    id: i + 1, el: isDummy(a.el) ? '*' : a.el, x: xs[i] - cx, y: ys[i] - cy, charge: a.charge,
    ...(a.isotope ? { isotope: a.isotope } : {}),
  }));
  const bonds: Bond[] = bondsRaw.map((b, i) => ({
    id: na + 1 + i, a: b.a + 1, b: b.b + 1, order: (b.o >= 1 && b.o <= 3 ? b.o : 1) as 1 | 2 | 3, stereo: b.st,
  }));
  return { atoms, bonds, nextId: na + nb + 1 };
}
