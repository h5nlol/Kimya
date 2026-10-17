import { describe, expect, it } from 'vitest';
import { analyzeAdme } from '../adme';
import { getRDKit, smilesToDoc } from '../rdkit';
import { mlogpFromTerms, mlogpTerms } from './mlogp';
import { molblockToDoc } from '../molfile';
import { aliLogS, bioavailabilityScore, esolLogS, leadlike, potts, radarAxes, solClass, solubility } from './formulas';

const IBU = 'CC(C)Cc1ccc(cc1)C(C)C(=O)O';
const run = async (smiles: string) => {
  const { doc } = await smilesToDoc(smiles);
  await getRDKit();
  return analyzeAdme(doc)!;
};
/** MLOGP and its terms straight from a SMILES. */
const ml = async (smiles: string) => {
  const R = await getRDKit();
  const mol = R.get_mol(smiles)!;
  try {
    const d = JSON.parse(mol.get_descriptors()) as Record<string, number>;
    const t = mlogpTerms(R, mol, molblockToDoc(mol.get_molblock()), d.NumRings);
    return { t, v: mlogpFromTerms(t) };
  } finally { mol.delete(); }
};

describe('published formulas (pure)', () => {
  // SwissADME's ibuprofen page uses XLOGP3 = 3.50: feeding the same logP must give its numbers
  it('ESOL, Ali and Potts–Guy reproduce SwissADME for ibuprofen when given XLOGP3 3.50', () => {
    expect(esolLogS(3.5, 206.28, 4, 6 / 15)).toBeCloseTo(-3.36, 2);
    expect(aliLogS(3.5, 37.3)).toBeCloseTo(-3.97, 2);
    expect(potts(3.5, 206.28)).toBeCloseTo(-5.07, 2);
    const s = solubility(esolLogS(3.5, 206.28, 4, 6 / 15), 206.28);
    expect(s.mgml).toBeCloseTo(0.0909, 2); // 9.09e-02 mg/ml
    expect(s.mol).toBeCloseTo(4.41e-4, 5); // 4.41e-04 mol/l
    expect(s.cls).toBe('Soluble');
  });
  it('Delaney 2004: the equation itself', () => {
    expect(esolLogS(0, 0, 0, 0)).toBeCloseTo(0.16, 10);
    expect(esolLogS(1, 0, 0, 0)).toBeCloseTo(0.16 - 0.63, 10);
  });
  it('solubility classes at their edges', () => {
    expect(solClass(-10.1)).toBe('Insoluble');
    expect(solClass(-10)).toBe('Poorly soluble');
    expect(solClass(-6)).toBe('Moderately soluble');
    expect(solClass(-4)).toBe('Soluble');
    expect(solClass(-2)).toBe('Very soluble');
    expect(solClass(0)).toBe('Highly soluble');
  });
  it('bioavailability score tree gives the five published values', () => {
    expect(bioavailabilityScore(true, false, 60)).toBe(0.55);
    expect(bioavailabilityScore(true, true, 37.3)).toBe(0.85);
    expect(bioavailabilityScore(true, true, 100)).toBe(0.56);
    expect(bioavailabilityScore(false, false, 100)).toBe(0.17);
    expect(bioavailabilityScore(false, false, 200)).toBe(0.11);
  });
  it('leadlike: ibuprofen is too small', () => {
    expect(leadlike(206.28, 3.1, 4)).toEqual({ pass: false, violations: ['MW<250'] });
    expect(leadlike(300, 3, 5).pass).toBe(true);
    expect(leadlike(400, 4, 8).violations).toEqual(['MW>350', 'logP>3.5', 'Rotors>7']);
  });
  it('radar: inside the zone on every axis is ok, radius grows with the value', () => {
    const ax = radarAxes({ logp: 3, mw: 300, tpsa: 60, esolLogS: -3, fsp3: 0.5, rotb: 4 });
    expect(ax.map((a) => a.id)).toEqual(['LIPO', 'SIZE', 'POLAR', 'INSOLU', 'INSATU', 'FLEX']);
    expect(ax.every((a) => a.ok)).toBe(true);
    const bad = radarAxes({ logp: 6, mw: 600, tpsa: 150, esolLogS: -7, fsp3: 0.1, rotb: 12 });
    expect(bad.every((a) => !a.ok)).toBe(true);
    expect(bad[1].r).toBeGreaterThan(ax[1].r);
  });
});

