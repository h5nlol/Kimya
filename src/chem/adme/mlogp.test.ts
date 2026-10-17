import { describe, expect, it } from 'vitest';
import { getRDKit } from '../rdkit';
import { molblockToDoc } from '../molfile';
import { mlogpFromTerms, mlogpTerms, smallestRings } from './mlogp';

const ml = async (smiles: string) => {
  const R = await getRDKit();
  const mol = R.get_mol(smiles)!;
  try {
    const t = mlogpTerms(R, mol, molblockToDoc(mol.get_molblock()));
    return { t, v: mlogpFromTerms(t) };
  } finally { mol.delete(); }
};

// Moriguchi, Hirono, Nakagome, Hirano, Chem Pharm Bull 1994, 42, 976: Table I (counts assigned by the authors) and Table II (log P calculated with the 1992 equation).
// [CX, NO, PRX, UB, POL, RNG, NO2], M
const TABLE_I: [string, string, number[], number][] = [
  ['atropine', 'CN1C2CCC1CC(C2)OC(=O)C(CO)c1ccccc1', [17, 4, 2, 4, 0, 1, 0], 2.21],
  ['chloramphenicol', 'OCC(NC(=O)C(Cl)Cl)C(O)c1ccc(cc1)[N+](=O)[O-]', [13, 7, 5, 4, 1, 0, 1], 1.23],
  ['chlorothiazide', 'NS(=O)(=O)c1cc2c(cc1Cl)N=CNS2(=O)=O', [8, 7, 6, 8, 2, 0, 0], -0.36],
  ['chlorpromazine', 'CN(C)CCCN1c2ccccc2Sc2ccc(Cl)cc12', [18, 2, 0, 6, 1, 0, 0], 3.77],
  ['cimetidine', 'Cc1[nH]cnc1CSCCNC(=NC#N)NC', [10, 6, 7, 4, 0, 1, 0], 0.82],
  ['diazepam', 'CN1C(=O)CN=C(c2ccccc2)c2cc(Cl)ccc12', [17, 3, 1, 8, 4, 1, 0], 3.36],
  ['diltiazem', 'COc1ccc(cc1)C1Sc2ccccc2N(CCN(C)C)C(=O)C1OC(C)=O', [22, 6, 3, 8, 3, 1, 0], 2.67],
  ['diphenhydramine', 'CN(C)CCOC(c1ccccc1)c1ccccc1', [17, 2, 0, 6, 0, 0, 0], 3.26],
  ['disopyramide', 'CC(C)N(C(C)C)CCC(C(N)=O)(c1ccccc1)c1ccccn1', [21, 4, 1, 7, 0, 1, 0], 2.47],
  ['flufenamic acid', 'OC(=O)c1ccccc1Nc1cccc(c1)C(F)(F)F', [15.5, 3, 2, 7, 4, 0, 0], 3.86],
  ['furosemide', 'NS(=O)(=O)c1cc(C(=O)O)c(NCc2ccco2)cc1Cl', [13, 7, 4, 8, 4, 1, 0], 0.43],
  ['haloperidol', 'OC1(CCN(CCCC(=O)c2ccc(F)cc2)CC1)c1ccc(Cl)cc1', [22.5, 3, 0, 7, 3, 1, 0], 4.01],
  ['imipramine', 'CN(C)CCCN1c2ccccc2CCc2ccccc12', [19, 2, 0, 6, 2, 1, 0], 3.88],
  ['lidocaine', 'CCN(CC)CC(=O)Nc1c(C)cccc1C', [14, 3, 1, 4, 1, 0, 0], 2.52],
  ['phenobarbital', 'CCC1(C(=O)NC(=O)NC1=O)c1ccccc1', [12, 5, 4, 6, 0, 1, 0], 0.78],
  ['phenytoin', 'O=C1NC(=O)C(N1)(c1ccccc1)c1ccccc1', [15, 4, 3, 8, 0, 1, 0], 1.8],
  ['procainamide', 'CCN(CC)CCNC(=O)c1ccc(N)cc1', [13, 4, 1, 4, 2, 0, 0], 1.72],
  ['propafenone', 'CCCNCC(O)COc1ccccc1C(=O)CCc1ccccc1', [21, 4, 0, 7, 2, 0, 0], 3.0],
  ['propranolol', 'CC(C)NCC(O)COc1cccc2ccccc12', [16, 3, 0, 5, 1, 0, 0], 2.53],
  ['tetracaine', 'CCCCNc1ccc(cc1)C(=O)OCCN(C)C', [15, 4, 2, 4, 2, 0, 0], 2.64],
  ['trimethoprim', 'COc1cc(Cc2cnc(N)nc2N)cc(OC)c1OC', [14, 7, 5, 6, 4, 1, 0], 1.26],
  ['verapamil', 'COc1ccc(CCN(C)CCCC(C#N)(C(C)C)c2ccc(OC)c(OC)c2)cc1OC', [27, 6, 0, 7, 4, 0, 0], 3.23],
];

