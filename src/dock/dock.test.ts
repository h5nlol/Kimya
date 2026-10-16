// Unit tests for docking module (prep, templates, results, interactions, entry illustration)
import { describe, expect, it } from 'vitest';
import { computeDockingBox, extractLigandFromPdb, formatPdbqtAtom, pdbToReceptorPdbqt } from './prep';
import { generateResiduePolarH, getReceptorAdType, type InputAtom } from './templates';
import { computePoseRmsd, parseVinaOutput } from './results';
import { findHBonds, findInteractingResidues } from './interactions';
import { ENTRY_ILLUSTRATION_LABEL, interpolateEntryPose } from './entry';
import { PDB_1HSG } from './fixtures/1hsg';
import type { DockingAtom } from './types';

describe('computeDockingBox', () => {
  it('computes center and clamped size with 4.5 Å padding per face', () => {
    // 10x10x10 cube from 0 to 10
    const coords = [
      { x: 0, y: 0, z: 0 },
      { x: 10, y: 10, z: 10 },
    ];
    const box = computeDockingBox(coords, 4.5);
    expect(box.center).toEqual([5, 5, 5]);
    // span = 10 + 2*4.5 = 19, clamped to [16, 26] -> 19.0
    expect(box.size).toEqual([19.0, 19.0, 19.0]);
  });

  it('clamps dimensions below 16 Å up to 16 Å and above 26 Å down to 26 Å', () => {
    const tiny = [{ x: 0, y: 0, z: 0 }, { x: 2, y: 2, z: 2 }];
    const boxTiny = computeDockingBox(tiny, 4.5); // span = 2 + 9 = 11 -> clamped to 16
    expect(boxTiny.size).toEqual([16.0, 16.0, 16.0]);

    const huge = [{ x: 0, y: 0, z: 0 }, { x: 30, y: 30, z: 30 }];
    const boxHuge = computeDockingBox(huge, 4.5); // span = 30 + 9 = 39 -> clamped to 26
    expect(boxHuge.size).toEqual([26.0, 26.0, 26.0]);
  });
});

describe('formatPdbqtAtom', () => {
  it('formats ATOM record in 79 columns with correct column alignments', () => {
    const line = formatPdbqtAtom('ATOM  ', 1, 'CA', 'ALA', 'A', 12, 1.234, 5.678, 9.012, 0.0, 'C');
    expect(line.length).toBe(79);
    expect(line.startsWith('ATOM      1  CA  ALA A  12')).toBe(true);
    expect(line.slice(30, 54)).toBe('   1.234   5.678   9.012');
    expect(line.slice(70, 76)).toBe('+0.000');
    expect(line.slice(77, 79)).toBe('C ');
  });
});

describe('templates & polar-H generation (D6)', () => {
  it('assigns correct AD4 atom types for amino acid atoms', () => {
    expect(getReceptorAdType('ALA', 'CA', 'C')).toBe('C');
    expect(getReceptorAdType('PHE', 'CZ', 'C')).toBe('A');
    expect(getReceptorAdType('ASP', 'OD1', 'O')).toBe('OA');
    expect(getReceptorAdType('ARG', 'NE', 'N')).toBe('N');
    expect(getReceptorAdType('HIS', 'ND1', 'N')).toBe('NA'); // unprotonated acceptor
    expect(getReceptorAdType('HIS', 'NE2', 'N')).toBe('N');  // protonated donor
    expect(getReceptorAdType('CYS', 'SG', 'S')).toBe('SA');
    expect(getReceptorAdType('MET', 'SD', 'S')).toBe('S');
    expect(getReceptorAdType('ZN', 'ZN', 'ZN')).toBe('ZN');
  });

  it('adds polar hydrogens to Ser, Lys, Arg, and backbone N-H, while leaving Asp/Glu deprotonated', () => {
    // Test Serine
    const serAtoms = new Map<string, InputAtom>([
      ['N', { serial: 1, name: 'N', resName: 'SER', chain: 'A', resSeq: 1, x: 0, y: 0, z: 0, el: 'N' }],
      ['CA', { serial: 2, name: 'CA', resName: 'SER', chain: 'A', resSeq: 1, x: 1.45, y: 0, z: 0, el: 'C' }],
      ['CB', { serial: 3, name: 'CB', resName: 'SER', chain: 'A', resSeq: 1, x: 2.0, y: 1.4, z: 0, el: 'C' }],
      ['OG', { serial: 4, name: 'OG', resName: 'SER', chain: 'A', resSeq: 1, x: 3.4, y: 1.4, z: 0, el: 'O' }],
      ['C', { serial: 5, name: 'C', resName: 'SER', chain: 'A', resSeq: 1, x: 2.0, y: -0.7, z: 1.2, el: 'C' }],
    ]);

    const added = generateResiduePolarH('SER', serAtoms);
    const names = added.map((a) => a.name);
    expect(names).toContain('H'); // backbone N-H
    expect(names).toContain('HG'); // sidechain OG-H

    // Test Aspartate (deprotonated per D6)
    const aspAtoms = new Map<string, InputAtom>([
      ['N', { serial: 1, name: 'N', resName: 'ASP', chain: 'A', resSeq: 2, x: 0, y: 0, z: 0, el: 'N' }],
      ['CA', { serial: 2, name: 'CA', resName: 'ASP', chain: 'A', resSeq: 2, x: 1.45, y: 0, z: 0, el: 'C' }],
      ['CB', { serial: 3, name: 'CB', resName: 'ASP', chain: 'A', resSeq: 2, x: 2.0, y: 1.4, z: 0, el: 'C' }],
      ['CG', { serial: 4, name: 'CG', resName: 'ASP', chain: 'A', resSeq: 2, x: 3.0, y: 1.4, z: 0, el: 'C' }],
      ['OD1', { serial: 5, name: 'OD1', resName: 'ASP', chain: 'A', resSeq: 2, x: 3.5, y: 2.4, z: 0, el: 'O' }],
      ['OD2', { serial: 6, name: 'OD2', resName: 'ASP', chain: 'A', resSeq: 2, x: 3.5, y: 0.4, z: 0, el: 'O' }],
    ]);

    const aspAdded = generateResiduePolarH('ASP', aspAtoms);
    expect(aspAdded.map((a) => a.name)).toEqual(['H']); // Only backbone N-H, no sidechain H on OD1/OD2
  });
});

