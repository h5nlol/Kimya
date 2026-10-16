import type { Doc, Mol3D } from '../types';
import { docToMolblock } from './molfile';

type Pending = { resolve: (m: Mol3D) => void; reject: (e: Error) => void };
let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, Pending>();

function getWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL('./ocl3d.worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = (e: MessageEvent<{ id: number; mol?: Mol3D; error?: string }>) => {
    const p = pending.get(e.data.id);
    if (!p) return; // superseded
    pending.delete(e.data.id);
    if (e.data.mol) p.resolve(e.data.mol); else p.reject(new Error(e.data.error ?? "Couldn't generate 3D coordinates"));
  };
  w.onerror = () => {
    for (const p of pending.values()) p.reject(new Error("Couldn't generate 3D coordinates"));
    pending.clear();
    worker = null;
  };
  return (worker = w);
}

/** 3D Optimization: OpenChemLib conformer + MMFF94 in a Web Worker. Rejects with a readable message on failure. A newer call cancels an older pending one. */
export function embed3d(doc: Doc): Promise<Mol3D> {
  if (doc.atoms.length === 0) return Promise.reject(new Error('Draw a structure first'));
  const id = ++seq;
  for (const p of pending.values()) p.reject(new Error('superseded'));
  pending.clear();
  return new Promise<Mol3D>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    // ponytail: a superseded job still runs to completion in the worker (its result is dropped); terminate+respawn if that ever hurts
    getWorker().postMessage({ id, molblock: docToMolblock(doc), ids: doc.atoms.map((a) => a.id) });
  });
}
