/// <reference types="node" />
// Validation of the target finder on approved drugs. Needs the network (ChEMBL, 1 request/s) and takes ~15 minutes the first time,
// so it only runs on request:
//   PowerShell:  $env:TARGETS_EVAL=1; npx vitest run src/targets/eval --testTimeout=3600000
//   bash:        TARGETS_EVAL=1 npx vitest run src/targets/eval --testTimeout=3600000
// Raw evidence is cached in node_modules/.cache/kimya-targets-eval (delete it to refetch); results are written to summary.json.
//
// Truth (validation.json): ChEMBL's curated drug-mechanism table (parent molecule → human single-protein target) for 85+ approved drugs.
// Two numbers per strategy:
//   "with own data":  the drug's own measured activities count, as for any molecule that is in ChEMBL (the common case for known drugs).
//   "leave-one-out":  the drug itself (every stereoisomer and salt) is removed before ranking, as if it were a new molecule.
//                     This is the fair estimate for molecules a student draws that nobody has measured yet.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { collectEvidence, emptyDetails, loadInfo, rankedRows } from '../run';
import type { Details } from '../run';
import type { Evidence, Strategy } from '../rank';

type Drug = { name: string; chembl: string; smiles: string; targets: { id: string; name: string }[] };
const drugs = (JSON.parse(readFileSync(new URL('validation.json', import.meta.url), 'utf8')) as { drugs: Drug[] }).drugs;
const cacheDir = new URL('../../../node_modules/.cache/kimya-targets-eval/', import.meta.url);
const summaryFile = process.env.TARGETS_EVAL_SOURCE === 'pubchem' ? 'summary-pubchem.json' : 'summary.json';
const SPECIES = 'Homo sapiens';
// ChEMBL path only (no PubChem race), as slow as it needs to be. TARGETS_EVAL_SOURCE=pubchem validates the fallback instead.
const COLLECT = process.env.TARGETS_EVAL_SOURCE === 'pubchem' ? { pubchemOnly: true } : { fallbackAfterMs: Infinity, similarityMs: 120_000 };

/** Every ChEMBL / PubChem response goes through a disk cache so reruns (and ranking experiments) cost nothing. */
function installDiskCache() {
  mkdirSync(cacheDir, { recursive: true });
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const file = new URL(`http-${createHash('sha1').update(url).digest('hex')}.json`, cacheDir);
    if (existsSync(file)) return new Response(readFileSync(file), { status: 200, headers: { 'Content-Type': 'application/json' } });
    const t0 = Date.now();
    const res = await real(url, init);
    console.log(`[net] ${res.status} ${Date.now() - t0} ms ${url.slice(0, 150)}`);
    if (res.ok) writeFileSync(file, Buffer.from(await res.clone().arrayBuffer()));
    return res;
  }) as typeof fetch;
  return () => { globalThis.fetch = real; };
}

type Strat = { name: string; strategy: Strategy; loo: boolean };
const STRATS: Strat[] = [
  { name: 'noisy-or, with own data', strategy: 'noisy-or', loo: false },
  { name: 'noisy-or, leave-one-out', strategy: 'noisy-or', loo: true },
  { name: 'max-sim, leave-one-out', strategy: 'max-sim', loo: true },
];

const rankOf = (ids: string[], truth: Set<string>): number | null => {
  const i = ids.findIndex((id) => truth.has(id));
  return i < 0 ? null : i + 1;
};
const frac = (ranks: (number | null)[], k: number) => ranks.filter((r) => r !== null && r <= k).length / ranks.length;
const median = (ranks: (number | null)[]) => {
  const v = ranks.map((r) => r ?? Infinity).sort((a, b) => a - b);
  return v[Math.floor(v.length / 2)];
};

describe.runIf(process.env.TARGETS_EVAL)('target finder validation', () => {
  it('measures the top-10 hit rate', async () => {
    const restore = installDiskCache();
    try {
      const details: Details = emptyDetails();
      const perDrug: Record<string, Record<string, number | null>> = {};
      const ranksBy = new Map<string, (number | null)[]>(STRATS.map((s) => [s.name, []]));
      const failures: string[] = [];
      const limit = Number(process.env.TARGETS_EVAL_N) || drugs.length; // smoke test: TARGETS_EVAL_N=3
      for (const d of drugs.slice(0, limit)) {
        const truth = new Set(d.targets.map((t) => t.id));
        const evs: { full?: Evidence; loo?: Evidence } = {};
        let failed: unknown = null;
        for (let attempt = 0; attempt < 4; attempt++) { // the public service is flaky: a drug only fails after four tries
          try {
            evs.full = (await collectEvidence(d.smiles, COLLECT)).evidence;
            evs.loo = (await collectEvidence(d.smiles, { ...COLLECT, excludeSelf: true })).evidence;
            await loadInfo(evs.full, details, SPECIES);
            await loadInfo(evs.loo, details, SPECIES);
            failed = null;
            break;
          } catch (e) {
            failed = e;
            await new Promise((r) => setTimeout(r, 20_000));
          }
        }
        if (failed) {
          failures.push(`${d.name}: ${failed instanceof Error ? failed.message : failed}`);
          appendFileSync(new URL('progress.log', cacheDir), `${new Date().toISOString()} FAILED ${failures[failures.length - 1]}
`);
          continue;
        }
        perDrug[d.name] = {};
        for (const s of STRATS) {
          const rows = rankedRows(s.loo ? evs.loo! : evs.full!, details, SPECIES, { strategy: s.strategy });
          const r = rankOf(rows.map((x) => x.id), truth);
          ranksBy.get(s.name)!.push(r);
          perDrug[d.name][s.name] = r;
        }
        const line = `${d.name} ${JSON.stringify(perDrug[d.name])} neighbours ${evs.loo!.hits.length} family ${evs.full!.family.length}`;
        console.log(line);
        appendFileSync(new URL('progress.log', cacheDir), `${new Date().toISOString()} ${line}
`);
      }
      const table = Object.fromEntries(STRATS.map((s) => {
        const r = ranksBy.get(s.name)!;
        return [s.name, { top1: frac(r, 1), top5: frac(r, 5), top10: frac(r, 10), medianRank: median(r) }];
      }));
      console.table(table);
      const n = perDrug && Object.keys(perDrug).length;
      const pick = (name: string) => (table as Record<string, unknown>)[name];
      if (limit === drugs.length) writeFileSync(new URL(summaryFile, import.meta.url), JSON.stringify({
        date: new Date().toISOString().slice(0, 10), species: SPECIES, drugs: n, failed: failures,
        withOwnData: pick('noisy-or, with own data'), leaveOneOut: pick('noisy-or, leave-one-out'), leaveOneOutMaxSim: pick('max-sim, leave-one-out'), perDrug,
      }, null, 1) + '\n');
      expect(n).toBeGreaterThan(Math.min(40, limit - 1));
    } finally {
      restore();
    }
  });
});
