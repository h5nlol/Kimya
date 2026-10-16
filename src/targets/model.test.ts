/// <reference types="node" />
// End-to-end check of the shipped model in node: real .onnx + real RDKit fingerprint, via onnxruntime-web (WASM). No network.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import * as ort from 'onnxruntime-web';
import { getRDKit } from '../chem/rdkit';
import { fpToFloat32, INPUT_NAME, rankByLogitZ, topK } from './scoring';
import type { Baseline } from './scoring';

const dir = new URL('../../public/models/', import.meta.url);
const names = JSON.parse(readFileSync(new URL('targets_37_names.json', dir), 'utf8')).targets as Record<string, { name: string }>;
const ids798 = JSON.parse(readFileSync(new URL('targets_37_all.json', dir), 'utf8')) as string[];
const baseline = JSON.parse(readFileSync(new URL('targets_37_baseline.json', dir), 'utf8')) as { targets: Baseline };
const validation = JSON.parse(readFileSync(new URL('eval/validation.json', import.meta.url), 'utf8')).drugs as { name: string; smiles: string; targets: { id: string }[] }[];
let session: ort.InferenceSession;
let predict: (smiles: string) => Promise<{ id: string; prob: number }[]>;

beforeAll(async () => {
  const R = await getRDKit();
  session = await ort.InferenceSession.create(new Uint8Array(readFileSync(new URL('chembl_37_multitask_q8.onnx', dir))), { executionProviders: ['wasm'] });
  predict = async (smiles) => {
    const mol = R.get_mol(smiles)!;
    const fp = fpToFloat32(mol.get_morgan_fp(JSON.stringify({ radius: 2, nBits: 1024 })));
    mol.delete();
    const out = await session.run({ [INPUT_NAME]: new ort.Tensor('float32', fp, [1024]) });
    return topK(session.outputNames, session.outputNames.map((n) => (out[n].data as Float32Array)[0]), 798);
  };
}, 60_000);

describe('shipped ChEMBL multitask model', () => {
  it('has the expected interface: input "input" [1024], 798 outputs named by ChEMBL id, all with names', () => {
    expect(session.inputNames).toEqual([INPUT_NAME]);
    expect(session.outputNames.length).toBe(798);
    expect([...session.outputNames].sort()).toEqual([...ids798].sort());
    expect(ids798.filter((id) => !names[id]).length).toBe(0);
  });

  it('outputs probabilities in [0, 1] (sigmoid is part of the graph, so none is applied again)', async () => {
    const all = await predict('CC(=O)Oc1ccccc1C(=O)O');
    expect(all.length).toBe(798);
    expect(all.every((t) => t.prob >= 0 && t.prob <= 1)).toBe(true);
  });

  it('pipeline sanity: sildenafil -> PDE5 (CHEMBL1827) in the top 10', async () => {
    const top = (await predict('CCCc1nn(C)c2c1nc([nH]c2=O)-c1cc(ccc1OCC)S(=O)(=O)N1CCN(C)CC1')).slice(0, 10);
    expect(top.map((t) => t.id)).toContain('CHEMBL1827');
  });

  it('reports (does not assert) what the model says for imatinib and aspirin', async () => {
    for (const [label, smi] of [['imatinib', 'Cc1ccc(NC(=O)c2ccc(CN3CCN(C)CC3)cc2)cc1Nc1nccc(-c2cccnc2)n1'], ['aspirin', 'CC(=O)Oc1ccccc1C(=O)O']]) {
      const all = await predict(smi);
      const rank = all.findIndex((t) => t.id === 'CHEMBL1862') + 1;
      console.log(`${label}: ${all.slice(0, 10).map((t) => `${names[t.id].name} ${t.prob.toFixed(2)}`).join('; ')} | ABL1 rank ${rank}`);
      expect(all.slice(0, 10).length).toBe(10);
    }
  });

  it('baseline covers all 798 targets with a usable spread', () => {
    expect(Object.keys(baseline.targets).sort()).toEqual([...ids798].sort());
    expect(Object.values(baseline.targets).every((b) => b.ls > 0.05 && Number.isFinite(b.lm))).toBe(true);
  });

  it('validation fixture: SMILES read by RDKit, every target is one of the 798 outputs', async () => {
    const R = await getRDKit();
    expect(validation.length).toBeGreaterThanOrEqual(40);
    for (const d of validation) {
      const m = R.get_mol(d.smiles);
      expect(m, d.name).not.toBeNull();
      m?.delete();
      expect(d.targets.length).toBeGreaterThan(0);
      for (const t of d.targets) expect(ids798, `${d.name} ${t.id}`).toContain(t.id);
    }
  });

  it('the shipped ranking (logit z-score) beats raw probability on the validation drugs (measured in scripts/eval-targets.mjs)', async () => {
    const hits = { raw: 0, z: 0 };
    let n = 0;
    for (const d of validation.filter((x) => x.targets.length <= 4)) {
      const all = await predict(d.smiles);
      const acceptable = new Set(d.targets.map((t) => t.id));
      if (all.slice(0, 10).some((t) => acceptable.has(t.id))) hits.raw++;
      const z = rankByLogitZ(all.map((t) => t.id), all.map((t) => t.prob), baseline.targets, 10);
      if (z.some((t) => acceptable.has(t.id))) hits.z++;
      n++;
    }
    console.log(`validation top-10 hit rate over ${n} drugs: raw ${hits.raw}, logit z ${hits.z}`);
    expect(hits.z).toBeGreaterThan(hits.raw * 2);
    expect(hits.z / n).toBeGreaterThan(0.3);
  }, 120_000);
});
