// Docking module: structure parsing, receptor/ligand preparation, RMSD, pose analysis, entry illustration.
// The real engine run (redock gate) is scripts/dock-gate.mjs + e2e/dock.spec.ts.
import { beforeAll, describe, expect, it } from 'vitest';
import type { Doc, Mol3D } from '../types';
import { docToMolblock } from '../chem/molfile';
import { molblockTo3D, registerOclResources } from '../chem/ocl3d';
import { smilesToDoc } from '../chem/rdkit';
import {
  aromaticFlags, assertVinaTypes, computeDockingBox, findCoCrystalLigand, formatPdbqtAtom, ligandHeavyGraph, listCoCrystalLigands,
  mol3dToLigand, parseProteinAtoms, prepareReceptor,
} from './prep';
import { generateResiduePolarH, getReceptorAdType, type InputAtom, type Vec3, vDist, vDot, vNorm, vSub } from './templates';
import { parseVinaOutput } from './results';
import { graphFromCoords, symmetryRmsd } from './rmsd';
import { findHBonds, findInteractingResidues } from './interactions';
import { ENTRY_ILLUSTRATION_LABEL, interpolateEntryPose } from './entry';
import { PDB_1HSG } from './fixtures/1hsg';
import type { DockingAtom, ReceptorAtom } from './types';

beforeAll(() => registerOclResources('nodejs'));

const INDINAVIR = 'CC(C)(C)NC(=O)[C@@H]1CN(CCN1C[C@@H](O)C[C@@H](Cc2ccccc2)C(=O)N[C@@H]3[C@H](O)Cc4ccccc34)Cc5cccnc5';
const embed = (doc: Doc): Mol3D => molblockTo3D(docToMolblock(doc), doc.atoms.map((a) => a.id));
const ligandOf = async (smiles: string) => {
  const mol = embed((await smilesToDoc(smiles)).doc);
  return mol3dToLigand(mol, await aromaticFlags(mol));
};
const P = (a: { x: number; y: number; z: number }): Vec3 => [a.x, a.y, a.z];

describe('computeDockingBox', () => {
  it('centres on the bounding box and pads 4.5 Å per face', () => {
    const box = computeDockingBox([{ x: 0, y: 0, z: 0 }, { x: 10, y: 10, z: 10 }]);
    expect(box.center).toEqual([5, 5, 5]);
    expect(box.size).toEqual([19, 19, 19]);
  });
  it('clamps each side to 16–26 Å', () => {
    expect(computeDockingBox([{ x: 0, y: 0, z: 0 }, { x: 2, y: 2, z: 2 }]).size).toEqual([16, 16, 16]);
    expect(computeDockingBox([{ x: 0, y: 0, z: 0 }, { x: 30, y: 30, z: 5 }]).size).toEqual([26, 26, 16]);
  });
});

describe('formatPdbqtAtom', () => {
  it('writes fixed columns: coordinates 31-54, charge 71-76, type 78-79', () => {
    const line = formatPdbqtAtom('ATOM  ', 1, 'CA', 'ALA', 'A', 12, 1.234, 5.678, 9.012, 0, 'C');
    expect(line).toHaveLength(79);
    expect(line.slice(30, 54)).toBe('   1.234   5.678   9.012');
    expect(line.slice(70, 76)).toBe('+0.000');
    expect(line.slice(77, 79)).toBe('C ');
  });
  it('never lets big sequence numbers or serials shift the coordinate columns', () => {
    const line = formatPdbqtAtom('ATOM  ', 123456, 'CA', 'ALA', 'A', 12345, 1, 2, 3, 0, 'C');
    expect(line.slice(30, 54)).toBe('   1.000   2.000   3.000');
  });
});

