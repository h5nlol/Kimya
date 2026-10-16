import { beforeEach, describe, expect, it, vi } from 'vitest';
import fixture from './fixtures/entries.json';

vi.mock('../net/fetchCached', () => ({ fetchCached: vi.fn() }));
import { fetchCached } from '../net/fetchCached';
import { IGNORED_LIGANDS, details, fetchLigandSmiles, fetchStructure, fetchStructureText, isPdbId, search, structureUrls, toRow } from './rcsb';
import type { GqlEntry } from './rcsb';

const mocked = vi.mocked(fetchCached);
const entries = fixture.data.entries as GqlEntry[];

beforeEach(() => mocked.mockReset());

describe('toRow (GraphQL entry to list row & info card)', () => {
  it('maps 1HSG: title, organism, resolution, method, depositDate, polymers, drug ligand with formula', () => {
    const r = toRow(entries[0]!);
    expect(r.id).toBe('1HSG');
    expect(r.title).toMatch(/^CRYSTAL STRUCTURE AT 1.9/);
    expect(r.organisms).toEqual(['Human immunodeficiency virus 1']);
    expect(r.resolution).toBe(2.0);
    expect(r.method).toBe('X-ray');
    expect(r.depositDate).toBe('1995-03-31');
    expect(r.polymers).toEqual([{ description: 'HIV-1 PROTEASE', chains: ['A', 'B'], length: 99 }]);
    expect(r.ligands.map((l) => l.id)).toEqual(['MK1']); // SO4 is buffer
    expect(r.ligands[0]?.formula).toBe('C36 H47 N5 O4');
  });
  it('dedupes organisms and ligands, drops ignored buffer components', () => {
    const r = toRow(entries[1]!);
    expect(r.organisms).toEqual(['Homo sapiens']);
    expect(r.polymers).toEqual([
      { description: 'HEMOGLOBIN (DEOXY) (ALPHA CHAIN)', chains: ['A', 'C'], length: 141 },
      { description: 'HEMOGLOBIN (DEOXY) (BETA CHAIN)', chains: ['B', 'D'], length: 146 },
    ]);
    expect(r.ligands).toEqual([{ id: 'HEM', name: 'PROTOPORPHYRIN IX CONTAINING FE' }]);
  });
  it('handles apo / NMR entries (null ligands, resolution, organism)', () => {
    const r = toRow(entries[2]!);
    expect(r.ligands).toEqual([]);
    expect(r.resolution).toBeNull();
    expect(r.organisms).toEqual([]);
    expect(r.method).toBe('NMR');
    expect(r.depositDate).toBeNull();
  });
  it('maps 4LHF: title, organism, resolution, method, depositDate, polymer entity (chain A, 91 aa)', () => {
    const r = toRow(entries[3]!);
    expect(r).toEqual({
      id: '4LHF',
      title: 'Crystal structure of a DNA binding protein from phage P2',
      organisms: ['Peduovirus P2'],
      resolution: 2.401,
      method: 'X-ray',
      depositDate: '2013-07-01',
      polymers: [{ description: 'Regulatory protein cox', chains: ['A'], length: 91 }],
      ligands: [],
    });
  });
  it('keeps the ignore list to waters, ions and crystallisation additives', () => {
    for (const id of ['HOH', 'NA', 'CL', 'SO4', 'GOL', 'EDO']) expect(IGNORED_LIGANDS.has(id)).toBe(true);
    expect(IGNORED_LIGANDS.has('HEM')).toBe(false);
  });
});

describe('details', () => {
  it('uses ONE GraphQL POST, keeps input order, drops null (obsolete) entries', async () => {
    mocked.mockResolvedValueOnce(fixture);
    const rows = await details(['4LHF', '2L3Y', '1HSG', '9ZZZ']);
    expect(mocked).toHaveBeenCalledTimes(1);
    const [url, opts] = mocked.mock.calls[0]!;
    expect(url).toBe('https://data.rcsb.org/graphql');
    expect(opts).toMatchObject({ method: 'POST', ttlDays: 7 });
    expect(JSON.parse(opts!.body!).variables.ids).toEqual(['4LHF', '2L3Y', '1HSG', '9ZZZ']);
    expect(rows.map((r) => r.id)).toEqual(['4LHF', '2L3Y', '1HSG']);
  });
  it('makes no call for an empty id list; surfaces GraphQL errors', async () => {
    expect(await details([])).toEqual([]);
    expect(mocked).not.toHaveBeenCalled();
    mocked.mockResolvedValueOnce({ errors: [{ message: 'boom' }] });
    await expect(details(['1HSG'])).rejects.toThrow('boom');
  });
});