describe('MLOGP (Moriguchi) terms and values', () => {
  it('ibuprofen: terms per the 1992 definitions, value within 0.15 of SwissADME 3.13', async () => {
    const { t, v } = await ml(IBU);
    // acid carbon: O=C–O pair 1 + 1 for its double bond; both ring substituents are Ar–CX2– (not polar)
    expect(t).toMatchObject({ CX: 13, NO: 2, PRX: 2, UB: 4, POL: 0, HB: 0, AMP: 0, ALK: 0, RNG: 0, QN: 0, NO2: 0 });
    expect(Math.abs(v - 3.13)).toBeLessThanOrEqual(0.15); // 3.23; the 1992 rules give 0.1 more than SwissADME's implementation
  });
  it('simple compounds land near their measured logP', async () => {
    expect((await ml('C')).v).toBeCloseTo(1.09, 0); // methane 1.09
    expect((await ml('c1ccccc1O')).v).toBeCloseTo(1.46, 0); // phenol 1.46
    expect((await ml('c1ccccc1[N+](=O)[O-]')).v).toBeCloseTo(1.85, 0); // nitrobenzene 1.85
    const nb = (await ml('c1ccccc1[N+](=O)[O-]')).t;
    expect(nb).toMatchObject({ NO2: 1, NO: 3, PRX: 4, UB: 3 }); // nitro bonds are not "unsaturated"
  });
  it('flags: hydrocarbon, amino acid, quaternary N, beta-lactam, ring', async () => {
    expect((await ml('CCCC')).t.ALK).toBe(1);
    expect((await ml('C#CCC')).t.ALK).toBe(0); // alkyne is not in the paper's list
    expect((await ml('NCC(=O)O')).t.AMP).toBe(1);
    expect((await ml('C[N+](C)(C)C')).t.QN).toBe(1);
    expect((await ml('O=C1CCN1')).t.BLM).toBe(1);
    expect((await ml('C1CCCCC1')).t.RNG).toBe(1);
    expect((await ml('c1ccc2ccccc2c1')).t.RNG).toBe(0); // fused benzene rings do not count
    expect((await ml('Oc1ccccc1C(=O)O')).t.HB).toBe(1); // salicylic acid
  });
});

describe('analyzeAdme v2: ibuprofen against the SwissADME reference', () => {
  it('physicochemical block', async () => {
    const a = await run(IBU);
    expect(a.formula).toBe('C13H18O2');
    expect(a.mw).toBeCloseTo(206.28, 2);
    expect(a.heavy).toBe(15);
    expect(a.aromHeavy).toBe(6);
    expect(a.fsp3).toBeCloseTo(0.46, 2);
    expect(a.rotb).toBe(4);
    expect(a.hba).toBe(2);
    expect(a.hbd).toBe(1);
    expect(Math.abs(a.mr - 62.18)).toBeLessThan(1.5); // RDKit Wildman–Crippen MR is 61.03; SwissADME's 62.18 uses another atom typing (about 2% apart)
    expect(a.tpsa).toBeCloseTo(37.3, 1);
  });
  it('lipophilicity, solubility, kinetics', async () => {
    const a = await run(IBU);
    expect(a.wlogp).toBeCloseTo(3.07, 2);
    expect(Math.abs(a.mlogp - 3.13)).toBeLessThanOrEqual(0.15);
    expect(Math.abs(a.consensus - 3.06)).toBeLessThan(0.1); // SwissADME averages five methods
    // ESOL/Ali with our consensus logP (SwissADME uses XLOGP3 3.50, see the pure-formula test above)
    expect(a.esol.logS).toBeGreaterThan(-3.4);
    expect(a.esol.logS).toBeLessThan(-3.0);
    expect(a.esol.cls).toBe('Soluble');
    expect(a.ali.logS).toBeGreaterThan(-4.1);
    expect(a.ali.logS).toBeLessThan(-3.4);
    expect(a.logKp).toBeLessThan(-5.0);
    expect(a.logKp).toBeGreaterThan(-5.5);
    expect(a.egg).toEqual({ gi: true, bbb: true });
  });
  it('druglikeness and medicinal chemistry', async () => {
    const a = await run(IBU);
    expect(a.rules.map((r) => [r.id, r.pass])).toEqual([['lipinski', true], ['ghose', true], ['veber', true], ['egan', true], ['muegge', true]]);
    expect(a.rules[0].violations).toBe(0);
    expect(a.bioscore).toBe(0.85);
    expect(a.leadlike).toEqual({ pass: false, violations: ['MW<250'] });
    expect(a.alerts).toEqual([]);
    expect(a.radar.every((x) => x.ok)).toBe(true);
  });
  it('Muegge fails a tiny molecule and the radar flags it', async () => {
    const a = await run('CCO');
    expect(a.rules.find((r) => r.id === 'muegge')!.pass).toBe(false);
    expect(a.formula).toBe('C2H6O');
    expect(a.radar.find((x) => x.id === 'SIZE')!.ok).toBe(false);
  });
  it('a salt formula carries its charge, an anion drives the bioavailability score', async () => {
    const a = await run('[O-]C(=O)c1ccccc1O');
    expect(a.formula).toBe('C7H5O3–');
    expect(a.bioscore).toBe(0.85);
    expect((await run('CCN(CC)CC')).bioscore).toBe(0.55);
  });
});