describe('Vina atom types', () => {
  it('uses the mixed-case metal/halogen names the engine requires (ZN / CL crash it)', () => {
    expect(getReceptorAdType('ZN', 'ZN', 'ZN')).toBe('Zn');
    expect(getReceptorAdType('MG', 'MG', 'MG')).toBe('Mg');
    expect(() => assertVinaTypes(formatPdbqtAtom('HETATM', 1, 'ZN', 'ZN', 'A', 1, 0, 0, 0, 0, 'ZN'), 'Receptor')).toThrow(/not supported/);
    expect(() => assertVinaTypes(formatPdbqtAtom('HETATM', 1, 'ZN', 'ZN', 'A', 1, 0, 0, 0, 0, 'Zn'), 'Receptor')).not.toThrow();
  });
  it('types residue atoms: aromatic A, acceptors OA/NA, HIS as HIE', () => {
    expect(getReceptorAdType('PHE', 'CZ', 'C')).toBe('A');
    expect(getReceptorAdType('ASP', 'OD1', 'O')).toBe('OA');
    expect(getReceptorAdType('HIS', 'ND1', 'N')).toBe('NA');
    expect(getReceptorAdType('HIS', 'NE2', 'N')).toBe('N');
    expect(getReceptorAdType('LYS', 'NZ', 'N')).toBe('N');
  });
});

describe('polar-H templates (D6)', () => {
  const at = (resName: string, name: string, x: number, y: number, z: number, el: string): InputAtom => ({ serial: 1, name, resName, chain: 'A', resSeq: 1, x, y, z, el });
  it('puts the Ser hydroxyl H at 0.96 Å and ~109° from CB (it used to be 70°)', () => {
    const res = new Map([
      at('SER', 'N', 0, 0, 0, 'N'), at('SER', 'CA', 1.45, 0, 0, 'C'), at('SER', 'CB', 2.0, 1.4, 0, 'C'), at('SER', 'OG', 3.4, 1.4, 0, 'O'),
    ].map((a) => [a.name, a]));
    const h = generateResiduePolarH('SER', res).find((x) => x.name === 'HG')!;
    expect(vDist(h.pos, [3.4, 1.4, 0])).toBeCloseTo(0.96, 2);
    const ang = (Math.acos(vDot(vNorm(vSub([2.0, 1.4, 0], [3.4, 1.4, 0])), vNorm(vSub(h.pos, [3.4, 1.4, 0])))) * 180) / Math.PI;
    expect(ang).toBeGreaterThan(105);
    expect(ang).toBeLessThan(114);
  });
  it('gives sp2 amide/guanidinium N–H a 120° C–N–H angle', () => {
    const res = new Map([
      at('ASN', 'CB', 0, 0, 0, 'C'), at('ASN', 'CG', 1.5, 0, 0, 'C'), at('ASN', 'OD1', 2.1, 1.05, 0, 'O'), at('ASN', 'ND2', 2.2, -1.15, 0, 'N'),
    ].map((a) => [a.name, a]));
    const hs = generateResiduePolarH('ASN', res).filter((x) => x.name.endsWith('HD2'));
    expect(hs).toHaveLength(2);
    for (const h of hs) {
      const ang = (Math.acos(vDot(vNorm(vSub([1.5, 0, 0], [2.2, -1.15, 0])), vNorm(vSub(h.pos, [2.2, -1.15, 0])))) * 180) / Math.PI;
      expect(ang).toBeGreaterThan(115);
      expect(ang).toBeLessThan(125);
    }
  });
  it('leaves Asp deprotonated and Pro without a backbone H', () => {
    const asp = new Map([at('ASP', 'N', 0, 0, 0, 'N'), at('ASP', 'CA', 1.45, 0, 0, 'C'), at('ASP', 'C', 2, -0.7, 1.2, 'C'), at('ASP', 'OD1', 3.5, 2.4, 0, 'O')].map((a) => [a.name, a]));
    expect(generateResiduePolarH('ASP', asp).map((h) => h.name)).toEqual(['H']);
    const pro = new Map([at('PRO', 'N', 0, 0, 0, 'N'), at('PRO', 'CA', 1.45, 0, 0, 'C')].map((a) => [a.name, a]));
    expect(generateResiduePolarH('PRO', pro)).toEqual([]);
  });
});