describe('MLOGP against Moriguchi 1994 Table I/II (22 drugs)', () => {
  it.each(TABLE_I)('%s: the seven printed counts and the calculated log P', async (_name, smiles, [CX, NO, PRX, UB, POL, RNG, NO2], M) => {
    const { t, v } = await ml(smiles);
    expect(t).toMatchObject({ CX, NO, PRX, UB, POL, RNG, NO2, HB: 0, AMP: 0, ALK: 0, QN: 0, NCS: 0, BLM: 0 }); // M is only reproduced when the other terms are 0
    expect(Math.abs(v - M)).toBeLessThanOrEqual(0.15);
    expect(Math.abs(v - M)).toBeLessThan(0.02); // the counts are the authors' own, so the value is their rounding only
  });
});

describe('MLOGP against SwissADME (published values)', () => {
  // Not asserted (our value vs SwissADME's, same method but SwissADME's atom perception is unpublished):
  // hydroxychloroquine 2.71 vs 2.35, alpelisib 1.53 vs 1.18, favipiravir −0.61 vs −1.30. See research/adme-v2.md.
  it('ibuprofen 3.13 (SwissADME ibuprofen page)', async () => {
    expect(Math.abs((await ml('CC(C)Cc1ccc(cc1)C(C)C(=O)O')).v - 3.13)).toBeLessThanOrEqual(0.15);
  });
  it('upadacitinib 1.63 (Manikandan et al., Int J Pharm Pharm Res 2020, 18, 143, Table 1)', async () => {
    expect(Math.abs((await ml('CC[C@@H]1CN(C[C@H]1c1cnc2cnc3[nH]ccc3n12)C(=O)NCC(F)(F)F')).v - 1.63)).toBeLessThanOrEqual(0.15);
  });
});

