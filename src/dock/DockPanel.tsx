/**
 * DockPanel component for Kimya (browser-based ChemSketch-style editor).
 * AutoDock Vina 1.2.3 WebAssembly (Webina 1.0.5) client-side molecular docking.
 *
 * Props:
 * @param doc - Current Doc from the 2D sketcher canvas
 * @param structure - The loaded protein structure text and format ({ text: string; format?: 'pdb' | 'cif' | 'mmcif' }) or null
 * @param coCrystalLigand - Optional ID of the co-crystallized ligand (e.g. 'MK1')
 * @param onSelectPose - Callback when a docking pose is selected (passes DockingPose or null)
 * @param onShowEntry - Callback for the 2-second entry illustration animation
 * @param phone - Optional flag for mobile viewport (<= 767px)
 */

import { useEffect, useRef, useState } from 'react';
import {
  Play,
  RotateCcw,
  Square,
  AlertTriangle,
  HelpCircle,
  ChevronDown,
  ChevronRight,
  Info,
} from 'lucide-react';
import type { Doc } from '../types';
import type {
  DockingAtom,
  DockingBox,
  DockingPose,
  DockProfile,
  DockProgress,
  DockResult,
} from './types';
import {
  computeDockingBox,
  docToLigandPdbqt,
  extractLigandFromPdb,
  parseProteinAtoms,
  pdbToReceptorPdbqt,
} from './prep';
import { type DockRunnerHandle, runDocking } from './runner';
import {
  ENTRY_ANIMATION_DURATION_MS,
  ENTRY_ILLUSTRATION_LABEL,
  interpolateEntryPose,
} from './entry';

export type DockPanelProps = {
  doc: Doc;
  structure: { text: string; format?: 'pdb' | 'cif' | 'mmcif' } | null;
  coCrystalLigand?: string;
  onSelectPose?: (pose: DockingPose | null) => void;
  onShowEntry?: (atoms: DockingAtom[]) => void;
  phone?: boolean;
  externalResult?: DockResult | null;
};

