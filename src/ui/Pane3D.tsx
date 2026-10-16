import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { Check, Copy, Loader2, Maximize2, Minimize2, X } from 'lucide-react';
import type { Doc, Mol3D, View3DMode } from '../types';
import { embed3d } from '../chem/embed3d';
import { Viewer3D } from '../view3d/Viewer3D';
import type { Viewer3DHandle } from '../view3d/Viewer3D';
import { ProteinPanel } from '../protein/ProteinPanel';

type Props = {
  doc: Doc;
  selected: number[];
  onPick: (id: number | null) => void;
  onClose: () => void;
  phone: boolean;
  /** Bumped by "3D Optimization" when the pane is already open: recompute now. */
  runKey: number;
  /** "Draw in 2D" on a protein ligand: insert this SMILES into the sketch (src/ui/structure.ts insertFromText); false = unreadable. */
  onInsertSmiles: (smiles: string) => Promise<boolean>;
};

type Tab = 'molecule' | 'protein';

type Status = { kind: 'idle' } | { kind: 'computing' } | { kind: 'error'; message: string };

const MODES: { id: View3DMode; label: string }[] = [
  { id: 'ballStick', label: 'Balls and Sticks' },
  { id: 'spacefill', label: 'Spacefill' },
];

const TABS: { id: Tab; label: string }[] = [
  { id: 'molecule', label: 'Molecule' },
  { id: 'protein', label: 'Protein' },
];

