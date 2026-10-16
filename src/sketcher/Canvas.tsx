// SVG sketcher: rendering + pointer interaction (mouse, pen, touch share one path).
import { useEffect, useRef, useState } from 'react';
import type { Dispatch, MouseEvent as RME, PointerEvent as RPE } from 'react';
import { BOND_LEN, PX_PER_UNIT } from '../types';
import type { Action, Analysis, AppState, BondStereo, ContextTarget, Doc, Hover, Selection, Template, Tool, View } from '../types';
import * as M from '../chem/model';
import * as G from './geometry';
import type { Pt } from './geometry';
import { DocView } from './DocView';
import { useSettings } from '../settings';

export type CanvasProps = {
  /** RDKit facts for labels/errors/CIP; null while RDKit loads */
  analysis: Analysis | null;
  state: AppState;
  dispatch: Dispatch<Action>;
  /** right-click / long-press on an atom or bond */
  onContextMenu: (t: ContextTarget) => void;
};

/** The canvas' current view, updated synchronously (state.view lags a render behind a resize). Null while no canvas is mounted. */
export const liveView: { get: (() => View) | null } = { get: null };

const STEREO: Partial<Record<Tool, BondStereo>> = { stereoUp: 'up', stereoDown: 'down', stereoEither: 'either' };
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const sameHover = (a: Hover, b: Hover) => a?.kind === b?.kind && a?.id === b?.id;

/** Transient render state while a gesture is in flight. */
type Live = { doc?: Doc; line?: { a: Pt; b: Pt }; rect?: { a: Pt; b: Pt }; hl?: number | null; chain?: { pts: Pt[]; text: string } };

type Gesture =
  | { kind: 'press'; id: number; p: Pt; m: Pt; hit: Hover; shift: boolean; touch: boolean }
  | { kind: 'move'; touch: boolean; ids: number[]; base: Doc; m: Pt; single: number | null; target: number | null }
  | { kind: 'rect'; m: Pt; base: Selection; shift: boolean }
  | { kind: 'bond'; touch: boolean; from: number | null; m: Pt; stereo: BondStereo; target: number | null }
  | { kind: 'chain'; touch: boolean; from: number | null; m: Pt; target: number | null }
  | { kind: 'pan'; last: Pt }
  | { kind: 'pinch'; d0: number; z0: number; mp0: Pt }
  | { kind: 'none' };

/** Bond (or bond to a new atom) from an existing atom id / a point (creates an atom there). */
function makeBond(doc: Doc, from: number | Pt, to: number | Pt, el: string, stereo: BondStereo): Doc {
  const end = (d: Doc, e: number | Pt) => (typeof e === 'number' ? { doc: d, id: e } : M.addAtom(d, el, e.x, e.y));
  const a = end(doc, from), b = end(a.doc, to);
  const r = M.addBond(b.doc, a.id, b.id);
  return stereo === 'none' || r.id < 0 ? r.doc : M.setStereo(r.doc, r.id, stereo);
}

// chemistry text stays LTR even inside an RTL page
const LTR = { dir: 'ltr' };

/** What a template click/preview would produce, or null. Rings: empty → free, atom → attach (Shift = spiro), bond → fuse.
 *  Frags with an attach point: atom → attach; everything else → free-standing at the pointer. */
function templateDoc(doc: Doc, tpl: Template | null, rot: number, hit: Hover, m: Pt, shift: boolean): Doc | null {
  if (!tpl) return null;
  if (tpl.kind === 'ring') {
    if (hit?.kind === 'atom') return M.attachRing(doc, tpl, hit.id, shift).doc;
    if (hit?.kind === 'bond') return M.fuseRing(doc, tpl, hit.id).doc;
    return M.placeRingFree(doc, tpl, m, rot).doc;
  }
  return M.attachFrag(doc, tpl, tpl.attach !== null && hit?.kind === 'atom' ? hit.id : null, m, rot);
}

