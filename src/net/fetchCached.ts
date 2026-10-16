// The ONLY way the app talks to the network: per-host rate limit, 429/503 retry, IndexedDB cache, in-flight de-duplication.

export type FetchCachedOpts = {
  method?: 'GET' | 'POST';
  body?: string;                 // JSON string for POST (RCSB search/graphql)
  ttlDays?: number;              // default 7
  as?: 'json' | 'arrayBuffer' | 'text'; // default 'json'
  signal?: AbortSignal;
};

const DAY = 86_400_000;
const BACKOFF_MS = [2000, 4000, 8000];
const MAX_RETRY_AFTER_MS = 60_000;

/** Minimum gap between two requests to the same host (the "token bucket" holds one token). */
const hostGap = (host: string): number => (host === 'ebi.ac.uk' || host.endsWith('.ebi.ac.uk') ? 1000 : 500);
const hostLabel = (host: string): string =>
  host === 'ebi.ac.uk' || host.endsWith('.ebi.ac.uk') ? 'ChEMBL' : host === 'rcsb.org' || host.endsWith('.rcsb.org') ? 'RCSB' : host;

// ---- cache: IndexedDB 'kimya-net' v1 / store 'net', with an in-memory fallback (node, private mode, quota) ----
type Entry = { at: number; data: unknown };
const mem = new Map<string, Entry>();
let dbp: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  dbp ??= new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open('kimya-net', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('net');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbp;
}

async function cacheGet(key: string): Promise<Entry | undefined> {
  const db = await openDb();
  if (!db) return mem.get(key);
  return new Promise((resolve) => {
    try {
      const r = db.transaction('net', 'readonly').objectStore('net').get(key);
      r.onsuccess = () => resolve(r.result as Entry | undefined);
      r.onerror = () => resolve(mem.get(key));
    } catch {
      resolve(mem.get(key));
    }
  });
}

async function cachePut(key: string, value: Entry): Promise<void> {
  const db = await openDb();
  if (!db) { mem.set(key, value); return; }
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction('net', 'readwrite');
      tx.objectStore('net').put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => { mem.set(key, value); resolve(); }; // quota etc.: keep it for this session
    } catch {
      mem.set(key, value);
      resolve();
    }
  });
}

// ---- per-host queue ----
const nextSlot = new Map<string, number>();

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(t); reject(abortError()); };
    signal?.addEventListener('abort', onAbort, { once: true });
  });

const abortError = () => new DOMException('Request cancelled', 'AbortError');

/** Reserve the next slot for `host` (synchronously, so concurrent callers queue in order) and wait for it. */
async function takeSlot(host: string, signal?: AbortSignal): Promise<void> {
  const now = Date.now();
  const at = Math.max(now, nextSlot.get(host) ?? 0);
  nextSlot.set(host, at + hostGap(host));
  if (at > now) await sleep(at - now, signal);
}

function retryAfterMs(res: Response): number | null {
  const h = res.headers.get('Retry-After');
  if (!h) return null;
  const secs = Number(h);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const date = Date.parse(h);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

const httpError = (status: number, label: string): Error =>
  new Error(
    status === 429 ? `${label} is busy right now (rate limit). Try again in a minute.`
    : status === 503 ? `${label} is temporarily unavailable. Try again in a minute.`
    : status === 404 ? `${label} has no result for this request.`
    : `${label} returned an error (HTTP ${status}).`,
  );

async function request(url: string, host: string, opts: FetchCachedOpts, signal: AbortSignal): Promise<Response> {
  const label = hostLabel(host);
  const init: RequestInit = { method: opts.method ?? 'GET', signal };
  if (opts.body !== undefined) {
    init.body = opts.body;
    init.headers = { 'Content-Type': 'application/json' };
  }
  for (let attempt = 0; ; attempt++) {
    await takeSlot(host, signal);
    let res: Response;
    try {
      res = await fetch(url, init);
    } catch (e) {
      if (signal.aborted || (e as { name?: string })?.name === 'AbortError') throw abortError();
      throw new Error(typeof navigator !== 'undefined' && navigator.onLine === false ? 'No internet connection.' : `Could not reach ${label}. Check your connection and try again.`);
    }
    if (res.ok) return res;
    if ((res.status === 429 || res.status === 503) && attempt < BACKOFF_MS.length) {
      const wait = retryAfterMs(res) ?? BACKOFF_MS[attempt];
      if (wait > MAX_RETRY_AFTER_MS) throw httpError(res.status, label);
      await sleep(wait, signal);
      continue;
    }
    throw httpError(res.status, label);
  }
}

// ---- in-flight de-duplication: same key → same promise; the request is cancelled only when every caller has aborted ----
type Flight = { promise: Promise<unknown>; ctl: AbortController; subs: number };
const flights = new Map<string, Flight>();

/**
 * Rate-limited (per host: ebi.ac.uk 1 req/s, rcsb.org 2 req/s, others 2 req/s), retried (429/503: 2s→4s→8s, honours Retry-After),
 * IndexedDB-cached (store 'net', key = method+url+body) fetch. Rejects with a readable Error message.
 */
export function fetchCached<T = unknown>(url: string, opts: FetchCachedOpts = {}): Promise<T> {
  const as = opts.as ?? 'json';
  const ttl = (opts.ttlDays ?? 7) * DAY;
  const abs = new URL(url, typeof location !== 'undefined' ? location.href : 'http://localhost/');
  const key = `${opts.method ?? 'GET'} ${abs.href}${opts.body !== undefined ? `\n${opts.body}` : ''}${as === 'json' ? '' : `\n#${as}`}`;
  const { signal } = opts;
  if (signal?.aborted) return Promise.reject(abortError());

  let flight = flights.get(key);
  if (!flight) {
    const ctl = new AbortController();
    const f: Flight = { ctl, subs: 0, promise: Promise.resolve() };
    f.promise = (async () => {
      const hit = await cacheGet(key);
      if (hit && Date.now() - hit.at < ttl) return hit.data;
      const res = await request(abs.href, abs.hostname, opts, ctl.signal);
      let data: unknown;
      try {
        data = as === 'json' ? await res.json() : as === 'text' ? await res.text() : await res.arrayBuffer();
      } catch {
        throw new Error(`${hostLabel(abs.hostname)} sent a response that could not be read.`);
      }
      await cachePut(key, { at: Date.now(), data });
      return data;
    })().finally(() => { if (flights.get(key) === f) flights.delete(key); });
    f.promise.catch(() => { /* surfaced to subscribers below */ });
    flights.set(key, f);
    flight = f;
  }

  const f = flight;
  f.subs++;
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      if (--f.subs === 0) f.ctl.abort();
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    f.promise.then(
      (v) => { signal?.removeEventListener('abort', onAbort); resolve(v as T); },
      (e) => { signal?.removeEventListener('abort', onAbort); reject(e); },
    );
  });
}

/** Test hook: forget cached entries, queue state and in-flight requests. */
export function resetFetchCachedForTests(): void {
  mem.clear();
  nextSlot.clear();
  flights.clear();
}
