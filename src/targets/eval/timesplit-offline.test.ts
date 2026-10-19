/// <reference types="node" />
// Offline half of the time-split validation: re-ranks the stored evidence (bench/adme-targets/cache/targets/ev-*.json, made by timesplit.test.ts)
// under ranking variants. No network. Output: bench/adme-targets/cache/targets/offline.json, read by scripts/bench-at-targets-analyze.py.
//   TARGETS_TS=offline npx vitest run src/targets/eval/timesplit-offline.test.ts
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { TargetInfo } from '../chembl';
import { aggregate } from '../rank';
import type { AggregateOpts, Evidence } from '../rank';
import type { Query } from './timesplit.test';

const OUT = new URL('../../../bench/adme-targets/cache/targets/', import.meta.url);
const SPECIES = 'Homo sapiens';

export const VARIANTS: Record<string, AggregateOpts> = {
  'shipped (>=0.5, noisy-or, cubed)': { minSim: 0.5 },
  'floor 0.4': { minSim: 0.4 },
  'floor 0.6': { minSim: 0.6 },
  'floor 0.7': { minSim: 0.7 },
  'floor 0.4, power 1': { minSim: 0.4, power: 1 },
  'floor 0.4, power 2': { minSim: 0.4, power: 2 },
  'floor 0.4, power 5': { minSim: 0.4, power: 5 },
  'floor 0.5, power 1': { minSim: 0.5, power: 1 },
  'floor 0.5, power 2': { minSim: 0.5, power: 2 },
  'floor 0.5, power 5': { minSim: 0.5, power: 5 },
  'floor 0.4, max-sim': { minSim: 0.4, strategy: 'max-sim' },
  'floor 0.5, max-sim': { minSim: 0.5, strategy: 'max-sim' },
  'floor 0.7, max-sim': { minSim: 0.7, strategy: 'max-sim' },
};

describe.runIf(process.env.TARGETS_TS === 'offline')('time split: ranking variants on the stored evidence', () => {
  it('re-ranks', () => {
    const queries = JSON.parse(readFileSync(new URL('queries.json', OUT), 'utf8')) as Query[];
    const det = JSON.parse(readFileSync(new URL('details.json', OUT), 'utf8')) as { info: [string, TargetInfo][] };
    const info = new Map(det.info);
    const out: unknown[] = [];
    for (const q of queries) {
      const f = new URL(`ev-${q.mol}.json`, OUT);
      if (!existsSync(f)) continue;
      const ev = JSON.parse(readFileSync(f, 'utf8')) as Evidence;
      if (!ev.hits) continue;
      const bearing = new Set(ev.acts.flatMap((a) => [a.molecule_chembl_id]));
      const tmax = ev.hits.filter((h) => bearing.has(h.id) || bearing.has(h.parent)).reduce((m, h) => Math.max(m, h.sim), 0);
      const truth = new Set(q.truth);
      const per: Record<string, { rank: number | null; nRows: number; top: { id: string; score: number; maxSim: number; actives: number; hit: boolean }[] }> = {};
      for (const [name, opts] of Object.entries(VARIANTS)) {
        const rows = aggregate(ev, SPECIES, { ...opts, excludeSelf: true }).filter((r) => info.has(r.id));
        const i = rows.findIndex((r) => truth.has(r.id));
        per[name] = { rank: i < 0 ? null : i + 1, nRows: rows.length, top: rows.slice(0, 15).map((r) => ({ id: r.id, score: r.score, maxSim: r.maxSim, actives: r.actives, hit: truth.has(r.id) })) };
      }
      out.push({ mol: q.mol, doc: q.doc, heavy: q.heavy, nTruth: q.truth.length, tmax, nHits: ev.hits.length, per });
    }
    writeFileSync(new URL('offline.json', OUT), JSON.stringify(out));
    expect(out.length).toBeGreaterThan(0);
  });
});
