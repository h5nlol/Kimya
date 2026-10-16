// UI-side helpers for structure operations: Clean, Insert-from-text, system clipboard (SMILES).
import type { Dispatch } from 'react';
import { BOND_LEN, PX_PER_UNIT } from '../types';
import type { Action, AppState, Doc, View } from '../types';
import { liveView } from '../sketcher/Canvas';
import { mergeDoc, subDoc } from '../chem/model';
import { cleanDoc, docToSmiles, parseStructure, rdkitReady } from '../chem/ops';
import { getRDKit } from '../chem/rdkit';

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
  const r = document.querySelector('svg[data-canvas]')?.getBoundingClientRect();
  return { w: r?.width ?? 0, h: r?.height ?? 0 };
};
/** The canvas' own view if mounted (state.view can lag a resize by a render), else the state's. */
const currentView = (state: AppState): View => liveView.get?.() ?? state.view;

type Box = { x0: number; y0: number; x1: number; y1: number };
function bounds(doc: Doc): Box | null {
  if (!doc.atoms.length) return null;
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const a of doc.atoms) { b.x0 = Math.min(b.x0, a.x); b.x1 = Math.max(b.x1, a.x); b.y0 = Math.min(b.y0, a.y); b.y1 = Math.max(b.y1, a.y); }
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
export function insertDoc(state: AppState, dispatch: Dispatch<Action>, parsed: Doc): void {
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
    const hit = state.doc.atoms.some((a) => a.x > tx - g && a.x < tx + nw + g && a.y > ty - g && a.y < ty + nh + g);
    if (hit) { tx = old.x1 + BOND_LEN; ty = (old.y0 + old.y1) / 2 - nh / 2; moved = true; }
  }
  const r = mergeDoc(state.doc, parsed, tx - nb.x0, ty - nb.y0);
  dispatch({ type: 'commit', doc: r.doc, selection: { atoms: [], bonds: [] } });
  if (!w || !h) return;
  // keep it on screen: pan the least that shows it (with the old drawing too when it was placed beside it), or fit everything when that can't fit
  const x0 = moved ? Math.min(old!.x0, tx) : tx, x1 = moved ? Math.max(old!.x1, tx + nw) : tx + nw;
  const y0 = moved ? Math.min(old!.y0, ty) : ty, y1 = moved ? Math.max(old!.y1, ty + nh) : ty + nh;
  const sx0 = v.x + x0 * k, sx1 = v.x + x1 * k, sy0 = v.y + y0 * k, sy1 = v.y + y1 * k;
  const pad = Math.min(FIT_PAD, w / 6, h / 6);
  if (sx0 >= pad && sx1 <= w - pad && sy0 >= pad && sy1 <= h - pad) return;
  if (sx1 - sx0 > w - 2 * pad || sy1 - sy0 > h - 2 * pad) { fitView({ ...state, doc: r.doc }, dispatch); return; }
  const dx = sx0 < pad ? pad - sx0 : sx1 > w - pad ? w - pad - sx1 : 0;
  const dy = sy0 < pad ? pad - sy0 : sy1 > h - pad ? h - pad - sy1 : 0;
  dispatch({ type: 'setView', view: { ...v, x: v.x + dx, y: v.y + dy } });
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
  const ids = selectedAtomIds(state);
  if (cut && !ids.length) return;
  const src = ids.length ? subDoc(state.doc, ids) : state.doc;
  dispatch({ type: cut ? 'cut' : 'copy' });
  try {
    const smi = src.atoms.length ? docToSmiles(src) : null;
    if (!smi) return;
    lastSmiles = smi;
    navigator.clipboard?.writeText(smi).catch(() => { /* ignore */ });
  } catch { /* ignore */ }
}

/** Window 'paste' handler body. Resolves true once handled (SMILES inserted, or internal paste). */
export async function pasteAction(getState: () => AppState, dispatch: Dispatch<Action>, text: string): Promise<boolean> {
  const t = text.trim();
  if (t && t !== lastSmiles && await insertFromText(getState, dispatch, t)) return true;
  dispatch({ type: 'paste' });
  return true;
}
