// Client for the Kimya analysis server (SPEC B1, server/): /health, /adme, /smell, /dock. Every call goes through fetchCached.
// Pure (no React); the health state machine lives in serverHealth.ts. Types follow the JSON contract in SPEC.md B1.
import { fetchCached } from './fetchCached';
import { getSettings } from '../settings';

// ---- contract types ----
export type Health = { version: string; tools: Record<string, string | null | undefined> };
export type Source = { tool: string; version: string; citation?: string; doi?: string; url?: string };
export type ValueKind = 'computed' | 'model' | 'experimental';
export type AdmeValue = {
  group: string; key: string; label: string;
  value: number | string | boolean | null; unit?: string;
  kind: ValueKind; source: Source; url?: string; note?: string;
};
export type AdmeResponse = {
  input: { smiles: string; canonical: string };
  species74: { smiles: string; fraction?: number }[];
  values: AdmeValue[];
  warnings: string[];
};
export type SmellDescriptor = { name: string; probability: number };
export type SmellResponse = {
  input: { smiles: string; canonical: string };
  /** All odor words, highest probability first. */
  descriptors: SmellDescriptor[];
  note?: string;
  warnings: string[];
};
export type DockEngine = 'auto' | 'vina' | 'gnina';
export type DockRequest = {
  receptor: { pdb_id: string } | { pdb_text: string };
  ligand_smiles: string;
  box?: { center: [number, number, number]; size: [number, number, number] };
  cocrystal_ligand?: string;
  seed?: number; exhaustiveness?: number; engine?: DockEngine;
};
export type DockSubmit = { job_id: string; status: DockStatus['status']; position?: number };
export type ServerPose = { rank: number; score_kcal: number; cnn_score?: number; sdf: string };
export type Interaction = { type: string; residue: string; chain?: string; distance?: number; ligand_atoms?: (string | number)[] };
/** One entry per tool step; a plain string is accepted too. */
export type PrepLogEntry = string | { step?: string; tool?: string; version?: string; message?: string; detail?: string };
export type Citation = string | { tool?: string; citation?: string; doi?: string; url?: string };
export type DockServerResult = {
  engine: string; scoring: string;
  poses: ServerPose[];
  interactions: Interaction[][];   // interactions[i] belongs to poses[i] (the top 3 poses)
  prep_log: PrepLogEntry[];
  citations: Citation[];
  warnings?: string[];
};
export type DockStatus = { status: 'queued' | 'running' | 'done' | 'error'; position?: number; stage?: string; result?: DockServerResult; error?: string };

export const MAX_SMILES = 500;

const bad = (what: string) => new Error(`The analysis server sent an unexpected ${what} response.`);
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);

/** The configured base URL ('' = offline). */
export const serverUrl = (): string => getSettings().serverUrl;

export function parseHealth(x: unknown): Health {
  if (!isObj(x) || !isObj(x.tools)) throw bad('health');
  return { version: String(x.version ?? ''), tools: x.tools as Health['tools'] };
}

export function parseAdme(x: unknown): AdmeResponse {
  if (!isObj(x) || !Array.isArray(x.values)) throw bad('ADME');
  const values = x.values.filter(isObj).map((v) => {
    const s = isObj(v.source) ? v.source : {};
    return {
      group: String(v.group ?? 'Other'), key: String(v.key ?? ''), label: String(v.label ?? v.key ?? ''),
      value: (v.value ?? null) as AdmeValue['value'], unit: typeof v.unit === 'string' && v.unit ? v.unit : undefined,
      kind: (v.kind === 'model' || v.kind === 'experimental' ? v.kind : 'computed') as ValueKind,
      source: { tool: String(s.tool ?? 'unknown'), version: String(s.version ?? ''), citation: s.citation ? String(s.citation) : undefined, doi: s.doi ? String(s.doi) : undefined, url: s.url ? String(s.url) : undefined },
      url: typeof v.url === 'string' ? v.url : undefined,
      note: typeof v.note === 'string' && v.note ? v.note : undefined,
    } satisfies AdmeValue;
  });
  const inp = isObj(x.input) ? x.input : {};
  return {
    input: { smiles: String(inp.smiles ?? ''), canonical: String(inp.canonical ?? '') },
    species74: arr(x.species74).filter(isObj).map((s) => ({ smiles: String(s.smiles ?? ''), fraction: typeof s.fraction === 'number' ? s.fraction : undefined })),
    values, warnings: arr(x.warnings).map(String),
  };
}

