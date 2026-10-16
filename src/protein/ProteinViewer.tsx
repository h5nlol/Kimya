import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { StructureFile } from './rcsb';
import type { CanvasTheme, Scene, SiteLigand, Viewer } from './molstar';

type Props = {
  file: StructureFile | null;
  cartoon: boolean;
  surface: boolean;
  ligand: boolean;
  /** Residue labels on the binding site. */
  labels: boolean;
  /** Key of the ligand whose 5 Å binding site is shown; null = whole protein. */
  siteKey: string | null;
  /** Bumped by "Whole protein": reset the camera. */
  resetKey: number;
  onLigands: (l: SiteLigand[]) => void;
  /** Residue labels (e.g. "ASP 25") of the shown binding site; [] when none. */
  onSite: (residues: string[]) => void;
};

/** Resolve --canvas-bg to '#rrggbb' whatever its CSS syntax (#rgb, rgb(), color-mix(), ...) by letting the browser paint it. */
function canvasTheme(): CanvasTheme {
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  const fallback = { bg: dark ? '#121214' : '#ffffff', dark };
  try {
    const probe = document.createElement('span');
    probe.style.cssText = 'position:absolute;visibility:hidden;background-color:var(--canvas-bg)';
    document.body.appendChild(probe);
    const css = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    if (!ctx) return fallback;
    ctx.fillStyle = '#000000';
    ctx.fillStyle = css;
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    if (a < 255) return fallback; // transparent / unresolved
    const h = (n: number) => n.toString(16).padStart(2, '0');
    return { bg: `#${h(r)}${h(g)}${h(b)}`, dark: 0.299 * r + 0.587 * g + 0.114 * b < 128 };
  } catch {
    return fallback;
  }
}

/** Mol* canvas in our own chrome. Mol* itself (≈ MBs) is a separate chunk fetched only when this mounts. */
export function ProteinViewer(props: Props) {
  const { file } = props;
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [viewer, setViewer] = useState<Viewer | null>(null);
  const [scene, setScene] = useState<Scene | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const latest = useRef(props);
  latest.current = props;
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const applied = useRef<{ cartoon?: boolean; surface?: boolean; ligand?: boolean; labels?: boolean; site?: string | null }>({});

  // Create the plugin (lazy chunk) once; dispose on unmount.
  useEffect(() => {
    let dead = false;
    let v: Viewer | null = null;
    (async () => {
      try {
        const m = await import('./molstar');
        if (dead || !wrap.current || !canvas.current) return;
        const created = await m.createViewer(canvas.current, wrap.current, canvasTheme());
        if (dead) { created.dispose(); return; }
        v = created;
        setViewer(created);
      } catch (e) {
        if (!dead) { setMsg(e instanceof Error ? e.message : String(e)); setBusy(false); }
      }
    })();
    return () => { dead = true; v?.dispose(); };
  }, []);

  // Background follows the theme (data-theme attribute or OS scheme).
  useEffect(() => {
    if (!viewer) return;
    const apply = () => viewer.setTheme(canvasTheme());
    const mo = new MutationObserver(apply);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const mq = matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', apply);
    return () => { mo.disconnect(); mq.removeEventListener('change', apply); };
  }, [viewer]);

  // Load / replace the structure.
  useEffect(() => {
    if (!viewer) return;
    if (!file) { setBusy(false); return; }
    let dead = false;
    setBusy(true); setMsg(null); setScene(null);
    applied.current = {};
    queue.current = queue.current.then(async () => {
      try {
        const s = await viewer.load(file);
        if (dead) return;
        setScene(s);
        latest.current.onLigands(s.ligands);
      } catch (e) {
        if (!dead) setMsg(e instanceof Error ? e.message : String(e));
      } finally {
        if (!dead) setBusy(false);
      }
    });
    return () => { dead = true; };
  }, [viewer, file]);

  // Push toggles / binding site into the scene, serialised.
  const { cartoon, surface, ligand, labels, siteKey } = props;
  useEffect(() => {
    if (!scene) return;
    queue.current = queue.current.then(async () => {
      const a = applied.current;
      try {
        if (a.cartoon !== cartoon) { a.cartoon = cartoon; await scene.setVisible('cartoon', cartoon); }
        if (a.surface !== surface) {
          const prev = a.surface;
          a.surface = surface;
          if (surface || prev) await scene.setVisible('surface', surface);
        }
        if (a.ligand !== ligand) { a.ligand = ligand; await scene.setVisible('ligand', ligand); }
        if (a.labels !== labels) { a.labels = labels; scene.setLabels(labels); }
        if (a.site !== siteKey) {
          a.site = siteKey;
          latest.current.onSite(await scene.showSite(scene.ligands.find((l) => l.key === siteKey) ?? null));
        }
      } catch (e) {
        setMsg(e instanceof Error ? e.message : String(e));
      }
    });
  }, [scene, cartoon, surface, ligand, labels, siteKey]);

  // "Whole protein": drop the binding site and reset the camera (also when no site was shown).
  useEffect(() => {
    if (!scene || !props.resetKey) return;
    queue.current = queue.current.then(async () => {
      applied.current.site = null;
      try { latest.current.onSite(await scene.showSite(null)); } catch { /* scene replaced meanwhile */ }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.resetKey]);

  // Keep the GL buffer in step with the pane size (split drag, phone rotation).
  useEffect(() => {
    if (!viewer || !wrap.current) return;
    const ro = new ResizeObserver(() => viewer.resize());
    ro.observe(wrap.current);
    return () => ro.disconnect();
  }, [viewer]);

  return (
    <div ref={wrap} className="protein-view" aria-label="Protein 3D view">
      <canvas ref={canvas} className="protein-canvas" />
      {(busy || msg) && (
        <div className="pane3d-note">
          {msg ? <span className="pane3d-err">{msg}</span> : <span className="muted pane3d-wait"><Loader2 size={16} aria-hidden />{viewer ? 'Loading structure…' : 'Loading 3D engine…'}</span>}
        </div>
      )}
    </div>
  );
}