function download(blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'kimya-3d.png';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 3D Viewer: desktop = right half of the canvas area; phone = full-screen sheet. */
export function Pane3D({ doc, selected, onPick, onClose, phone, runKey, onInsertSmiles }: Props) {
  const [tab, setTab] = useState<Tab>('molecule');
  const [seenProtein, setSeenProtein] = useState(false);
  const [mode, setMode] = useState<View3DMode>('ballStick');
  const [mol, setMol] = useState<Mol3D | null>(null);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [retry, setRetry] = useState(0);
  const [copied, setCopied] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const handle = useRef<Viewer3DHandle | null>(null);
  const molRef = useRef<Mol3D | null>(null);
  molRef.current = mol;
  const lastKey = useRef(`${runKey}:${retry}`);
  const root = useRef<HTMLDivElement>(null);
  const empty = doc.atoms.length === 0;
  const overrides = useMemo(() => new Map(doc.atoms.flatMap((a) => (a.color ? [[a.id, a.color] as [number, string]] : []))), [doc]);

  // Desktop: the first structure of this session fills the whole width (RCSB-style); later loads keep whatever the student chose.
  const autoMaxed = useRef(false);
  const onStructureLoaded = useCallback((_id: string) => {
    if (phone || autoMaxed.current) return;
    autoMaxed.current = true;
    setMaximized(true);
  }, [phone]);
  const restore = useCallback(() => setMaximized(false), []);

  // Esc restores the maximized pane first. Capture phase + stopPropagation: the app's own Esc handler (document, bubbling) would otherwise close the whole 3D pane.
  useEffect(() => {
    if (!maximized || phone) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      setMaximized(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [maximized, phone]);

  useEffect(() => {
    if (empty) { setMol(null); setStatus({ kind: 'idle' }); return; }
    const key = `${runKey}:${retry}`;
    const immediate = !molRef.current || key !== lastKey.current;
    lastKey.current = key;
    let live = true;
    setStatus({ kind: 'computing' });
    const t = window.setTimeout(() => {
      embed3d(doc).then(
        (m) => { if (live) { setMol(m); setStatus({ kind: 'idle' }); } },
        (err: unknown) => {
          const message = err instanceof Error ? err.message : String(err);
          if (!live || /superseded/i.test(message)) return;
          setStatus({ kind: 'error', message });
        },
      );
    }, immediate ? 0 : 500);
    return () => { live = false; window.clearTimeout(t); };
  }, [doc, empty, runKey, retry]);

  useEffect(() => { if (phone) root.current?.focus({ preventScroll: true }); }, [phone]);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(t);
  }, [copied]);

  const setHandle = useCallback((h: Viewer3DHandle | null) => { handle.current = h; }, []);

  const copyPicture = async () => {
    try {
      const blob = await handle.current?.toPNG();
      if (!blob) return;
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        setCopied(true);
      } catch {
        download(blob);
      }
    } catch { /* viewer not ready */ }
  };

  const pick = (t: Tab) => { setTab(t); if (t === 'protein') setSeenProtein(true); };
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const next = tab === 'molecule' ? 'protein' : 'molecule';
    pick(next);
    document.getElementById(`p3tab-${next}`)?.focus();
  };

  const err = status.kind === 'error';
  const computing = status.kind === 'computing';
  const showViewer = !empty && !err && mol !== null;
  const icon = phone ? 20 : 16;

  let note: ReactNode = null;
  if (empty) note = <span className="muted">Draw a structure first</span>;
  else if (err) {
    note = (
      <>
        <span className="pane3d-err">{status.message}</span>
        <button type="button" className="btn" onClick={() => setRetry((n) => n + 1)}>Try again</button>
      </>
    );
  } else if (!mol && computing) {
    note = <span className="muted pane3d-wait"><Loader2 size={16} aria-hidden />Optimizing 3D structure…</span>;
  }

  return (
    <section ref={root} tabIndex={-1} className={'pane3d' + (phone ? ' phone' : '') + (tab === 'protein' ? ' on-protein' : '') + (maximized && !phone ? ' maximized' : '')} aria-label="3D Viewer">
      <header className="pane3d-head">
        <div className="ptabs" role="tablist" aria-label="3D Viewer">
          {TABS.map((t) => (
            <button key={t.id} id={`p3tab-${t.id}`} type="button" role="tab" className="ptab" aria-selected={tab === t.id} aria-controls="p3body" tabIndex={tab === t.id ? 0 : -1} onClick={() => pick(t.id)} onKeyDown={onTabKey}>
              {t.label}
            </button>
          ))}
        </div>
        {tab === 'molecule' && (
          <div className="seg" role="radiogroup" aria-label="Display style">
            {MODES.map((m) => (
              <button key={m.id} type="button" role="radio" aria-checked={mode === m.id} className="seg-opt" onClick={() => setMode(m.id)}>
                {m.label}
              </button>
            ))}
          </div>
        )}
        <span className="spacer" />
        {tab !== 'molecule' ? null : phone ? (
          <button type="button" className="btn-icon" aria-label="Copy 3D picture" title="Copy 3D picture" disabled={!showViewer} onClick={copyPicture}>
            {copied ? <Check size={icon} aria-hidden /> : <Copy size={icon} aria-hidden />}
          </button>
        ) : (
          <button type="button" className="btn pane3d-copy" disabled={!showViewer} onClick={copyPicture}>
            {copied ? <Check size={icon} aria-hidden /> : <Copy size={icon} aria-hidden />}
            {copied ? 'Copied' : 'Copy 3D Picture'}
          </button>
        )}
        {!phone && (
          <button
            type="button"
            className="btn-icon"
            aria-label={maximized ? 'Restore 3D pane' : 'Maximize 3D pane'}
            title={maximized ? 'Restore (Esc)' : 'Maximize'}
            onClick={() => setMaximized((v) => !v)}
          >
            {maximized ? <Minimize2 size={icon} aria-hidden /> : <Maximize2 size={icon} aria-hidden />}
          </button>
        )}
        <button type="button" className="btn-icon" aria-label="Close 3D Viewer" title="Close (Esc)" onClick={onClose}>
          <X size={icon} aria-hidden />
        </button>
      </header>
      <div id="p3body" className="pane3d-body" role="tabpanel" aria-labelledby={`p3tab-${tab}`}>
        {tab === 'molecule' && mol && !empty && !err && (
          <div className={'pane3d-view' + (computing ? ' dim' : '')}>
            <Viewer3D mol={mol} mode={mode} selected={selected} onPick={onPick} handleRef={setHandle} overrides={overrides} />
          </div>
        )}
        {tab === 'molecule' && note && <div className="pane3d-note">{note}</div>}
        {seenProtein && <ProteinPanel phone={phone} active={tab === 'protein'} doc={doc} onLoaded={onStructureLoaded} onInsertSmiles={onInsertSmiles} onShow2D={phone ? onClose : restore} />}
      </div>
    </section>
  );
}