export function parseSmell(x: unknown): SmellResponse {
  if (!isObj(x) || !Array.isArray(x.descriptors)) throw bad('smell');
  const descriptors = x.descriptors.filter(isObj)
    .map((d) => ({ name: String(d.name ?? ''), probability: Number(d.probability) }))
    .filter((d) => d.name && Number.isFinite(d.probability))
    .sort((a, b) => b.probability - a.probability);
  if (!descriptors.length) throw bad('smell');
  const inp = isObj(x.input) ? x.input : {};
  const model = isObj(x.model) ? x.model : {};
  return {
    input: { smiles: String(inp.smiles ?? ''), canonical: String(inp.canonical ?? '') },
    descriptors, note: typeof model.note === 'string' && model.note ? model.note : undefined, warnings: arr(x.warnings).map(String),
  };
}

export function parseDockStatus(x: unknown): DockStatus {
  if (!isObj(x) || !['queued', 'running', 'done', 'error'].includes(String(x.status))) throw bad('docking');
  const st: DockStatus = { status: x.status as DockStatus['status'] };
  if (typeof x.position === 'number') st.position = x.position;
  if (typeof x.stage === 'string') st.stage = x.stage;
  if (typeof x.error === 'string') st.error = x.error;
  if (st.status === 'done') {
    const r = x.result;
    if (!isObj(r) || !Array.isArray(r.poses) || !r.poses.length) throw new Error('The docking finished but returned no poses.');
    st.result = {
      engine: String(r.engine ?? ''), scoring: String(r.scoring ?? ''),
      poses: r.poses.filter(isObj).map((p, i) => ({ rank: Number(p.rank ?? i + 1), score_kcal: Number(p.score_kcal), cnn_score: typeof p.cnn_score === 'number' ? p.cnn_score : undefined, sdf: String(p.sdf ?? '') })),
      interactions: arr(r.interactions).map((l) => arr(l).filter(isObj).map((a) => ({
        type: String(a.type ?? ''), residue: String(a.residue ?? ''), chain: a.chain != null ? String(a.chain) : undefined,
        distance: typeof a.distance === 'number' ? a.distance : undefined, ligand_atoms: Array.isArray(a.ligand_atoms) ? (a.ligand_atoms as (string | number)[]) : undefined,
      }))),
      prep_log: arr(r.prep_log) as PrepLogEntry[], citations: arr(r.citations) as Citation[], warnings: arr(r.warnings).map(String),
    };
  }
  return st;
}

const url = (path: string, base = serverUrl()) => {
  if (!base) throw new Error('No analysis server is set. Add its address under File > Settings.');
  return `${base}${path}`;
};

type CallOpts = { signal?: AbortSignal; base?: string };

/** fetchCached names errors after the host ("Could not reach localhost."): say "the analysis server" instead. */
async function guard<T>(p: Promise<T>, base = serverUrl()): Promise<T> {
  try { return await p; } catch (e) {
    if (!(e instanceof Error) || e.name === 'AbortError') throw e;
    let host = '';
    try { host = new URL(base, typeof location !== 'undefined' ? location.href : 'http://localhost/').hostname; } catch { /* keep the message */ }
    if (host) e.message = e.message.replace(`Could not reach ${host}`, 'Could not reach the analysis server').replace(host, 'The analysis server');
    throw e;
  }
}

/** GET /health. Never cached (the answer changes: the Space sleeps and wakes). */
export async function getHealth(o: CallOpts = {}): Promise<Health> {
  return parseHealth(await guard(fetchCached(url('/health', o.base), { ttlDays: 0, timeoutMs: 15_000, signal: o.signal }), o.base));
}

/** POST /adme, cached on this device by the canonical SMILES (the key is method + url + body). */
export async function postAdme(smiles: string, o: CallOpts = {}): Promise<AdmeResponse> {
  if (smiles.length > MAX_SMILES) throw new Error(`This structure's SMILES is longer than ${MAX_SMILES} characters; the server won't take it.`);
  return parseAdme(await guard(fetchCached(url('/adme', o.base), { method: 'POST', body: JSON.stringify({ smiles }), ttlDays: 3, timeoutMs: 30_000, signal: o.signal }), o.base));
}

