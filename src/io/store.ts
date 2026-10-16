// Native IndexedDB wrapper: db "kimya" v1, store "docs" (keyPath id) + store "meta" (key "current").
// ponytail: untested in vitest (node has no IndexedDB) - needs a browser. Every call rejects with a readable Error if IDB is unavailable.
import type { Doc, SavedDoc } from '../types';

type Current = { doc: Doc; id: string | null; name: string };
let db: Promise<IDBDatabase> | null = null;
const open = () => (db ??= new Promise<IDBDatabase>((ok, no) => {
  const fail = (e?: unknown) => { db = null; no(new Error(`Saving isn't available in this browser (private mode?)${e instanceof Error ? ': ' + e.message : ''}`)); };
  try {
    const r = indexedDB.open('kimya', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('docs', { keyPath: 'id' }); r.result.createObjectStore('meta'); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error ?? undefined);
    r.onblocked = () => fail();
  } catch (e) { fail(e); }
}));

/** Run `fn` on a store in one transaction; resolves with the request result once the transaction commits. */
async function run<T>(store: 'docs' | 'meta', mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const d = await open();
  return new Promise<T>((ok, no) => {
    const tx = d.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => ok(req.result as T);
    tx.onerror = tx.onabort = () => no(new Error(`Couldn't ${mode === 'readonly' ? 'read' : 'write'} saved documents: ${tx.error?.message ?? 'unknown error'}`));
  });
}

export const listDocs = async (): Promise<SavedDoc[]> =>
  (await run<SavedDoc[]>('docs', 'readonly', (s) => s.getAll())).sort((a, b) => b.updatedAt - a.updatedAt);
export const saveDoc = (d: SavedDoc): Promise<void> => run<unknown>('docs', 'readwrite', (s) => s.put(d)).then(() => {});
export const deleteDoc = (id: string): Promise<void> => run<unknown>('docs', 'readwrite', (s) => s.delete(id)).then(() => {});
/** Autosave slot for the working document (restored on load). */
export const saveCurrent = (doc: Doc, meta: { id: string | null; name: string }): Promise<void> =>
  run<unknown>('meta', 'readwrite', (s) => s.put({ doc, ...meta }, 'current')).then(() => {});
export const loadCurrent = async (): Promise<Current | null> =>
  (await run<Current | undefined>('meta', 'readonly', (s) => s.get('current'))) ?? null;
