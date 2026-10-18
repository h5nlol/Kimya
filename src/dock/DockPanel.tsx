/**
 * DockPanel: dock the drawn molecule into the loaded protein structure with AutoDock Vina 1.2.3 (Webina 1.0.5 WASM, in a Web Worker).
 *
 * Props
 *  - doc            Current 2D drawing; its largest fragment is docked (3D conformer is made in the OpenChemLib worker).
 *  - structure      Loaded structure as PDB or mmCIF text (`format` is informational, the parser detects it), or null while loading.
 *  - coCrystalLigand  Component id (e.g. 'MK1') whose bounding box defines the docking box. Omitted: the largest co-crystal ligand
 *                   in the file is used; with none, the box starts at the protein centroid and is set by hand.
 *                   If the drawn molecule is that ligand, poses also show the heavy-atom RMSD to the crystal pose.
 *  - phone          Phone layout (also detected from the viewport). Phones default to the Quick profile and see a battery warning.
 *  - onSelectPose   Called with the chosen pose (top pose when a run finishes) or null when results are cleared.
 *  - onShowEntry    Called every animation frame of "Show entry (illustration)" with the interpolated atoms; the last frame is the pose.
 *  - onBoxChange    Called with the current box (for a wireframe in the 3D view) whenever it changes.
 *  - onResult       Called with the full result (poses, H-bonds, interacting residues) or null.
 *  - seed           Initial Vina random seed; default 42 (editable under Binding box), so repeated runs give the same poses.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronRight, Info, Play, Square } from 'lucide-react';
import type { Doc } from '../types';
import type { DockingAtom, DockingBox, DockingPose, DockProfile, DockProgress, DockResult } from './types';
import { docToLigandPdbqt, findCoCrystalLigand, listCoCrystalLigands, parseProteinAtoms, prepareReceptor } from './prep';
import { CancelledError, type DockRunnerHandle, runDocking } from './runner';
import { ENTRY_ANIMATION_DURATION_MS, ENTRY_ILLUSTRATION_LABEL, interpolateEntryPose } from './entry';

export type DockPanelProps = {
  doc: Doc;
  structure: { text: string; format?: 'pdb' | 'cif' | 'mmcif' } | null;
  coCrystalLigand?: string;
  phone?: boolean;
  onSelectPose?: (pose: DockingPose | null) => void;
  onShowEntry?: (atoms: DockingAtom[]) => void;
  onBoxChange?: (box: DockingBox) => void;
  onResult?: (result: DockResult | null) => void;
  seed?: number;
};

const PHONE_QUERY = '(max-width: 767px)';
const PHONE_WARNING = 'Docking on a phone can take minutes and use a lot of battery.';
const SCORE_NOTE = 'Vina score: an estimate, not a measured binding constant.';

function NumField({ label, value, onCommit, disabled, min, max }: { label: string; value: number; onCommit: (v: number) => void; disabled: boolean; min: number; max: number }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <label className="dock-field">
      <span className="dock-sublabel">{label}</span>
      <input
        type="number"
        inputMode="decimal"
        className="dock-input"
        value={text}
        min={min}
        max={max}
        step="0.5"
        disabled={disabled}
        onChange={(e) => {
          setText(e.target.value);
          const v = parseFloat(e.target.value);
          if (Number.isFinite(v)) onCommit(v);
        }}
        onBlur={() => setText(String(value))}
      />
    </label>
  );
}

export function DockPanel({ doc, structure, coCrystalLigand, phone, onSelectPose, onShowEntry, onBoxChange, onResult, seed }: DockPanelProps) {
  const isPhone = phone ?? (typeof window !== 'undefined' && window.matchMedia(PHONE_QUERY).matches);
  const [profile, setProfile] = useState<DockProfile>(isPhone ? 'quick' : 'standard');
  const [phase, setPhase] = useState<'idle' | 'preparing' | 'running'>('idle');
  const [progress, setProgress] = useState<DockProgress>({ percent: 0, text: '' });
  const [result, setResult] = useState<DockResult | null>(null);
  const [sel, setSel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [boxOpen, setBoxOpen] = useState(false);
  const [seedVal, setSeedVal] = useState(seed ?? 42);
  const [bondsOpen, setBondsOpen] = useState(true);
  const [contactsOpen, setContactsOpen] = useState(true);
  const [animating, setAnimating] = useState(false);
  const [customBox, setCustomBox] = useState<DockingBox | null>(null);

  const runId = useRef(0);
  const runner = useRef<DockRunnerHandle | null>(null);
  const raf = useRef<number | null>(null);
  const cb = useRef({ onSelectPose, onShowEntry, onBoxChange, onResult });
  cb.current = { onSelectPose, onShowEntry, onBoxChange, onResult };

  // Parse once per structure: atoms, the reference ligand that defines the box, and a fallback box
  const parsed = useMemo(() => {
    if (!structure?.text) return null;
    const atoms = parseProteinAtoms(structure.text);
    const id = coCrystalLigand ?? listCoCrystalLigands(atoms)[0];
    const ref = id ? findCoCrystalLigand(atoms, id) : null;
    const prot = atoms.filter((a) => !a.isHet && a.el !== 'H');
    const c = prot.reduce((s, a) => [s[0] + a.x, s[1] + a.y, s[2] + a.z], [0, 0, 0]).map((v) => Math.round((v / (prot.length || 1)) * 1000) / 1000);
    const fallback: DockingBox = { center: [c[0], c[1], c[2]], size: [22, 22, 22] };
    return { atoms, ref, fallback };
  }, [structure?.text, coCrystalLigand]);

  const box: DockingBox = customBox ?? parsed?.ref?.box ?? parsed?.fallback ?? { center: [0, 0, 0], size: [22, 22, 22] };
  const running = phase !== 'idle';

  const stopAnimation = () => {
    if (raf.current !== null) cancelAnimationFrame(raf.current);
    raf.current = null;
    setAnimating(false);
  };
  const stopRun = () => {
    runId.current++;
    runner.current?.cancel();
    runner.current = null;
  };
  const clearResult = () => {
    stopAnimation();
    setResult(null);
    setSel(0);
    cb.current.onResult?.(null);
    cb.current.onSelectPose?.(null);
  };

  // New structure: drop the old box edits, run and results
  useEffect(() => {
    stopRun();
    setPhase('idle');
    setCustomBox(null);
    setError(null);
    clearResult();
    }, [structure?.text, coCrystalLigand]);

  useEffect(() => { cb.current.onBoxChange?.(box); }, [box.center[0], box.center[1], box.center[2], box.size[0], box.size[1], box.size[2]]);
  useEffect(() => () => { stopRun(); if (raf.current !== null) cancelAnimationFrame(raf.current); }, []);

  const start = async () => {
    if (!parsed) return;
    const id = ++runId.current;
    setError(null);
    clearResult();
    setPhase('preparing');
    setProgress({ percent: 0, text: 'Preparing the receptor and ligand…' });
    try {
      if (!window.crossOriginIsolated) throw new Error('Docking needs a cross-origin isolated page (HTTPS or localhost). Reload once; if this stays, this browser or host blocks it.');
      await new Promise((r) => setTimeout(r, 30)); // let the progress UI paint before the synchronous receptor prep
      const receptor = prepareReceptor(parsed.atoms, box, 12);
      if (!receptor.atomCount) throw new Error('No protein atoms found in this structure.');
      const ligand = await docToLigandPdbqt(doc);
      if (id !== runId.current) return;
      const handle = runDocking({ receptor, ligand, box, profile, reference: parsed.ref, seed: seedVal, onProgress: (p) => { if (id === runId.current) setProgress(p); } });
      runner.current = handle;
      setPhase('running');
      const res = await handle.promise;
      if (id !== runId.current) return;
      runner.current = null;
      setResult(res);
      setSel(0);
      setPhase('idle');
      cb.current.onResult?.(res);
      cb.current.onSelectPose?.(res.poses[0]);
    } catch (e) {
      if (id !== runId.current || e instanceof CancelledError) return;
      runner.current = null;
      setPhase('idle');
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const cancel = () => {
    stopRun();
    setPhase('idle');
  };

  const choose = (i: number) => {
    stopAnimation();
    setSel(i);
    if (result) cb.current.onSelectPose?.(result.poses[i]);
  };

  // Entry illustration: only on click, never autoplays
  const playEntry = () => {
    const pose = result?.poses[sel];
    if (!pose) return;
    stopAnimation();
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      cb.current.onShowEntry?.(pose.atoms);
      return;
    }
    setAnimating(true);
    const t0 = performance.now();
    const frame = (now: number) => {
      const p = Math.min(1, (now - t0) / ENTRY_ANIMATION_DURATION_MS);
      cb.current.onShowEntry?.(interpolateEntryPose(pose.atoms, box, p));
      if (p < 1) raf.current = requestAnimationFrame(frame);
      else { raf.current = null; setAnimating(false); }
    };
    raf.current = requestAnimationFrame(frame);
  };

  const setCenter = (k: number, v: number) => setCustomBox({ center: box.center.map((c, i) => (i === k ? v : c)) as DockingBox['center'], size: box.size });
  const setSize = (k: number, v: number) => setCustomBox({ center: box.center, size: box.size.map((c, i) => (i === k ? Math.max(8, Math.min(40, v)) : c)) as DockingBox['size'] });

  const hasLigand = doc.atoms.length > 0;
  const pose = result?.poses[sel];
  const bigBox = box.size.some((s) => s > 26);

  return (
    <div className="dock-panel">
      <div className="dock-header">
        <h3 className="dock-title">Docking</h3>
        <span className="dock-badge">AutoDock Vina 1.2.3</span>
      </div>

      {isPhone && (
        <div className="dock-alert" role="note">
          <AlertTriangle size={16} aria-hidden />
          <span>{PHONE_WARNING}</span>
        </div>
      )}

      <div className="dock-section">
        <div className="dock-row">
          <span className="dock-label" id="dock-profile-label">Profile</span>
          <div className="dock-toggle-group" role="group" aria-labelledby="dock-profile-label">
            <button type="button" className="dock-toggle-btn" aria-pressed={profile === 'quick'} disabled={running} onClick={() => setProfile('quick')}>Quick</button>
            <button type="button" className="dock-toggle-btn" aria-pressed={profile === 'standard'} disabled={running} onClick={() => setProfile('standard')}>Standard</button>
          </div>
        </div>
        <div className="dock-hint">{profile === 'quick' ? 'Exhaustiveness 2, up to 2 threads: a fast first look, it can miss the best pose of a flexible ligand.' : 'Exhaustiveness 8, up to 8 threads: slower, more reliable.'} Up to 9 poses.</div>
      </div>

      <div className="dock-section">
        <button type="button" className="dock-accordion-header" aria-expanded={boxOpen} onClick={() => setBoxOpen((v) => !v)}>
          {boxOpen ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
          <span>Binding box (Å)</span>
          <span className="dock-box-summary">{box.size.join(' × ')}</span>
        </button>
        <div className="dock-hint">
          {parsed?.ref ? `Around the co-crystal ligand ${parsed.ref.resName} (+4.5 Å per side, 16–26 Å).` : parsed ? 'Box position is a guess: no drug bound in this entry. Set it by hand.' : 'Waiting for the structure…'}
        </div>
        {boxOpen && (
          <div className="dock-box-editor">
            <div className="dock-grid-3">
              {['x', 'y', 'z'].map((ax, k) => <NumField key={ax} label={`Centre ${ax}`} value={box.center[k]} onCommit={(v) => setCenter(k, v)} disabled={running} min={-9999} max={9999} />)}
            </div>
            <div className="dock-grid-3">
              {['x', 'y', 'z'].map((ax, k) => <NumField key={ax} label={`Size ${ax}`} value={box.size[k]} onCommit={(v) => setSize(k, v)} disabled={running} min={8} max={40} />)}
            </div>
            <div className="dock-grid-3">
              <NumField label="Seed" value={seedVal} onCommit={(v) => setSeedVal(Math.max(0, Math.min(2147483647, Math.round(v))))} disabled={running} min={0} max={2147483647} />
            </div>
            {bigBox && <div className="dock-hint">Boxes over 26 Å search a larger space: slower and less precise.</div>}
          </div>
        )}
      </div>

      <div className="dock-section">
        <div className="dock-ligand-line">
          Ligand: {hasLigand ? 'the drawn molecule (largest fragment, as drawn: neutral, not protonated)' : 'draw a molecule first'}
        </div>
        {!running ? (
          <button type="button" className="dock-btn dock-btn-primary" onClick={start} disabled={!parsed || !hasLigand}>
            <Play size={16} aria-hidden />
            <span>Start docking</span>
          </button>
        ) : (
          <button type="button" className="dock-btn" onClick={cancel}>
            <Square size={14} aria-hidden />
            <span>Cancel</span>
          </button>
        )}
        {running && (
          <div className="dock-progress-wrap">
            <div className="dock-progress-bar-bg" role="progressbar" aria-label="Docking progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent}>
              <div className="dock-progress-bar-fill" style={{ width: `${progress.percent}%` }} />
            </div>
            <div className="dock-progress-text" aria-live="polite">{progress.text}</div>
          </div>
        )}
        {error && (
          <div className="dock-alert dock-alert-error" role="alert">
            <AlertTriangle size={16} aria-hidden />
            <span>{error}</span>
          </div>
        )}
      </div>

      {result && pose && (
        <div className="dock-section dock-results">
          <div className="dock-results-header">
            <h4 className="dock-subtitle">Poses ({result.poses.length})</h4>
            <span className="dock-duration">{(result.durationMs / 1000).toFixed(1)} s, {result.threads} thread{result.threads === 1 ? '' : 's'}</span>
          </div>
          <div className="dock-note">{SCORE_NOTE}</div>
          <div className="dock-table-wrap">
          <table className="dock-table">
            <thead>
              <tr>
                <th scope="col">Pose</th>
                <th scope="col">kcal/mol</th>
                <th scope="col" title="RMSD lower bound to the best pose">RMSD l.b.</th>
                <th scope="col" title="RMSD upper bound to the best pose">RMSD u.b.</th>
                {result.poses[0].rmsdToCrystal !== undefined && <th scope="col" title="Heavy-atom RMSD to the co-crystal ligand">vs crystal</th>}
              </tr>
            </thead>
            <tbody>
              {result.poses.map((p, i) => (
                <tr key={p.mode} className={i === sel ? 'dock-row-selectable selected' : 'dock-row-selectable'} onClick={() => choose(i)}>
                  <td>
                    <button type="button" className="dock-pose-btn" aria-pressed={i === sel} aria-label={`Pose ${p.mode}, ${p.affinityKcalMol} kcal/mol`} onClick={(e) => { e.stopPropagation(); choose(i); }}>
                      #{p.mode}
                    </button>
                  </td>
                  <td className="dock-cell-affinity">{p.affinityKcalMol.toFixed(1)}</td>
                  <td>{p.rmsdLowerBound.toFixed(2)}</td>
                  <td>{p.rmsdUpperBound.toFixed(2)}</td>
                  {p.rmsdToCrystal !== undefined && (
                    <td className="dock-cell-crystal">
                      {p.rmsdToCrystal.toFixed(2)} Å{p.rmsdToCrystal <= 2.5 && <Check size={12} aria-label="within 2.5 Å" />}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          </div>

          <div className="dock-entry">
            <button type="button" className="dock-btn" onClick={playEntry} disabled={animating}>
              <Play size={14} aria-hidden />
              <span>Show entry (illustration)</span>
            </button>
            <div className="dock-illustration-banner" role="note">
              <Info size={14} aria-hidden />
              <span>{ENTRY_ILLUSTRATION_LABEL}</span>
            </div>
          </div>

          <div className="dock-subblock">
            <button type="button" className="dock-accordion-header" aria-expanded={bondsOpen} onClick={() => setBondsOpen((v) => !v)}>
              {bondsOpen ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
              <span>H-bonds, pose #1 ({result.hBonds.length})</span>
            </button>
            {bondsOpen && (
              <div className="dock-hbonds-list">
                {result.hBonds.length === 0 ? (
                  <div className="dock-muted">None within 3.5 Å and 120°.</div>
                ) : (
                  result.hBonds.map((h, i) => (
                    <div key={i} className="dock-hbond-item">
                      <span>{h.donorRes}:{h.donorAtom}</span>
                      <span className="dock-hbond-arrow" aria-hidden>→</span>
                      <span>{h.acceptorRes}:{h.acceptorAtom}</span>
                      <span className="dock-hbond-metrics">{h.distance} Å, {h.angle}°</span>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          <div className="dock-subblock">
            <button type="button" className="dock-accordion-header" aria-expanded={contactsOpen} onClick={() => setContactsOpen((v) => !v)}>
              {contactsOpen ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
              <span>Residues within 4 Å, pose #1 ({result.interactingResidues.length})</span>
            </button>
            {contactsOpen && (
              <div className="dock-contacts-chips">
                {result.interactingResidues.map((r) => (
                  <span key={`${r.chain}${r.resSeq}${r.resName}`} className="dock-chip" title={`Closest atom ${r.minDistance} Å`}>{r.label}</span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="dock-footer-note">
        Receptor: protein chains only, polar hydrogens added for pH ≈ 7.4 (Asp/Glu deprotonated, His as HIE), no waters or ligands. Rigid receptor, flexible ligand.
      </div>
    </div>
  );
}