/** POST /smell, cached on this device by the canonical SMILES (the key is method + url + body). */
export async function postSmell(smiles: string, o: CallOpts = {}): Promise<SmellResponse> {
  if (smiles.length > MAX_SMILES) throw new Error(`This structure's SMILES is longer than ${MAX_SMILES} characters; the server won't take it.`);
  return parseSmell(await guard(fetchCached(url('/smell', o.base), { method: 'POST', body: JSON.stringify({ smiles }), ttlDays: 3, timeoutMs: 30_000, signal: o.signal }), o.base));
}

/** POST /dock: a new job (or an instant answer for an identical one). Never cached. */
export async function postDock(req: DockRequest, o: CallOpts = {}): Promise<DockSubmit> {
  const x = await guard(fetchCached<Record<string, unknown>>(url('/dock', o.base), { method: 'POST', body: JSON.stringify(req), ttlDays: 0, timeoutMs: 30_000, signal: o.signal }), o.base);
  if (!isObj(x) || typeof x.job_id !== 'string') throw bad('docking');
  return { job_id: x.job_id, status: String(x.status) as DockStatus['status'], position: typeof x.position === 'number' ? x.position : undefined };
}

export async function getDock(id: string, o: CallOpts = {}): Promise<DockStatus> {
  return parseDockStatus(await guard(fetchCached(url(`/dock/${encodeURIComponent(id)}`, o.base), { ttlDays: 0, timeoutMs: 15_000, signal: o.signal }), o.base));
}

/** The server accepted the job but the job itself failed (as opposed to the connection failing). */
export class JobError extends Error {}

const wait = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) return reject(new DOMException('Cancelled', 'AbortError'));
  const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
  const onAbort = () => { clearTimeout(t); reject(new DOMException('Cancelled', 'AbortError')); };
  signal?.addEventListener('abort', onAbort, { once: true });
});

/** Poll a job every `intervalMs` (2 s) until it is done; `onStatus` sees every status (queue position, stage). Failures are never cached. */
export async function pollDock(id: string, o: CallOpts & { onStatus?: (s: DockStatus) => void; intervalMs?: number; maxMs?: number } = {}): Promise<DockServerResult> {
  const t0 = Date.now(), interval = o.intervalMs ?? 2000, max = o.maxMs ?? 20 * 60_000;
  for (;;) {
    const st = await getDock(id, o);
    o.onStatus?.(st);
    if (st.status === 'done') return st.result!;
    if (st.status === 'error') throw new JobError(st.error || 'The docking job failed on the server.');
    if (Date.now() - t0 > max) throw new Error('The docking is taking too long; stopped waiting. Try again.');
    await wait(interval, o.signal);
  }
}

// ---- SDF poses -> atoms for Mol* ----
export type PoseAtomOut = { serial: number; name: string; resName: string; chain: string; resSeq: number; x: number; y: number; z: number; el: string; adType: string };

/** Heavy atoms of the first molecule of a V2000 SDF/mol block (hydrogens dropped, like the in-browser poses). */
export function sdfToAtoms(sdf: string): PoseAtomOut[] {
  const L = sdf.replace(/\r/g, '').split('\n');
  const counts = L[3] ?? '';
  const n = parseInt(counts.slice(0, 3), 10);
  if (!Number.isFinite(n) || n < 1 || /V3000/.test(counts)) throw new Error('The server sent a pose in a format this app cannot read (expected a V2000 SDF).');
  const out: PoseAtomOut[] = [];
  const count: Record<string, number> = {};
  for (let i = 0; i < n; i++) {
    const l = L[4 + i];
    if (!l) throw new Error('The server sent a truncated pose.');
    const x = parseFloat(l.slice(0, 10)), y = parseFloat(l.slice(10, 20)), z = parseFloat(l.slice(20, 30));
    const el = l.slice(31, 34).trim();
    if (![x, y, z].every(Number.isFinite) || !el) throw new Error('The server sent a pose with a malformed atom line.');
    if (el === 'H' || el === 'D') continue;
    count[el] = (count[el] ?? 0) + 1;
    out.push({ serial: out.length + 1, name: `${el}${count[el]}`, resName: 'LIG', chain: 'L', resSeq: 1, x, y, z, el, adType: el });
  }
  return out;
}
