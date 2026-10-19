import { describe, expect, it } from 'vitest';
import type { Activity, ClassNode } from './chembl';
import { aggregate, applicability, breakdown, classCategory, classLabel, classPath, evidenceScore, toCsv } from './rank';
import type { Evidence } from './rank';

const act = (mol: string, target: string, p: string | null, org = 'Homo sapiens'): Activity =>
  ({ molecule_chembl_id: mol, target_chembl_id: target, target_organism: org, pchembl_value: p });

// Trimmed shape of a real search: the query (CHEMBL100, with a salt form CHEMBL101) plus three neighbours.
const ev: Evidence = {
  family: ['CHEMBL100'],
  source: 'ChEMBL',
  hits: [
    { id: 'CHEMBL100', parent: 'CHEMBL100', sim: 1 },
    { id: 'CHEMBL101', parent: 'CHEMBL100', sim: 1 },
    { id: 'CHEMBL200', parent: 'CHEMBL200', sim: 0.8 },
    { id: 'CHEMBL300', parent: 'CHEMBL300', sim: 0.6 },
    { id: 'CHEMBL400', parent: 'CHEMBL400', sim: 0.55 },
  ],
  acts: [
    act('CHEMBL101', 'T_OWN', '7.0'),            // measured on a salt form of the query: counts for the query
    act('CHEMBL100', 'T_OWN', '8.2'),
    act('CHEMBL200', 'T_BOTH', '6.5'),
    act('CHEMBL300', 'T_BOTH', '9.0'),
    act('CHEMBL200', 'T_BOTH', '7.5'),            // same molecule twice: still one supporter, best pChEMBL kept
    act('CHEMBL400', 'T_WEAK', '6.1'),
    act('CHEMBL300', 'T_RAT', '8.0', 'Rattus norvegicus'),
    act('CHEMBL300', 'T_LOW', '5.5'),             // below pChEMBL 6
    act('CHEMBL300', 'T_NULL', null),
    act('CHEMBL999', 'T_STRANGER', '8.0'),        // not one of the similar molecules
  ],
};

describe('aggregate', () => {
  const rows = aggregate(ev, 'Homo sapiens');
  const by = (id: string) => rows.find((r) => r.id === id)!;

  it('lists measured targets first, then by evidence', () => {
    expect(rows.map((r) => r.id)).toEqual(['T_OWN', 'T_BOTH', 'T_WEAK']);
  });
  it('treats every form of the query as the query itself', () => {
    expect(by('T_OWN')).toMatchObject({ measured: true, actives: 1, maxSim: 1 });
    expect(by('T_OWN').nearest).toEqual({ mol: 'CHEMBL100', sim: 1, p: 8.2 });
    expect(by('T_BOTH').measured).toBe(false);
  });
  it('counts distinct supporting molecules and keeps the best pChEMBL per molecule', () => {
    expect(by('T_BOTH').actives).toBe(2);
    expect(by('T_BOTH').nearest).toEqual({ mol: 'CHEMBL200', sim: 0.8, p: 7.5 });
  });
  it('drops weak, missing or foreign records and other species', () => {
    const ids = rows.map((r) => r.id);
    for (const gone of ['T_LOW', 'T_NULL', 'T_STRANGER', 'T_RAT']) expect(ids).not.toContain(gone);
    expect(aggregate(ev, 'Rattus norvegicus').map((r) => r.id)).toEqual(['T_RAT']);
  });
  it('can ignore the query itself (leave-one-out validation)', () => {
    expect(aggregate(ev, 'Homo sapiens', { excludeSelf: true }).map((r) => r.id)).toEqual(['T_BOTH', 'T_WEAK']);
  });
  it('scores more, closer supporters higher and stays within 0..1', () => {
    expect(by('T_BOTH').score).toBeGreaterThan(by('T_WEAK').score);
    expect(by('T_BOTH').score).toBeCloseTo(evidenceScore([0.8, 0.6]), 10);
    for (const r of rows) { expect(r.score).toBeGreaterThan(0); expect(r.score).toBeLessThanOrEqual(1); }
    expect(aggregate(ev, 'Homo sapiens', { strategy: 'max-sim' }).find((r) => r.id === 'T_BOTH')!.score).toBe(0.8);
  });
});

