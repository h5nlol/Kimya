// UI-side helpers for structure operations: Clean, Insert-from-text, system clipboard (SMILES + images).
import type { Dispatch } from 'react';
import { BOND_LEN, PX_PER_UNIT } from '../types';
import type { Action, AppState, Doc, View } from '../types';
import { liveView } from '../sketcher/Canvas';
import { addImage, hasContent, mergeDoc, subDoc } from '../chem/model';
import { strokeBox } from '../sketcher/pen';
import { cleanDoc, docToSmiles, parseStructure, rdkitReady } from '../chem/ops';
import { getRDKit } from '../chem/rdkit';
import { objectBox } from '../sketcher/geometry';
import { isImageFile, readImageFile } from '../io/export';

/** Atoms of the selection plus the endpoints of selected bonds. */
export function selectedAtomIds(state: AppState): number[] {
  const ids = new Set(state.selection.atoms);
  for (const b of state.doc.bonds) if (state.selection.bonds.includes(b.id)) { ids.add(b.a); ids.add(b.b); }
  return [...ids];
}

/** Clean Structure (F9): selection only if something is selected. */
export function cleanAction(state: AppState, dispatch: Dispatch<Action>): void {
  if (!state.doc.atoms.length) return;
  const doc = cleanDoc(state.doc, selectedAtomIds(state));
  if (doc) dispatch({ type: 'commit', doc });
}

const canvasSize = (): { w: number; h: number } => {
  const r = typeof document !== 'undefined' ? document.querySelector('svg[data-canvas]')?.getBoundingClientRect() : null;
  return { w: r?.width ?? 0, h: r?.height ?? 0 };
};
/** The canvas' own view if mounted (state.view can lag a resize by a render), else the state's. */
const currentView = (state: AppState): View => liveView.get?.() ?? state.view;

type Box = { x0: number; y0: number; x1: number; y1: number };
function bounds(doc: Doc): Box | null {
  if (!hasContent(doc)) return null;
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const a of doc.atoms) { b.x0 = Math.min(b.x0, a.x); b.x1 = Math.max(b.x1, a.x); b.y0 = Math.min(b.y0, a.y); b.y1 = Math.max(b.y1, a.y); }
  for (const o of doc.objects ?? []) {
    const ob = objectBox(o);
    b.x0 = Math.min(b.x0, ob.x); b.x1 = Math.max(b.x1, ob.x + ob.w);
    b.y0 = Math.min(b.y0, ob.y); b.y1 = Math.max(b.y1, ob.y + ob.h);
  }
  for (const s of doc.strokes ?? []) {
    const sb = strokeBox(s);
    b.x0 = Math.min(b.x0, sb.x0); b.x1 = Math.max(b.x1, sb.x1);
    b.y0 = Math.min(b.y0, sb.y0); b.y1 = Math.max(b.y1, sb.y1);
  }
  return b;
}

const FIT_PAD = 48; // px of air around the drawing when fitting / panning into view

/** Fit to Window: zoom and pan so the whole drawing fills the visible canvas (an empty drawing resets to the centred origin). */
export function fitView(state: AppState, dispatch: Dispatch<Action>): void {
  const { w, h } = canvasSize();
  if (!w || !h) return;
  const b = bounds(state.doc);
  if (!b) { dispatch({ type: 'setView', view: { x: w / 2, y: h / 2, zoom: 1 } }); return; }
  const bw = (b.x1 - b.x0) * PX_PER_UNIT, bh = (b.y1 - b.y0) * PX_PER_UNIT;
  const pad = Math.min(FIT_PAD, w / 6, h / 6);
  const zoom = Math.min(1.5, Math.max(0.2, Math.min((w - 2 * pad) / (bw || 1), (h - 2 * pad) / (bh || 1))));
  const k = PX_PER_UNIT * zoom;
  dispatch({ type: 'setView', view: { zoom, x: w / 2 - ((b.x0 + b.x1) / 2) * k, y: h / 2 - ((b.y0 + b.y1) / 2) * k } });
}

/** Merge a parsed structure into the doc, centred in the visible canvas; selection is cleared.
 *  If that spot is already occupied it goes to the right of the existing drawing (one bond length gap) and the view pans to show it. */
