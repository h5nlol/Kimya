// Docking worker: runs Webina 1.0.5 (AutoDock Vina 1.2.3 WASM) off the main thread.
// The engine is vendored in public/vendor/webina and imported at run time, so it is only fetched the first time docking is used.
// Cancelling = the caller terminates this worker; the browser then also terminates the engine's pthread workers.
import { assertVinaTypes } from './prep';
import type { VinaWorkerMsgIn, VinaWorkerMsgOut } from './types';

const STARS = 51; // Vina draws a 51-character progress bar
const post = (m: VinaWorkerMsgOut) => self.postMessage(m);

/** Threads: Quick = at most 2 (phones), Standard = up to 8. `cpu` overrides (tests). */
function threadsFor(profile: 'quick' | 'standard', cpu?: number): number {
  const hw = navigator.hardwareConcurrency || 4;
  return Math.max(1, cpu ?? (profile === 'quick' ? Math.min(2, hw) : Math.min(8, hw)));
}

type Emscripten = { FS: { writeFile(p: string, d: string): void; readFile(p: string, o: { encoding: 'utf8' }): string } };

self.onmessage = async (e: MessageEvent<VinaWorkerMsgIn>) => {
  const msg = e.data;
  if (msg.type !== 'START_DOCK') return;
  const { receptorPdbqt, ligandPdbqt, box, profile, seed } = msg;
  const started = performance.now();
  const threads = threadsFor(profile, msg.cpu);
  try {
    assertVinaTypes(receptorPdbqt, 'Receptor');
    assertVinaTypes(ligandPdbqt, 'Ligand');
    post({ type: 'PROGRESS', percent: 0, text: 'Starting the docking engine…' });

    const base = new URL(import.meta.env.BASE_URL + 'vendor/webina/', self.location.href).href;
    const loader = (await import(/* @vite-ignore */ base + 'vina.1.0.5.js')).default;

    let fs: Emscripten['FS'] | null = null;
    let stars = 0;
    let errText = '';

    const outPdbqt = await new Promise<string>((resolve, reject) => {
      loader({
        noInitialRun: true,
        locateFile: (p: string) => base + p,
        mainScriptUrlOrBlob: base + 'vina.1.0.5.js',
        preRun: [
          (M: Emscripten) => {
            fs = M.FS;
            M.FS.writeFile('/receptor.pdbqt', receptorPdbqt);
            M.FS.writeFile('/ligand.pdbqt', ligandPdbqt);
          },
        ],
        // per-character stdout: Emscripten's line-buffered print() would deliver the whole star bar only at the very end
        stdout: (c: number) => {
          if ((c & 255) !== 42) return;
          stars = Math.min(STARS, stars + 1);
          const percent = Math.round((stars / STARS) * 100);
          post({ type: 'PROGRESS', percent, text: `Docking… ${percent}%` });
        },
        print: (t: string) => {
          if (t.startsWith('Computing Vina grid')) post({ type: 'PROGRESS', percent: 0, text: 'Computing the scoring grid…' });
        },
        printErr: (t: string) => {
          errText += t + '\n';
          // an engine thread that throws never lets main() return, so surface it instead of hanging
          if (/worker sent an error|Aborted|RuntimeError/i.test(t)) reject(new Error(`The docking engine crashed. ${errText.trim().slice(-300)}`));
        },
        onExit: (code: number) => {
          try {
            resolve(fs!.readFile('/ligand_out.pdbqt', { encoding: 'utf8' }));
          } catch {
            reject(new Error(`Docking produced no poses (exit code ${code}). ${errText.trim().slice(-300)}`));
          }
        },
      }).then((mod: { callMain(a: string[]): void }) => {
        const args = [
          '--receptor', '/receptor.pdbqt', '--ligand', '/ligand.pdbqt', '--out', '/ligand_out.pdbqt',
          '--center_x', box.center[0].toFixed(3), '--center_y', box.center[1].toFixed(3), '--center_z', box.center[2].toFixed(3),
          '--size_x', box.size[0].toFixed(1), '--size_y', box.size[1].toFixed(1), '--size_z', box.size[2].toFixed(1),
          '--exhaustiveness', String(profile === 'quick' ? 2 : 8), '--num_modes', '9', '--energy_range', '3', '--cpu', String(threads),
        ];
        if (seed !== undefined) args.push('--seed', String(seed));
        try {
          mod.callMain(args);
        } catch (err) {
          // Emscripten reports a normal exit by throwing ExitStatus
          if (!(err && typeof err === 'object' && 'status' in err)) reject(err);
        }
      }, reject);
    });

    post({ type: 'DONE', outPdbqt, durationMs: Math.round(performance.now() - started), threads });
  } catch (err) {
    post({ type: 'ERROR', error: err instanceof Error ? err.message : String(err) });
  }
};
