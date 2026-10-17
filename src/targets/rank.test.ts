import { describe, expect, it } from 'vitest';
import type { Activity, ClassNode } from './chembl';
import { aggregate, breakdown, classCategory, classLabel, classPath, evidenceScore, toCsv } from './rank';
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
