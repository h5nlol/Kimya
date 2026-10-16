// Web Worker: ChEMBL multitask model (798 targets) on onnxruntime-web, single-threaded WASM (no COOP/COEP needed).
// The main thread fetches the .onnx (fetchCached) and the Morgan fingerprint (RDKit); this file only runs the network.
import * as ort from 'onnxruntime-web/wasm';
import wasmUrl from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url'; // package "exports" hides dist/ → direct path, Vite fingerprints + serves it
import { FP_BITS, INPUT_NAME } from './scoring';

export type WorkerBody = { type: 'init'; model: ArrayBuffer } | { type: 'predict'; fp: Float32Array };
export type WorkerReq = WorkerBody & { id: number };
export type WorkerRes = { id: number; ok: true; ids?: string[]; probs?: Float32Array } | { id: number; ok: false; error: string };

ort.env.wasm.wasmPaths = { wasm: wasmUrl };
ort.env.wasm.numThreads = 1;
ort.env.wasm.proxy = false;

let session: ort.InferenceSession | null = null;

self.onmessage = async (e: MessageEvent<WorkerReq>) => {
  const req = e.data;
  try {
    if (req.type === 'init') {
      session ??= await ort.InferenceSession.create(new Uint8Array(req.model), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
      if (session.inputNames[0] !== INPUT_NAME) throw new Error(`Unexpected model input "${session.inputNames[0]}"`);
      self.postMessage({ id: req.id, ok: true } satisfies WorkerRes);
    } else {
      if (!session) throw new Error('Model is not loaded');
      if (req.fp.length !== FP_BITS) throw new Error('Bad fingerprint length');
      const out = await session.run({ [INPUT_NAME]: new ort.Tensor('float32', req.fp, [FP_BITS]) });
      const ids = [...session.outputNames];
      const probs = Float32Array.from(ids, (n) => (out[n].data as Float32Array)[0]); // all 798 raw probabilities; ranking happens on the main thread
      self.postMessage({ id: req.id, ok: true, ids, probs } satisfies WorkerRes);
    }
  } catch (err) {
    self.postMessage({ id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) } satisfies WorkerRes);
  }
};
