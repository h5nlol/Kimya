// Main-thread side of docking: spawns dock.worker.ts, forwards progress, supports cancel, and turns the output into a DockResult.
import type { DockingBox, DockProfile, DockProgress, DockResult, LigandPrep, ReceptorPrep, RefLigand, VinaWorkerMsgIn, VinaWorkerMsgOut } from './types';
import { parseVinaOutput } from './results';
import { findHBonds, findInteractingResidues } from './interactions';

export interface DockRunnerHandle {
  promise: Promise<DockResult>;
  /** Terminates the worker (and with it the engine's threads). The promise rejects with a CancelledError. */
  cancel: () => void;
}

export class CancelledError extends Error {
  constructor() {
    super('Docking cancelled');
    this.name = 'CancelledError';
  }
}

export type DockJob = {
  receptor: ReceptorPrep;
  ligand: LigandPrep;
  box: DockingBox;
  profile: DockProfile;
  /** Co-crystal ligand: when the docked molecule is the same molecule, poses get an RMSD to it. */
  reference?: RefLigand | null;
  onProgress?: (p: DockProgress) => void;
  cpu?: number;
  seed?: number;
};

export function runDocking(job: DockJob): DockRunnerHandle {
  const worker = new Worker(new URL('./dock.worker.ts', import.meta.url), { type: 'module' });
  let settle!: { resolve: (r: DockResult) => void; reject: (e: Error) => void };
  const promise = new Promise<DockResult>((resolve, reject) => { settle = { resolve, reject }; });
  let finished = false;
  const end = () => { finished = true; worker.terminate(); };

  worker.onmessage = (e: MessageEvent<VinaWorkerMsgOut>) => {
    if (finished) return;
    const m = e.data;
    if (m.type === 'PROGRESS') {
      job.onProgress?.({ percent: m.percent, text: m.text });
    } else if (m.type === 'DONE') {
      end();
      try {
        const poses = parseVinaOutput(m.outPdbqt, job.ligand, job.reference);
        if (!poses.length) throw new Error('Docking finished without any pose.');
        settle.resolve({
          poses,
          interactingResidues: findInteractingResidues(job.receptor.atoms, poses[0].atoms),
          hBonds: findHBonds(job.receptor.atoms, poses[0].atoms),
          durationMs: m.durationMs,
          threads: m.threads,
          box: job.box,
          profile: job.profile,
        });
      } catch (err) {
        settle.reject(err instanceof Error ? err : new Error(String(err)));
      }
    } else {
      end();
      settle.reject(new Error(m.error));
    }
  };
  worker.onerror = (e) => {
    if (finished) return;
    end();
    settle.reject(new Error(`Docking worker failed${e.message ? `: ${e.message}` : ''}`));
  };
  worker.postMessage({
    type: 'START_DOCK',
    receptorPdbqt: job.receptor.pdbqt,
    ligandPdbqt: job.ligand.pdbqt,
    box: job.box,
    profile: job.profile,
    cpu: job.cpu,
    seed: job.seed,
  } satisfies VinaWorkerMsgIn);

  return {
    promise,
    cancel: () => {
      if (finished) return;
      end();
      settle.reject(new CancelledError());
    },
  };
}
