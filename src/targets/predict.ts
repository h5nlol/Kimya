// Main-thread side of target prediction: RDKit fingerprint → worker (onnxruntime-web) → top 10 with names. Cached by canonical SMILES.
import { fetchCached } from '../net/fetchCached';
import { getRDKit } from '../chem/rdkit';
import { fpToFloat32, rankByLogitZ } from './scoring';
import type { Baseline } from './scoring';
import summary from './eval/summary.json';
import type { WorkerBody, WorkerRes } from './predict.worker';

/** `z`: how many standard deviations (of logit probability) above what typical drug-like molecules get for this target. `prob`: the raw model output. */
export type TargetPrediction = { id: string; name: string; organism: string; prob: number; z: number };
type BaselineFile = { n: number; targets: Baseline };

/** How well this ranking did on approved drugs with known targets (scripts/eval-targets.mjs), shown next to every prediction. */
export const MEASURED = { drugs: summary.drugs, top10: summary.top10, chanceTop10: summary.chanceTop10 };
type NamesFile = { targets: Record<string, { name: string; organism: string; type: string }> };

const MODEL_URL = `${import.meta.env.BASE_URL}models/chembl_37_multitask_q8.onnx?v=37`;
const NAMES_URL = `${import.meta.env.BASE_URL}models/targets_37_names.json?v=37`;
const BASELINE_URL = `${import.meta.env.BASE_URL}models/targets_37_baseline.json?v=37`;
const TOP = 10;

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (r: WorkerRes & { ok: true }) => void; reject: (e: Error) => void }>();
let modelReady: Promise<void> | null = null;
let loaded = false;
const results = new Map<string, TargetPrediction[]>();

/** True once the model is in the worker (the first prediction is slower: it downloads about 3 MB of model plus about 3 MB of WASM engine). */
export const isModelLoaded = () => loaded;

function fail(err: Error) {
  for (const p of pending.values()) p.reject(err);
  pending.clear();
  worker?.terminate();
  worker = null;
  modelReady = null;
  loaded = false;
}

function call(req: WorkerBody, transfer: Transferable[] = []): Promise<WorkerRes & { ok: true }> {
  if (!worker) {
    worker = new Worker(new URL('./predict.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<WorkerRes>) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.ok) p.resolve(e.data);
      else p.reject(new Error(e.data.error));
    };
    worker.onerror = (e) => fail(new Error(e.message || 'The prediction engine failed to start.'));
  }
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker!.postMessage({ ...req, id }, transfer);
  });
}

function ensureModel(): Promise<void> {
  modelReady ??= (async () => {
    const buf = await fetchCached<ArrayBuffer>(MODEL_URL, { as: 'arrayBuffer', ttlDays: 30 });
    const model = buf.slice(0); // the cached copy must survive the transfer
    await call({ type: 'init', model }, [model]);
    loaded = true;
  })().catch((e) => { modelReady = null; throw e; });
  return modelReady;
}

/** Top 10 likely targets for one connected molecule. Rejects with a readable message. */
export async function predictTargets(smiles: string): Promise<TargetPrediction[]> {
  const hit = results.get(smiles);
  if (hit) return hit;

  const R = await getRDKit();
  const mol = R.get_mol(smiles);
  if (!mol) throw new Error("This structure can't be read. Check it for valence errors.");
  let fp: Float32Array;
  try {
    fp = fpToFloat32(mol.get_morgan_fp(JSON.stringify({ radius: 2, nBits: 1024 })));
  } finally {
    mol.delete();
  }

  const [names, baseline] = await Promise.all([
    fetchCached<NamesFile>(NAMES_URL, { ttlDays: 30 }),
    fetchCached<BaselineFile>(BASELINE_URL, { ttlDays: 30 }),
    ensureModel(),
  ]);
  const res = await call({ type: 'predict', fp }, []);
  const out = rankByLogitZ(res.ids ?? [], res.probs ?? [], baseline.targets, TOP).map((t) => ({
    id: t.id,
    name: names.targets[t.id]?.name ?? t.id,
    organism: names.targets[t.id]?.organism ?? '',
    prob: t.prob,
    z: t.z,
  }));
  if (results.size >= 50) results.delete(results.keys().next().value!);
  results.set(smiles, out);
  return out;
}
