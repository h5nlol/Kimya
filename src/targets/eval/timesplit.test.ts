/// <reference types="node" />
// Time-split validation of the target finder on genuinely new chemistry (bench/adme-targets/PROTOCOL.md section 6).
//   TARGETS_TS=sample  npx vitest run src/targets/eval/timesplit.test.ts --testTimeout=36000000   draw the query compounds (ChEMBL REST, 1 req/s)
//   TARGETS_TS=run     ...                                                                        run the target finder on each query as of end-2023
// Queries: compounds whose whole skeleton family first appears in a document from 2024 on, with a potent (pChEMBL >= 6) measurement on a
// human single-protein target. Reference: ChEMBL as it stood at the end of 2023 (documents up to 2023, plus undated deposits).
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fetchCached } from '../../net/fetchCached';
import { getRDKit } from '../../chem/rdkit';
import { API, existedBy, fetchTargetInfo, findFamily } from '../chembl';
import type { TargetInfo } from '../chembl';
import { collectEvidence, emptyDetails, loadInfo } from '../run';
import { installDiskCache } from './diskcache';

const OUT = new URL('../../../bench/adme-targets/cache/targets/', import.meta.url);
const HTTP = new URL('../../../bench/adme-targets/cache/chembl/', import.meta.url);
const CUT = 2023;
const SPECIES = 'Homo sapiens';
const N_QUERIES = Number(process.env.TARGETS_TS_N) || 200;
const stage = process.env.TARGETS_TS ?? '';

const mulberry32 = (a: number) => () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const enc = encodeURIComponent;
const log = (m: string) => { console.log(m); appendFileSync(new URL('progress.log', OUT), `${new Date().toISOString()} ${m}\n`); };
const rd = <T,>(f: string): T | null => (existsSync(new URL(f, OUT)) ? (JSON.parse(readFileSync(new URL(f, OUT), 'utf8')) as T) : null);
const wr = (f: string, x: unknown) => writeFileSync(new URL(f, OUT), JSON.stringify(x));

export type Query = { mol: string; parent: string; smiles: string; inchikey: string; family: string[]; truth: string[]; doc: string; heavy: number };

