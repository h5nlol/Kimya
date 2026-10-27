// Same-origin proxy (routes: api/kimya/[...path].ts, api/kimya/dock/[id].ts) to the Kimya analysis server on Azure Container Apps (SPEC B1). The browser calls /api/kimya/<path>; this
// function adds `X-Kimya-Key: $KIMYA_API_KEY` and the browser's address (`X-Kimya-Client-Ip`) server-side, so the key never reaches
// the browser. It is never logged or echoed.
// Env: KIMYA_SERVER_URL (required, no default), KIMYA_API_KEY (required).
import type { IncomingMessage, ServerResponse } from 'node:http';

const TARGET = (process.env.KIMYA_SERVER_URL || '').replace(/\/+$/, '');
const TIMEOUT_MS = 25_000; // dock is async jobs + polling, so every call is short
const ALLOWED = /^\/(health|adme|smell|dock(\/[A-Za-z0-9_-]{1,64})?)$/; // only the server's own endpoints: this is not an open proxy


// Browser calls come from our own pages only: Origin (Referer when the browser sends none, e.g. a same-origin GET) must be kimya.site, www.kimya.site,
// a preview of this project on vercel.app (kimya-*.vercel.app, or this deployment's own VERCEL_URL / VERCEL_BRANCH_URL) or localhost. Not a security
// boundary against non-browser clients (they can set any header): it stops other websites from using our key and quota from their visitors' browsers.
function originAllowed(req: IncomingMessage): boolean {
  const h = (n: string) => { const v = req.headers[n]; return Array.isArray(v) ? v[0] : v; };
  const raw = h('origin') || h('referer');
  if (!raw) return false;
  let host: string;
  try { host = new URL(raw).hostname.toLowerCase(); } catch { return false; }
  const own = [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL].filter(Boolean);
  return host === 'kimya.site' || host === 'www.kimya.site' || host === 'localhost' || host === '127.0.0.1'
    || /^kimya(-[a-z0-9]+)*\.vercel\.app$/.test(host) || own.includes(host);
}

const send = (res: ServerResponse, status: number, body: unknown) => {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
};

async function readBody(req: IncomingMessage): Promise<Buffer | undefined> {
  const pre = (req as IncomingMessage & { body?: unknown }).body; // Vercel may have parsed it already
  if (pre !== undefined && pre !== null) return Buffer.from(typeof pre === 'string' || Buffer.isBuffer(pre) ? pre : JSON.stringify(pre));
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return chunks.length ? Buffer.concat(chunks) : undefined;
}

// First address of X-Forwarded-For (Vercel sets it to the browser), else the socket address.
function clientIp(req: IncomingMessage): string {
  const xff = req.headers['x-forwarded-for'];
  const first = (Array.isArray(xff) ? xff.join(',') : (xff ?? '')).split(',')[0].trim();
  return first || req.socket?.remoteAddress || '';
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const method = req.method ?? 'GET';
  if (method !== 'GET' && method !== 'POST') return send(res, 405, { detail: 'Method not allowed' });
  if (!originAllowed(req)) return send(res, 403, { detail: 'Forbidden' });
  const u = new URL(req.url ?? '/', 'http://localhost');
  const path = u.pathname.replace(/^\/api\/kimya/, '') || '/';
  if (!ALLOWED.test(path)) return send(res, 404, { detail: 'Not found' });
  if (!TARGET) return send(res, 503, { detail: 'server not configured' });
  const key = process.env.KIMYA_API_KEY;
  if (!key) return send(res, 500, { detail: 'The analysis proxy is not configured (KIMYA_API_KEY is missing on the host).' });
  const ip = clientIp(req);
  try {
    const body = method === 'POST' ? await readBody(req) : undefined;
    const up = await fetch(TARGET + path + u.search, {
      method,
      headers: {
        'X-Kimya-Key': key,
        ...(ip ? { 'X-Kimya-Client-Ip': ip } : {}),
        Accept: 'application/json',
        ...(body ? { 'Content-Type': String(req.headers['content-type'] ?? 'application/json') } : {}),
      },
      body: body ? new Uint8Array(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'manual',
    });
    res.statusCode = up.status;
    res.setHeader('Content-Type', up.headers.get('content-type') ?? 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    const ra = up.headers.get('retry-after');
    if (ra) res.setHeader('Retry-After', ra);
    res.end(Buffer.from(await up.arrayBuffer()));
  } catch (e) {
    const timeout = (e as { name?: string })?.name === 'TimeoutError';
    send(res, timeout ? 504 : 502, { detail: timeout ? 'The analysis server did not answer in time.' : 'Could not reach the analysis server.' });
  }
}
