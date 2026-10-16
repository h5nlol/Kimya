// Web Worker: Doc molblock → Mol3D via OpenChemLib. Pure logic lives in ocl3d.ts (testable without a Worker).
import resourcesUrl from '../../node_modules/openchemlib/dist/resources.json?url'; // package "exports" hides resources.json → direct path
import { molblockTo3D, registerOclResources } from './ocl3d';

type Req = { id: number; molblock: string; ids: number[] };
let ready: Promise<void> | null = null;

self.onmessage = async (e: MessageEvent<Req>) => {
  const { id, molblock, ids } = e.data;
  try {
    ready ??= registerOclResources(resourcesUrl);
    await ready;
    self.postMessage({ id, mol: molblockTo3D(molblock, ids) });
  } catch (err) {
    ready = null;
    self.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
