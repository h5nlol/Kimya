// The ONLY way the app talks to the network: per-host rate limit, 429/5xx retry, per-attempt and total timeouts, IndexedDB cache, in-flight de-duplication.

export type FetchCachedOpts = {
  method?: 'GET' | 'POST';
  body?: string;                 // JSON string for POST (RCSB search/graphql)
  contentType?: string;          // POST Content-Type; default application/json (PubChem wants application/x-www-form-urlencoded)
  ttlDays?: number;              // default 7
  as?: 'json' | 'arrayBuffer' | 'text'; // default 'json'
  signal?: AbortSignal;
  timeoutMs?: number;            // per attempt; default 20 s
  quick?: boolean;               // fail fast: no 429/5xx/network retries inside the call (the caller retries, see withWaking in server.ts)
};
/** An Error from this module: `status` is the HTTP status; `transient` = a timeout, a dropped connection or 502/503/504 (a sleeping server may recover). */
export type NetError = Error & { status?: number; transient?: boolean };
const tag = (e: Error, extra: { status?: number; transient?: boolean }): NetError => Object.assign(e, extra);

const DAY = 86_400_000;
const BACKOFF_MS = [2000, 4000, 8000];
const MAX_RETRY_AFTER_MS = 60_000;
const ATTEMPT_TIMEOUT_MS = 20_000;
const SERVER_RETRIES = 2;        // 500/502/503/504 and network failures (a 5xx without CORS headers looks like one): at most two retries
const TOTAL_CAP_MS = 45_000;     // one fetchCached call never takes longer than this
const isServerError = (status: number) => status >= 500 && status <= 599;

/** Minimum gap between two requests to the same host (the "token bucket" holds one token). */
const hostGap = (host: string): number => (host === 'ebi.ac.uk' || host.endsWith('.ebi.ac.uk') ? 1000 : 500);
const hostLabel = (host: string): string =>
  host === 'ebi.ac.uk' || host.endsWith('.ebi.ac.uk') ? 'ChEMBL' : host === 'rcsb.org' || host.endsWith('.rcsb.org') ? 'RCSB'
    : host === 'pubchem.ncbi.nlm.nih.gov' ? 'PubChem' : host;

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
    if (signal?.aborted) return reject(abortReason(signal));
    const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(t); reject(abortReason(signal!)); };
    signal?.addEventListener('abort', onAbort, { once: true });
  });

const abortError = () => new DOMException('Request cancelled', 'AbortError');

/** The error for an aborted signal: the reason it was aborted with (the total-time cap), or a plain cancellation. */
const abortReason = (signal: AbortSignal): Error => {
  const r = signal.reason as Error | undefined;
  return r instanceof Error && r.name !== 'AbortError' ? r : abortError();
};

/** Rejects as soon as `signal` aborts, otherwise settles like `p`. */
const raced = <T,>(p: Promise<T>, signal: AbortSignal): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    if (signal.aborted) return reject(abortReason(signal));
    const onAbort = () => reject(abortReason(signal));
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(
      (v) => { signal.removeEventListener('abort', onAbort); resolve(v); },
      (e) => { signal.removeEventListener('abort', onAbort); reject(e); },
    );
  });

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

const httpError = (status: number, label: string): Error => tag(
  new Error(
    status === 429 ? `${label} is busy right now (rate limit). Try again in a minute.`
    : isServerError(status) ? `${label} isn't responding right now (server error). Try again later.`
    : status === 404 ? `${label} has no result for this request.`
    : `${label} returned an error (HTTP ${status}).`,
  ), { status, transient: status === 502 || status === 503 || status === 504 });

async function request(url: string, host: string, opts: FetchCachedOpts, signal: AbortSignal): Promise<Response> {
  const label = hostLabel(host);
  const timeoutMs = opts.timeoutMs ?? ATTEMPT_TIMEOUT_MS;
  const base: RequestInit = { method: opts.method ?? 'GET' };
  if (opts.body !== undefined) {
    base.body = opts.body;
    base.headers = { 'Content-Type': opts.contentType ?? 'application/json' };
  }
  let serverRetries = 0;
  for (let attempt = 0; ; attempt++) {
    await takeSlot(host, signal);
    // One attempt: its own timeout, and it follows the caller's signal too.
    const ctl = new AbortController();
    const state = { timedOut: false };
    const timer = setTimeout(() => { state.timedOut = true; ctl.abort(); }, timeoutMs);
    const onParentAbort = () => ctl.abort();
    signal.addEventListener('abort', onParentAbort, { once: true });
    let res: Response;
    try {
      res = await fetch(url, { ...base, signal: ctl.signal });
    } catch (e) {
      if (signal.aborted) throw abortReason(signal);
      if (state.timedOut) throw tag(new Error(`${label} took too long to respond. Try again later.`), { transient: true });
      if ((e as { name?: string })?.name === 'AbortError') throw abortError();
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      // ChEMBL's 5xx error pages carry no CORS headers, so the browser reports them as a plain network failure: treat that like a 5xx and retry.
      if (!offline && serverRetries < (opts.quick ? 0 : SERVER_RETRIES)) { serverRetries++; await sleep(BACKOFF_MS[attempt], signal); continue; }
      throw tag(new Error(offline ? 'No internet connection.' : `Could not reach ${label}. Check your connection and try again.`), { transient: !offline });
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', onParentAbort);
    }
    if (res.ok) return res;
    const server = isServerError(res.status);
    if (!opts.quick && ((res.status === 429 && attempt < BACKOFF_MS.length) || (server && serverRetries < SERVER_RETRIES))) {
      const wait = retryAfterMs(res) ?? BACKOFF_MS[attempt];
      if (wait > MAX_RETRY_AFTER_MS) throw httpError(res.status, label);
      if (server) serverRetries++;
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
 * Rate-limited (per host: ebi.ac.uk 1 req/s, rcsb.org 2 req/s, others 2 req/s), retried (429: 2s→4s→8s, 5xx: at most two retries,
 * honours Retry-After), each attempt times out after 20 s, the whole call after 45 s, IndexedDB-cached (store 'net', key = method+url+body)
 * fetch. Failures are never cached. Rejects with a readable Error message.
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
    // Total-time cap: aborts everything in this call with a readable reason (also stops a hung body read).
    const cap = setTimeout(() => ctl.abort(tag(new Error(`${hostLabel(abs.hostname)} took too long to respond. Try again later.`), { transient: true })), TOTAL_CAP_MS);
    f.promise = (async () => {
      const hit = await cacheGet(key);
      if (hit && Date.now() - hit.at < ttl) return hit.data;
      const res = await request(abs.href, abs.hostname, opts, ctl.signal);
      let data: unknown;
      try {
        data = await raced(as === 'json' ? res.json() : as === 'text' ? res.text() : res.arrayBuffer(), ctl.signal);
      } catch {
        if (ctl.signal.aborted) throw abortReason(ctl.signal);
        throw new Error(`${hostLabel(abs.hostname)} sent a response that could not be read.`);
      }
      await cachePut(key, { at: Date.now(), data });
      return data;
    })().finally(() => { clearTimeout(cap); if (flights.get(key) === f) flights.delete(key); });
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
