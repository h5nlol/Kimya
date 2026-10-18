// Shared "is the analysis server up?" state for Settings, the ADME tab and the Dock panel: off | checking | waking | ok | down.
// HF Spaces sleep, so a first answer can take about a minute: after 3 s the state says "waking" and the check keeps trying.
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { getHealth, type Health } from './server';
import { useSettings } from '../settings';

export type HealthState = { url: string; status: 'off' | 'checking' | 'waking' | 'ok' | 'down'; health?: Health; error?: string };
export const WAKING_TEXT = 'Waking the server (up to ~1 min)…';

const WAKING_AFTER_MS = 3000;
const ROUNDS = 2; // each round is one fetchCached call (it already retries and times out on its own)
const GAP_MS = 1500;

let state: HealthState = { url: '', status: 'off' };
let run = 0;
let pending: Promise<Health> | null = null;
const listeners = new Set<() => void>();
const set = (s: HealthState) => { state = s; listeners.forEach((l) => l()); };
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Start (or restart) a check of `url`. Resolves with the health, rejects with a readable error. */
export function recheck(url: string): Promise<Health> {
  const id = ++run;
  if (!url) { set({ url, status: 'off' }); pending = null; return Promise.reject(new Error('No analysis server is set.')); }
  set({ url, status: 'checking' });
  const timer = setTimeout(() => { if (id === run && state.status === 'checking') set({ url, status: 'waking' }); }, WAKING_AFTER_MS);
  const p = (async () => {
    let err: unknown;
    for (let round = 0; round < ROUNDS; round++) {
      try {
        const health = await getHealth({ base: url });
        if (id === run) set({ url, status: 'ok', health });
        return health;
      } catch (e) {
        err = e;
        if (id !== run) break;
        if (round < ROUNDS - 1) await sleep(GAP_MS);
      }
    }
    const msg = err instanceof Error ? err.message : String(err);
    if (id === run) set({ url, status: 'down', error: msg });
    throw new Error(msg);
  })().finally(() => clearTimeout(timer));
  p.catch(() => { /* surfaced through the state */ });
  pending = p;
  return p;
}

/** Resolves when the server is healthy: waits for a check in progress, otherwise runs one. */
export function whenReady(url: string): Promise<Health> {
  if (state.url === url && state.status === 'ok' && state.health) return Promise.resolve(state.health);
  if (state.url === url && (state.status === 'checking' || state.status === 'waking') && pending) return pending;
  return recheck(url);
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** The server state for the configured URL; starts a check the first time it is read for a URL. */
export function useServerHealth(): { state: HealthState; url: string; recheck: () => void } {
  const { settings } = useSettings();
  const url = settings.serverUrl;
  const raw = useSyncExternalStore(subscribe, () => state, () => state);
  useEffect(() => { if (state.url !== url) void recheck(url).catch(() => {}); }, [url]);
  const cur: HealthState = raw.url === url ? raw : { url, status: url ? 'checking' : 'off' };
  return useMemo(() => ({ state: cur, url, recheck: () => { void recheck(url).catch(() => {}); } }), [cur.status, cur.url, cur.health, cur.error, url]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Test hook. */
export function _resetHealthForTests(): void { run++; pending = null; state = { url: '', status: 'off' }; }