/** Only the new part of a template result (atoms/bonds created after `base`), for the translucent shadow. */
function newPart(base: Doc, res: Doc): Doc {
  const bonds = res.bonds.filter((b) => b.id >= base.nextId);
  const need = new Set(bonds.flatMap((b) => [b.a, b.b]));
  return { ...res, bonds, atoms: res.atoms.filter((a) => a.id >= base.nextId || need.has(a.id)) };
}

export function Canvas({ state, dispatch, onContextMenu, analysis }: CanvasProps) {
  const svg = useRef<SVGSVGElement>(null);
  const atomColors = useSettings().settings.atomColors;
  const st = useRef(state);
  st.current = state;
  const ctxCb = useRef(onContextMenu);
  ctxCb.current = onContextMenu;
  const [live, setLive] = useState<Live | null>(null);
  const g = useRef<Gesture | null>(null);
  const ptrs = useRef(new Map<number, Pt>());
  const lastType = useRef('mouse');
  const space = useRef(false);
  const prevTool = useRef<Tool>('draw');
  const lastHover = useRef<Hover>(null);
  const timer = useRef(0);
  const size = useRef<{ w: number; h: number } | null>(null);
  const [tplAt, setTplAt] = useState<{ m: Pt; shift: boolean } | null>(null);

  // Update the ref copy at once too: the ResizeObserver can fire again before React re-renders, and must not act on a stale view.
  const setView = (view: View) => { st.current = { ...st.current, view }; dispatch({ type: 'setView', view }); };
  useEffect(() => { liveView.get = () => st.current.view; return () => { liveView.get = null; }; }, []);

  const local = (e: { clientX: number; clientY: number }): Pt => {
    const r = svg.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const model = (p: Pt) => G.toModel(st.current.view, p.x, p.y);
  // Touch gets 2.4x radii (~44px targets); zoomed-out views widen the model radii so they stay ~constant in px.
  const tolFor = (touch: boolean) => (touch ? 2.4 : 1) / Math.min(1, st.current.view.zoom);
  const hitAt = (m: Pt, touch: boolean): Hover => G.hitTest(st.current.doc, m.x, m.y, tolFor(touch));
  const setHover = (h: Hover) => {
    if (sameHover(lastHover.current, h)) return;
    lastHover.current = h;
    dispatch({ type: 'hover', hover: h });
  };
  const atomPt = (doc: Doc, id: number): Pt => doc.atoms.find((a) => a.id === id)!;
  const commit = (doc: Doc, selection?: Selection) => dispatch({ type: 'commit', doc, selection });

  // wheel zoom around the cursor (native listener: React's onWheel is passive)
  useEffect(() => {
    const el = svg.current!;
    const f = (e: WheelEvent) => {
      e.preventDefault();
      const p = local(e), v = st.current.view;
      const z = clamp(v.zoom * Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015)), 0.2, 5);
      setView({ zoom: z, x: p.x - ((p.x - v.x) * z) / v.zoom, y: p.y - ((p.y - v.y) * z) / v.zoom });
    };
    el.addEventListener('wheel', f, { passive: false });
    return () => el.removeEventListener('wheel', f);
  }, [dispatch]);

  // centre the model origin on first mount; afterwards keep the model point at the canvas centre when the size changes
  useEffect(() => {
    const el = svg.current!;
    const ro = new ResizeObserver(() => {
      const { width, height } = el.getBoundingClientRect();
      if (!width || !height) return;
      const v = st.current.view, prev = size.current;
      size.current = { w: width, h: height };
      if (!prev) {
        if (v.x === 0 && v.y === 0 && v.zoom === 1) setView({ x: width / 2, y: height / 2, zoom: 1 });
        return;
      }
      const dx = (width - prev.w) / 2, dy = (height - prev.h) / 2;
      if (dx || dy) setView({ ...v, x: v.x + dx, y: v.y + dy });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [dispatch]);

  // Space+drag pans
  useEffect(() => {
    const ok = (e: KeyboardEvent) => !/^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName ?? '');
    const dn = (e: KeyboardEvent) => { if (e.code === 'Space' && ok(e)) space.current = true; };
    const up = (e: KeyboardEvent) => { if (e.code === 'Space') space.current = false; };
    const off = () => { space.current = false; };
    window.addEventListener('keydown', dn);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', off);
    return () => { window.removeEventListener('keydown', dn); window.removeEventListener('keyup', up); window.removeEventListener('blur', off); };
  }, []);

  useEffect(() => () => clearTimeout(timer.current), []);

  const selectionAtoms = (): number[] => {
    const { doc, selection } = st.current;
    const ids = new Set(selection.atoms);
    for (const b of doc.bonds) if (selection.bonds.includes(b.id)) { ids.add(b.a); ids.add(b.b); }
    return [...ids];
  };

  const begin = (gs: Extract<Gesture, { kind: 'press' }>) => {
    const { tool, doc, selection } = st.current;
    const h = gs.hit;
    if (tool === 'select') {
      if (!h) { g.current = { kind: 'rect', m: gs.m, base: selection, shift: gs.shift }; return; }
      const selected = h.kind === 'atom' ? selection.atoms.includes(h.id) : selection.bonds.includes(h.id);
      const bond = h.kind === 'bond' ? doc.bonds.find((b) => b.id === h.id) : undefined;
      const ids = selected ? selectionAtoms() : bond ? [bond.a, bond.b] : [h.id];
      g.current = { kind: 'move', touch: gs.touch, ids, base: doc, m: gs.m, single: ids.length === 1 ? ids[0] : null, target: null };
    } else if (tool === 'draw' || STEREO[tool]) {
      if (h?.kind === 'bond' || (!h && tool !== 'draw')) { g.current = { kind: 'none' }; return; }
      g.current = { kind: 'bond', touch: gs.touch, from: h ? h.id : null, m: gs.m, stereo: STEREO[tool] ?? 'none', target: null };
    } else if (tool === 'chain') {
      g.current = { kind: 'chain', touch: gs.touch, from: h?.kind === 'atom' ? h.id : null, m: gs.m, target: null };
    } else g.current = { kind: 'none' };
  };

  const update = (gs: Gesture, p: Pt, shift: boolean) => {
    const m = model(p), doc = st.current.doc;
    if (gs.kind === 'move') {
      const d = M.translateAtoms(gs.base, gs.ids, m.x - gs.m.x, m.y - gs.m.y);
      gs.target = null;
      if (gs.single !== null) {
        const at = atomPt(d, gs.single);
        gs.target = G.hitAtom(gs.base, at.x, at.y, 1, [gs.single]);
      }
      setLive({ doc: d, hl: gs.target });
    } else if (gs.kind === 'rect') {
      setLive({ rect: { a: gs.m, b: m } });
    } else if (gs.kind === 'bond') {
      const a = gs.from !== null ? atomPt(doc, gs.from) : gs.m;
      gs.target = G.hitAtom(doc, m.x, m.y, tolFor(gs.touch), gs.from !== null ? [gs.from] : []);
      setLive({ line: { a, b: gs.target !== null ? atomPt(doc, gs.target) : G.bondEnd(a, m, shift) }, hl: gs.target });
    } else if (gs.kind === 'chain') {
      const a = gs.from !== null ? atomPt(doc, gs.from) : gs.m;
      gs.target = G.hitAtom(doc, m.x, m.y, tolFor(gs.touch), gs.from !== null ? [gs.from] : []);
      const pts = G.chainPoints(a, m, shift);
      setLive({ chain: { pts, text: String(pts.length) }, hl: gs.target });
    }
  };

  const click = (gs: Extract<Gesture, { kind: 'press' }>) => {
    const { tool, doc, element, selection } = st.current;
    const h = gs.hit;
    if (tool === 'draw') {
      if (!h) commit(M.addAtom(doc, element, gs.m.x, gs.m.y).doc);
      else if (h.kind === 'bond') commit(M.cycleBondOrder(doc, h.id));
      else {
        const a = doc.atoms.find((x) => x.id === h.id)!;
        if (a.el !== element) dispatch({ type: 'setAtomElement', id: h.id, el: element });
        else commit(makeBond(doc, h.id, G.polar(a, G.defaultDirection(doc, h.id)), element, 'none'));
      }
    } else if (tool === 'chargePlus' || tool === 'chargeMinus') {
      if (h?.kind === 'atom') dispatch({ type: 'changeCharge', id: h.id, delta: tool === 'chargePlus' ? 1 : -1 });
    } else if (STEREO[tool]) {
      if (h?.kind === 'bond') commit(M.setStereo(doc, h.id, STEREO[tool]!));
    } else if (tool === 'template') {
      const res = templateDoc(doc, st.current.template, st.current.templateRotation, h, gs.m, gs.shift);
      if (res) commit(res);
    } else if (tool === 'select') {
      if (!h) { if (!gs.shift) dispatch({ type: 'select', selection: { atoms: [], bonds: [] } }); return; }
      const key = h.kind === 'atom' ? 'atoms' : 'bonds';
      const has = selection[key].includes(h.id);
      if (!gs.shift) dispatch({ type: 'select', selection: { atoms: key === 'atoms' ? [h.id] : [], bonds: key === 'bonds' ? [h.id] : [] } });
      else dispatch({ type: 'select', selection: { ...selection, [key]: has ? selection[key].filter((i) => i !== h.id) : [...selection[key], h.id] } });
    }
  };

  const finish = (gs: Gesture, p: Pt, shift: boolean) => {
    const { doc, element, selection } = st.current;
    const m = model(p);
    if (gs.kind === 'press') click(gs);
    else if (gs.kind === 'move') {
      let d = M.translateAtoms(gs.base, gs.ids, m.x - gs.m.x, m.y - gs.m.y);
      if (gs.single !== null && gs.target !== null) d = M.mergeAtoms(d, gs.single, gs.target);
      commit(d);
    } else if (gs.kind === 'rect') {
      const r = G.rectSelect(doc, gs.m, m);
      dispatch({ type: 'select', selection: gs.shift ? { atoms: [...new Set([...gs.base.atoms, ...r.atoms])], bonds: [...new Set([...gs.base.bonds, ...r.bonds])] } : r });
    } else if (gs.kind === 'bond') {
      const from = gs.from ?? gs.m;
      const start = gs.from !== null ? atomPt(doc, gs.from) : gs.m;
      commit(makeBond(doc, from, gs.target ?? G.bondEnd(start, m, shift), element, gs.stereo), selection);
    } else if (gs.kind === 'chain') {
      const a = gs.from !== null ? atomPt(doc, gs.from) : gs.m;
      const to = G.hitAtom(doc, m.x, m.y, tolFor(gs.touch), gs.from !== null ? [gs.from] : []);
      commit(M.addChain(doc, G.chainPoints(a, m, shift), gs.from, to));
    }
  };

  const onPointerDown = (e: RPE<SVGSVGElement>) => {
    if (e.button === 2) return; // handled by contextmenu
    lastType.current = e.pointerType;
    const p = local(e);
    ptrs.current.set(e.pointerId, p);
    try { svg.current!.setPointerCapture(e.pointerId); } catch { /* synthetic pointers */ }
    clearTimeout(timer.current);
    if (ptrs.current.size === 2) {
      const [a, b] = [...ptrs.current.values()];
      g.current = { kind: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: st.current.view.zoom, mp0: model({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }) };
      setLive(null);
      return;
    }
    if (ptrs.current.size > 2) return;
    if (e.button === 1 || (space.current && e.pointerType === 'mouse')) {
      e.preventDefault();
      g.current = { kind: 'pan', last: p };
      return;
    }
    const touch = e.pointerType === 'touch', m = model(p), hit = hitAt(m, touch);
    g.current = { kind: 'press', id: e.pointerId, p, m, hit, shift: e.shiftKey, touch };
    if (touch && hit) {
      const t: ContextTarget = { kind: hit.kind, id: hit.id, clientX: e.clientX, clientY: e.clientY };
      timer.current = window.setTimeout(() => {
        if (g.current?.kind !== 'press') return;
        g.current = { kind: 'none' };
        ctxCb.current(t);
      }, 500);
    }
  };

  const onPointerMove = (e: RPE<SVGSVGElement>) => {
    const p = local(e);
    if (ptrs.current.has(e.pointerId)) ptrs.current.set(e.pointerId, p);
    let gs = g.current;
    if (!gs) {
      if (e.pointerType !== 'touch') { setHover(hitAt(model(p), false)); if (st.current.tool === 'template') setTplAt({ m: model(p), shift: e.shiftKey }); }
      return;
    }
    if (gs.kind === 'pinch') {
      if (ptrs.current.size < 2) return;
      const [a, b] = [...ptrs.current.values()];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const z = clamp((gs.z0 * Math.hypot(a.x - b.x, b.y - a.y)) / gs.d0, 0.2, 5);
      setView({ zoom: z, x: mid.x - gs.mp0.x * PX_PER_UNIT * z, y: mid.y - gs.mp0.y * PX_PER_UNIT * z });
    } else if (gs.kind === 'pan') {
      const v = st.current.view;
      setView({ ...v, x: v.x + p.x - gs.last.x, y: v.y + p.y - gs.last.y });
      gs.last = p;
    } else if (gs.kind === 'press') {
      if (e.pointerId !== gs.id || Math.hypot(p.x - gs.p.x, p.y - gs.p.y) < (gs.touch ? 8 : 4)) return;
      clearTimeout(timer.current);
      begin(gs);
      gs = g.current!;
      update(gs, p, e.shiftKey);
    } else update(gs, p, e.shiftKey);
  };

  const onPointerUp = (e: RPE<SVGSVGElement>) => {
    const p = local(e);
    ptrs.current.delete(e.pointerId);
    clearTimeout(timer.current);
    const gs = g.current, left = ptrs.current.size;
    if (gs?.kind === 'pinch') { g.current = left ? { kind: 'none' } : null; return; }
    if (!left) g.current = null;
    setLive(null);
    if (gs) finish(gs, p, e.shiftKey);
    if (e.pointerType === 'touch') dispatch({ type: 'hover', hover: null });
  };

  const onPointerCancel = (e: RPE<SVGSVGElement>) => {
    ptrs.current.delete(e.pointerId);
    clearTimeout(timer.current);
    g.current = ptrs.current.size ? { kind: 'none' } : null;
    setLive(null);
    if (e.pointerType === 'touch') dispatch({ type: 'hover', hover: null });
  };

  const onCtx = (e: RME<SVGSVGElement>) => {
    e.preventDefault();
    if (lastType.current === 'touch') return; // long-press timer owns touch
    const h = hitAt(model(local(e)), false);
    if (h) { ctxCb.current({ kind: h.kind, id: h.id, clientX: e.clientX, clientY: e.clientY }); return; }
    const t = st.current.tool;
    if (t !== 'select') { prevTool.current = t; dispatch({ type: 'setTool', tool: 'select' }); }
    else dispatch({ type: 'setTool', tool: prevTool.current });
  };

  // ---- render ----
  const { view, selection, hover } = state;
  const doc = live?.doc ?? state.doc;
  const zoom = view.zoom;
  const scale = PX_PER_UNIT * zoom;
  const lw = clamp(1.6 * zoom, 1, 3.2);
  const gridStep = scale * BOND_LEN;
  const stroke = { stroke: 'var(--bond)', strokeWidth: lw, strokeLinecap: 'round' as const };
  const S = (p: Pt) => G.toScreen(view, p);

  const marks = {
    selAtoms: new Set(selection.atoms), selBonds: new Set(selection.bonds),
    hovAtoms: new Set<number>([...(hover?.kind === 'atom' ? [hover.id] : []), ...(live?.hl != null ? [live.hl] : [])]),
    hovBonds: new Set<number>(hover?.kind === 'bond' ? [hover.id] : []),
  };

  // template shadow: follows the pointer on desktop (touch commits on tap without a preview)
  let shadow: Doc | null = null;
  if (state.tool === 'template' && tplAt && !live) {
    const res = templateDoc(state.doc, state.template, state.templateRotation, G.hitTest(state.doc, tplAt.m.x, tplAt.m.y, 1 / Math.min(1, zoom)), tplAt.m, tplAt.shift);
    if (res) shadow = newPart(state.doc, res);
  }

  return (
    <svg data-canvas
      ref={svg}
      {...LTR}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onPointerLeave={() => { if (!g.current) { setHover(null); setTplAt(null); } }}
      onContextMenu={onCtx}
      style={{ width: '100%', height: '100%', display: 'block', touchAction: 'none', userSelect: 'none', background: 'var(--canvas-bg)', cursor: state.tool === 'select' ? 'default' : 'crosshair' }}
    >
      {gridStep >= 10 && (
        <>
          <defs>
            <pattern id="chem-grid" x={view.x} y={view.y} width={gridStep} height={gridStep} patternUnits="userSpaceOnUse">
              <circle cx={0} cy={0} r={1} style={{ fill: 'var(--grid)' }} />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#chem-grid)" />
        </>
      )}
      <g transform={`translate(${view.x} ${view.y})`}>
        <DocView doc={doc} scale={scale} marks={marks} analysis={analysis} showStereo={state.showStereo} scheme={atomColors} />
        {shadow && <g style={{ opacity: 0.4, pointerEvents: 'none' }}><DocView doc={shadow} scale={scale} scheme={atomColors} /></g>}
      </g>
      {live?.line && (() => {
        const A = S(live.line.a), B = S(live.line.b);
        return <line x1={A.x} y1={A.y} x2={B.x} y2={B.y} style={{ ...stroke, strokeDasharray: '4 3', opacity: 0.6 }} />;
      })()}
      {live?.chain && (() => {
        const P = live.chain.pts.map(S);
        const tip = P[P.length - 1];
        return (
          <g style={{ pointerEvents: 'none' }}>
            <polyline points={P.map((q) => `${q.x},${q.y}`).join(' ')} style={{ ...stroke, fill: 'none', strokeLinejoin: 'round', strokeDasharray: '4 3', opacity: 0.6 }} />
            {P.map((q, i) => <circle key={i} cx={q.x} cy={q.y} r={2.5} style={{ fill: 'var(--bond)', opacity: 0.6 }} />)}
            <rect x={tip.x + 10} y={tip.y - 28} width={12 + 8 * live.chain.text.length} height={20} rx={4} style={{ fill: 'var(--canvas-bg)', stroke: 'var(--bond)', strokeWidth: 1 }} />
            <text x={tip.x + 16} y={tip.y - 18} {...LTR} dominantBaseline="central" fontSize={12} style={{ fill: 'var(--atom-label)', fontFamily: 'inherit' }}>{live.chain.text}</text>
          </g>
        );
      })()}
      {live?.rect && (() => {
        const A = S(live.rect.a), B = S(live.rect.b);
        return <rect x={Math.min(A.x, B.x)} y={Math.min(A.y, B.y)} width={Math.abs(A.x - B.x)} height={Math.abs(A.y - B.y)} style={{ fill: 'var(--selection)', fillOpacity: 0.12, stroke: 'var(--selection)', strokeDasharray: '4 3' }} />;
      })()}
    </svg>
  );
}