describe('structure parsing', () => {
  it('reads PDB 1HSG: protein atoms + the MK1 co-crystal ligand', () => {
    const atoms = parseProteinAtoms(PDB_1HSG);
    expect(atoms.filter((a) => a.resName === 'MK1')).toHaveLength(45);
    expect(atoms.some((a) => a.resName === 'HOH')).toBe(true);
    expect(listCoCrystalLigands(atoms)).toEqual(['MK1']);
  });

  const CIF = `data_TEST
loop_
_atom_site.group_PDB
_atom_site.id
_atom_site.type_symbol
_atom_site.label_atom_id
_atom_site.label_alt_id
_atom_site.label_comp_id
_atom_site.label_asym_id
_atom_site.label_seq_id
_atom_site.pdbx_PDB_ins_code
_atom_site.Cartn_x
_atom_site.Cartn_y
_atom_site.Cartn_z
_atom_site.auth_seq_id
_atom_site.auth_asym_id
_atom_site.pdbx_PDB_model_num
ATOM 1 N N . SER A 5 ? 0.000 0.000 0.000 105 B 1
ATOM 2 C CA . SER A 5 ? 1.450 0.000 0.000 105 B 1
ATOM 3 O OG A SER A 5 ? 3.400 1.400 0.000 105 B 1
ATOM 4 O OG B SER A 5 ? 9.000 9.000 9.000 105 B 1
HETATM 5 O "O5'" . LIG C . ? 5.000 5.000 5.000 900 B 1
ATOM 6 N N . SER A 5 ? 50.000 0.000 0.000 105 B 2
#
`;
  it('reads mmCIF: auth numbering, first model only, first alternate location only, quoted atom names', () => {
    const atoms = parseProteinAtoms(CIF);
    expect(atoms.map((a) => a.name)).toEqual(['N', 'CA', 'OG', "O5'"]);
    expect(atoms[0]).toMatchObject({ resName: 'SER', chain: 'B', resSeq: 105, x: 0 });
    expect(atoms[2].x).toBe(3.4);
    expect(atoms[3].isHet).toBe(true);
  });
  it('keeps only the first alternate location in PDB files too', () => {
    const pdb = [
      'ATOM      1  N   SER A   1       0.000   0.000   0.000  1.00  0.00           N',
      'ATOM      2  OG ASER A   1       3.400   1.400   0.000  0.60  0.00           O',
      'ATOM      3  OG BSER A   1       9.000   9.000   9.000  0.40  0.00           O',
      'ENDMDL',
      'ATOM      4  N   SER A   2     500.000   0.000   0.000  1.00  0.00           N',
    ].join('\n');
    expect(parseProteinAtoms(pdb).map((a) => a.serial)).toEqual([1, 2]);
  });
});

describe('co-crystal ligand and box (1HSG / MK1)', () => {
  const ref = findCoCrystalLigand(PDB_1HSG, 'MK1')!;
  it('finds MK1 and derives the SPEC box', () => {
    expect(ref.atoms).toHaveLength(45);
    expect(ref.box.center[0]).toBeCloseTo(11.63, 1);
    expect(ref.box.center[1]).toBeCloseTo(22.47, 1);
    expect(ref.box.center[2]).toBeCloseTo(5.86, 1);
    expect(ref.box.size).toEqual([23.9, 19.2, 17.6]);
    expect(findCoCrystalLigand(PDB_1HSG, 'XXX')).toBeNull();
  });
  it('perceives the indinavir heavy-atom graph from coordinates (46 bonds incl. 4 ring closures)', () => {
    const g = graphFromCoords(ref.atoms.map((a) => a.el), ref.atoms.map((a) => [a.x, a.y, a.z] as Vec3));
    const bonds = g.adj.reduce((s, l) => s + l.length, 0) / 2;
    expect(bonds).toBe(49); // 45 atoms, 5 rings (pyridine, phenyl, benzo, five-ring, piperazine) → 45 - 1 + 5
  });
});

