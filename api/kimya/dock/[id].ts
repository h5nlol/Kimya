// ponytail: Vercel's [...path] catch-all only matches one segment for plain functions, so /api/kimya/dock/<job id>
// (job polling) needs its own route. Same handler; it proxies by req.url, so the full path is forwarded.
export { default } from '../[...path]';
