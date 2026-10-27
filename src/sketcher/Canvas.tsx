// SVG sketcher: rendering + pointer interaction (mouse, pen, touch share one path).
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, MouseEvent as RME, PointerEvent as RPE } from 'react';
import { BOND_LEN, PX_PER_UNIT } from '../types';
import type { Action, Analysis, AppState, BondStereo, ContextTarget, Doc, Hover, Selection, Template, Tool, View } from '../types';
import * as M from '../chem/model';
import * as G from './geometry';
import type { Pt } from './geometry';
import { DocView } from './DocView';
import { labelBox, labelFontSize, layoutLabels } from './labels';
import { simplify, strokePath, strokesHit } from './pen';
import { useSettings } from '../settings';
import { useAnalysisTarget } from '../ui/AnalysisTarget';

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
/** Allows ContextMenu ("Edit text") to open the inline textarea editor for a TextObject id. */
export const liveEditText: { start: ((id: number) => void) | null } = { start: null };

const STEREO: Partial<Record<Tool, BondStereo>> = { stereoUp: 'up', stereoDown: 'down', stereoEither: 'either' };
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const sameHover = (a: Hover, b: Hover) => a?.kind === b?.kind && a?.id === b?.id;

/** Transient render state while a gesture is in flight. */
type Live = { doc?: Doc; line?: { a: Pt; b: Pt }; rect?: { a: Pt; b: Pt }; hl?: number | null; chain?: { pts: Pt[]; text: string }; stroke?: { pts: number[]; color: string; width: number } };

type EditBox = {
  id: number | null;
  x: number;
  y: number;
  w: number;
  text: string;
  fontSize: number;
  bold?: boolean;
  align?: 'left' | 'center' | 'right';
  color?: string;
};

type Gesture =
  | { kind: 'press'; id: number; p: Pt; m: Pt; hit: Hover; objHit: number | null; handleHit: { objId: number; dir: G.HandleDir } | null; shift: boolean; touch: boolean; rubber?: boolean /* Select, touch: long-press on empty canvas armed the rubber band */ }
  | { kind: 'move'; touch: boolean; ids: number[]; objIds: number[]; base: Doc; m: Pt; single: number | null; target: number | null }
  | { kind: 'resize'; objId: number; handle: G.HandleDir; base: Doc; m: Pt }
  | { kind: 'rect'; m: Pt; base: Selection; shift: boolean }
  | { kind: 'bond'; touch: boolean; from: number | null; m: Pt; stereo: BondStereo; target: number | null }
  | { kind: 'chain'; touch: boolean; from: number | null; m: Pt; target: number | null }
  | { kind: 'pan'; last: Pt }
  | { kind: 'pinch'; d0: number; z0: number; mp0: Pt; zooming: boolean; lastMid: Pt }
  | { kind: 'pen'; id: number; pts: number[]; color: string; width: number }
  | { kind: 'erase'; last: Pt; ids: Set<number> }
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

/** Focus the text editor on the click that ends the current tap (or after 600 ms if none comes). */
function focusAfterTap() {
  const go = () => {
    window.clearTimeout(t);
    window.removeEventListener('click', go, true);
    document.querySelector<HTMLTextAreaElement>('textarea.canvas-text-edit')?.focus();
  };
  const t = window.setTimeout(go, 600);
  window.addEventListener('click', go, true);
}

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
  return { atoms: res.atoms.filter((a) => a.id >= base.nextId || need.has(a.id)), bonds, nextId: res.nextId }; // no objects: the real doc draws them once
}

const NONE: never[] = [];