describe('1HSG extraction & preparation', () => {
  it('extracts MK1 co-crystal ligand from 1HSG with 45 heavy atoms and valid box', () => {
    const ext = extractLigandFromPdb(PDB_1HSG, 'MK1');
    expect(ext.crystalAtoms.length).toBe(45);
    expect(ext.box.center[0]).toBeCloseTo(11.63, 1);
    expect(ext.box.center[1]).toBeCloseTo(22.47, 1);
    expect(ext.box.center[2]).toBeCloseTo(5.86, 1);
    expect(ext.box.size[0]).toBeCloseTo(23.9, 1);
    expect(ext.box.size[1]).toBeCloseTo(19.2, 1);
    expect(ext.box.size[2]).toBeCloseTo(17.6, 1);
    expect(ext.ligandPdbqt).toContain('ROOT');
    expect(ext.ligandPdbqt).toContain('ENDROOT');
    expect(ext.ligandPdbqt).toContain('BRANCH');
    expect(ext.ligandPdbqt).toContain('TORSDOF');
  });

  it('prepares 1HSG receptor PDBQT cropped within 12 Å of box', () => {
    const ext = extractLigandFromPdb(PDB_1HSG, 'MK1');
    const rec = pdbToReceptorPdbqt(PDB_1HSG, ext.box, 12.0);
    expect(rec.residueCount).toBeGreaterThan(50);
    expect(rec.atomCount).toBeGreaterThan(500);
    expect(rec.pdbqt).toContain('ATOM');
    expect(rec.pdbqt).toContain(' HD'); // polar hydrogens added
    expect(rec.pdbqt).not.toContain('HOH'); // waters stripped
  });
});

describe('results & RMSD parsing', () => {
  const sampleVinaOutput = `
MODEL 1
REMARK VINA RESULT:    -11.8      0.000      0.000
ATOM      1  N1  MK1 B 902       9.280  23.763   3.004  0.00  0.00    +0.000 N 
ATOM      2  C1  MK1 B 902       9.498  23.983   4.459  0.00  0.00    +0.000 C 
ENDMDL
MODEL 2
REMARK VINA RESULT:    -10.5      1.420      2.150
ATOM      1  N1  MK1 B 902      10.280  24.763   3.004  0.00  0.00    +0.000 N 
ATOM      2  C1  MK1 B 902      10.498  24.983   4.459  0.00  0.00    +0.000 C 
ENDMDL
`;

  it('parses multi-model Vina PDBQT output', () => {
    const poses = parseVinaOutput(sampleVinaOutput);
    expect(poses.length).toBe(2);
    expect(poses[0].mode).toBe(1);
    expect(poses[0].affinityKcalMol).toBe(-11.8);
    expect(poses[0].atoms.length).toBe(2);
    expect(poses[1].mode).toBe(2);
    expect(poses[1].affinityKcalMol).toBe(-10.5);
    expect(poses[1].rmsdLowerBound).toBe(1.42);
  });

  it('computes RMSD correctly vs reference pose', () => {
    const pose1: DockingAtom[] = [
      { serial: 1, name: 'N1', resName: 'LIG', chain: 'A', resSeq: 1, x: 0, y: 0, z: 0, el: 'N', adType: 'N' },
      { serial: 2, name: 'C1', resName: 'LIG', chain: 'A', resSeq: 1, x: 1, y: 0, z: 0, el: 'C', adType: 'C' },
    ];
    const pose2: DockingAtom[] = [
      { serial: 1, name: 'N1', resName: 'LIG', chain: 'A', resSeq: 1, x: 0, y: 1, z: 0, el: 'N', adType: 'N' },
      { serial: 2, name: 'C1', resName: 'LIG', chain: 'A', resSeq: 1, x: 1, y: 1, z: 0, el: 'C', adType: 'C' },
    ];
    // Each atom moved 1 Å along Y -> RMSD should be exactly 1.0 Å
    const rmsd = computePoseRmsd(pose1, pose2);
    expect(rmsd).toBe(1.0);
  });
});

