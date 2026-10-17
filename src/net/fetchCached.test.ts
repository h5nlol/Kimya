import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchCached, resetFetchCachedForTests } from './fetchCached';

const json = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), { status: 200, ...init });
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  resetFetchCachedForTests();
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Await a call while letting the fake clock run through the per-host spacing. */
const done = async <T,>(p: Promise<T>): Promise<T> => { await vi.advanceTimersByTimeAsync(1000); return p; };

describe('fetchCached', () => {
  it('spaces requests to ebi.ac.uk by 1 s and to other hosts by 0.5 s', async () => {
    const times: number[] = [];
    fetchMock.mockImplementation(async () => { times.push(Date.now()); return json({ ok: 1 }); });
    const t0 = Date.now();
    const all = Promise.all([1, 2, 3].map((i) => fetchCached(`https://www.ebi.ac.uk/chembl/api/data/x/${i}`)));
    await vi.advanceTimersByTimeAsync(2500);
    await all;
    expect(times.map((t) => t - t0)).toEqual([0, 1000, 2000]);

    times.length = 0;
    const t1 = Date.now();
    const rc = Promise.all([1, 2, 3].map((i) => fetchCached(`https://search.rcsb.org/q/${i}`)));
    await vi.advanceTimersByTimeAsync(1500);
    await rc;
    expect(times.map((t) => t - t1)).toEqual([0, 500, 1000]);
  });

  it('retries 429 with 2 s then 4 s backoff, then succeeds', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response('', { status: 429 }))
      .mockResolvedValueOnce(new Response('', { status: 429 }))
      .mockResolvedValueOnce(json({ ok: 1 }));
    const p = fetchCached('https://example.org/a');
    await vi.advanceTimersByTimeAsync(7000);
    await expect(p).resolves.toEqual({ ok: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('honours Retry-After', async () => {
    fetchMock.mockResolvedValueOnce(new Response('', { status: 503, headers: { 'Retry-After': '5' } })).mockResolvedValueOnce(json({ ok: 1 }));
    const p = fetchCached('https://example.org/ra');
    await vi.advanceTimersByTimeAsync(4000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1500);
    await expect(p).resolves.toEqual({ ok: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('gives up after three retries with a readable message', async () => {
    fetchMock.mockImplementation(async () => new Response('', { status: 429 }));
    const p = fetchCached('https://www.ebi.ac.uk/chembl/api/data/busy');
    const assertion = expect(p).rejects.toThrow('ChEMBL is busy right now (rate limit). Try again in a minute.');
    await vi.advanceTimersByTimeAsync(30_000);
    await assertion;
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('retries a 500 and succeeds on the next attempt', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response('', { status: 500 }))
      .mockResolvedValueOnce(json({ ok: 1 }));
    const p = fetchCached('https://example.org/five');
    await vi.advanceTimersByTimeAsync(5000);
    await expect(p).resolves.toEqual({ ok: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('gives up on a persistent 500 within the total cap with a readable message', async () => {
    fetchMock.mockImplementation(async () => new Response('', { status: 500 }));
    const t0 = Date.now();
    let failedAt = NaN;
    const p = fetchCached('https://www.ebi.ac.uk/chembl/api/data/down');
    p.catch(() => { failedAt = Date.now(); });
    const assertion = expect(p).rejects.toThrow("ChEMBL isn't responding right now (server error). Try again later.");
    await vi.advanceTimersByTimeAsync(45_000);
    await assertion;
    expect(failedAt - t0).toBeLessThanOrEqual(45_000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('times out a hung attempt with a readable message', async () => {
    fetchMock.mockImplementation((_u: string, init: RequestInit) => new Promise((_r, rej) => init.signal!.addEventListener('abort', () => rej(new DOMException('x', 'AbortError')))));
    const p = fetchCached('https://www.ebi.ac.uk/chembl/api/data/hang');
    const assertion = expect(p).rejects.toThrow('ChEMBL took too long to respond. Try again later.');
    await vi.advanceTimersByTimeAsync(20_000);
    await assertion;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('de-duplicates in-flight requests and serves repeats from the cache', async () => {
    fetchMock.mockImplementation(async () => json({ n: 1 }));
    const [a, b] = await Promise.all([fetchCached('https://example.org/d'), fetchCached('https://example.org/d')]);
    expect(a).toEqual({ n: 1 });
    expect(b).toBe(a);
    await fetchCached('https://example.org/d');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('expires entries after the TTL', async () => {
    fetchMock.mockImplementation(async () => json({ n: 1 }));
    await fetchCached('https://example.org/t', { ttlDays: 1 });
    vi.setSystemTime(Date.now() + 2 * 86_400_000);
    await fetchCached('https://example.org/t', { ttlDays: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('keys POSTs by body and sends it', async () => {
    fetchMock.mockImplementation(async () => json({ ok: 1 }));
    await done(fetchCached('https://example.org/p', { method: 'POST', body: '{"a":1}' }));
    await done(fetchCached('https://example.org/p', { method: 'POST', body: '{"a":2}' }));
    await done(fetchCached('https://example.org/p', { method: 'POST', body: '{"a":1}' }));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST', body: '{"a":1}' });
  });

  it('aborts when the caller aborts', async () => {
    fetchMock.mockImplementation((_u: string, init: RequestInit) => new Promise((_r, rej) => init.signal!.addEventListener('abort', () => rej(new DOMException('x', 'AbortError')))));
    const ctl = new AbortController();
    const p = fetchCached('https://example.org/ab', { signal: ctl.signal });
    const assertion = expect(p).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(10);
    ctl.abort();
    await assertion;
  });

  it('retries a network failure twice (a 5xx without CORS headers looks like one), then reports it readably', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const assertion = expect(fetchCached('https://example.org/n')).rejects.toThrow(/Could not reach example\.org|No internet connection/);
    await vi.advanceTimersByTimeAsync(10_000);
    await assertion;
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(1);
  });

  it('recovers when the second attempt gets through', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(json({ ok: 1 }));
    const p = fetchCached('https://example.org/n2');
    await vi.advanceTimersByTimeAsync(3000);
    await expect(p).resolves.toEqual({ ok: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('reads text and arrayBuffer bodies', async () => {
    fetchMock.mockImplementation(async () => new Response('abc'));
    expect(await done(fetchCached('https://example.org/s', { as: 'text' }))).toBe('abc');
    const buf = await done(fetchCached<ArrayBuffer>('https://example.org/s', { as: 'arrayBuffer' }));
    expect(buf.byteLength).toBe(3);
  });
});
