import { beforeAll, describe, expect, it } from 'vitest';
import type { Doc } from '../types';
import { analyze } from '../chem/analyze';
import { molblockToDoc } from '../chem/molfile';
import { docToSmiles } from '../chem/ops';
import { getRDKit, smilesToDoc } from '../chem/rdkit';
import { readStructureFile, toMolfile, toSVG } from './export';

let R: Awaited<ReturnType<typeof getRDKit>>;
beforeAll(async () => { R = await getRDKit(); });
const cip = (d: Doc) => [...analyze(R, d).atoms.values()].map((i) => i.cip).filter(Boolean);

describe('export', () => {
  it('toMolfile round-trips SMILES and keeps L-alanine S', async () => {
    for (const smi of ['C[C@H](N)C(=O)O', 'c1ccccc1O', 'CC(=O)[O-].[Na+]']) {
      const { doc } = await smilesToDoc(smi);
      const mol = toMolfile(doc, 'my mol');
      expect(mol.split('\n')[0]).toBe('my mol');
      expect(docToSmiles(molblockToDoc(mol))).toBe(docToSmiles(doc));
    }
    const { doc } = await smilesToDoc('C[C@H](N)C(=O)O');
    expect(cip(doc)).toEqual(['S']);
    expect(cip(molblockToDoc(toMolfile(doc)))).toEqual(['S']);
  });

  it('toSVG has literal colours and the OH label', async () => {
    const { doc } = await smilesToDoc('CO');
    const svg = toSVG(doc);
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).not.toContain('var(');
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('>O</text>');
    expect(svg).toContain('>H</text>');
    expect(svg).toContain('#18181b');
  });

  it('toSVG follows the colour scheme and per-atom overrides', async () => {
    const { doc } = await smilesToDoc('CN');
    expect(toSVG(doc, 'cpk')).toContain('#2563eb');
    const mono = toSVG(doc, 'mono');
    expect(mono).not.toContain('#2563eb');
    expect(mono).toContain('fill:#18181b');
    expect(toSVG(doc, 'jmol')).toContain('#3050f8');
    const painted = { ...doc, atoms: doc.atoms.map((a) => (a.el === 'N' ? { ...a, color: '#0d9488' } : a)) };
    expect(toSVG(painted, 'mono')).toContain('fill:#0d9488');
  });

  it('readStructureFile: SMILES, SDF first record, no-coords molfile, garbage', async () => {
    const smi = await readStructureFile(new File(['\n CCO ethanol\nCCN\n'], 'a.smi'));
    expect(smi.atoms).toHaveLength(3);
    const rec = toMolfile((await smilesToDoc('CCO')).doc, 'one');
    const two = toMolfile((await smilesToDoc('CCCCN')).doc, 'two');
    const sdf = await readStructureFile(new File([`${rec}$$$$\n${two}$$$$\n`], 'a.sdf'));
    expect(sdf.atoms).toHaveLength(3);
    const flat = rec.replace(/^( *-?\d+\.\d{4}){2}/gm, '    0.0000    0.0000');
    const mol = await readStructureFile(new File([flat], 'flat.mol'));
    expect(mol.atoms).toHaveLength(3);
    expect(new Set(mol.atoms.map((a) => a.x.toFixed(2))).size).toBeGreaterThan(1);
    await expect(readStructureFile(new File(['not a structure !!'], 'x.txt'))).rejects.toThrow("Couldn't read this file");
  });
});