export function insertDoc(state: AppState, dispatch: Dispatch<Action>, parsed: Doc): Doc | undefined {
  const nb = bounds(parsed);
  if (!nb) return;
  const { w, h } = canvasSize();
  const v = currentView(state), k = PX_PER_UNIT * v.zoom;
  const cx = (w / 2 - v.x) / k, cy = (h / 2 - v.y) / k; // model point under the canvas centre
  const nw = nb.x1 - nb.x0, nh = nb.y1 - nb.y0;
  let tx = cx - nw / 2, ty = cy - nh / 2; // top-left of the new structure's box
  const old = bounds(state.doc);
  let moved = false;
  if (old) {
    const g = BOND_LEN; // clearance
    const hitAtom = state.doc.atoms.some((a) => a.x > tx - g && a.x < tx + nw + g && a.y > ty - g && a.y < ty + nh + g);
    const hitObj = (state.doc.objects ?? []).some((o) => {
      const ob = objectBox(o);
      return ob.x + ob.w > tx - g && ob.x < tx + nw + g && ob.y + ob.h > ty - g && ob.y < ty + nh + g;
    });
    if (hitAtom || hitObj) { tx = old.x1 + BOND_LEN; ty = (old.y0 + old.y1) / 2 - nh / 2; moved = true; }
  }
  const r = mergeDoc(state.doc, parsed, tx - nb.x0, ty - nb.y0);
  dispatch({ type: 'commit', doc: r.doc, selection: { atoms: [], bonds: [], objects: [] } });
  if (!w || !h) return r.doc;
  // keep it on screen: pan the least that shows it (with the old drawing too when it was placed beside it), or fit everything when that can't fit
  const x0 = moved ? Math.min(old!.x0, tx) : tx, x1 = moved ? Math.max(old!.x1, tx + nw) : tx + nw;
  const y0 = moved ? Math.min(old!.y0, ty) : ty, y1 = moved ? Math.max(old!.y1, ty + nh) : ty + nh;
  const sx0 = v.x + x0 * k, sx1 = v.x + x1 * k, sy0 = v.y + y0 * k, sy1 = v.y + y1 * k;
  const pad = Math.min(FIT_PAD, w / 6, h / 6);
  if (sx0 >= pad && sx1 <= w - pad && sy0 >= pad && sy1 <= h - pad) return r.doc;
  if (sx1 - sx0 > w - 2 * pad || sy1 - sy0 > h - 2 * pad) { fitView({ ...state, doc: r.doc }, dispatch); return r.doc; }
  const dx = sx0 < pad ? pad - sx0 : sx1 > w - pad ? w - pad - sx1 : 0;
  const dy = sy0 < pad ? pad - sy0 : sy1 > h - pad ? h - pad - sy1 : 0;
  dispatch({ type: 'setView', view: { ...v, x: v.x + dx, y: v.y + dy } });
  return r.doc;
}

const IMPORT_COLS = 4; // structures per row when several are imported at once

/** Import Structure: lay `docs` out side by side (rows of up to 4, one gap of 2 bond lengths), insert them as one block, then Fit to Window. */
export function insertDocs(getState: () => AppState, dispatch: Dispatch<Action>, docs: Doc[]): void {
  const boxes = docs.map((d) => ({ d, b: bounds(d) })).filter((x): x is { d: Doc; b: Box } => !!x.b);
  if (!boxes.length) return;
  const gap = 2 * BOND_LEN;
  const cols = Math.ceil(boxes.length / Math.ceil(boxes.length / IMPORT_COLS));
  const rows: (typeof boxes)[] = [];
  for (let i = 0; i < boxes.length; i += cols) rows.push(boxes.slice(i, i + cols));
  let block: Doc = { atoms: [], bonds: [], nextId: 1 };
  let y = 0;
  for (const row of rows) {
    let x = 0;
    const rowH = Math.max(...row.map(({ b }) => b.y1 - b.y0));
    for (const { d, b } of row) {
      block = mergeDoc(block, d, x - b.x0, y + (rowH - (b.y1 - b.y0)) / 2 - b.y0).doc;
      x += b.x1 - b.x0 + gap;
    }
    y += rowH + gap;
  }
  const state = getState();
  const doc = insertDoc(state, dispatch, block);
  if (doc) fitView({ ...state, doc }, dispatch);
}

/** Pan (or, if it cannot fit, fit everything) so the model-space box `b` is on screen. `all` = the doc to fit when panning is not enough. */
function reveal(state: AppState, dispatch: Dispatch<Action>, b: Box, all: Doc): void {
  const { w, h } = canvasSize();
  if (!w || !h) return;
  const v = currentView(state), k = PX_PER_UNIT * v.zoom;
  const sx0 = v.x + b.x0 * k, sx1 = v.x + b.x1 * k, sy0 = v.y + b.y0 * k, sy1 = v.y + b.y1 * k;
  const pad = Math.min(FIT_PAD, w / 6, h / 6);
  if (sx0 >= pad && sx1 <= w - pad && sy0 >= pad && sy1 <= h - pad) return;
  if (sx1 - sx0 > w - 2 * pad || sy1 - sy0 > h - 2 * pad) { fitView({ ...state, doc: all }, dispatch); return; }
  const dx = sx0 < pad ? pad - sx0 : sx1 > w - pad ? w - pad - sx1 : 0;
  const dy = sy0 < pad ? pad - sy0 : sy1 > h - pad ? h - pad - sy1 : 0;
  dispatch({ type: 'setView', view: { ...v, x: v.x + dx, y: v.y + dy } });
}