describe('screening down-weight', () => {
  const a = (mol: string, target: string, assay: string, src: number, doc: string): Activity =>
    ({ ...act(mol, target, '7.0'), assay_chembl_id: assay, src_id: src, document_chembl_id: doc });
  const e: Evidence = {
    family: ['CHEMBL100'], source: 'ChEMBL',
    hits: [{ id: 'CHEMBL100', parent: 'CHEMBL100', sim: 1 }, { id: 'CHEMBL200', parent: 'CHEMBL200', sim: 0.8 }],
    acts: [
      a('CHEMBL100', 'T_HTS', 'A1', 7, 'D1'),                                   // measured, but only a PubChem BioAssay deposit
      a('CHEMBL200', 'T_HTS', 'A2', 7, 'D2'),
      a('CHEMBL200', 'T_ONE', 'A3', 1, 'D3'),                                   // neighbour measured in a single assay
      { ...a('CHEMBL100', 'T_REAL', 'A4', 1, 'D4'), pchembl_value: '8.0' }, a('CHEMBL200', 'T_REAL', 'A5', 1, 'D5'),
      a('CHEMBL200', 'T_MIX', 'A6', 7, 'D6'), a('CHEMBL100', 'T_MIX', 'A7', 1, 'D7'),
    ],
  };
  const rows = aggregate(e, 'Homo sapiens');
  const by = (id: string) => rows.find((r) => r.id === id)!;
  it('halves the score of PubChem-only or single-assay targets and flags them', () => {
    expect(by('T_HTS')).toMatchObject({ screening: true, score: 0.5 });
    expect(by('T_ONE').screening).toBe(true);
    expect(by('T_ONE').score).toBeCloseTo(0.5 * evidenceScore([0.8]), 10);
    expect(by('T_REAL')).toMatchObject({ screening: false, docs: 2 });
    expect(by('T_MIX').screening).toBe(false);
  });
  it('does not let screening-only targets jump the queue as "measured"', () => {
    expect(rows.map((r) => r.id)).toEqual(['T_REAL', 'T_MIX', 'T_HTS', 'T_ONE']);
  });
  it('prefers more independent documents on equal scores', () => {
    const more = { ...e, acts: [a('CHEMBL200', 'T_A', 'X1', 1, 'P1'), a('CHEMBL200', 'T_A', 'X2', 1, 'P2'), a('CHEMBL200', 'T_B', 'Y1', 1, 'P3'), a('CHEMBL200', 'T_B', 'Y2', 1, 'P3')] };
    expect(aggregate(more, 'Homo sapiens').map((r) => r.id)).toEqual(['T_A', 'T_B']);
  });
});

describe('protein classes', () => {
  const node = (id: number, parent: number | null, level: number, name: string): [number, ClassNode] => [id, { id, parent, level, name }];
  const tree = new Map<number, ClassNode>([
    node(0, null, 0, 'Protein class'), node(1, 0, 1, 'Enzyme'), node(6, 1, 2, 'Kinase'), node(130, 6, 3, 'Protein Kinase'), node(131, 130, 4, 'TK'),
    node(11, 0, 1, 'Membrane receptor'), node(1020, 11, 2, 'Family A G protein-coupled receptor'), node(500, 1020, 3, 'Monoamine receptor'),
    node(601, 0, 1, 'Unclassified protein'),
  ]);
  it('keeps levels 1 and 2 of the leaf class', () => {
    expect(classPath(tree, 131)).toEqual(['Enzyme', 'Kinase']);
    expect(classLabel(classPath(tree, 131))).toBe('Enzyme › Kinase');
    expect(classPath(tree, 601)).toEqual(['Unclassified protein']);
  });
  it('shortens long GPCR names', () => {
    expect(classLabel(classPath(tree, 500))).toBe('Membrane receptor › GPCR family A');
  });
  it('handles an unknown class', () => {
    expect(classPath(tree, undefined)).toEqual([]);
    expect(classLabel([])).toBe('Unclassified');
    expect(classCategory(['Enzyme', 'Kinase'])).toBe('Kinase');
    expect(classCategory([])).toBe('Unclassified');
  });
  it('breaks a list down by share, biggest first', () => {
    const b = breakdown(['Kinase', 'Kinase', 'Protease', 'Kinase']);
    expect(b.map((s) => [s.label, s.n, s.pct])).toEqual([['Kinase', 3, 75], ['Protease', 1, 25]]);
  });
});

describe('toCsv', () => {
  it('quotes commas, quotes and newlines', () => {
    expect(toCsv(['a', 'b'], [['x,y', 'say "hi"'], [1, 'l1\nl2']])).toBe('a,b\r\n"x,y","say ""hi"""\r\n1,"l1\nl2"\r\n');
  });
});

describe('applicability domain', () => {
  const mk = (sims: number[], withActs = true): Evidence => ({
    family: ['CHEMBL100'], source: 'ChEMBL',
    hits: [{ id: 'CHEMBL100', parent: 'CHEMBL100', sim: 1 }, ...sims.map((sim, i) => ({ id: `CHEMBL${200 + i}`, parent: `CHEMBL${200 + i}`, sim }))],
    acts: [act('CHEMBL100', 'CHEMBL1', '8'), ...(withActs ? sims.map((_, i) => act(`CHEMBL${200 + i}`, 'CHEMBL1', '7')) : [])],
  });
  it('uses the best neighbour that has a potent measurement, not the query itself', () => {
    expect(applicability(mk([0.62, 0.5]))).toEqual({ tmax: 0.62, tier: 'high' });
    expect(applicability(mk([0.42]))).toEqual({ tmax: 0.42, tier: 'moderate' });
    expect(applicability(mk([0.45])).tier).toBe('high');
    expect(applicability(mk([0.4])).tier).toBe('moderate');
  });
  it('is out of domain without neighbours or without measured neighbours', () => {
    expect(applicability(mk([])).tier).toBe('out');
    expect(applicability(mk([0.9], false))).toEqual({ tmax: 0, tier: 'out' });
  });
  it('minSim drops weak neighbours from the ranking', () => {
    const e = mk([0.62, 0.42]);
    const rows = aggregate({ ...e, acts: [act('CHEMBL200', 'CHEMBL1', '7'), act('CHEMBL201', 'CHEMBL2', '7')] }, 'Homo sapiens', { excludeSelf: true });
    expect(rows.map((r) => r.id).sort()).toEqual(['CHEMBL1', 'CHEMBL2']);
    const strict = aggregate({ ...e, acts: [act('CHEMBL200', 'CHEMBL1', '7'), act('CHEMBL201', 'CHEMBL2', '7')] }, 'Homo sapiens', { excludeSelf: true, minSim: 0.5 });
    expect(strict.map((r) => r.id)).toEqual(['CHEMBL1']);
  });
});