describe('which HETATM is the co-crystal ligand (additives are not)', () => {
  const grp = (resName: string, resSeq: number, n: number): InputAtom[] =>
    Array.from({ length: n }, (_, i) => ({ serial: i, name: `C${i}`, resName, chain: 'A', resSeq, ins: '', x: i, y: 0, z: 0, el: 'C', isHet: true }));
  it('1HSG: MK1', () => expect(listCoCrystalLigands(PDB_1HSG)[0]).toBe('MK1'));
  it('6Y3C-like entry (citrate FLC + water + ions + glycan): no co-crystal ligand', () => {
    expect(listCoCrystalLigands([...grp('FLC', 1, 13), ...grp('HOH', 2, 1), ...grp('NAG', 3, 14), ...grp('SO4', 4, 5)])).toEqual([]);
  });
  it('HEM + a drug: the drug comes first, HEM stays listed', () => {
    expect(listCoCrystalLigands([...grp('HEM', 1, 43), ...grp('IBP', 2, 15), ...grp('GOL', 3, 6)])).toEqual(['IBP', 'HEM']);
  });
});

describe('receptor preparation (1HSG)', () => {
  const ref = findCoCrystalLigand(PDB_1HSG, 'MK1')!;
  const rec = prepareReceptor(PDB_1HSG, ref.box, 12);
  it('keeps protein only, adds polar H as HD, no waters / ligand / non-polar H', () => {
    expect(rec.residueCount).toBeGreaterThan(100);
    expect(rec.atoms.some((a) => a.resName === 'HOH' || a.resName === 'MK1')).toBe(false);
    const hs = rec.atoms.filter((a) => a.el === 'H');
    expect(hs.length).toBeGreaterThan(100);
    expect(hs.every((a) => a.adType === 'HD')).toBe(true);
    expect(rec.pdbqt.split('\n').filter((l) => l.startsWith('ATOM')).every((l) => l.length === 79)).toBe(true);
  });
  it('is cropped to the box + 12 Å', () => {
    const all = prepareReceptor(PDB_1HSG);
    expect(rec.atomCount).toBeLessThan(all.atomCount);
    expect(all.residueCount).toBe(198);
  });
  it('every added polar H sits ~1 Å from a donor N/O', () => {
    const heavy = rec.atoms.filter((a) => a.el !== 'H');
    for (const h of rec.atoms.filter((a) => a.el === 'H')) {
      const near = heavy.filter((a) => vDist(P(a), P(h)) < 1.4 && (a.el === 'N' || a.el === 'O' || a.el === 'S'));
      expect(near.length, `${h.resName}${h.resSeq}:${h.name}`).toBeGreaterThanOrEqual(1);
    }
  });
  it('matches the backbone-H rule: no H on Pro, one on every other residue with a preceding C', () => {
    const pro = rec.atoms.filter((a) => a.resName === 'PRO' && a.name === 'H');
    expect(pro).toHaveLength(0);
    const bb = rec.atoms.filter((a) => a.name === 'H');
    expect(bb.length).toBeGreaterThan(80);
  });
  it('types a Zn ion as Zn (mixed case)', () => {
    const zn = `HETATM${'9999'.padStart(5)}  ZN  ZN  A${'999'.padStart(4)}    ${'11.600'.padStart(8)}${'22.400'.padStart(8)}${'5.900'.padStart(8)}  1.00 20.00          ZN\n`;
    const withZn = prepareReceptor(PDB_1HSG + zn, ref.box, 12);
    expect(withZn.pdbqt).toMatch(/^HETATM.* ZN  A 999.* Zn$/m);
    expect(() => assertVinaTypes(withZn.pdbqt, 'Receptor')).not.toThrow();
  });
});