/** First image File from a DataTransfer (clipboard items first, then files list), or null. */
export function extractClipboardImage(dt: DataTransfer | null | undefined): File | null {
  if (!dt) return null;
  if (dt.items) {
    for (const item of Array.from(dt.items)) {
      if (item.kind === 'file' && (item.type.startsWith('image/') || !item.type)) {
        const f = item.getAsFile();
        if (f && isImageFile(f)) return f;
      }
    }
  }
  if (dt.files) {
    for (const f of Array.from(dt.files)) {
      if (isImageFile(f)) return f;
    }
  }
  return null;
}

/** Read, downscale (≤2048px) / rasterise (SVG→PNG) and insert an ImageObject into the doc, selecting it. */
export async function insertImageObject(
  getState: () => AppState,
  dispatch: Dispatch<Action>,
  input: File | Blob | string,
  at?: { x: number; y: number },
): Promise<{ id: number; warn?: string } | null> {
  try {
    const img = await readImageFile(input);
    const state = getState();
    let tx: number, ty: number;
    if (at) {
      tx = at.x - img.w / 2;
      ty = at.y - img.h / 2;
    } else {
      const { w, h } = canvasSize();
      const v = currentView(state), k = PX_PER_UNIT * v.zoom;
      const cx = w ? (w / 2 - v.x) / k : 0, cy = h ? (h / 2 - v.y) / k : 0;
      tx = cx - img.w / 2;
      ty = cy - img.h / 2;
      const old = bounds(state.doc);
      if (old) {
        const g = BOND_LEN * 0.5;
        const hitAtom = state.doc.atoms.some((a) => a.x > tx - g && a.x < tx + img.w + g && a.y > ty - g && a.y < ty + img.h + g);
        const hitObj = (state.doc.objects ?? []).some((o) => {
          const ob = objectBox(o);
          return ob.x + ob.w > tx - g && ob.x < tx + img.w + g && ob.y + ob.h > ty - g && ob.y < ty + img.h + g;
        });
        if (hitAtom || hitObj) {
          tx = old.x1 + BOND_LEN;
          ty = (old.y0 + old.y1) / 2 - img.h / 2;
        }
      }
    }
    const r = addImage(state.doc, tx, ty, img.w, img.h, img.src, img.name);
    dispatch({ type: 'commit', doc: r.doc, selection: { atoms: [], bonds: [], objects: [r.id] } });
    reveal(state, dispatch, { x0: tx, y0: ty, x1: tx + img.w, y1: ty + img.h }, r.doc); // it may have been placed beside the drawing, off screen
    return { id: r.id, ...(img.warn ? { warn: img.warn } : {}) };
  } catch {
    return null;
  }
}

let lastSmiles = '';
export const lastCopiedSmiles = () => lastSmiles;

/** Generate Structure from SMILES / InChI / molblock text. Waits for RDKit if it is still loading. Resolves false if it couldn't be read. */
export async function insertFromText(getState: () => AppState, dispatch: Dispatch<Action>, text: string): Promise<boolean> {
  const t = text.trim();
  if (!t) return false;
  if (!rdkitReady() && t !== lastSmiles) await getRDKit().catch(() => null);
  const parsed = parseStructure(t);
  if (!parsed || !parsed.atoms.length) return false;
  insertDoc(getState(), dispatch, parsed); // read state after the await, so edits made meanwhile are kept
  return true;
}

/** Internal copy/cut, plus the selection's (or whole drawing's) SMILES on the system clipboard. Failures are ignored. */
export function copyAction(state: AppState, dispatch: Dispatch<Action>, cut: boolean): void {
  const ids = selectedAtomIds(state), objIds = state.selection.objects ?? [];
  if (cut && !ids.length && !objIds.length) return;
  const src = ids.length ? subDoc(state.doc, ids) : state.doc;
  dispatch({ type: cut ? 'cut' : 'copy' });
  try {
    const smi = src.atoms.length ? docToSmiles(src) : null;
    if (!smi) return;
    lastSmiles = smi;
    navigator.clipboard?.writeText(smi).catch(() => { /* ignore */ });
  } catch { /* ignore */ }
}

/** Window 'paste' handler body: image clipboard items / PNG data URLs take priority over text, then SMILES, then internal paste. */
export async function pasteAction(
  getState: () => AppState,
  dispatch: Dispatch<Action>,
  data: string | DataTransfer | File | Blob | null | undefined,
): Promise<boolean> {
  if (data && typeof data === 'object') {
    if (data instanceof Blob) {
      if (isImageFile(data) && await insertImageObject(getState, dispatch, data)) return true;
      return false;
    }
    const dt = data as DataTransfer;
    const imgFile = extractClipboardImage(dt);
    if (imgFile && await insertImageObject(getState, dispatch, imgFile)) return true;
    data = dt.getData?.('text/plain') ?? '';
  }
  const t = (data ?? '').trim();
  if (/^data:image\//i.test(t) && await insertImageObject(getState, dispatch, t)) return true;
  if (t && t !== lastSmiles && await insertFromText(getState, dispatch, t)) return true;
  dispatch({ type: 'paste' });
  return true;
}
