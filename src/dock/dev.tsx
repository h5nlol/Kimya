// Standalone dev route for testing DockPanel and running the redock hard gate
// Accessible at http://localhost:5179/dock-dev or ?dock-dev=1

import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../theme.css';
import type { Doc } from '../types';
import { smilesToDoc } from '../chem/rdkit';
import { DockPanel } from './DockPanel';
import { PDB_1HSG } from './fixtures/1hsg';
import type { DockingAtom, DockingPose, DockResult } from './types';
import { extractLigandFromPdb, pdbToReceptorPdbqt } from './prep';
import { parseProteinAtoms } from './prep';
import { runDocking } from './runner';

const INDINAVIR_SMILES =
  'CC(C)(C)NC(=O)[C@@H]1C[N@@](CC[N@]1C[C@H](C[C@@H](Cc2ccccc2)C(=O)N[C@H]3c4ccccc4C[C@H]3O)O)Cc5cccnc5';

declare global {
  interface Window {
    __dockGateResult?: {
      status: 'PENDING' | 'PASS' | 'FAIL';
      rmsd: number;
      affinity: number;
      durationMs: number;
      error?: string;
    };
  }
}

function DockDevApp() {
  const [doc, setDoc] = useState<Doc>({ atoms: [], bonds: [], nextId: 1 });
  const [selectedPose, setSelectedPose] = useState<DockingPose | null>(null);
  const [displayedAtoms, setDisplayedAtoms] = useState<DockingAtom[]>([]);
  const [dockResult, setDockResult] = useState<DockResult | null>(null);
  const [gateStatus, setGateStatus] = useState<string>('Ready to test');
  const [gateRunning, setGateRunning] = useState(false);
  const [gateProgress, setGateProgress] = useState<number>(0);

  // Initialize indinavir Doc
  useEffect(() => {
    smilesToDoc(INDINAVIR_SMILES)
      .then(({ doc: d }) => setDoc(d))
      .catch((e) => console.error('Failed to parse indinavir SMILES:', e));
  }, []);

  // Update displayed atoms when pose changes
  useEffect(() => {
    if (selectedPose) {
      setDisplayedAtoms(selectedPose.atoms);
    }
  }, [selectedPose]);

  // Automated Hard Gate Runner: Redock indinavir into 1HSG on Standard profile
  const runHardGate = async () => {
    setGateRunning(true);
    setGateStatus('Preparing 1HSG receptor and indinavir ligand…');
    setGateProgress(0);
    window.__dockGateResult = { status: 'PENDING', rmsd: -1, affinity: 0, durationMs: 0 };

    try {
      const startTime = performance.now();

      // 1. Extract MK1 ligand from 1HSG
      const ext = extractLigandFromPdb(PDB_1HSG, 'MK1');

      // 2. Prepare Receptor PDBQT
      const rec = pdbToReceptorPdbqt(PDB_1HSG, ext.box, 12.0);
      const allAtoms = parseProteinAtoms(PDB_1HSG);

      setGateStatus('Running Webina (Vina 1.2.3 WASM, exhaustiveness 8)…');

      // 3. Launch Standard profile docking
      const handle = runDocking(
        rec.pdbqt,
        ext.ligandPdbqt,
        ext.box,
        'standard',
        allAtoms,
        ext.crystalAtoms,
        (p) => {
          setGateProgress(p.percent);
          setGateStatus(`Docking… ${p.percent}%`);
        }
      );

      const res = await handle.promise;
      const durationMs = Math.round(performance.now() - startTime);
      const topPose = res.poses[0];
      const rmsd = topPose?.rmsdToCrystal ?? 999;
      const affinity = topPose?.affinityKcalMol ?? 0;
      const pass = rmsd <= 2.5;

      const summary = `Redock Gate: ${pass ? 'PASS' : 'FAIL'} — Top Pose RMSD = ${rmsd.toFixed(2)} Å (Gate ≤ 2.5 Å), Affinity = ${affinity.toFixed(1)} kcal/mol, Time = ${(durationMs / 1000).toFixed(1)}s`;
      setGateStatus(summary);
      setGateRunning(false);
      setDockResult(res);

      window.__dockGateResult = {
        status: pass ? 'PASS' : 'FAIL',
        rmsd,
        affinity,
        durationMs,
      };

      if (topPose) {
        setSelectedPose(topPose);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setGateStatus(`Gate Failed with error: ${msg}`);
      setGateRunning(false);
      window.__dockGateResult = {
        status: 'FAIL',
        rmsd: -1,
        affinity: 0,
        durationMs: 0,
        error: msg,
      };
    }
  };

  return (
    <div style={{ display: 'flex', height: '100vh', width: '100vw', overflow: 'hidden', background: 'var(--bg)', color: 'var(--text)' }}>
      {/* Left / Center: 3D Stage / Pose Inspection */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', borderRight: '1px solid var(--border)', overflow: 'hidden' }}>
        <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16 }}>Docking Dev Testbench (1HSG + MK1 Indinavir)</h2>
            <div style={{ fontSize: 12, color: 'var(--text-2)' }}>Standalone route for testing Webina WASM runner and redock gate</div>
          </div>
          <div>
            <button
              id="btn-run-gate"
              type="button"
              className="dock-btn-primary"
              onClick={runHardGate}
              disabled={gateRunning}
              style={{ padding: '6px 12px' }}
            >
              {gateRunning ? 'Running Gate…' : 'Run Redock Hard Gate'}
            </button>
          </div>
        </div>

        {/* Gate Status Banner */}
        <div
          id="gate-status-banner"
          style={{
            padding: '10px 16px',
            background: 'var(--surface-2)',
            borderBottom: '1px solid var(--border)',
            fontSize: 13,
            fontWeight: 500,
          }}
        >
          {gateStatus}
          {gateRunning && (
            <div style={{ marginTop: 6, height: 4, background: 'var(--border)', borderRadius: 2, overflow: 'hidden' }}>
              <div style={{ height: '100%', width: `${gateProgress}%`, background: 'var(--accent)' }} />
            </div>
          )}
        </div>

        {/* 3D Pose Atoms View / Inspection */}
        <div style={{ flex: 1, padding: 16, overflowY: 'auto' }}>
          <div style={{ marginBottom: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontWeight: 600 }}>Active Pose Display ({displayedAtoms.length} atoms)</span>
            {selectedPose && (
              <span style={{ fontSize: 13, color: 'var(--accent)' }}>
                Affinity: {selectedPose.affinityKcalMol} kcal/mol | Crystal RMSD: {selectedPose.rmsdToCrystal?.toFixed(2) ?? 'N/A'} Å
              </span>
            )}
          </div>

          {displayedAtoms.length === 0 ? (
            <div style={{ color: 'var(--text-2)', fontSize: 13 }}>
              Run docking or the Hard Gate to view docked poses.
            </div>
          ) : (
            <div style={{ maxHeight: 'calc(100vh - 200px)', overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 4, background: 'var(--surface)' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, fontFamily: 'monospace' }}>
                <thead>
                  <tr style={{ background: 'var(--surface-2)', textAlign: 'left' }}>
                    <th style={{ padding: '6px 8px' }}>#</th>
                    <th style={{ padding: '6px 8px' }}>Atom</th>
                    <th style={{ padding: '6px 8px' }}>Type</th>
                    <th style={{ padding: '6px 8px' }}>X</th>
                    <th style={{ padding: '6px 8px' }}>Y</th>
                    <th style={{ padding: '6px 8px' }}>Z</th>
                  </tr>
                </thead>
                <tbody>
                  {displayedAtoms.slice(0, 30).map((a, i) => (
                    <tr key={i} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: '4px 8px' }}>{a.serial}</td>
                      <td style={{ padding: '4px 8px' }}>{a.name}</td>
                      <td style={{ padding: '4px 8px' }}>{a.adType}</td>
                      <td style={{ padding: '4px 8px' }}>{a.x.toFixed(3)}</td>
                      <td style={{ padding: '4px 8px' }}>{a.y.toFixed(3)}</td>
                      <td style={{ padding: '4px 8px' }}>{a.z.toFixed(3)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Right Sidebar: DockPanel */}
      <div style={{ width: 380, overflowY: 'auto', background: 'var(--surface)' }}>
        <DockPanel
          doc={doc}
          structure={{ text: PDB_1HSG, format: 'pdb' }}
          coCrystalLigand="MK1"
          externalResult={dockResult}
          onSelectPose={(p) => setSelectedPose(p)}
          onShowEntry={(atoms) => setDisplayedAtoms(atoms)}
        />
      </div>
    </div>
  );
}

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(<DockDevApp />);
}