export function Canvas({ state, dispatch, onContextMenu, analysis }: CanvasProps) {
  const tinfo = useAnalysisTarget();
  const svg = useRef<SVGSVGElement>(null);
  const settings = useSettings().settings;
  const atomColors = settings.atomColors;
  const penRef = useRef(settings);
  penRef.current = settings;
  const stylus = useRef(false); // a pointerType 'pen' was seen: touch no longer draws with the pen/eraser (palm rejection)
  const st = useRef(state);
  st.current = state;
  const analysisRef = useRef(analysis);
  analysisRef.current = analysis;
  const ctxCb = useRef(onContextMenu);
  ctxCb.current = onContextMenu;
  const [live, setLive] = useState<Live | null>(null);
  const [editBox, setEditBox] = useState<EditBox | null>(null);
  const editRef = useRef<EditBox | null>(null);
  editRef.current = editBox;
  const taFocused = useRef(false);
  const [hovObj, setHovObj] = useState<number | null>(null);
  const g = useRef<Gesture | null>(null);
  const ptrs = useRef(new Map<number, Pt>());
  const lastType = useRef('mouse');
  const space = useRef(false);
  const prevTool = useRef<Tool>('draw');
  const lastHover = useRef<Hover>(null);
  const timer = useRef(0);
  const size = useRef<{ w: number; h: number } | null>(null);
  const [tplAt, setTplAt] = useState<{ m: Pt; shift: boolean } | null>(null);

  const commit = (doc: Doc, selection?: Selection) => {
    st.current = { ...st.current, doc, ...(selection ? { selection } : {}) };
    dispatch({ type: 'commit', doc, selection });
  };

  const finishEdit = (toSelect = false) => {
    const cur = editRef.current;
    if (!cur) return;
    editRef.current = null;
    taFocused.current = false;
    setEditBox(null);
    const hasText = cur.text.trim().length > 0;
    const doc = st.current.doc;
    if (!hasText) {
      if (cur.id !== null) commit(M.deleteObjects(doc, [cur.id]), { atoms: [], bonds: [], objects: [] });
    } else if (cur.id === null) {
      const r = M.addText(doc, cur.x, cur.y, cur.text, { w: cur.w, fontSize: cur.fontSize, bold: cur.bold, align: cur.align, color: cur.color });
      commit(r.doc, { atoms: [], bonds: [], objects: [r.id] });
    } else {
      const next = M.updateText(doc, cur.id, { text: cur.text, w: cur.w });
      if (next !== doc) commit(next, { atoms: [], bonds: [], objects: [cur.id] });
      else dispatch({ type: 'select', selection: { atoms: [], bonds: [], objects: [cur.id] } });
    }
    if (toSelect) dispatch({ type: 'setTool', tool: 'select' });
  };

  const startEditById = (id: number) => {
    if (editRef.current) finishEdit(false);
    const o = st.current.doc.objects?.find((x) => x.id === id);
    if (o?.kind === 'text') {
      taFocused.current = false;
      dispatch({ type: 'select', selection: { atoms: [], bonds: [], objects: [o.id] } });
      setEditBox({ ...o });
    }
  };

  // Update the ref copy at once too: the ResizeObserver can fire again before React re-renders, and must not act on a stale view.
  const setView = (view: View) => { st.current = { ...st.current, view }; dispatch({ type: 'setView', view }); };
  useEffect(() => {
    liveView.get = () => st.current.view;
    liveEditText.start = startEditById;
    return () => { liveView.get = null; liveEditText.start = null; };
  }, []);

  const local = (e: { clientX: number; clientY: number }): Pt => {
    const r = svg.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const model = (p: Pt) => G.toModel(st.current.view, p.x, p.y);
  // Touch gets 2.4x radii (~44px targets); zoomed-out views widen the model radii so they stay ~constant in px.
  const tolFor = (touch: boolean) => (touch ? 2.4 : 1) / Math.min(1, st.current.view.zoom);
  // label boxes (heteroatoms, CH3...) are part of an atom's hit area, same as its hover outline; cached per doc / analysis / zoom
  const labCache = useRef<{ doc: Doc; an: Analysis | null; k: number; v: G.LabelHits } | null>(null);
  const labelHits = (doc: Doc): G.LabelHits => {
    const k = PX_PER_UNIT * st.current.view.zoom, c = labCache.current;
    if (c && c.doc === doc && c.an === analysisRef.current && c.k === k) return c.v;
    const boxes = new Map([...layoutLabels(doc, analysisRef.current, labelFontSize(k))].map(([id, l]) => [id, labelBox(l)]));
    const v = { boxes, k };
    labCache.current = { doc, an: analysisRef.current, k, v };
    return v;
  };
  const hitAt = (m: Pt, touch: boolean): Hover => touch
    ? G.hitTestTouch(st.current.doc, m.x, m.y, PX_PER_UNIT * st.current.view.zoom, labelHits(st.current.doc))
    : G.hitTest(st.current.doc, m.x, m.y, tolFor(false), labelHits(st.current.doc));
  const setHover = (h: Hover) => {
    if (sameHover(lastHover.current, h)) return;
    lastHover.current = h;
    dispatch({ type: 'hover', hover: h });
  };
  const atomPt = (doc: Doc, id: number): Pt => doc.atoms.find((a) => a.id === id)!;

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

  // No text selection / loupe / callout / page gestures on the canvas (iOS Safari + Android Chrome). Our pointer gestures need none of them.
  useEffect(() => {
    const el = svg.current!;
    const stop = (e: Event) => e.preventDefault();
    // touchstart is left alone while the Text tool is active: its focus-on-trailing-click trick needs the compat click
    const ts = (e: TouchEvent) => { if (st.current.tool !== 'text' && e.cancelable) e.preventDefault(); };
    el.addEventListener('selectstart', stop);
    el.addEventListener('contextmenu', stop);
    el.addEventListener('dragstart', stop);
    el.addEventListener('gesturestart', stop);
    el.addEventListener('touchstart', ts, { passive: false });
    return () => {
      el.removeEventListener('selectstart', stop);
      el.removeEventListener('contextmenu', stop);
      el.removeEventListener('dragstart', stop);
      el.removeEventListener('gesturestart', stop);
      el.removeEventListener('touchstart', ts);
    };
  }, []);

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

  const hitHandleAt = (m: Pt, touch: boolean): { objId: number; dir: G.HandleDir } | null => {
    const { doc, selection, view, tool } = st.current;
    const selObjs = selection.objects ?? [];
    if ((tool !== 'select' && tool !== 'text') || selObjs.length !== 1 || selection.atoms.length > 0) return null;
    const so = doc.objects?.find((o) => o.id === selObjs[0]);
    if (!so) return null;
    // ponytail: Touch gets >=44px handle targets (22px radius); desktop gets 7px radius around the 8px square handle.
    const k = PX_PER_UNIT * view.zoom, box = G.objectBox(so);
    const tol = (touch ? 22 : 7) / k;
    // inside the box a handle reaches at most 30% of the short side, so a small box keeps a body to drag / long-press
    const dir = G.hitHandle(box, m.x, m.y, tol, Math.max(4 / k, Math.min(tol, 0.3 * Math.min(box.w, box.h))));
    return dir ? { objId: so.id, dir } : null;
  };

  const begin = (gs: Extract<Gesture, { kind: 'press' }>) => {
    const { tool, doc, selection } = st.current;
    if (gs.handleHit) {
      g.current = { kind: 'resize', objId: gs.handleHit.objId, handle: gs.handleHit.dir, base: doc, m: gs.m };
      return;
    }
    const h = gs.hit;
    if (tool === 'select') {
      if (!h && gs.objHit === null) { g.current = { kind: 'rect', m: gs.m, base: selection, shift: gs.shift }; return; }
      if (gs.objHit !== null && !h) {
        const curObjs = selection.objects ?? [];
        const objSelected = curObjs.includes(gs.objHit);
        const ids = objSelected ? selectionAtoms() : [];
        const objIds = objSelected ? curObjs : [gs.objHit];
        if (!objSelected) dispatch({ type: 'select', selection: { atoms: [], bonds: [], objects: [gs.objHit] } });
        g.current = { kind: 'move', touch: gs.touch, ids, objIds, base: doc, m: gs.m, single: null, target: null };
        return;
      }
      const selected = h!.kind === 'atom' ? selection.atoms.includes(h!.id) : selection.bonds.includes(h!.id);
      const bond = h!.kind === 'bond' ? doc.bonds.find((b) => b.id === h!.id) : undefined;
      const ids = selected ? selectionAtoms() : bond ? [bond.a, bond.b] : [h!.id];
      const objIds = selected ? (selection.objects ?? []) : [];
      g.current = { kind: 'move', touch: gs.touch, ids, objIds, base: doc, m: gs.m, single: ids.length === 1 && !objIds.length ? ids[0] : null, target: null };
    } else if (tool === 'draw' || STEREO[tool]) {
      if (h?.kind === 'bond' || (!h && tool !== 'draw')) { g.current = { kind: 'none' }; return; }
      g.current = { kind: 'bond', touch: gs.touch, from: h ? h.id : null, m: gs.m, stereo: STEREO[tool] ?? 'none', target: null };
    } else if (tool === 'chain') {
      g.current = { kind: 'chain', touch: gs.touch, from: h?.kind === 'atom' ? h.id : null, m: gs.m, target: null };
    } else g.current = { kind: 'none' };
  };

  const update = (gs: Gesture, p: Pt, shift: boolean) => {
    const m = model(p), doc = st.current.doc;
    if (gs.kind === 'resize') {
      const d = M.resizeObject(gs.base, gs.objId, gs.handle, m.x - gs.m.x, m.y - gs.m.y, shift);
      setLive({ doc: d });
    } else if (gs.kind === 'move') {
      const dx = m.x - gs.m.x, dy = m.y - gs.m.y;
      const d = M.translateObjects(M.translateAtoms(gs.base, gs.ids, dx, dy), gs.objIds, dx, dy);
      gs.target = null;
      if (gs.single !== null) {
        const at = atomPt(d, gs.single);
        gs.target = G.hitAtom(gs.base, at.x, at.y, 1, [gs.single], labelHits(gs.base));
      }
      setLive({ doc: d, hl: gs.target });
    } else if (gs.kind === 'rect') {
      setLive({ rect: { a: gs.m, b: m } });
    } else if (gs.kind === 'bond') {
      const a = gs.from !== null ? atomPt(doc, gs.from) : gs.m;
      gs.target = G.hitAtom(doc, m.x, m.y, tolFor(gs.touch), gs.from !== null ? [gs.from] : [], labelHits(doc));
      setLive({ line: { a, b: gs.target !== null ? atomPt(doc, gs.target) : G.bondEnd(a, m, shift) }, hl: gs.target });
    } else if (gs.kind === 'chain') {
      const a = gs.from !== null ? atomPt(doc, gs.from) : gs.m;
      gs.target = G.hitAtom(doc, m.x, m.y, tolFor(gs.touch), gs.from !== null ? [gs.from] : [], labelHits(doc));
      const pts = G.chainPoints(a, m, shift);
      setLive({ chain: { pts, text: String(pts.length) }, hl: gs.target });
    }
  };

  const click = (gs: Extract<Gesture, { kind: 'press' }>) => {
    const { tool, doc, element, selection } = st.current;
    const h = gs.hit;
    if (gs.handleHit) return;
    if (tool === 'text') {
      const hitObj = gs.objHit !== null ? doc.objects?.find((o) => o.id === gs.objHit) : G.hitObject(doc, gs.m.x, gs.m.y);
      // On touch, the browser fires compat mousedown/click after pointerup and would blur a textarea focused now (which deletes the
      // empty box). So mount it unfocused and focus it from the trailing click, which is also a user gesture (keyboard opens).
      taFocused.current = gs.touch;
      if (gs.touch) focusAfterTap();
      if (hitObj?.kind === 'text') {
        dispatch({ type: 'select', selection: { atoms: [], bonds: [], objects: [hitObj.id] } });
        setEditBox({ ...hitObj });
      } else {
        setEditBox({ id: null, x: gs.m.x, y: gs.m.y, w: M.DEFAULT_TEXT_W, text: '', fontSize: M.DEFAULT_FONT_SIZE });
      }
      return;
    }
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
      if (!h && gs.objHit !== null) {
        const curObjs = selection.objects ?? [];
        const has = curObjs.includes(gs.objHit);
        if (!gs.shift) dispatch({ type: 'select', selection: { atoms: [], bonds: [], objects: [gs.objHit] } });
        else dispatch({ type: 'select', selection: { ...selection, objects: has ? curObjs.filter((i) => i !== gs.objHit) : [...curObjs, gs.objHit] } });
        return;
      }
      if (!h) { if (!gs.shift) dispatch({ type: 'select', selection: { atoms: [], bonds: [], objects: [] } }); return; }
      const key = h.kind === 'atom' ? 'atoms' : 'bonds';
      const has = selection[key].includes(h.id);
      if (!gs.shift) dispatch({ type: 'select', selection: { atoms: key === 'atoms' ? [h.id] : [], bonds: key === 'bonds' ? [h.id] : [], objects: [] } });
      else dispatch({ type: 'select', selection: { ...selection, [key]: has ? selection[key].filter((i) => i !== h.id) : [...selection[key], h.id] } });
    }
  };

  const finish = (gs: Gesture, p: Pt, shift: boolean) => {
    const { doc, element, selection } = st.current;
    const m = model(p);
    if (gs.kind === 'press') click(gs);
    else if (gs.kind === 'pen') {
      const pts = simplify(gs.pts, 0.5 / (PX_PER_UNIT * st.current.view.zoom)).map((v) => +v.toFixed(4));
      dispatch({ type: 'addStroke', pts, color: gs.color, width: gs.width });
    } else if (gs.kind === 'erase') {
      if (gs.ids.size) dispatch({ type: 'eraseStrokes', ids: [...gs.ids] });
    } else if (gs.kind === 'resize') {
      const d = M.resizeObject(gs.base, gs.objId, gs.handle, m.x - gs.m.x, m.y - gs.m.y, shift);
      if (d !== gs.base) commit(d, { atoms: [], bonds: [], objects: [gs.objId] });
    } else if (gs.kind === 'move') {
      const dx = m.x - gs.m.x, dy = m.y - gs.m.y;
      let d = M.translateObjects(M.translateAtoms(gs.base, gs.ids, dx, dy), gs.objIds, dx, dy);
      if (gs.single !== null && gs.target !== null) d = M.mergeAtoms(d, gs.single, gs.target);
      commit(d);
    } else if (gs.kind === 'rect') {
      const r = G.rectSelect(doc, gs.m, m);
      dispatch({
        type: 'select',
        selection: gs.shift
          ? {
              atoms: [...new Set([...gs.base.atoms, ...r.atoms])],
              bonds: [...new Set([...gs.base.bonds, ...r.bonds])],
              objects: [...new Set([...(gs.base.objects ?? []), ...(r.objects ?? [])])],
            }
          : r,
      });
    } else if (gs.kind === 'bond') {
      const from = gs.from ?? gs.m;
      const start = gs.from !== null ? atomPt(doc, gs.from) : gs.m;
      commit(makeBond(doc, from, gs.target ?? G.bondEnd(start, m, shift), element, gs.stereo), selection);
    } else if (gs.kind === 'chain') {
      const a = gs.from !== null ? atomPt(doc, gs.from) : gs.m;
      const to = G.hitAtom(doc, m.x, m.y, tolFor(gs.touch), gs.from !== null ? [gs.from] : [], labelHits(doc));
      commit(M.addChain(doc, G.chainPoints(a, m, shift), gs.from, to));
    }
  };

  /** Eraser: strokes touched by the segment last->m (eraser radius 8 screen px) vanish live; the gesture commits them as one undo step. */
  const eraseStep = (gs: Extract<Gesture, { kind: 'erase' }>, m: Pt) => {
    const d = st.current.doc, all = d.strokes ?? [];
    const hit = strokesHit(all.filter((s) => !gs.ids.has(s.id)), gs.last, m, 8 / (PX_PER_UNIT * st.current.view.zoom));
    gs.last = m;
    if (!hit.length) return;
    hit.forEach((i) => gs.ids.add(i));
    setLive({ doc: { ...d, strokes: all.filter((s) => !gs.ids.has(s.id)) } });
  };

  const onPointerDown = (e: RPE<SVGSVGElement>) => {
    if (e.button === 2) return; // handled by contextmenu
    if (editRef.current) {
      finishEdit(false);
      // Clicking outside a text editor closes it without placing a second box on the same click
      if (st.current.tool === 'text') return;
    }
    lastType.current = e.pointerType;
    if (e.pointerType === 'pen') stylus.current = true;
    const p = local(e);
    ptrs.current.set(e.pointerId, p);
    try { svg.current!.setPointerCapture(e.pointerId); } catch { /* synthetic pointers */ }
    clearTimeout(timer.current);
    if (ptrs.current.size === 2) {
      const [a, b] = [...ptrs.current.values()];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      g.current = { kind: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: st.current.view.zoom, mp0: model(mid), zooming: false, lastMid: mid };
      setLive(null);
      return;
    }
    if (ptrs.current.size > 2) return;
    if (e.button === 1 || (space.current && e.pointerType === 'mouse')) {
      e.preventDefault();
      g.current = { kind: 'pan', last: p };
      return;
    }
    const touch = e.pointerType === 'touch', m = model(p), tool0 = st.current.tool;
    // Hand tool, or touch with a pen/eraser once a stylus has been seen: a drag only moves the view
    if (tool0 === 'pan' || (touch && stylus.current && (tool0 === 'pen' || tool0 === 'eraser'))) { g.current = { kind: 'pan', last: p }; return; }
    if (tool0 === 'pen') {
      const { penColor, penWidth } = penRef.current, width = penWidth / PX_PER_UNIT;
      g.current = { kind: 'pen', id: e.pointerId, pts: [m.x, m.y], color: penColor, width };
      setLive({ stroke: { pts: [m.x, m.y], color: penColor, width } });
      return;
    }
    if (tool0 === 'eraser') {
      const ge: Extract<Gesture, { kind: 'erase' }> = { kind: 'erase', last: m, ids: new Set() };
      g.current = ge;
      eraseStep(ge, m);
      return;
    }
    const handleHit = hitHandleAt(m, touch);
    const hit = handleHit ? null : hitAt(m, touch);
    const obj = handleHit ? null : G.hitObject(st.current.doc, m.x, m.y, touch ? 0.25 / Math.min(1, st.current.view.zoom) : 0);
    const objHit = obj ? obj.id : null;
    g.current = { kind: 'press', id: e.pointerId, p, m, hit, objHit, handleHit, shift: e.shiftKey, touch };
    if (touch && (hit || obj)) {
      const t: ContextTarget = hit
        ? { kind: hit.kind, id: hit.id, clientX: e.clientX, clientY: e.clientY }
        : { kind: 'atom', id: obj!.id, clientX: e.clientX, clientY: e.clientY };
      timer.current = window.setTimeout(() => {
        if (g.current?.kind !== 'press') return;
        g.current = { kind: 'none' };
        try { window.getSelection()?.removeAllRanges(); } catch { /* ignore */ }
        ctxCb.current(t);
      }, 500);
    } else if (touch && !handleHit && tool0 === 'select') {
      // long-press on empty canvas arms the rubber band; without it a one-finger drag pans
      const id = e.pointerId;
      timer.current = window.setTimeout(() => {
        const c = g.current;
        if (c?.kind === 'press' && c.id === id) { c.rubber = true; navigator.vibrate?.(10); }
      }, 400);
    }
  };

  const onPointerMove = (e: RPE<SVGSVGElement>) => {
    const p = local(e);
    if (ptrs.current.has(e.pointerId)) ptrs.current.set(e.pointerId, p);
    let gs = g.current;
    if (!gs) {
      if (['pan', 'pen', 'eraser'].includes(st.current.tool)) { setHover(null); setHovObj(null); return; }
      if (e.pointerType !== 'touch') {
        const m = model(p);
        const h = hitAt(m, false);
        setHover(h);
        const o = !h ? G.hitObject(st.current.doc, m.x, m.y) : null;
        setHovObj(o ? o.id : null);
        if (st.current.tool === 'template') setTplAt({ m, shift: e.shiftKey });
      }
      return;
    }
    if (gs.kind === 'pinch') {
      if (ptrs.current.size < 2) return;
      const [a, b] = [...ptrs.current.values()];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, d = Math.hypot(a.x - b.x, b.y - a.y);
      if (!gs.zooming && Math.abs(d / gs.d0 - 1) > 0.12) {
        // the spread changed by more than 12%: from here the gesture zooms (anchored where it is now, no jump) and pans
        gs.zooming = true; gs.d0 = d || 1; gs.z0 = st.current.view.zoom; gs.mp0 = model(mid);
      }
      if (gs.zooming) {
        const z = clamp((gs.z0 * d) / gs.d0, 0.2, 5);
        setView({ zoom: z, x: mid.x - gs.mp0.x * PX_PER_UNIT * z, y: mid.y - gs.mp0.y * PX_PER_UNIT * z });
      } else {
        const v = st.current.view;
        setView({ ...v, x: v.x + mid.x - gs.lastMid.x, y: v.y + mid.y - gs.lastMid.y });
      }
      gs.lastMid = mid;
    } else if (gs.kind === 'pan') {
      const v = st.current.view;
      setView({ ...v, x: v.x + p.x - gs.last.x, y: v.y + p.y - gs.last.y });
      gs.last = p;
    } else if (gs.kind === 'pen') {
      if (e.pointerId !== gs.id) return;
      const evs = (e.nativeEvent as PointerEvent).getCoalescedEvents?.() ?? [];
      const minD = 0.5 / (PX_PER_UNIT * st.current.view.zoom);
      for (const ev of evs.length ? evs : [e.nativeEvent as PointerEvent]) {
        const q = model(local(ev)), n = gs.pts.length;
        if (Math.hypot(q.x - gs.pts[n - 2], q.y - gs.pts[n - 1]) >= minD) gs.pts.push(q.x, q.y);
      }
      setLive({ stroke: { pts: gs.pts, color: gs.color, width: gs.width } });
    } else if (gs.kind === 'erase') {
      for (const ev of (e.nativeEvent as PointerEvent).getCoalescedEvents?.() ?? []) eraseStep(gs, model(local(ev)));
      eraseStep(gs, model(p));
    } else if (gs.kind === 'press') {
      if (e.pointerId !== gs.id || Math.hypot(p.x - gs.p.x, p.y - gs.p.y) < (gs.touch ? 8 : 4)) return;
      clearTimeout(timer.current);
      if (gs.touch && !gs.rubber && !gs.hit && gs.objHit === null && !gs.handleHit) {
        // one finger on empty canvas pans, in every tool
        g.current = { kind: 'pan', last: gs.p };
        gs = g.current;
        const v = st.current.view;
        setView({ ...v, x: v.x + p.x - gs.last.x, y: v.y + p.y - gs.last.y });
        gs.last = p;
        return;
      }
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
    if (e.pointerType === 'touch') { dispatch({ type: 'hover', hover: null }); setHovObj(null); }
  };

  const onPointerCancel = (e: RPE<SVGSVGElement>) => {
    ptrs.current.delete(e.pointerId);
    clearTimeout(timer.current);
    g.current = ptrs.current.size ? { kind: 'none' } : null;
    setLive(null);
    if (e.pointerType === 'touch') { dispatch({ type: 'hover', hover: null }); setHovObj(null); }
  };

  const onDoubleClick = (e: RME<SVGSVGElement>) => {
    const m = model(local(e));
    const o = G.hitObject(st.current.doc, m.x, m.y);
    if (o?.kind === 'text') {
      e.preventDefault();
      startEditById(o.id);
    }
  };

  const onCtx = (e: RME<SVGSVGElement>) => {
    e.preventDefault();
    if (lastType.current === 'touch') return; // long-press timer owns touch
    const m = model(local(e));
    const h = hitAt(m, false);
    if (h) { ctxCb.current({ kind: h.kind, id: h.id, clientX: e.clientX, clientY: e.clientY }); return; }
    const obj = G.hitObject(st.current.doc, m.x, m.y);
    if (obj) { ctxCb.current({ kind: 'atom', id: obj.id, clientX: e.clientX, clientY: e.clientY }); return; }
    const t = st.current.tool;
    if (t !== 'select') { prevTool.current = t; dispatch({ type: 'setTool', tool: 'select' }); }
    else dispatch({ type: 'setTool', tool: prevTool.current });
  };

  // ---- render ----
  const { view, selection, hover } = state;
  const doc = live?.doc ?? state.doc;
  const zoom = view.zoom;
  const scale = PX_PER_UNIT * zoom;
  // single-molecule lock: counter-ions / solvents are drawn greyed in a layer of their own
  const ignored = tinfo?.ignored ?? NONE;
  const split = useMemo(() => {
    if (!ignored.length || !tinfo || tinfo.target.count < 1) return null;
    const ids = new Set(ignored.flatMap((f) => f.ids));
    const rest: Doc = { ...doc, atoms: doc.atoms.filter((a) => !ids.has(a.id)), bonds: doc.bonds.filter((b) => !ids.has(b.a) && !ids.has(b.b)) };
    return { rest, dim: M.subDoc(doc, [...ids]) };
  }, [doc, ignored, tinfo]);
  const boxOf = (ids: number[]) => {
    const s = new Set(ids);
    const at = doc.atoms.filter((a) => s.has(a.id));
    if (!at.length) return null;
    const pad = BOND_LEN * scale * 0.7;
    const x0 = Math.min(...at.map((a) => a.x)) * scale - pad, x1 = Math.max(...at.map((a) => a.x)) * scale + pad;
    const y0 = Math.min(...at.map((a) => a.y)) * scale - pad, y1 = Math.max(...at.map((a) => a.y)) * scale + pad;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  };
  const halo = tinfo && tinfo.target.status === 'ready' && tinfo.target.count >= 2 ? boxOf(tinfo.target.atomIds) : null;
  const lw = Math.max(1.5, 0.04 * BOND_LEN * scale);
  const gridStep = scale * BOND_LEN;
  const stroke = { stroke: 'var(--bond)', strokeWidth: lw, strokeLinecap: 'round' as const };
  const S = (p: Pt) => G.toScreen(view, p);

  const marks = {
    selAtoms: new Set(selection.atoms), selBonds: new Set(selection.bonds),
    hovAtoms: new Set<number>([...(hover?.kind === 'atom' ? [hover.id] : []), ...(live?.hl != null ? [live.hl] : [])]),
    hovBonds: new Set<number>(hover?.kind === 'bond' ? [hover.id] : []),
    selObjects: new Set(selection.objects ?? []),
    hovObjects: new Set<number>(hovObj != null ? [hovObj] : []),
    editingObjectId: editBox?.id ?? null,
    handles: (state.tool === 'select' || state.tool === 'text') && !editBox,
  };

  // template shadow: follows the pointer on desktop (touch commits on tap without a preview)
  let shadow: Doc | null = null;
  if (state.tool === 'template' && tplAt && !live) {
    const res = templateDoc(state.doc, state.template, state.templateRotation, G.hitTest(state.doc, tplAt.m.x, tplAt.m.y, 1 / Math.min(1, zoom), labelHits(state.doc)), tplAt.m, tplAt.shift);
    if (res) shadow = newPart(state.doc, res);
  }

  return (
    <>
      <svg data-canvas
        ref={svg}
        {...LTR}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onPointerLeave={() => { if (!g.current) { setHover(null); setHovObj(null); setTplAt(null); } }}
        onDoubleClick={onDoubleClick}
        onContextMenu={onCtx}
        style={{ width: '100%', height: '100%', display: 'block', touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none', background: 'var(--canvas-bg)', cursor: state.tool === 'select' ? 'default' : state.tool === 'text' ? 'text' : state.tool === 'pan' ? 'grab' : 'crosshair' }}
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
          <DocView doc={split ? split.rest : doc} scale={scale} marks={marks} analysis={analysis} showStereo={state.showStereo} scheme={atomColors} />
          {split && (
            <g data-ion-layer style={{ opacity: 0.4 }}>
              <DocView doc={split.dim} scale={scale} marks={marks} analysis={analysis} showStereo={state.showStereo} scheme={atomColors} />
            </g>
          )}
          {split && ignored.slice(0, 4).map((f, i) => {
            const b = boxOf(f.ids);
            return b && <text key={i} className="canvas-ion-hint" {...LTR} x={b.x + b.w / 2} y={b.y + b.h + 12} textAnchor="middle">counter-ion, not analysed</text>;
          })}
          {halo && <rect data-target-halo className="canvas-halo" x={halo.x} y={halo.y} width={halo.w} height={halo.h} rx={6} />}
          {shadow && <g style={{ opacity: 0.4, pointerEvents: 'none' }}><DocView doc={shadow} scale={scale} scheme={atomColors} /></g>}
        </g>
        {live?.stroke && (
          <path d={strokePath(live.stroke.pts, scale)} transform={`translate(${view.x} ${view.y})`} style={{ fill: 'none', stroke: live.stroke.color, strokeWidth: Math.max(0.5, live.stroke.width * scale), strokeLinecap: 'round', strokeLinejoin: 'round', pointerEvents: 'none' }} />
        )}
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
      {editBox && (() => {
        const pos = S({ x: editBox.x, y: editBox.y });
        const sw = editBox.w * scale;
        const lines = G.wrapText(editBox.text || ' ', editBox.w * PX_PER_UNIT, editBox.fontSize, editBox.bold);
        const tfs = editBox.fontSize * zoom;
        const sh = Math.max(tfs * 1.6, (lines.length + 0.3) * tfs * G.TEXT_LINE_HEIGHT) + 6;
        return (
          <textarea
            ref={(el) => {
              if (el && !taFocused.current) {
                taFocused.current = true;
                el.focus();
                const len = el.value.length;
                try { el.setSelectionRange(len, len); } catch { /* ignore */ }
              }
            }}
            className="canvas-text-edit"
            aria-label="Text"
            dir="ltr"
            value={editBox.text}
            onChange={(e) => setEditBox((b) => (b ? { ...b, text: e.target.value } : null))}
            onBlur={() => finishEdit(false)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                finishEdit(true);
              }
            }}
            style={{
              // border 1 + padding 2 each side: the inner text box is exactly w wide, so the wrapping matches the SVG text
              left: pos.x - 3,
              top: pos.y - 1,
              width: sw + 6,
              minHeight: sh,
              fontSize: tfs,
              lineHeight: G.TEXT_LINE_HEIGHT,
              fontWeight: editBox.bold ? 600 : 400,
              textAlign: editBox.align ?? 'left',
              color: editBox.color ?? 'var(--atom-label)',
            }}
          />
        );
      })()}
    </>
  );
}
