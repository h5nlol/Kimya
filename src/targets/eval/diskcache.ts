/// <reference types="node" />
// Validation helper: every HTTP response is kept on disk, so reruns and ranking experiments cost nothing and the 1 request/s limit is met once.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

export function installDiskCache(dir: URL, log = true): () => void {
  mkdirSync(dir, { recursive: true });
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const file = new URL(`http-${createHash('sha1').update(url).digest('hex')}.json`, dir);
    if (existsSync(file)) return new Response(readFileSync(file), { status: 200, headers: { 'Content-Type': 'application/json' } });
    const t0 = Date.now();
    const res = await real(url, init);
    if (log) appendFileSync(new URL('net.log', dir), `${new Date().toISOString()} ${res.status} ${Date.now() - t0} ms ${url.slice(0, 160)}\n`);
    if (res.ok) writeFileSync(file, Buffer.from(await res.clone().arrayBuffer()));
    return res;
  }) as typeof fetch;
  return () => { globalThis.fetch = real; };
}