async function sample(): Promise<Query[]> {
  const R = await getRDKit();
  const rng = mulberry32(20261019);
  const base = `${API}/activity.json?document_year__gte=${CUT + 1}&pchembl_value__gte=6&target_organism=${enc(SPECIES)}`;
  const head = await fetchCached<{ page_meta: { total_count: number } }>(`${base}&limit=1&only=molecule_chembl_id`, { ttlDays: 30 });
  const total = head.page_meta.total_count;
  log(`activity records from ${CUT + 1} on, human, pChEMBL>=6: ${total}`);
  const pool = new Map<string, string>(); // molecule -> document
  const pages = Math.min(120, Math.floor(total / 100));
  const seen = new Set<number>();
  while (seen.size < pages) {
    const off = Math.floor((rng() * total) / 100) * 100;
    if (seen.has(off)) continue;
    seen.add(off);
    const r = await fetchCached<{ activities: { molecule_chembl_id: string; document_chembl_id: string }[] }>(`${base}&limit=100&offset=${off}&only=molecule_chembl_id,document_chembl_id`, { ttlDays: 30, timeoutMs: 60000 });
    for (const a of r.activities) if (!pool.has(a.molecule_chembl_id)) pool.set(a.molecule_chembl_id, a.document_chembl_id);
  }
  log(`candidate molecules: ${pool.size}`);
  const order = [...pool.keys()].sort(() => rng() - 0.5);
  const perDoc = new Map<string, number>();
  const accepted: Query[] = rd<Query[]>('queries.json') ?? [];
  const rejected: string[] = rd<string[]>('rejected.json') ?? [];
  const done = new Set<string>([...rejected, ...accepted.map((q) => q.mol)]);
  const usedParent = new Set(accepted.map((q) => q.parent));
  for (const q of accepted) perDoc.set(q.doc, (perDoc.get(q.doc) ?? 0) + 1);
  for (let i = 0; i < order.length && accepted.length < N_QUERIES; i += 40) {
    const batch = order.slice(i, i + 40).filter((m) => !done.has(m));
    if (!batch.length) continue;
    const r = await fetchCached<{ molecules: { molecule_chembl_id: string; molecule_hierarchy: { parent_chembl_id: string } | null }[] }>(
      `${API}/molecule.json?molecule_chembl_id__in=${batch.join(',')}&only=molecule_chembl_id,molecule_hierarchy&limit=100`, { ttlDays: 30 });
    const parentOf = new Map(r.molecules.map((m) => [m.molecule_chembl_id, m.molecule_hierarchy?.parent_chembl_id ?? m.molecule_chembl_id]));
    const parents = [...new Set(parentOf.values())];
    const s = await fetchCached<{ molecules: { molecule_chembl_id: string; molecule_structures: { canonical_smiles: string; standard_inchi_key: string } | null }[] }>(
      `${API}/molecule.json?molecule_chembl_id__in=${parents.join(',')}&only=molecule_chembl_id,molecule_structures&limit=100`, { ttlDays: 30 });
    const struct = new Map(s.molecules.filter((m) => m.molecule_structures).map((m) => [m.molecule_chembl_id, m.molecule_structures!]));
    for (const mol of batch) {
      if (accepted.length >= N_QUERIES) break;
      const reject = (why: string) => { rejected.push(mol); done.add(mol); wr('rejected.json', rejected); log(`reject ${mol}: ${why}`); };
      const parent = parentOf.get(mol) ?? mol;
      const st = struct.get(parent);
      const doc = pool.get(mol)!;
      if (!st) { reject('no structure'); continue; }
      if (usedParent.has(parent)) { reject('duplicate parent'); continue; }
      if ((perDoc.get(doc) ?? 0) >= 2) { reject('document cap'); continue; }
      const m = R.get_mol(st.canonical_smiles);
      if (!m) { reject('RDKit parse'); continue; }
      const heavy = (JSON.parse(m.get_descriptors()) as { NumHeavyAtoms: number }).NumHeavyAtoms;
      m.delete();
      if (heavy < 10 || heavy > 60) { reject(`heavy atoms ${heavy}`); continue; }
      const fam = await findFamily(st.standard_inchi_key);
      const ids = [...new Set(fam.flatMap((f) => [f.id, f.parent]).concat([mol, parent]))];
      const old = await existedBy(ids, CUT);
      if (old.size) { reject(`already in ChEMBL by ${CUT} (${[...old][0]})`); continue; }
      const a = await fetchCached<{ activities: { target_chembl_id: string }[] }>(
        `${API}/activity.json?molecule_chembl_id__in=${ids.join(',')}&document_year__gte=${CUT + 1}&pchembl_value__gte=6&target_organism=${enc(SPECIES)}&only=target_chembl_id&limit=1000`, { ttlDays: 30 });
      const tinfo = await fetchTargetInfo([...new Set(a.activities.map((x) => x.target_chembl_id))]);
      const truth = tinfo.filter((t: TargetInfo) => t.organism === SPECIES).map((t) => t.id);
      if (!truth.length) { reject('no single-protein human target'); continue; }
      accepted.push({ mol, parent, smiles: st.canonical_smiles, inchikey: st.standard_inchi_key, family: ids, truth, doc, heavy });
      usedParent.add(parent); perDoc.set(doc, (perDoc.get(doc) ?? 0) + 1);
      wr('queries.json', accepted);
      log(`accept ${accepted.length}/${N_QUERIES} ${mol} truth ${truth.length} heavy ${heavy}`);
    }
  }
  return accepted;
}

async function run(queries: Query[]) {
  const details = emptyDetails();
  const prior = rd<{ info: [string, TargetInfo][]; skipped: string[] }>('details.json');
  if (prior) { prior.info.forEach(([k, v]) => details.info.set(k, v)); prior.skipped.forEach((k) => details.skipped.add(k)); }
  for (const q of queries) {
    if (existsSync(new URL(`ev-${q.mol}.json`, OUT))) continue;
    let err: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const { evidence } = await collectEvidence(q.smiles, { fallbackAfterMs: Infinity, similarityMs: 240_000, excludeSelf: true, asOfYear: CUT, similarityPercent: 40 });
        await loadInfo(evidence, details, SPECIES);
        wr(`ev-${q.mol}.json`, evidence);
        wr('details.json', { info: [...details.info], skipped: [...details.skipped] });
        log(`ev ${q.mol}: hits ${evidence.hits.length}, activities ${evidence.acts.length}`);
        err = null;
        break;
      } catch (e) { err = e; log(`ev ${q.mol} attempt ${attempt + 1} failed: ${e instanceof Error ? e.message : e}`); await new Promise((r) => setTimeout(r, 15_000)); }
    }
    if (err) log(`ev ${q.mol} gave up: ${String(err)}`);
  }
}

describe.runIf(stage === 'sample')('time split: draw the queries', () => {
  it('samples', async () => {
    mkdirSync(OUT, { recursive: true });
    const restore = installDiskCache(HTTP);
    try { const q = await sample(); expect(q.length).toBeGreaterThan(0); } finally { restore(); }
  });
});

describe.runIf(stage === 'run')('time split: run the finder as of end-2023', () => {
  it('runs', async () => {
    mkdirSync(OUT, { recursive: true });
    const restore = installDiskCache(HTTP);
    try { await run(JSON.parse(readFileSync(new URL('queries.json', OUT), 'utf8'))); } finally { restore(); }
  });
});
