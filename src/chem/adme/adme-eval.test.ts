/// <reference types="node" />
// ADME benchmark driver (bench/adme-targets/PROTOCOL.md). Runs only on request:
//   ADME_EVAL=1 npx vitest run src/chem/adme/adme-eval.test.ts --testTimeout=3600000
// Reads bench/adme-targets/data/<set>.csv (made by scripts/bench-at-prep.py), computes Kimya's in-browser numbers with the real modules
// (RDKit.js descriptors, MLOGP, ESOL, Ali) and writes bench/adme-targets/cache/kimya_<set>.json.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getRDKit } from '../rdkit';
import { aliLogS, esolLogS } from './formulas';
import { matches, mlogp } from './mlogp';
import { tpsaWithSP } from './tpsa';

const DIR = new URL('../../../bench/adme-targets/', import.meta.url);

/** Minimal CSV reader (quotes, doubled quotes; no embedded newlines in these tables). */
function csv(text: string): Record<string, string>[] {
  const rows = text.split(/\r?\n/).filter(Boolean).map((l) => {
    const out: string[] = [];
    let cur = '', q = false;
    for (let i = 0; i < l.length; i++) {
      const c = l[i];
      if (q) { if (c === '"') { if (l[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true;
      else if (c === ',') { out.push(cur); cur = ''; } else cur += c;
    }
    out.push(cur);
    return out;
  });
  const head = rows[0];
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

describe.skipIf(!process.env.ADME_EVAL)('Kimya in-browser ADME on the benchmark sets', () => {
  for (const set of ['logp_eval', 'logs_eval', 'logs_ext', 'drug_ext', 'logp_train', 'logs_train', 'druglogp']) {
    it(set, async () => {
      const R = await getRDKit();
      const rows = csv(readFileSync(new URL(`data/${set}.csv`, DIR), 'utf8'));
      const out: Record<string, unknown>[] = [];
      for (const r of rows) {
        const mol = R.get_mol(r.smiles_frag);
        if (!mol) { out.push({ key14: r.key14, error: 'parse' }); continue; }
        try {
          const d = JSON.parse(mol.get_descriptors()) as Record<string, number>;
          const m = mlogp(R, mol, d.NumRings);
          const wlogp = d.CrippenClogP, logp = (wlogp + m) / 2;
          const heavy = d.NumHeavyAtoms;
          const arom = matches(R, mol, '[a]').length; // as analyzeAdme counts it
          const tpsa = tpsaWithSP(R, mol, d.tpsa);
          out.push({
            key14: r.key14, mw: d.amw, wlogp, mlogp: m, consensus: logp, tpsa, rotb: d.NumRotatableBonds, heavy, aromHeavy: arom, hbd: d.lipinskiHBD, hba: d.lipinskiHBA,
            rings: d.NumRings, esol: esolLogS(logp, d.amw, d.NumRotatableBonds, heavy ? arom / heavy : 0), ali: aliLogS(logp, tpsa),
            esolW: esolLogS(wlogp, d.amw, d.NumRotatableBonds, heavy ? arom / heavy : 0),
          });
        } finally { mol.delete(); }
      }
      mkdirSync(new URL('cache/', DIR), { recursive: true });
      writeFileSync(new URL(`cache/kimya_${set}.json`, DIR), JSON.stringify(out));
      expect(out.length).toBe(rows.length);
    });
  }
});
