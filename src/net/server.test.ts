import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetFetchCachedForTests } from './fetchCached';
import { JobError, MAX_SMILES, WAKE_MAX_MS, getHealth, parseAdme, parseDockStatus, parseSmell, pollDock, postAdme, postDock, postSmell, onWakeChange, sdfToAtoms, withWaking } from './server';

const BASE = 'https://kimya.test';
const json = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), { status: 200, ...init });
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  resetFetchCachedForTests();
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

/** Let the fake clock run (per-host spacing, poll interval) while the promise settles. */
const settle = async <T,>(p: Promise<T>, ms = 10_000): Promise<T> => { const q = p.then((v) => v, (e) => { throw e; }); q.catch(() => {}); await vi.advanceTimersByTimeAsync(ms); return q; };

const ADME = {
  input: { smiles: 'CC(C)Cc1ccc(cc1)C(C)C(=O)O', canonical: 'CC(C)Cc1ccc(C(C)C(=O)O)cc1' },
  species74: [{ smiles: 'CC(C)Cc1ccc(C(C)C(=O)[O-])cc1', fraction: 0.99 }],
  values: [
    { group: 'Physicochemical', key: 'mw', label: 'Molecular weight', value: 206.285, unit: 'g/mol', kind: 'computed', source: { tool: 'RDKit', version: '2024.09.1', citation: 'RDKit: open-source cheminformatics', doi: '10.5281/zenodo.591637' } },
    { group: 'ADMET', key: 'hia', label: 'HIA', value: 0.98, kind: 'model', source: { tool: 'ADMET-AI', version: '2.0.1', citation: 'Swanson 2024', doi: '10.1093/bioinformatics/btae416' } },
  ],
  warnings: ['one note'],
};

const SMELL = {
  input: { smiles: 'COc1cc(C=O)ccc1O', canonical: 'COc1cc(C=O)ccc1O' },
  descriptors: [{ name: 'vanilla', probability: 0.86 }, { name: 'sweet', probability: 0.87 }, { name: 'fishy', probability: 0.001 }, { name: '', probability: 0.5 }],
  model: { kind: 'model', note: 'Probability that an expert would use the word.' },
  warnings: [],
};

describe('parsers', () => {
  it('parseSmell sorts by probability, drops unusable rows and rejects a wrong shape', () => {
    const r = parseSmell(SMELL);
    expect(r.descriptors.map((d) => d.name)).toEqual(['sweet', 'vanilla', 'fishy']);
    expect(r.note).toMatch(/expert/);
    expect(parseSmell({ ...SMELL, recorded: ['animal', 'floral'] }).recorded).toEqual(['animal', 'floral']);
    expect(() => parseSmell({ descriptors: [] })).toThrow(/unexpected/);
    expect(() => parseSmell({ nope: 1 })).toThrow(/unexpected/);
  });

  it('parseAdme keeps the contract fields and defaults the optional ones', () => {
    const r = parseAdme(ADME);
    expect(r.input.canonical).toBe('CC(C)Cc1ccc(C(C)C(=O)O)cc1');
    expect(r.values).toHaveLength(2);
    expect(r.values[0]).toMatchObject({ key: 'mw', unit: 'g/mol', kind: 'computed', source: { tool: 'RDKit', version: '2024.09.1', doi: '10.5281/zenodo.591637' } });
    expect(r.values[1]!.unit).toBeUndefined();
    expect(r.species74[0]).toEqual({ smiles: 'CC(C)Cc1ccc(C(C)C(=O)[O-])cc1', fraction: 0.99 });
    expect(r.warnings).toEqual(['one note']);
    expect(() => parseAdme({ nope: 1 })).toThrow(/unexpected/);
  });

  it('parseDockStatus: queued position, stage, done result, error', () => {
    expect(parseDockStatus({ status: 'queued', position: 2 })).toEqual({ status: 'queued', position: 2 });
    expect(parseDockStatus({ status: 'running', stage: 'receptor prep' })).toEqual({ status: 'running', stage: 'receptor prep' });
    expect(parseDockStatus({ status: 'error', error: 'bad pdb' })).toEqual({ status: 'error', error: 'bad pdb' });
    const done = parseDockStatus({ status: 'done', result: { engine: 'vina', scoring: 'vina', poses: [{ rank: 1, score_kcal: -7.1, sdf: 'x' }], interactions: [[{ type: 'hydrogen_bond', residue: 'ASP25', chain: 'A', distance: 2.9 }]], prep_log: ['a'], citations: [] } });
    expect(done.result!.poses[0]).toMatchObject({ rank: 1, score_kcal: -7.1 });
    expect(done.result!.interactions[0]![0]).toMatchObject({ type: 'hydrogen_bond', residue: 'ASP25', distance: 2.9 });
    expect(() => parseDockStatus({ status: 'done', result: { poses: [] } })).toThrow(/no poses/);
    expect(() => parseDockStatus({ status: 'weird' })).toThrow(/unexpected/);
  });
});

