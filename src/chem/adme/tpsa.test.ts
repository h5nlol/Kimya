import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { analyzeAdme } from '../adme';
import { analyze } from '../analyze';
import { getRDKit, smilesToDoc } from '../rdkit';

type Ref = { name: string; smiles: string; swissadme: { tpsa: number } };
const drugs = (JSON.parse(readFileSync('bench/reference.json', 'utf8')) as { drugs: Ref[] }).drugs;

// Regression for bench/REPORT.md: RDKit's TPSA leaves S and P out, SwissADME (Ertl 2000) counts them.
describe('TPSA includes polar S and P', () => {
  it.each(drugs.map((d) => [d.name, d] as const))('%s matches SwissADME within 0.1, ADME = Properties', async (_n, d) => {
    const { doc } = await smilesToDoc(d.smiles);
    const R = await getRDKit();
    const adme = analyzeAdme(doc)!;
    expect(Math.abs(adme.tpsa - d.swissadme.tpsa)).toBeLessThanOrEqual(0.1);
    expect(analyze(R, doc).props!.tpsa).toBeCloseTo(adme.tpsa, 6);
  });
  it('acetazolamide is out of the egg white (GI low), as on SwissADME', async () => {
    const { doc } = await smilesToDoc(drugs.find((d) => d.name === 'acetazolamide')!.smiles);
    await getRDKit();
    expect(analyzeAdme(doc)!.egg.gi).toBe(false);
  });
});
