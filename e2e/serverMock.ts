// A fake Kimya server for Playwright: route interception with fixtures from e2e/fixtures/server/. No real network.
import fs from 'node:fs';
import path from 'node:path';
import type { Page, Route } from '@playwright/test';

export const MOCK_URL = 'http://kimya.test';
const fx = (name: string): string => fs.readFileSync(path.join(process.cwd(), 'e2e', 'fixtures', 'server', name), 'utf8');
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS' };

export type Mock = {
  requests: { method: string; path: string; body?: unknown }[];
  /** Make /health fail (true) or answer again (false). */
  setDown: (down: boolean) => void;
  /** Make the next n /adme calls answer with HTTP 422. */
  failAdme: (n: number) => void;
  /** Make the next n /smell calls answer with HTTP 422. */
  failSmell: (n: number) => void;
  /** Make the next n /smell calls answer with HTTP 503 (a server that is waking up). */
  wakeSmell: (n: number) => void;
};

/** Settings stored before the app starts: serverUrl '' = offline. */
export async function useServer(page: Page, serverUrl: string): Promise<void> {
  await page.addInitScript((url) => {
    try {
      localStorage.setItem('kimya.intro.v1', '1');
      localStorage.setItem('kimya.settings', JSON.stringify({ serverUrl: url }));
      indexedDB.deleteDatabase('kimya-net');
    } catch { /* storage blocked */ }
  }, serverUrl);
}

export async function mockServer(page: Page, opts: { down?: boolean; gnina?: boolean } = {}): Promise<Mock> {
  const m: Mock = { requests: [], setDown: () => {}, failAdme: () => {}, failSmell: () => {}, wakeSmell: () => {} };
  let down = !!opts.down, admeFails = 0, smellFails = 0, smellWakes = 0, polls = 0;
  m.setDown = (d) => { down = d; };
  m.failAdme = (n) => { admeFails = n; };
  m.failSmell = (n) => { smellFails = n; };
  m.wakeSmell = (n) => { smellWakes = n; };
  const json = (route: Route, body: string, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: CORS, body });
  await page.route(`${MOCK_URL}/**`, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    let body: unknown;
    try { body = req.postDataJSON(); } catch { body = undefined; }
    m.requests.push({ method: req.method(), path: p, body });
    if (p === '/health') {
      if (down) return route.abort('failed');
      const h = JSON.parse(fx('health.json')) as { tools?: Record<string, unknown> };
      if (opts.gnina) h.tools = { ...h.tools, gnina: '1.3' };
      return json(route, JSON.stringify(h));
    }
    if (p === '/adme') return admeFails-- > 0 ? json(route, '{"detail":"bad"}', 422) : json(route, fx('adme-ibuprofen.json'));
    if (p === '/smell') {
      if (smellWakes-- > 0) return json(route, '{"detail":"waking"}', 503);
      if (smellFails-- > 0) return json(route, '{"detail":"bad"}', 422);
      const smi = String((body as { smiles?: string } | undefined)?.smiles ?? '');
      return json(route, fx(/C=O/.test(smi) ? 'smell-vanillin.json' : 'smell-ibuprofen.json')); // vanillin or ibuprofen, whatever was drawn
    }
    if (p === '/dock') { polls = 0; return json(route, fx('dock-submit.json')); }
    if (p.startsWith('/dock/')) {
      const seq = ['dock-queued.json', 'dock-running.json', 'dock-done.json'];
      return json(route, fx(seq[Math.min(polls++, seq.length - 1)]!));
    }
    return json(route, '{"detail":"not found"}', 404);
  });
  return m;
}