describe('sdfToAtoms', () => {
  const sdf = ['', '  test', '', '  3  2  0  0  0  0  0  0  0  0999 V2000',
    '    1.0000    2.0000    3.0000 C   0  0  0  0  0  0  0  0  0  0  0  0',
    '    2.5000    2.0000    3.0000 Cl  0  0  0  0  0  0  0  0  0  0  0  0',
    '    1.0000    3.0000    3.0000 H   0  0  0  0  0  0  0  0  0  0  0  0',
    '  1  2  1  0', '  1  3  1  0', 'M  END', '$$$$'].join('\n');
  it('reads heavy atoms, drops hydrogens, names them per element', () => {
    const a = sdfToAtoms(sdf);
    expect(a.map((x) => [x.el, x.name, x.x, x.y, x.z])).toEqual([['C', 'C1', 1, 2, 3], ['Cl', 'Cl1', 2.5, 2, 3]]);
    expect(a[0]).toMatchObject({ resName: 'LIG', chain: 'L', serial: 1 });
  });
  it('rejects V3000 and garbage with a readable error', () => {
    expect(() => sdfToAtoms('\n\n\n  0  0  0  0  0  0            999 V3000\n')).toThrow(/cannot read/);
    expect(() => sdfToAtoms('not a molfile')).toThrow(/cannot read/);
  });
});