describe('fetchLigandSmiles', () => {
  it('fetches chem_comp SMILES via fetchCached and caches for 7 days', async () => {
    mocked.mockResolvedValueOnce({
      rcsb_chem_comp_descriptor: {
        SMILES: 'CC(C)(C)NC(=O)C1CN(CCN1CC(CC(Cc2ccccc2)C(=O)NC3c4ccccc4CC3O)O)Cc5cccnc5',
        SMILES_stereo: 'CC(C)(C)NC(=O)[C@@H]1C[N@@](CC[N@]1C[C@H](C[C@@H](Cc2ccccc2)C(=O)N[C@H]3c4ccccc4C[C@H]3O)O)Cc5cccnc5',
      },
    });
    const smi = await fetchLigandSmiles('mk1');
    expect(smi).toContain('[C@@H]'); // stereo SMILES wins over the flat one
    expect(mocked).toHaveBeenCalledWith('https://data.rcsb.org/rest/v1/core/chemcomp/MK1', expect.objectContaining({ ttlDays: 7, as: 'json' }));
  });
  it('falls back to pdbx_chem_comp_descriptor when rcsb_chem_comp_descriptor is absent', async () => {
    mocked.mockResolvedValueOnce({
      pdbx_chem_comp_descriptor: [{ type: 'SMILES_CANONICAL', descriptor: 'c1ccccc1' }],
    });
    expect(await fetchLigandSmiles('BEN')).toBe('c1ccccc1');
  });
});

describe('search', () => {
  it('posts a full_text entry query, 10 per page, 0-based paging', async () => {
    mocked.mockResolvedValueOnce(JSON.stringify({ total_count: 120, result_set: [{ identifier: '1HSG' }, { identifier: '1IIQ' }] }));
    const p = await search('  HIV protease ', 2);
    expect(p).toEqual({ ids: ['1HSG', '1IIQ'], total: 120 });
    const body = JSON.parse(mocked.mock.calls[0]![1]!.body!);
    expect(body.query).toMatchObject({ service: 'full_text', parameters: { value: 'HIV protease' } });
    expect(body.return_type).toBe('entry');
    expect(body.request_options.paginate).toEqual({ start: 20, rows: 10 });
  });
  it('treats the empty 204 body as zero results', async () => {
    mocked.mockResolvedValueOnce('');
    expect(await search('zzzzqqq', 0)).toEqual({ ids: [], total: 0 });
  });
});

describe('structures', () => {
  it('builds BinaryCIF + mmCIF URLs', () => {
    expect(structureUrls('1hsg')).toEqual({ bcif: 'https://models.rcsb.org/1HSG.bcif', cif: 'https://files.rcsb.org/download/1HSG.cif' });
  });
  it('falls back to mmCIF text when the bcif request fails', async () => {
    mocked.mockRejectedValueOnce(new Error('HTTP 404')).mockResolvedValueOnce('data_1HSG');
    const f = await fetchStructure('1HSG');
    expect(f).toEqual({ binary: false, data: 'data_1HSG' });
    expect(mocked.mock.calls[0]![1]).toMatchObject({ as: 'arrayBuffer', ttlDays: 30 });
    expect(mocked.mock.calls[1]![0]).toBe('https://files.rcsb.org/download/1HSG.cif');
  });
  it('fetches the mmCIF text for docking through fetchCached (30-day cache)', async () => {
    mocked.mockResolvedValueOnce('data_1HSG');
    expect(await fetchStructureText('1hsg')).toBe('data_1HSG');
    expect(mocked).toHaveBeenCalledWith('https://files.rcsb.org/download/1HSG.cif', expect.objectContaining({ ttlDays: 30, as: 'text' }));
  });
  it('recognises PDB ids', () => {
    expect(isPdbId('1HSG')).toBe(true);
    expect(isPdbId('HIV protease')).toBe(false);
  });
});
