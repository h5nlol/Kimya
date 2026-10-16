// Main-thread runner for docking jobs
// Spawns dock.worker.ts, handles progress, cancellation, and parses results into DockResult.

import type {
  DockingAtom,
  DockingBox,
  DockProfile,
  DockProgress,
  DockResult,
  VinaWorkerMsgIn,
  VinaWorkerMsgOut,
} from './types';
import type { InputAtom } from './templates';
import { parseVinaOutput } from './results';
import { findHBonds, findInteractingResidues } from './interactions';

export interface DockRunnerHandle {
  promise: Promise<DockResult>;
  cancel: () => void;
}

/**
 * Execute molecular docking in a background Web Worker.
 */
export function runDocking(
  receptorPdbqt: string,
  ligandPdbqt: string,
  box: DockingBox,
  profile: DockProfile,
  receptorAtoms: InputAtom[],
  crystalAtoms?: DockingAtom[],
  onProgress?: (progress: DockProgress) => void,
  cpu?: number,
  seed?: number
): DockRunnerHandle {
  let worker: Worker | null = new Worker(
    new URL('./dock.worker.ts', import.meta.url),
    { type: 'module' }
  );

  let isCancelled = false;

  const cancel = () => {
    if (worker) {
      isCancelled = true;
      try {
        worker.postMessage({ type: 'CANCEL' } satisfies VinaWorkerMsgIn);
      } catch {
        // ignore
      }
      worker.terminate();
      worker = null;
    }
  };

  const promise = new Promise<DockResult>((resolve, reject) => {
    if (!worker) {
      reject(new Error('Docking worker failed to initialize'));
      return;
    }

    worker.onmessage = (e: MessageEvent<VinaWorkerMsgOut>) => {
      const msg = e.data;
      if (isCancelled) return;

      if (msg.type === 'PROGRESS') {
        onProgress?.({
          percent: msg.percent,
          stars: msg.stars,
          text: msg.text,
        });
      } else if (msg.type === 'DONE') {
        try {
          const poses = parseVinaOutput(msg.outPdbqt, crystalAtoms);
          const topPose = poses[0];
          const topAtoms = topPose ? topPose.atoms : [];

          const interactingResidues = findInteractingResidues(receptorAtoms, topAtoms, 4.0);
          const hBonds = findHBonds(receptorAtoms, topAtoms);

          resolve({
            poses,
            interactingResidues,
            hBonds,
            stdout: msg.stdout,
            stderr: msg.stderr,
            durationMs: msg.durationMs,
            box,
            profile,
          });
        } catch (err) {
          reject(err);
        } finally {
          worker?.terminate();
          worker = null;
        }
      } else if (msg.type === 'ERROR') {
        worker?.terminate();
        worker = null;
        reject(new Error(msg.error));
      }
    };

    worker.onerror = (err) => {
      console.error('Worker onerror:', err.message, err.filename, err.lineno, err);
      if (isCancelled) return;
      worker?.terminate();
      worker = null;
      const detail = err.message || (err.filename ? `${err.filename}:${err.lineno}` : 'unknown worker error');
      reject(new Error(`Worker execution error: ${detail}`));
    };

    worker.postMessage({
      type: 'START_DOCK',
      receptorPdbqt,
      ligandPdbqt,
      box,
      profile,
      cpu,
      seed,
    } satisfies VinaWorkerMsgIn);
  });

  return { promise, cancel };
}