describe('interactions (contacts & H-bonds)', () => {
  it('finds residues within 4 Å', () => {
    const recAtoms: InputAtom[] = [
      { serial: 1, name: 'CA', resName: 'ASP', chain: 'A', resSeq: 25, x: 2.0, y: 0, z: 0, el: 'C' },
      { serial: 2, name: 'CA', resName: 'GLY', chain: 'A', resSeq: 99, x: 20.0, y: 0, z: 0, el: 'C' },
    ];
    const ligAtoms: DockingAtom[] = [
      { serial: 1, name: 'C1', resName: 'LIG', chain: 'B', resSeq: 1, x: 0, y: 0, z: 0, el: 'C', adType: 'C' },
    ];

    const contacts = findInteractingResidues(recAtoms, ligAtoms, 4.0);
    expect(contacts.length).toBe(1);
    expect(contacts[0].resName).toBe('ASP');
    expect(contacts[0].resSeq).toBe(25);
    expect(contacts[0].minDistance).toBe(2.0);
  });

  it('identifies H-bonds meeting distance ≤ 3.5 Å and angle > 120°', () => {
    // Donor: N at (0, 0, 0), H at (1.0, 0, 0)
    // Acceptor: O at (2.8, 0, 0) -> distance = 2.8 Å, angle N-H...O = 180°
    const recAtoms: InputAtom[] = [
      { serial: 1, name: 'N', resName: 'ASP', chain: 'A', resSeq: 25, x: 0, y: 0, z: 0, el: 'N' },
      { serial: 2, name: 'H', resName: 'ASP', chain: 'A', resSeq: 25, x: 1.0, y: 0, z: 0, el: 'H' },
    ];
    const ligAtoms: DockingAtom[] = [
      { serial: 1, name: 'O1', resName: 'LIG', chain: 'B', resSeq: 1, x: 2.8, y: 0, z: 0, el: 'O', adType: 'OA' },
    ];

    const hbonds = findHBonds(recAtoms, ligAtoms, 3.5, 120);
    expect(hbonds.length).toBe(1);
    expect(hbonds[0].distance).toBe(2.8);
    expect(hbonds[0].angle).toBeCloseTo(180, 0);
  });
});

describe('entry illustration', () => {
  it('has mandatory permanent label', () => {
    expect(ENTRY_ILLUSTRATION_LABEL).toBe('Illustration, not a simulation of how the drug binds');
  });

  it('interpolates atoms smoothly from offset to exact pose', () => {
    const finalAtoms: DockingAtom[] = [
      { serial: 1, name: 'C1', resName: 'LIG', chain: 'A', resSeq: 1, x: 10, y: 10, z: 10, el: 'C', adType: 'C' },
    ];
    const box = { center: [10, 10, 10] as [number, number, number], size: [20, 20, 20] as [number, number, number] };

    // At progress 1.0, atom coordinates match final pose exactly
    const atEnd = interpolateEntryPose(finalAtoms, box, 1.0);
    expect(atEnd[0].x).toBeCloseTo(10, 2);
    expect(atEnd[0].y).toBeCloseTo(10, 2);
    expect(atEnd[0].z).toBeCloseTo(10, 2);

    // At progress 0.0, atom is offset outside
    const atStart = interpolateEntryPose(finalAtoms, box, 0.0);
    expect(Math.hypot(atStart[0].x - 10, atStart[0].y - 10, atStart[0].z - 10)).toBeGreaterThan(15);
  });
});