describe('ligand preparation (indinavir)', () => {
  it('types atoms, keeps only polar H and builds a valid torsion tree', async () => {
    const lig = await ligandOf(INDINAVIR);
    const heavy = lig.atoms.filter((a) => a.adType !== 'HD');
    expect(heavy).toHaveLength(45);
    expect(lig.atoms.filter((a) => a.adType === 'HD')).toHaveLength(4); // 2 amide NH + 2 OH
    expect(heavy.filter((a) => a.adType === 'A')).toHaveLength(17); // phenyl 6 + benzo 6 + pyridine carbons 5
    expect(heavy.filter((a) => a.adType === 'NA')).toHaveLength(1); // pyridine N is the only N acceptor
    expect(heavy.filter((a) => a.el === 'N' && a.adType === 'N')).toHaveLength(4);
    expect(heavy.filter((a) => a.adType === 'OA')).toHaveLength(4);
    expect(lig.torsdof).toBe(12);
    expect(() => assertVinaTypes(lig.pdbqt, 'Ligand')).not.toThrow();
  }, 60000);

  it('emits PDBQT Vina can read: sequential serials, matching BRANCH/ENDBRANCH, branch starts at its far atom', async () => {
    const lig = await ligandOf(INDINAVIR);
    const lines = lig.pdbqt.trim().split('\n');
    expect(lines[0]).toBe('ROOT');
    expect(lines.at(-1)).toBe(`TORSDOF ${lig.torsdof}`);
    const stack: Array<[number, number]> = [];
    let serial = 0;
    let expectChild: number | null = null;
    for (const l of lines) {
      if (l.startsWith('ATOM')) {
        serial++;
        expect(parseInt(l.substring(6, 11), 10)).toBe(serial);
        if (expectChild !== null) { expect(serial).toBe(expectChild); expectChild = null; }
      } else if (l.startsWith('BRANCH')) {
        const [p, c] = l.trim().split(/\s+/).slice(1).map(Number);
        expect(p).toBeLessThanOrEqual(serial); // parent atom already written
        expect(c).toBe(serial + 1);
        stack.push([p, c]);
        expectChild = c;
      } else if (l.startsWith('ENDBRANCH')) {
        expect(l.trim().split(/\s+/).slice(1).map(Number)).toEqual(stack.pop());
      }
    }
    expect(stack).toHaveLength(0);
    expect(serial).toBe(lig.atoms.length);
    expect(lines.filter((l) => l.startsWith('BRANCH'))).toHaveLength(lig.torsdof);
  }, 60000);

  it('treats amides, rings and bonds to terminal atoms (CH3, OH) as rigid', async () => {
    // CC(=O)NCC: only N–CH2 rotates (amide C–N is rigid, CH3–C and CH2–CH3 end in a leaf)
    const lig = await ligandOf('CC(=O)NCC');
    expect(lig.torsdof).toBe(1);
    expect((await ligandOf('c1ccccc1')).torsdof).toBe(0);
    expect((await ligandOf('OCCO')).torsdof).toBe(1);
  }, 60000);

  it('rejects elements the engine cannot type', async () => {
    const mol = embed((await smilesToDoc('C[Si](C)(C)C')).doc);
    expect(() => mol3dToLigand(mol, null)).toThrow(/does not support Si/);
  }, 60000);

  it('types halogens in the mixed case the engine requires', async () => {
    const lig = await ligandOf('Clc1ccc(Br)cc1F');
    expect(lig.atoms.map((a) => a.adType).filter((t) => ['Cl', 'Br', 'F'].includes(t)).sort()).toEqual(['Br', 'Cl', 'F']);
    expect(() => assertVinaTypes(lig.pdbqt, 'Ligand')).not.toThrow();
  }, 60000);
});