describe('calls', () => {
  it('getHealth reads tools and is never cached', async () => {
    fetchMock.mockImplementation(async () => json({ version: '1.0.0', tools: { rdkit: '2024.09.1', vina: '1.2.7' } }));
    const h = await settle(getHealth({ base: BASE }));
    expect(h.tools.vina).toBe('1.2.7');
    await settle(getHealth({ base: BASE }));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('postAdme posts {smiles} and caches by canonical SMILES; a failure is not cached', async () => {
    fetchMock.mockResolvedValueOnce(new Response('', { status: 400 })).mockImplementation(async () => json(ADME));
    await expect(settle(postAdme('CCO', { base: BASE }))).rejects.toThrow(/HTTP 400/);
    const a = await settle(postAdme('CCO', { base: BASE }));
    expect(a.values).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]![0]).toBe(`${BASE}/adme`);
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body)).toEqual({ smiles: 'CCO' });
    await settle(postAdme('CCO', { base: BASE })); // served from the cache
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await settle(postAdme('CCN', { base: BASE })); // a different structure is a new request
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('postSmell posts {smiles} and caches by canonical SMILES', async () => {
    fetchMock.mockImplementation(async () => json(SMELL));
    const a = await settle(postSmell('COc1cc(C=O)ccc1O', { base: BASE }));
    expect(a.descriptors[0]!.name).toBe('sweet');
    expect(fetchMock.mock.calls[0]![0]).toBe(`${BASE}/smell`);
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ smiles: 'COc1cc(C=O)ccc1O' });
    await settle(postSmell('COc1cc(C=O)ccc1O', { base: BASE }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('postAdme refuses an overlong SMILES before any request', async () => {
    await expect(postAdme('C'.repeat(MAX_SMILES + 1), { base: BASE })).rejects.toThrow(/longer than 500/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rate limit and server errors become readable messages', async () => {
    fetchMock.mockImplementation(async () => new Response('', { status: 429 }));
    await expect(postAdme('CCO', { base: BASE })).rejects.toThrow('Too many requests, try again in a minute.');
    expect(fetchMock).toHaveBeenCalledTimes(1); // a real error: no retry
  });

  it('422 and 500 are shown at once, without waking retries', async () => {
    fetchMock.mockImplementation(async () => new Response('', { status: 422 }));
    await expect(settle(postSmell('CCO', { base: BASE }), 1000)).rejects.toThrow(/HTTP 422/);
    fetchMock.mockImplementation(async () => new Response('', { status: 500 }));
    await expect(settle(postSmell('CCC', { base: BASE }), 1000)).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('waking: 504, a network error and a timeout are retried after 3, 5, 8 s and then succeed, announcing the wake-up', async () => {
    const t: number[] = [];
    const seq = [() => new Response('', { status: 504 }), () => { throw new TypeError('Failed to fetch'); }, () => new Response('', { status: 502 }), () => json(SMELL)];
    fetchMock.mockImplementation(async () => { t.push(Date.now()); return seq[t.length - 1]!(); });
    const events: boolean[] = [];
    onWakeChange((_b, w) => events.push(w));
    const r = await settle(postSmell('COc1cc(C=O)ccc1O', { base: BASE }), 60_000);
    onWakeChange(undefined);
    expect(r.descriptors[0]!.name).toBe('sweet');
    expect(t).toHaveLength(4);
    expect(t.slice(1).map((x, i) => Math.round((x - t[i]!) / 1000))).toEqual([3, 5, 8]);
    expect(events).toEqual([true, true, true, false]);
  });

  it('waking: gives up after ~3.5 minutes with a clear message', async () => {
    fetchMock.mockImplementation(async () => new Response('', { status: 503 }));
    const p = postAdme('CCO', { base: BASE });
    const assertion = expect(p).rejects.toThrow(/still starting up/);
    await vi.advanceTimersByTimeAsync(WAKE_MAX_MS + 20_000);
    await assertion;
    expect(fetchMock.mock.calls.length).toBeGreaterThan(15);
    expect(fetchMock.mock.calls.length).toBeLessThan(30);
  });

  it('withWaking: other errors and cancellation stop at once', async () => {
    const fn = vi.fn(async () => { throw new Error('bad'); });
    await expect(withWaking(fn, { base: BASE })).rejects.toThrow('bad');
    expect(fn).toHaveBeenCalledTimes(1);
    const ctl = new AbortController();
    const woke = Object.assign(new Error('x'), { transient: true });
    const g = vi.fn(async () => { throw woke; });
    const p = withWaking(g, { base: BASE, signal: ctl.signal });
    const assertion = expect(p).rejects.toThrow(/Cancelled/);
    await vi.advanceTimersByTimeAsync(100);
    ctl.abort();
    await assertion;
    expect(g).toHaveBeenCalledTimes(1);
  });

  it('pollDock retries a failed poll silently', async () => {
    const done = { status: 'done', result: { engine: 'vina', scoring: 'vina', poses: [{ rank: 1, score_kcal: -9, sdf: 'x' }], interactions: [], prep_log: [], citations: [] } };
    const seq = [() => new Response('', { status: 502 }), () => json({ status: 'running' }), () => json(done)];
    let n = 0;
    fetchMock.mockImplementation(async () => seq[n++]!());
    const r = await settle(pollDock('job1', { base: BASE }), 30_000);
    expect(r.engine).toBe('vina');
  });

  it('pollDock: queued -> running -> done, one request every 2 s, statuses reported', async () => {
    const seq = [{ status: 'queued', position: 2 }, { status: 'queued', position: 1 }, { status: 'running', stage: 'Preparing receptor' },
      { status: 'done', result: { engine: 'vina', scoring: 'vina', poses: [{ rank: 1, score_kcal: -9.2, sdf: 'x' }], interactions: [], prep_log: [], citations: [] } }];
    let i = 0;
    const t: number[] = [];
    fetchMock.mockImplementation(async () => { t.push(Date.now()); return json(seq[i++]); });
    const seen: string[] = [];
    const t0 = Date.now();
    const p = pollDock('job1', { base: BASE, onStatus: (s) => seen.push(s.status + (s.position ?? s.stage ?? '')) });
    const res = await settle(p, 12_000);
    expect(res.poses[0]!.score_kcal).toBe(-9.2);
    expect(seen).toEqual(['queued2', 'queued1', 'runningPreparing receptor', 'done']);
    expect(t.map((x) => x - t0)).toEqual([0, 2000, 4000, 6000]);
    expect(fetchMock.mock.calls[0]![0]).toBe(`${BASE}/dock/job1`);
  });

  it('pollDock: a failed job is a JobError with the server message; polls are not cached', async () => {
    fetchMock.mockImplementation(async () => json({ status: 'error', error: 'Receptor has too many atoms' }));
    const p = pollDock('job2', { base: BASE });
    p.catch(() => {});
    await vi.advanceTimersByTimeAsync(1000);
    await expect(p).rejects.toBeInstanceOf(JobError);
    await expect(p).rejects.toThrow('Receptor has too many atoms');
    fetchMock.mockImplementation(async () => json({ status: 'running', stage: 's' }));
    const ctl = new AbortController();
    const q = pollDock('job2', { base: BASE, signal: ctl.signal });
    q.catch(() => {});
    await vi.advanceTimersByTimeAsync(2500);
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2); // second poll ignored the earlier 'error' answer
    ctl.abort();
    await expect(q).rejects.toThrow();
  });

  it('postDock posts the contract body and is not cached', async () => {
    fetchMock.mockImplementation(async () => json({ job_id: 'abc', status: 'queued', position: 1 }));
    const req = { receptor: { pdb_id: '1HSG' }, ligand_smiles: 'CCO', cocrystal_ligand: 'MK1', seed: 42, exhaustiveness: 8, engine: 'vina' as const };
    expect(await settle(postDock(req, { base: BASE }))).toEqual({ job_id: 'abc', status: 'queued', position: 1 });
    await settle(postDock(req, { base: BASE }));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual(req);
  });
});
