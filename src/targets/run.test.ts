import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { resetFetchCachedForTests } from '../net/fetchCached';
import { getRDKit } from '../chem/rdkit';
import { collectEvidence, emptyDetails, loadDetails, loadInfo, rankedRows, selectHits, withBudget } from './run';

// Ibuprofen. Responses below are trimmed from the live services (2026-10); the point is the plumbing, not the chemistry.
const SMILES = 'CC(C)Cc1ccc(cc1)C(C)C(=O)O';
const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { 'Content-Type': 'application/json' } });
const mol = (id: string, parent = id) => ({ molecule_chembl_id: id, molecule_hierarchy: { parent_chembl_id: parent } });

type Route = [RegExp, () => Response];
let calls: string[] = [];
function serve(routes: Route[]) {
  calls = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = decodeURIComponent(String(input));
    calls.push(url);
    const r = routes.find(([re]) => re.test(url));
    return r ? r[1]() : json({ detail: 'no route' }, 404);
  }) as typeof fetch;
}

/** The per-host rate limit sleeps 1 s between ChEMBL calls: run the pipeline on a fake clock. */
async function pump<T>(p: Promise<T>): Promise<T> {
  let done = false;
  p.then(() => { done = true; }, () => { done = true; });
  while (!done) await vi.advanceTimersByTimeAsync(1000);
  return p;
}

const FAMILY: Route = [/startswith=HEFNNWSXXWATRW/, () => json({ molecules: [mol('CHEMBL521'), mol('CHEMBL5201530', 'CHEMBL521')] })];
const SIMILAR: Route = [/chembl\/api\/data\/similarity\//, () => json({ molecules: [
  { ...mol('CHEMBL521'), similarity: '100' }, { ...mol('CHEMBL5201530', 'CHEMBL521'), similarity: '100' }, { ...mol('CHEMBL371421'), similarity: '78.5' },
] })];
const ACTIVITY: Route = [/activity\.json/, () => json({ page_meta: { next: null }, activities: [
  { molecule_chembl_id: 'CHEMBL521', target_chembl_id: 'CHEMBL230', target_organism: 'Homo sapiens', pchembl_value: '5.9' },
  { molecule_chembl_id: 'CHEMBL521', target_chembl_id: 'CHEMBL221', target_organism: 'Homo sapiens', pchembl_value: '6.2' },
  { molecule_chembl_id: 'CHEMBL5201530', target_chembl_id: 'CHEMBL230', target_organism: 'Homo sapiens', pchembl_value: '6.6' },
  { molecule_chembl_id: 'CHEMBL371421', target_chembl_id: 'CHEMBL4730', target_organism: 'Homo sapiens', pchembl_value: '7.1' },
] })];