describe('MLOGP term definitions (1992 Table II)', () => {
  it('the beta-lactam coefficient is positive (+0.773, Eq. 4)', () => {
    const base = { CX: 0, NO: 0, PRX: 0, UB: 0, HB: 0, POL: 0, AMP: 0, ALK: 0, RNG: 0, QN: 0, NO2: 0, NCS: 0, BLM: 0 };
    expect(mlogpFromTerms({ ...base, BLM: 1 }) - mlogpFromTerms(base)).toBeCloseTo(0.773, 6);
    expect(mlogpFromTerms(base)).toBeCloseTo(-1.041, 6);
  });
  it('PRX: ester and acid 2, amide 1, nitro 4, sulfonamide net 2', async () => {
    expect((await ml('CC(=O)OC')).t.PRX).toBe(2);
    expect((await ml('CC(=O)O')).t.PRX).toBe(2);
    expect((await ml('CC(=O)NC')).t.PRX).toBe(1);
    expect((await ml('c1ccccc1[N+](=O)[O-]')).t.PRX).toBe(4);
    expect((await ml('CS(=O)(=O)N')).t.PRX).toBe(2);
  });
  it('UB counts semi-polar bonds (N-oxide, sulfoxide) but not nitro bonds', async () => {
    expect((await ml('C[S+]([O-])C')).t.UB).toBe(1);
    expect((await ml('C[N+](C)(C)[O-]')).t.UB).toBe(1);
    expect((await ml('CC[N+](=O)[O-]')).t.UB).toBe(0);
  });
  it('POL: heteroatoms and carbonyl-type carbons count, Ar–CX2– and Ar–CX=C do not, maximum 4', async () => {
    expect((await ml('Cc1ccccc1')).t.POL).toBe(0);
    expect((await ml('OCc1ccccc1')).t.POL).toBe(0);
    expect((await ml('C=Cc1ccccc1')).t.POL).toBe(0);
    expect((await ml('Clc1ccccc1')).t.POL).toBe(1);
    expect((await ml('OC(=O)c1ccccc1')).t.POL).toBe(1);
    expect((await ml('FC(F)(F)c1ccccc1')).t.POL).toBe(1);
    expect((await ml('COc1c(OC)c(OC)c(OC)c(OC)c1OC')).t.POL).toBe(4);
  });
  it('RNG: benzene and condensed aromatic, heteroaromatic and hydrocarbon rings are free', async () => {
    for (const s of ['c1ccccc1', 'c1ccc2ccccc2c1', 'c1ccc2[nH]ccc2c1', 'c1ccc2CCCCc2c1', 'c1ccc2Sc3ccccc3Nc2c1']) expect((await ml(s)).t.RNG).toBe(0);
    for (const s of ['C1CCCCC1', 'c1ccncc1', 'c1ccc2CCNCc2c1']) expect((await ml(s)).t.RNG).toBe(1);
  });
  it('HB: ortho OH/C=O, OH/NH2, NH2/COOH, 8-hydroxyquinoline; not a diarylamine acid', async () => {
    for (const s of ['Oc1ccccc1C(=O)O', 'Oc1ccccc1C(C)=O', 'Oc1ccccc1N', 'Nc1ccccc1C(=O)O', 'Oc1cccc2cccnc12']) expect((await ml(s)).t.HB).toBe(1);
    for (const s of ['Oc1ccc(cc1)C(=O)O', 'OC(=O)c1ccccc1Nc1ccccc1']) expect((await ml(s)).t.HB).toBe(0);
  });
  it('AMP: alpha-amino acid 1, NH2-benzoic and pyridinecarboxylic acid 0.5, diarylamine acid 0', async () => {
    expect((await ml('NCC(=O)O')).t.AMP).toBe(1);
    expect((await ml('Nc1ccc(cc1)C(=O)O')).t.AMP).toBe(0.5);
    expect((await ml('OC(=O)c1cccnc1')).t.AMP).toBe(0.5);
    expect((await ml('OC(=O)c1ccccc1Nc1ccccc1')).t.AMP).toBe(0);
  });
  it('QN: quaternary N 1, N-oxide 0.5; NCS: isothiocyanate 1, thiocyanate 0.5', async () => {
    expect((await ml('C[N+](C)(C)C')).t.QN).toBe(1);
    expect((await ml('C[N+](C)(C)[O-]')).t.QN).toBe(0.5);
    expect((await ml('[O-][n+]1ccccc1')).t.QN).toBe(0.5);
    expect((await ml('c1ccccc1[N+](=O)[O-]')).t.QN).toBe(0);
    expect((await ml('C=CCN=C=S')).t.NCS).toBe(1);
    expect((await ml('CSC#N')).t.NCS).toBe(0.5);
  });
  it('ALK: alkane, alkene, cycloalkane only (no halogens, aromatics, alkynes, dienes)', async () => {
    for (const s of ['CCCC', 'C=CCC', 'C1CCCCC1', 'C1=CCCCC1']) expect((await ml(s)).t.ALK).toBe(1);
    for (const s of ['C=CC=C', 'CC#CC', 'ClCCCC', 'c1ccccc1']) expect((await ml(s)).t.ALK).toBe(0);
  });
});

describe('smallestRings', () => {
  it('finds the SSSR of fused and bridged systems', () => {
    // naphthalene: two six-rings
    const naph: [number, number][] = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 0], [4, 6], [6, 7], [7, 8], [8, 9], [9, 5]];
    expect(smallestRings(10, naph).map((r) => r.length).sort()).toEqual([6, 6]);
    // norbornane: two five-rings (not the six-ring perimeter)
    const nb: [number, number][] = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 0], [0, 6], [6, 3]];
    expect(smallestRings(7, nb).map((r) => r.length).sort()).toEqual([5, 5]);
    expect(smallestRings(3, [[0, 1], [1, 2]])).toEqual([]);
  });
});
