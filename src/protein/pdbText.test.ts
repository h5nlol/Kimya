import { describe, expect, it } from 'vitest';
import { atomsToPdb, boxToPdb, segmentsToPdb } from './pdbText';

describe('atomsToPdb', () => {
  it('writes fixed-column HETATM lines Mol* can parse', () => {
    const pdb = atomsToPdb([
      { name: 'C1', resName: 'MK1', chain: 'B', resSeq: 902, x: 1.5, y: -2.25, z: 30.125, el: 'C' },
      { name: 'CL1', resName: 'LIG', chain: '', resSeq: 12345, x: 0, y: 0, z: 0, el: 'Cl' },
    ]);
    const [a, b] = pdb.split('\n');
    expect(a!.slice(0, 6)).toBe('HETATM');
    expect(a!.slice(6, 11).trim()).toBe('1');
    expect(a!.slice(12, 16)).toBe(' C1 ');
    expect(a!.slice(17, 20)).toBe('MK1');
    expect(a!.slice(21, 22)).toBe('B');
    expect(a!.slice(22, 26).trim()).toBe('902');
    expect([a!.slice(30, 38), a!.slice(38, 46), a!.slice(46, 54)].map(Number)).toEqual([1.5, -2.25, 30.125]);
    expect(a!.slice(76, 78)).toBe(' C');
    expect(b!.slice(21, 22)).toBe('L'); // missing chain -> L
    expect(b!.slice(22, 26).trim()).toBe('2345'); // resSeq wraps to 4 digits
    expect(b!.slice(76, 78)).toBe('Cl');
    expect(pdb.trimEnd().endsWith('END')).toBe(true);
  });
});

describe('boxToPdb', () => {
  const pdb = boxToPdb({ center: [10, 20, 30], size: [20, 16, 24] });
  const lines = pdb.split('\n');
  it('has 8 corners at centre ± size/2 and 12 distinct axis-aligned edges', () => {
    const corners = lines.filter((l) => l.startsWith('HETATM')).map((l) => [30, 38, 46].map((c) => Number(l.slice(c, c + 8))));
    expect(corners).toHaveLength(8);
    expect(corners[0]).toEqual([0, 12, 18]);
    expect(corners[7]).toEqual([20, 28, 42]);
    const edges = lines.filter((l) => l.startsWith('CONECT')).map((l) => [Number(l.slice(6, 11)), Number(l.slice(11, 16))]);
    expect(edges).toHaveLength(12);
    expect(new Set(edges.map((e) => e.join('-'))).size).toBe(12);
    for (const [a, b] of edges) {
      const d = corners[a! - 1]!.map((v, k) => v !== corners[b! - 1]![k]);
      expect(d.filter(Boolean)).toHaveLength(1); // one axis differs = an edge, not a diagonal
    }
  });
});

describe('segmentsToPdb', () => {
  it('writes atom A and B per segment in residue i+1 at the given coordinates', () => {
    const lines = segmentsToPdb([{ a: [1, 2, 3], b: [4, 5, 6] }, { a: [0, 0, 0], b: [-1.5, 0, 9] }]).split('\n').filter((l) => l.startsWith('HETATM'));
    expect(lines).toHaveLength(4);
    expect(lines.map((l) => l.slice(12, 16).trim())).toEqual(['A', 'B', 'A', 'B']);
    expect(lines.map((l) => Number(l.slice(22, 26)))).toEqual([1, 1, 2, 2]);
    expect(lines.map((l) => [30, 38, 46].map((c) => Number(l.slice(c, c + 8))))).toEqual([[1, 2, 3], [4, 5, 6], [0, 0, 0], [-1.5, 0, 9]]);
  });
});