describe('collectEvidence', () => {
  beforeAll(async () => { await getRDKit(); });
  afterEach(() => { vi.useRealTimers(); resetFetchCachedForTests(); });

  it('finds the query in ChEMBL, its similar compounds and their activities', async () => {
    resetFetchCachedForTests();
    vi.useFakeTimers();
    serve([FAMILY, SIMILAR, ACTIVITY]);
    const steps: number[] = [];
    const { evidence, inchiKey } = await pump(collectEvidence(SMILES, { onProgress: (p) => steps.push(p.step) }));
    expect(inchiKey).toBe('HEFNNWSXXWATRW-UHFFFAOYSA-N');
    expect(evidence.source).toBe('ChEMBL');
    expect(evidence.family).toEqual(['CHEMBL521']);
    expect(evidence.hits.map((h) => h.id)).toContain('CHEMBL371421');
    expect(evidence.acts).toHaveLength(8); // own and neighbour queries both answered with the same page
    expect(steps).toEqual([1, 2, 3]);
    expect(calls.some((u) => /pubchem/.test(u))).toBe(false);
  });

  it('falls back to PubChem when ChEMBL similarity fails, and says so', async () => {
    resetFetchCachedForTests();
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    serve([
      FAMILY,
      [/chembl\/api\/data\/similarity\//, () => json({ detail: 'bad' }, 400)],
      [/fastsimilarity_2d/, () => json({ IdentifierList: { CID: [3672, 5284607] } })],
      [/property\/InChIKey/, () => json({ PropertyTable: { Properties: [
        { CID: 3672, InChIKey: 'HEFNNWSXXWATRW-UHFFFAOYSA-N', ConnectivitySMILES: 'CC(C)CC1=CC=C(C=C1)C(C)C(=O)O' },
        { CID: 5284607, InChIKey: 'AAAAAAAAAAAAAA-UHFFFAOYSA-N', ConnectivitySMILES: 'CC(C)Cc1ccc(cc1)C(C)C(=O)OC' },
      ] } })],
      [/standard_inchi_key__in=/, () => json({ molecules: [{ ...mol('CHEMBL521'), molecule_structures: { standard_inchi_key: 'HEFNNWSXXWATRW-UHFFFAOYSA-N' } }] })],
      ACTIVITY,
    ]);
    const { evidence } = await pump(collectEvidence(SMILES));
    expect(evidence.source).toBe('PubChem');
    expect(evidence.note).toMatch(/similarity search failed.*PubChem/);
    expect(evidence.hits.find((h) => h.id === 'CHEMBL521')!.sim).toBe(1);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('reports both failures when neither service answers', async () => {
    resetFetchCachedForTests();
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    serve([FAMILY, [/similarity\//, () => json({}, 400)], [/pubchem/, () => json({}, 400)]]);
    await expect(pump(collectEvidence(SMILES))).rejects.toThrow(/Could not find similar compounds.*ChEMBL.*PubChem/);
    warn.mockRestore();
  });

  it('rejects with an AbortError when cancelled during the similarity search', async () => {
    resetFetchCachedForTests();
    vi.useFakeTimers();
    serve([FAMILY, [/similarity\//, () => new Promise<Response>(() => { /* never answers */ }) as unknown as Response]]);
    const user = new AbortController();
    const run = collectEvidence(SMILES, { signal: user.signal });
    const assertion = expect(run).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(3000);
    user.abort();
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;
  });

  it('can leave the query itself out (validation)', async () => {
    resetFetchCachedForTests();
    vi.useFakeTimers();
    serve([FAMILY, SIMILAR, ACTIVITY]);
    const { evidence } = await pump(collectEvidence(SMILES, { excludeSelf: true }));
    expect(evidence.family).toEqual([]);
    expect(evidence.hits.map((h) => h.parent)).toEqual(['CHEMBL371421']);
  });
});

describe('loadDetails / rankedRows', () => {
  afterEach(() => { vi.useRealTimers(); resetFetchCachedForTests(); });

  it('names targets, drops non-protein ones and finds classes and structures', async () => {
    resetFetchCachedForTests();
    vi.useFakeTimers();
    serve([
      [/target\.json/, () => json({ targets: [{
        target_chembl_id: 'CHEMBL221', pref_name: 'Prostaglandin G/H synthase 1', organism: 'Homo sapiens',
        target_components: [{ accession: 'P23219', target_component_synonyms: [{ component_synonym: 'PTGS1', syn_type: 'GENE_SYMBOL' }] }],
      }] })], // CHEMBL230 is left out of the answer: "not a single protein"
      [/target_component\.json/, () => json({ target_components: [{ accession: 'P23219', protein_classifications: [{ protein_classification_id: 10 }] }] })],
      [/protein_classification\.json/, () => json({ protein_classifications: [
        { protein_class_id: 0, parent_id: null, class_level: 0, pref_name: 'Protein class' },
        { protein_class_id: 1, parent_id: 0, class_level: 1, pref_name: 'Enzyme' },
        { protein_class_id: 10, parent_id: 1, class_level: 2, pref_name: 'Oxidoreductase' },
      ] })],
      [/molecule\.json/, () => json({ molecules: [{ molecule_chembl_id: 'CHEMBL521', molecule_structures: { canonical_smiles: 'CC(C)Cc1ccc(C(C)C(=O)O)cc1' } }] })],
    ]);
    const ev = { family: ['CHEMBL521'], source: 'ChEMBL' as const, hits: [{ id: 'CHEMBL521', parent: 'CHEMBL521', sim: 1 }], acts: [
      { molecule_chembl_id: 'CHEMBL521', target_chembl_id: 'CHEMBL221', target_organism: 'Homo sapiens', pchembl_value: '6.2' },
      { molecule_chembl_id: 'CHEMBL521', target_chembl_id: 'CHEMBL230', target_organism: 'Homo sapiens', pchembl_value: '6.6' },
    ] };
    const d = emptyDetails();
    await pump(loadDetails(ev, d, 'Homo sapiens'));
    const rows = rankedRows(ev, d, 'Homo sapiens');
    expect(rows.map((r) => r.id)).toEqual(['CHEMBL221']);
    expect(d.info.get('CHEMBL221')).toMatchObject({ gene: 'PTGS1', uniprot: 'P23219' });
    expect(d.classes.get('P23219')).toEqual(['Enzyme', 'Oxidoreductase']);
    expect(d.smiles.get('CHEMBL521')).toBe('CC(C)Cc1ccc(C(C)C(=O)O)cc1');
    // a second call (e.g. another species) does not ask again for what is known
    const before = calls.length;
    await pump(loadDetails(ev, d, 'Homo sapiens'));
    expect(calls.length).toBe(before);
  });
});

describe('loadInfo: an empty details answer is not "no targets"', () => {
  afterEach(() => { vi.useRealTimers(); resetFetchCachedForTests(); });
  const ev = { family: ['CHEMBL521'], source: 'ChEMBL' as const, hits: [{ id: 'CHEMBL521', parent: 'CHEMBL521', sim: 1 }], acts: [
    { molecule_chembl_id: 'CHEMBL521', target_chembl_id: 'CHEMBL221', target_organism: 'Homo sapiens', pchembl_value: '6.2' },
    { molecule_chembl_id: 'CHEMBL521', target_chembl_id: 'CHEMBL230', target_organism: 'Homo sapiens', pchembl_value: '6.6' },
  ] };
  const target = { target_chembl_id: 'CHEMBL221', pref_name: 'Prostaglandin G/H synthase 1', organism: 'Homo sapiens',
    target_components: [{ accession: 'P23219', target_component_synonyms: [{ component_synonym: 'PTGS1', syn_type: 'GENE_SYMBOL' }] }] };

  it('retries once past the cache when the first answer is empty (bench: 565 activities, 0 rows, no error)', async () => {
    resetFetchCachedForTests();
    vi.useFakeTimers();
    let n = 0;
    serve([[/target.json/, () => json({ targets: n++ ? [target] : [] })]]);
    const d = emptyDetails();
    await pump(loadInfo(ev, d, 'Homo sapiens'));
    expect(n).toBe(2);
    expect(rankedRows(ev, d, 'Homo sapiens').map((r) => r.id)).toEqual(['CHEMBL221']);
  });

  it('fails loudly when the details stay empty, and does not mark the targets as skipped', async () => {
    resetFetchCachedForTests();
    vi.useFakeTimers();
    serve([[/target.json/, () => json({ targets: [] })]]);
    const d = emptyDetails();
    await expect(pump(loadInfo(ev, d, 'Homo sapiens'))).rejects.toThrow(/no details for the 2 candidate targets/);
    expect(d.skipped.size).toBe(0);
  });

  it('treats a malformed answer as an error', async () => {
    resetFetchCachedForTests();
    vi.useFakeTimers();
    serve([[/target.json/, () => json({})]]);
    await expect(pump(loadInfo(ev, emptyDetails(), 'Homo sapiens'))).rejects.toThrow(/incomplete answer/);
  });
});

describe('selectHits', () => {
  it('keeps the 50 best parents with all their forms', () => {
    const hits = Array.from({ length: 80 }, (_, i) => ({ id: `M${i}`, parent: `P${i}`, sim: 1 - i / 100 }));
    hits.push({ id: 'SALT', parent: 'P0', sim: 0.9 });
    const sel = selectHits(hits);
    expect(new Set(sel.map((h) => h.parent)).size).toBe(50);
    expect(sel.some((h) => h.id === 'SALT')).toBe(true);
    expect(sel.some((h) => h.parent === 'P60')).toBe(false);
    expect(sel[0].sim).toBeGreaterThanOrEqual(sel[sel.length - 1].sim);
  });
});

describe('withBudget', () => {
  afterEach(() => vi.useRealTimers());
  it('stops a slow run with a readable message', async () => {
    vi.useFakeTimers();
    const slow = withBudget(undefined, (signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('x', 'AbortError')))), 60_000);
    const assertion = expect(slow).rejects.toThrow(/longer than 60 seconds/);
    await vi.advanceTimersByTimeAsync(60_001);
    await assertion;
  });
  it('lets a user cancel through as an AbortError', async () => {
    const user = new AbortController();
    const run = withBudget(user.signal, (signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('x', 'AbortError')))));
    user.abort();
    await expect(run).rejects.toMatchObject({ name: 'AbortError' });
  });
});