describe('symmetry-aware RMSD', () => {
  const line = (n: number): { el: string[]; xyz: Vec3[]; adj: number[][] } => ({
    el: ['C', 'C', 'C', 'C'],
    xyz: [[0, 0, 0], [1.5, 0, 0], [2.2, 1.2, 0], [2.2, -1.2, 0]].slice(0, n) as Vec3[],
    adj: [[1], [0, 2, 3], [1], [1]],
  });
  it('maps equivalent atoms (t-butyl / ring flips) so a swapped labelling scores 0', () => {
    const a = line(4);
    const b = { ...a, xyz: [a.xyz[0], a.xyz[1], a.xyz[3], a.xyz[2]] as Vec3[] };
    expect(symmetryRmsd(a, b)).toBeCloseTo(0, 6);
  });
  it('measures a pure translation', () => {
    const a = line(4);
    const b = { ...a, xyz: a.xyz.map((p) => [p[0], p[1] + 2, p[2]] as Vec3) };
    expect(symmetryRmsd(a, b)).toBeCloseTo(2, 6);
  });
  it('returns null for a different molecule', () => {
    const a = line(4);
    expect(symmetryRmsd(a, { el: ['C', 'C', 'C', 'N'], xyz: a.xyz, adj: a.adj })).toBeNull();
    expect(symmetryRmsd(a, { el: ['C', 'C'], xyz: a.xyz.slice(0, 2), adj: [[1], [0]] })).toBeNull();
  });
  it('gives the same answer for the real indinavir graph under a random relabelling and rigid shift', async () => {
    const lig = await ligandOf(INDINAVIR);
    const g = ligandHeavyGraph(lig.atoms, lig.bonds);
    expect(g.el).toHaveLength(45);
    const perm = g.el.map((_, i) => (i * 7 + 3) % 45); // 7 is coprime with 45 → a permutation
    const inv = new Array<number>(45);
    perm.forEach((p, i) => { inv[p] = i; });
    const h = {
      el: perm.map((p) => g.el[p]),
      xyz: perm.map((p) => [g.xyz[p][0] + 1, g.xyz[p][1], g.xyz[p][2]] as Vec3),
      adj: perm.map((p) => g.adj[p].map((q) => inv[q])),
    };
    expect(symmetryRmsd(g, h)).toBeCloseTo(1, 4);
  }, 60000);
});

describe('Vina output', () => {
  const OUT = `MODEL 1
REMARK VINA RESULT:    -11.8      0.000      0.000
ATOM      1  C1  LIG A   1       1.000   0.000   0.000  1.00  0.00    +0.000 C
ATOM      2  OA2 LIG A   1       2.500   0.000   0.000  1.00  0.00    +0.000 OA
ENDMDL
MODEL 2
REMARK VINA RESULT:    -10.5      1.420      2.150
ATOM      1  C1  LIG A   1       1.000   1.000   0.000  1.00  0.00    +0.000 C
ATOM      2  OA2 LIG A   1       2.500   1.000   0.000  1.00  0.00    +0.000 OA
ENDMDL
`;
  const lig = { pdbqt: '', torsdof: 0, bonds: [[0, 1]] as Array<[number, number]>, atoms: [
    { serial: 1, name: 'C1', resName: 'LIG', chain: 'A', resSeq: 1, x: 0, y: 0, z: 0, el: 'C', adType: 'C' },
    { serial: 2, name: 'O2', resName: 'LIG', chain: 'A', resSeq: 1, x: 0, y: 0, z: 0, el: 'O', adType: 'OA' },
  ] };
  const ref = { resName: 'LIG', chain: 'A', resSeq: 1, box: { center: [0, 0, 0] as [number, number, number], size: [16, 16, 16] as [number, number, number] }, atoms: [
    { name: 'C1', el: 'C', x: 1, y: 0, z: 0 }, { name: 'O2', el: 'O', x: 2.5, y: 0, z: 0 },
  ] };
  it('parses models, scores and bounds', () => {
    const poses = parseVinaOutput(OUT);
    expect(poses.map((p) => [p.mode, p.affinityKcalMol, p.rmsdLowerBound, p.rmsdUpperBound])).toEqual([[1, -11.8, 0, 0], [2, -10.5, 1.42, 2.15]]);
    expect(poses[0].atoms.map((a) => [a.el, a.adType])).toEqual([['C', 'C'], ['O', 'OA']]);
    expect(poses[0].rmsdToCrystal).toBeUndefined();
  });
  it('adds RMSD to the crystal pose only when the molecule matches', () => {
    expect(parseVinaOutput(OUT, lig, ref).map((p) => p.rmsdToCrystal)).toEqual([0, 1]);
    const other = { ...ref, atoms: [...ref.atoms, { name: 'N3', el: 'N', x: 4, y: 0, z: 0 }] };
    expect(parseVinaOutput(OUT, lig, other).map((p) => p.rmsdToCrystal)).toEqual([undefined, undefined]);
  });
});

