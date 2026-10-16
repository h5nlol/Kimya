// Tiny PDB writers for what Mol* draws next to the protein: a docked pose and the docking-box wireframe. Pure, unit tested.
const NL = '\n';
const f8 = (n: number) => n.toFixed(3).padStart(8);

export type PdbAtom = { name: string; resName: string; chain: string; resSeq: number; x: number; y: number; z: number; el: string };
export type PdbBox = { center: readonly [number, number, number]; size: readonly [number, number, number] };

/** One HETATM per atom in fixed PDB columns (name 13-16, resName 18-20, chain 22, resSeq 23-26, xyz 31-54, element 77-78). */
export function atomsToPdb(atoms: PdbAtom[]): string {
  return atoms.map((a, i) => {
    const name = a.name.length >= 4 ? a.name.slice(0, 4) : ` ${a.name}`.padEnd(4);
    return `HETATM${String(i + 1).padStart(5)} ${name} ${a.resName.slice(0, 3).padStart(3)} ${(a.chain || 'L').slice(0, 1)}${String(a.resSeq % 10000).padStart(4)}    ${f8(a.x)}${f8(a.y)}${f8(a.z)}  1.00  0.00          ${a.el.slice(0, 2).padStart(2)}`;
  }).join(NL) + `${NL}END${NL}`;
}

/** The 8 corners of a box as pseudo-atoms (serial 1-8, bit k of the index = high side on axis k) plus the 12 edges as CONECT records. */
export function boxToPdb(bx: PdbBox): string {
  const lines: string[] = [];
  for (let i = 0; i < 8; i++) {
    const [x, y, z] = [0, 1, 2].map((k) => bx.center[k]! + (((i >> k) & 1) ? 0.5 : -0.5) * bx.size[k]!) as [number, number, number];
    lines.push(`HETATM${String(i + 1).padStart(5)}  C${i + 1}  BOX B   1    ${f8(x)}${f8(y)}${f8(z)}  1.00  0.00           C`);
  }
  for (let i = 0; i < 8; i++) for (let k = 0; k < 3; k++) if (!((i >> k) & 1)) lines.push(`CONECT${String(i + 1).padStart(5)}${String((i | (1 << k)) + 1).padStart(5)}`);
  return [...lines, 'END', ''].join(NL);
}

export type PdbSegment = { a: readonly [number, number, number]; b: readonly [number, number, number] };

/** Two pseudo-atoms (A, B) per segment in residue i+1: Mol* measures distances between them (H-bond lines). Invisible: nothing renders this structure. */
export function segmentsToPdb(segs: PdbSegment[]): string {
  const lines: string[] = [];
  segs.forEach((s, i) => {
    ([['A', s.a], ['B', s.b]] as const).forEach(([n, p], k) => {
      lines.push(`HETATM${String(2 * i + k + 1).padStart(5)}  ${n}   SEG H${String(i + 1).padStart(4)}    ${f8(p[0])}${f8(p[1])}${f8(p[2])}  1.00  0.00           C`);
    });
  });
  return [...lines, 'END', ''].join(NL);
}