export function DockPanel({
  doc,
  structure,
  coCrystalLigand,
  onSelectPose,
  onShowEntry,
  phone = false,
  externalResult,
}: DockPanelProps) {
  const isPhone = phone || (typeof window !== 'undefined' && (window.innerWidth <= 767 || window.matchMedia('(max-width: 767px)').matches));
  // Mobile uses Quick profile by default per SPEC D7
  const [profile, setProfile] = useState<DockProfile>(isPhone ? 'quick' : 'standard');
  const [ligandSource, setLigandSource] = useState<'drawn' | 'crystal'>('drawn');

  // Docking box coordinates
  const [box, setBox] = useState<DockingBox>({
    center: [0, 0, 0],
    size: [20, 20, 20],
  });
  const [boxCustomized, setBoxCustomized] = useState(false);

  // Runner state
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<DockProgress>({
    percent: 0,
    stars: 0,
    text: '',
  });
  const [result, setResult] = useState<DockResult | null>(externalResult ?? null);

  useEffect(() => {
    if (externalResult !== undefined) {
      setResult(externalResult);
    }
  }, [externalResult]);
  const [selectedPoseIdx, setSelectedPoseIdx] = useState(0);
  const [error, setError] = useState<string | null>(null);

  // Details accordion
  const [showBoxDetails, setShowBoxDetails] = useState(false);
  const [showHBonds, setShowHBonds] = useState(true);
  const [showContacts, setShowContacts] = useState(true);

  // Entry animation illustration state
  const [illustrationActive, setIllustrationActive] = useState(false);
  const [entryProgress, setEntryProgress] = useState(0);

  const runnerRef = useRef<DockRunnerHandle | null>(null);
  const crystalAtomsRef = useRef<DockingAtom[]>([]);
  const animFrameRef = useRef<number | null>(null);

  // Initialize or update box when structure or co-crystal ligand changes
  useEffect(() => {
    if (!structure?.text || boxCustomized) return;
    try {
      const ligId = coCrystalLigand || 'MK1';
      const extracted = extractLigandFromPdb(structure.text, ligId);
      setBox(extracted.box);
      crystalAtomsRef.current = extracted.crystalAtoms;
      if (coCrystalLigand) {
        setLigandSource('crystal');
      }
    } catch {
      // If ligand not found, calculate box from all atoms or keep default
      const atoms = parseProteinAtoms(structure.text);
      if (atoms.length > 0) {
        setBox(computeDockingBox(atoms.slice(0, 50), 4.5));
      }
    }
  }, [structure, coCrystalLigand, boxCustomized]);

  // Clean up worker and animation on unmount
  useEffect(() => {
    return () => {
      if (runnerRef.current) {
        runnerRef.current.cancel();
      }
      if (animFrameRef.current) {
        cancelAnimationFrame(animFrameRef.current);
      }
    };
  }, []);

  // Handle pose selection
  const handleSelectPose = (idx: number) => {
    setSelectedPoseIdx(idx);
    if (result && result.poses[idx]) {
      onSelectPose?.(result.poses[idx]);
    }
  };

  // Start docking execution
  const handleStartDock = async () => {
    if (!structure?.text) {
      setError('Please load a protein structure first.');
      return;
    }

    setError(null);
    setRunning(true);
    setProgress({ percent: 0, stars: 0, text: 'Preparing structure files…' });
    setIllustrationActive(false);

    try {
      // 1. Prepare Receptor PDBQT (protein chains, polar H added, cropped to 12 Å)
      const recPrep = pdbToReceptorPdbqt(structure.text, box, 12.0);
      const allProteinAtoms = parseProteinAtoms(structure.text);

      // 2. Prepare Ligand PDBQT
      let ligandPdbqt = '';
      let refCrystalAtoms: DockingAtom[] | undefined = undefined;

      if ((ligandSource === 'crystal' || doc.atoms.length === 0) && coCrystalLigand) {
        const ext = extractLigandFromPdb(structure.text, coCrystalLigand);
        ligandPdbqt = ext.ligandPdbqt;
        refCrystalAtoms = ext.crystalAtoms;
        crystalAtomsRef.current = ext.crystalAtoms;
      } else {
        const ligPrep = await docToLigandPdbqt(doc);
        ligandPdbqt = ligPrep.ligandPdbqt;
        if (crystalAtomsRef.current.length > 0) {
          refCrystalAtoms = crystalAtomsRef.current;
        }
      }

      // 3. Launch docking worker
      const handle = runDocking(
        recPrep.pdbqt,
        ligandPdbqt,
        box,
        profile,
        allProteinAtoms,
        refCrystalAtoms,
        (prog) => setProgress(prog)
      );

      runnerRef.current = handle;
      const res = await handle.promise;

      setResult(res);
      setSelectedPoseIdx(0);
      setRunning(false);
      runnerRef.current = null;

      if (res.poses[0]) {
        onSelectPose?.(res.poses[0]);
      }
    } catch (err) {
      setRunning(false);
      runnerRef.current = null;
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  // Cancel docking execution
  const handleCancel = () => {
    if (runnerRef.current) {
      runnerRef.current.cancel();
      runnerRef.current = null;
    }
    setRunning(false);
    setProgress({ percent: 0, stars: 0, text: 'Cancelled' });
  };

  // Show entry illustration animation (2 seconds, never autoplays)
  const handlePlayEntry = () => {
    if (!result || !result.poses[selectedPoseIdx]) return;
    const finalAtoms = result.poses[selectedPoseIdx].atoms;

    setIllustrationActive(true);
    setEntryProgress(0);

    const startTime = performance.now();

    const frame = (now: number) => {
      const elapsed = now - startTime;
      const p = Math.min(1.0, elapsed / ENTRY_ANIMATION_DURATION_MS);
      setEntryProgress(p);

      const frameAtoms = interpolateEntryPose(finalAtoms, box, p);
      onShowEntry?.(frameAtoms);

      if (p < 1.0) {
        animFrameRef.current = requestAnimationFrame(frame);
      } else {
        animFrameRef.current = null;
      }
    };

    animFrameRef.current = requestAnimationFrame(frame);
  };

  const selectedPose = result?.poses[selectedPoseIdx];

  return (
    <div className="dock-panel">
      {/* Panel Header */}
      <div className="dock-header">
        <h3 className="dock-title">Molecular Docking</h3>
        <span className="dock-badge">Webina 1.0.5</span>
      </div>

      {/* Phone Warning */}
      {isPhone && (
        <div className="dock-alert dock-alert-warning" role="alert">
          <AlertTriangle size={15} aria-hidden />
          <span>Docking on a phone can take minutes and use a lot of battery.</span>
        </div>
      )}

      {/* Profile & Source Controls */}
      <div className="dock-section">
        <div className="dock-row">
          <label className="dock-label" htmlFor="dock-profile-select">Profile:</label>
          <div className="dock-toggle-group" id="dock-profile-select">
            <button
              type="button"
              className={`dock-toggle-btn ${profile === 'quick' ? 'active' : ''}`}
              onClick={() => setProfile('quick')}
              disabled={running}
            >
              Quick (exh 2)
            </button>
            <button
              type="button"
              className={`dock-toggle-btn ${profile === 'standard' ? 'active' : ''}`}
              onClick={() => setProfile('standard')}
              disabled={running}
            >
              Standard (exh 8)
            </button>
          </div>
        </div>

        {coCrystalLigand && (
          <div className="dock-row">
            <label className="dock-label">Ligand:</label>
            <div className="dock-toggle-group">
              <button
                type="button"
                className={`dock-toggle-btn ${ligandSource === 'drawn' ? 'active' : ''}`}
                onClick={() => setLigandSource('drawn')}
                disabled={running}
              >
                Drawn Molecule
              </button>
              <button
                type="button"
                className={`dock-toggle-btn ${ligandSource === 'crystal' ? 'active' : ''}`}
                onClick={() => setLigandSource('crystal')}
                disabled={running}
              >
                Redock {coCrystalLigand}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Grid Box Accordion */}
      <div className="dock-section">
        <button
          type="button"
          className="dock-accordion-header"
          onClick={() => setShowBoxDetails(!showBoxDetails)}
        >
          {showBoxDetails ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <span>Binding Box (Å)</span>
          <span className="dock-box-summary">
            [{box.size[0]} × {box.size[1]} × {box.size[2]}]
          </span>
        </button>

        {showBoxDetails && (
          <div className="dock-box-editor">
            <div className="dock-grid-3">
              <div>
                <label className="dock-sublabel">Center X</label>
                <input
                  type="number"
                  step="0.5"
                  className="dock-input"
                  value={box.center[0]}
                  onChange={(e) => {
                    setBoxCustomized(true);
                    setBox({ ...box, center: [parseFloat(e.target.value) || 0, box.center[1], box.center[2]] });
                  }}
                  disabled={running}
                />
              </div>
              <div>
                <label className="dock-sublabel">Center Y</label>
                <input
                  type="number"
                  step="0.5"
                  className="dock-input"
                  value={box.center[1]}
                  onChange={(e) => {
                    setBoxCustomized(true);
                    setBox({ ...box, center: [box.center[0], parseFloat(e.target.value) || 0, box.center[2]] });
                  }}
                  disabled={running}
                />
              </div>
              <div>
                <label className="dock-sublabel">Center Z</label>
                <input
                  type="number"
                  step="0.5"
                  className="dock-input"
                  value={box.center[2]}
                  onChange={(e) => {
                    setBoxCustomized(true);
                    setBox({ ...box, center: [box.center[0], box.center[1], parseFloat(e.target.value) || 0] });
                  }}
                  disabled={running}
                />
              </div>
            </div>

            <div className="dock-grid-3">
              <div>
                <label className="dock-sublabel">Size X</label>
                <input
                  type="number"
                  step="1"
                  min="16"
                  max="26"
                  className="dock-input"
                  value={box.size[0]}
                  onChange={(e) => {
                    setBoxCustomized(true);
                    setBox({ ...box, size: [parseFloat(e.target.value) || 20, box.size[1], box.size[2]] });
                  }}
                  disabled={running}
                />
              </div>
              <div>
                <label className="dock-sublabel">Size Y</label>
                <input
                  type="number"
                  step="1"
                  min="16"
                  max="26"
                  className="dock-input"
                  value={box.size[1]}
                  onChange={(e) => {
                    setBoxCustomized(true);
                    setBox({ ...box, size: [box.size[0], parseFloat(e.target.value) || 20, box.size[2]] });
                  }}
                  disabled={running}
                />
              </div>
              <div>
                <label className="dock-sublabel">Size Z</label>
                <input
                  type="number"
                  step="1"
                  min="16"
                  max="26"
                  className="dock-input"
                  value={box.size[2]}
                  onChange={(e) => {
                    setBoxCustomized(true);
                    setBox({ ...box, size: [box.size[0], box.size[1], parseFloat(e.target.value) || 20] });
                  }}
                  disabled={running}
                />
              </div>
            </div>
            <div className="dock-hint">Padding 4.5 Å per face, clamped to 16–26 Å</div>
          </div>
        )}
      </div>

      {/* Action / Progress Bar */}
      <div className="dock-section dock-actions">
        {!running ? (
          <button
            type="button"
            className="dock-btn-primary"
            onClick={handleStartDock}
            disabled={!structure?.text}
          >
            <Play size={15} />
            <span>Start Docking</span>
          </button>
        ) : (
          <button
            type="button"
            className="dock-btn-danger"
            onClick={handleCancel}
          >
            <Square size={14} />
            <span>Cancel</span>
          </button>
        )}

        {running && (
          <div className="dock-progress-wrap">
            <div className="dock-progress-bar-bg">
              <div
                className="dock-progress-bar-fill"
                style={{ width: `${Math.max(5, progress.percent)}%` }}
              />
            </div>
            <div className="dock-progress-text">{progress.text || `Docking… ${progress.percent}%`}</div>
          </div>
        )}

        {error && (
          <div className="dock-alert dock-alert-error" role="alert">
            <AlertTriangle size={15} />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* Entry Illustration Banner */}
      {illustrationActive && (
        <div className="dock-illustration-banner" role="status">
          <Info size={14} />
          <span>{ENTRY_ILLUSTRATION_LABEL}</span>
        </div>
      )}

      {/* Results Section */}
      {result && result.poses.length > 0 && (
        <div className="dock-section dock-results">
          <div className="dock-results-header">
            <h4 className="dock-subtitle">Poses ({result.poses.length})</h4>
            <span className="dock-duration">{(result.durationMs / 1000).toFixed(1)}s</span>
          </div>

          <div className="dock-note">
            Vina score: an estimate, not a measured binding constant.
          </div>

          {/* Pose Table */}
          <table className="dock-table">
            <thead>
              <tr>
                <th>Mode</th>
                <th>Affinity (kcal/mol)</th>
                <th>RMSD (l.b.)</th>
                <th>RMSD (u.b.)</th>
                {result.poses[0]?.rmsdToCrystal !== undefined && <th>Crystal RMSD</th>}
              </tr>
            </thead>
            <tbody>
              {result.poses.map((p, idx) => (
                <tr
                  key={p.mode}
                  className={`dock-row-selectable ${selectedPoseIdx === idx ? 'selected' : ''}`}
                  onClick={() => handleSelectPose(idx)}
                >
                  <td className="dock-cell-mode">#{p.mode}</td>
                  <td className="dock-cell-affinity">{p.affinityKcalMol.toFixed(1)}</td>
                  <td>{p.rmsdLowerBound.toFixed(2)}</td>
                  <td>{p.rmsdUpperBound.toFixed(2)}</td>
                  {p.rmsdToCrystal !== undefined && (
                    <td className={`dock-cell-crystal ${p.rmsdToCrystal <= 2.5 ? 'pass' : ''}`}>
                      {p.rmsdToCrystal.toFixed(2)} Å
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>

          {/* Show entry (illustration) button */}
          <div className="dock-entry-controls">
            <button
              type="button"
              className="dock-btn-secondary"
              onClick={handlePlayEntry}
              title="Show 2-second entry interpolation into binding pocket"
            >
              {illustrationActive && entryProgress < 1.0 ? <RotateCcw size={14} /> : <Play size={14} />}
              <span>Show entry (illustration)</span>
            </button>
          </div>

          {/* Hydrogen Bonds */}
          {result.hBonds && (
            <div className="dock-subblock">
              <button
                type="button"
                className="dock-accordion-header"
                onClick={() => setShowHBonds(!showHBonds)}
              >
                {showHBonds ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                <span>H-Bonds ({result.hBonds.length})</span>
              </button>
              {showHBonds && (
                <div className="dock-hbonds-list">
                  {result.hBonds.length === 0 ? (
                    <div className="dock-muted">No hydrogen bonds detected under 3.5 Å / 120°</div>
                  ) : (
                    result.hBonds.map((hb, i) => (
                      <div key={i} className="dock-hbond-item">
                        <span className="dock-hbond-donor">{hb.donorRes}:{hb.donorAtom}</span>
                        <span className="dock-hbond-arrow">→</span>
                        <span className="dock-hbond-acceptor">{hb.acceptorRes}:{hb.acceptorAtom}</span>
                        <span className="dock-hbond-metrics">{hb.distance} Å ({hb.angle}°)</span>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}

          {/* Interacting Residues */}
          {result.interactingResidues && (
            <div className="dock-subblock">
              <button
                type="button"
                className="dock-accordion-header"
                onClick={() => setShowContacts(!showContacts)}
              >
                {showContacts ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                <span>Interacting Residues within 4 Å ({result.interactingResidues.length})</span>
              </button>
              {showContacts && (
                <div className="dock-contacts-chips">
                  {result.interactingResidues.map((r, i) => (
                    <span key={i} className="dock-chip" title={`Min distance: ${r.minDistance} Å`}>
                      {r.label} <small>({r.minDistance}Å)</small>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Assumptions note */}
      <div className="dock-footer-note">
        Receptor polar hydrogens added at physiological pH ≈ 7.4 (Asp/Glu deprotonated, His as HIE).
      </div>
    </div>
  );
}
