// Webina Web Worker runner (AutoDock Vina 1.2.3 WASM)
// Runs in background worker with progress reporting via Vina stdout asterisks / percentages.

import type { VinaWorkerMsgIn, VinaWorkerMsgOut } from './types';

let currentJobAborted = false;

self.onmessage = async (e: MessageEvent<VinaWorkerMsgIn>) => {
  const msg = e.data;
  if (msg.type === 'CANCEL') {
    currentJobAborted = true;
    return;
  }

  if (msg.type !== 'START_DOCK') return;
  currentJobAborted = false;
  const startTime = performance.now();

  const { receptorPdbqt, ligandPdbqt, box, profile, cpu, seed } = msg;

  const exhaustiveness = profile === 'quick' ? 2 : 8;
  const hwThreads = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4;
  const numThreads = cpu ?? (profile === 'quick' ? Math.min(2, hwThreads) : Math.min(8, Math.max(2, hwThreads)));

  try {
    let stdOut = '';
    let stdErr = '';
    let lastPercent = 0;
    let starCount = 0;
    let initializedFS: any = null;

    // Report initial progress
    self.postMessage({
      type: 'PROGRESS',
      percent: 0,
      stars: 0,
      text: 'Initializing Webina engine…',
    } satisfies VinaWorkerMsgOut);

    // Lazy load vendored Webina 1.0.5 module via runtime URL to avoid Vite import-analysis errors
    const origin = typeof self !== 'undefined' && self.location ? self.location.origin : '';
    const scriptUrl = `${origin}/vendor/webina/vina.1.0.5.js`;
    const webinaModLoader = (await import(/* @vite-ignore */ scriptUrl)).default;

    let outPdbqt = '';
    let exitCode = 0;

    const exitPromise = new Promise<void>((resolve, reject) => {
      // Create Webina module
      webinaModLoader({
        noInitialRun: true,
        locateFile: (path: string) => `${origin}/vendor/webina/${path}`,
        mainScriptUrlOrBlob: scriptUrl,
        preRun: [
          (This: any) => {
            initializedFS = This.FS;
            This.FS.writeFile('/receptor.pdbqt', receptorPdbqt);
            This.FS.writeFile('/ligand.pdbqt', ligandPdbqt);
          },
        ],
        print: (text: string) => {
          stdOut += text + '\n';
          if (currentJobAborted) return;

          const starsInLine = (text.match(/\*/g) || []).length;
          if (starsInLine > 0) {
            starCount += starsInLine;
            const pct = Math.min(100, Math.round((starCount / 50) * 100));
            if (pct !== lastPercent) {
              lastPercent = pct;
              self.postMessage({
                type: 'PROGRESS',
                percent: pct,
                stars: starCount,
                text: `Docking… ${pct}%`,
              } satisfies VinaWorkerMsgOut);
            }
          } else {
            const pctMatch = text.match(/(\d+)%/);
            if (pctMatch) {
              const pct = parseInt(pctMatch[1], 10);
              if (pct !== lastPercent) {
                lastPercent = pct;
                self.postMessage({
                  type: 'PROGRESS',
                  percent: pct,
                  stars: starCount,
                  text: `Docking… ${pct}%`,
                } satisfies VinaWorkerMsgOut);
              }
            }
          }
        },
        printErr: (text: string) => {
          stdErr += text + '\n';
        },
        onExit: (code: number) => {
          exitCode = code;
          try {
            if (initializedFS) {
              outPdbqt = initializedFS.readFile('/ligand_out.pdbqt', { encoding: 'utf8' });
            }
            resolve();
          } catch (e) {
            if (code !== 0 || !outPdbqt) {
              reject(new Error(`Vina failed (exit code ${code}): ${stdErr || stdOut || String(e)}`));
            } else {
              resolve();
            }
          }
        },
      }).then((mod: any) => {
        if (currentJobAborted) return;

        // Command line arguments for AutoDock Vina
        const cmdArgs: string[] = [
          '--receptor', '/receptor.pdbqt',
          '--ligand', '/ligand.pdbqt',
          '--out', '/ligand_out.pdbqt',
          '--center_x', box.center[0].toFixed(3),
          '--center_y', box.center[1].toFixed(3),
          '--center_z', box.center[2].toFixed(3),
          '--size_x', box.size[0].toFixed(1),
          '--size_y', box.size[1].toFixed(1),
          '--size_z', box.size[2].toFixed(1),
          '--exhaustiveness', String(exhaustiveness),
          '--num_modes', '9',
          '--energy_range', '3',
        ];

        if (numThreads > 0) {
          cmdArgs.push('--cpu', String(numThreads));
        }
        if (seed !== undefined) {
          cmdArgs.push('--seed', String(seed));
        }

        try {
          mod.callMain(cmdArgs);
        } catch (e: any) {
          // Emscripten exits by throwing ExitStatus(0) or ExitStatus(code)
          if (e && (e.name === 'ExitStatus' || 'status' in e)) {
            // Normal exit mechanism in Emscripten
            return;
          }
          reject(e);
        }
      }).catch(reject);
    });

    await exitPromise;

    if (currentJobAborted) return;

    if (!outPdbqt) {
      throw new Error(`Docking did not produce output poses. stderr: ${stdErr}`);
    }

    const durationMs = Math.round(performance.now() - startTime);

    self.postMessage({
      type: 'DONE',
      outPdbqt,
      stdout: stdOut,
      stderr: stdErr,
      durationMs,
    } satisfies VinaWorkerMsgOut);
  } catch (err) {
    if (currentJobAborted) return;
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[dock.worker error]', msg);
    self.postMessage({
      type: 'ERROR',
      error: msg,
    } satisfies VinaWorkerMsgOut);
  }
};
