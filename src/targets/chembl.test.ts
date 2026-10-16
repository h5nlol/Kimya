import { describe, expect, it } from 'vitest';
import { groupActivities } from './chembl';
import type { Activity } from './chembl';

// Trimmed from a real ChEMBL /activity.json response (imatinib and its nearest neighbours).
const act = (mol: string, id: string, name: string, p: string | null, org = 'Homo sapiens'): Activity =>
  ({ molecule_chembl_id: mol, target_chembl_id: id, target_pref_name: name, target_organism: org, pchembl_value: p });
const fixture: Activity[] = [
  act('CHEMBL941', 'CHEMBL1862', 'Tyrosine-protein kinase ABL1', '7.40'),
  act('CHEMBL941', 'CHEMBL1862', 'Tyrosine-protein kinase ABL1', '8.10'),
  act('CHEMBL1642', 'CHEMBL1862', 'Tyrosine-protein kinase ABL1', '6.50'),
  act('CHEMBL941', 'CHEMBL1936', 'Mast/stem cell growth factor receptor Kit', '7.00'),
  act('CHEMBL941', 'CHEMBL385', 'K562', '6.96', 'Homo sapiens'),
  act('CHEMBL941', 'CHEMBL3879801', 'NON-PROTEIN TARGET', '6.10'),
  act('CHEMBL941', 'CHEMBL205', 'Carbonic anhydrase 2', null),
];

describe('groupActivities', () => {
  it('counts distinct compounds per target and keeps the best pChEMBL', () => {
    const g = groupActivities(fixture);
    const abl = g.find((t) => t.id === 'CHEMBL1862')!;
    expect(abl.compounds).toBe(2);
    expect(abl.best).toBe(8.1);
    expect(abl.name).toBe('Tyrosine-protein kinase ABL1');
  });
  it('sorts by evidence, then potency', () => {
    expect(groupActivities(fixture).map((t) => t.id)).toEqual(['CHEMBL1862', 'CHEMBL1936', 'CHEMBL385', 'CHEMBL3879801']);
  });
  it('drops targets that are not in the single-protein set and activities without a pChEMBL value', () => {
    const g = groupActivities(fixture, new Set(['CHEMBL1862', 'CHEMBL1936', 'CHEMBL205']));
    expect(g.map((t) => t.id)).toEqual(['CHEMBL1862', 'CHEMBL1936']);
  });
});