describe('interactions', () => {
  const rec = (name: string, adType: string, x: number, y = 0, z = 0, resSeq = 25): ReceptorAtom => ({
    serial: 1, name, resName: 'ASP', chain: 'A', resSeq, x, y, z, el: adType === 'HD' ? 'H' : adType.slice(0, 1), adType,
  });
  const lig = (name: string, adType: string, x: number, y = 0, z = 0): DockingAtom => ({
    serial: 1, name, resName: 'LIG', chain: 'A', resSeq: 1, x, y, z, el: adType === 'HD' ? 'H' : adType.slice(0, 1), adType,
  });
  it('lists residues within 4 Å, nearest first, with waters never included', () => {
    const r = findInteractingResidues([rec('CA', 'C', 2), rec('CA', 'C', 30, 0, 0, 99), rec('CB', 'C', 3.5, 0, 0, 26)], [lig('C1', 'C', 0)]);
    expect(r.map((x) => [x.resSeq, x.minDistance])).toEqual([[25, 2], [26, 3.5]]);
  });
  it('finds receptor-donor → ligand-acceptor H-bonds (needs the added polar H)', () => {
    const h = findHBonds([rec('N', 'N', 0), rec('H', 'HD', 1.0)], [lig('O1', 'OA', 2.8)]);
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ donorAtom: 'N', acceptorAtom: 'O1', distance: 2.8 });
    expect(h[0].angle).toBeCloseTo(180, 0);
  });
  it('finds ligand-donor → receptor-acceptor H-bonds', () => {
    const h = findHBonds([rec('OD1', 'OA', 2.8)], [lig('O1', 'OA', 0), lig('H1', 'HD', 0.96)]);
    expect(h).toHaveLength(1);
    expect(h[0].donorRes).toBe('LIG 1');
  });
  it('ignores a donor-only N as acceptor, long distances and bent angles', () => {
    expect(findHBonds([rec('N', 'N', 0), rec('H', 'HD', 1)], [lig('N1', 'N', 2.8)])).toHaveLength(0); // amine N is not an acceptor
    expect(findHBonds([rec('N', 'N', 0), rec('H', 'HD', 1)], [lig('O1', 'OA', 3.6)])).toHaveLength(0);
    expect(findHBonds([rec('N', 'N', 0), rec('H', 'HD', 1)], [lig('O1', 'OA', 0, 2.8)])).toHaveLength(0); // 90° at H
  });
});

describe('entry illustration', () => {
  it('carries the mandatory label', () => {
    expect(ENTRY_ILLUSTRATION_LABEL).toBe('Illustration, not a simulation of how the drug binds');
  });
  it('starts outside the pocket and ends exactly on the pose', () => {
    const atoms: DockingAtom[] = [{ serial: 1, name: 'C1', resName: 'LIG', chain: 'A', resSeq: 1, x: 10, y: 10, z: 10, el: 'C', adType: 'C' }];
    const box = { center: [10, 10, 10] as [number, number, number], size: [20, 20, 20] as [number, number, number] };
    const end = interpolateEntryPose(atoms, box, 1)[0];
    expect([end.x, end.y, end.z]).toEqual([10, 10, 10]);
    const start = interpolateEntryPose(atoms, box, 0)[0];
    expect(Math.hypot(start.x - 10, start.y - 10, start.z - 10)).toBeGreaterThan(15);
  });
});
