import type { Dispatch } from 'react';
import type { Action, AppState } from '../types';
import { cleanAction, copyAction, fitView } from './structure';

const HOVER_ELEMENT: Record<string, string> = {
  c: 'C', n: 'N', o: 'O', s: 'S', p: 'P', f: 'F', h: 'H', i: 'I', l: 'Cl', b: 'Br',
};

/** Delete the selection, or the hovered item when nothing is selected. Returns whether anything was deleted. */
export function deleteAction(state: AppState, dispatch: Dispatch<Action>): boolean {
  const { selection, hover } = state;
  if (selection.atoms.length || selection.bonds.length || (selection.objects?.length ?? 0) > 0) {
    dispatch({ type: 'deleteSelection' });
    return true;
  }
  if (hover) {
    dispatch({ type: 'deleteItem', kind: hover.kind, id: hover.id });
    return true;
  }
  return false;
}

function isTyping(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
}

/** SPEC section 6 keyboard map (M1). Returns true when the key was handled (and default prevented). */
export type KeyUi = { save: () => void; openFile: () => void; newDoc: () => void; openTemplates: () => void; openRadicals: () => void; open3D: () => void; openImport: () => void; close3D: () => void; is3DOpen: () => boolean };

export function handleKey(e: KeyboardEvent, state: AppState, dispatch: Dispatch<Action>, ui?: KeyUi): boolean {
  if (e.isComposing) return false;
  // File shortcuts. Browser defaults (save page, open file) are always blocked; the action runs only when no dialog / menu is open.
  const mod0 = (e.ctrlKey || e.metaKey) && !e.shiftKey;
  const fileKey = mod0 && !e.altKey && (e.code === 'KeyS' || e.code === 'KeyO') ? e.code
    : mod0 && e.altKey && e.code === 'KeyN' && !isTyping(e.target) ? e.code : null; // Ctrl+Alt+N (Ctrl+N is the browser's)
  if (fileKey) {
    e.preventDefault();
    if (!document.querySelector('[role="dialog"], [role="menu"]')) (fileKey === 'KeyS' ? ui?.save : fileKey === 'KeyO' ? ui?.openFile : ui?.newDoc)?.();
    return true;
  }
  // Ctrl+Alt+0: Fit to Window
  if (mod0 && e.altKey && e.code === 'Digit0' && !isTyping(e.target)) {
    e.preventDefault();
    if (!document.querySelector('[role="dialog"], [role="menu"]')) fitView(state, dispatch);
    return true;
  }
  if (e.altKey) return false;
  // F5 / F6 open the Template Window / Table of Radicals; always swallow F5 so the page never reloads
  if ((e.key === 'F5' || e.key === 'F6') && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
    e.preventDefault();
    if (!document.querySelector('[role="dialog"], [role="menu"]')) (e.key === 'F5' ? ui?.openTemplates : ui?.openRadicals)?.();
    return true;
  }
  if (isTyping(e.target)) return false;
  // an open menu / dialog owns the keyboard
  if (document.querySelector('[role="dialog"], [role="menu"]')) return false;

  if (e.key === 'F9' && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
    e.preventDefault();
    cleanAction(state, dispatch);
    return true;
  }

  const done = (a?: Action) => {
    if (a) dispatch(a);
    e.preventDefault();
    return true;
  };
  const key = e.key;
  const mod = e.ctrlKey || e.metaKey;

  if (mod) {
    // event.key may be '#' with Shift on US layouts, so match the physical key
    if (e.shiftKey && e.code === 'Digit3') { ui?.open3D(); return done(); }
    if (e.shiftKey && e.code === 'KeyI') { ui?.openImport(); return done(); } // Import Structure (also the browser's DevTools key; a page may claim it)
    switch (key.toLowerCase()) {
      case 'z': return done({ type: e.shiftKey ? 'redo' : 'undo' });
      case 'y': return done({ type: 'redo' });
      case 'x': copyAction(state, dispatch, true); return done();
      case 'c': copyAction(state, dispatch, false); return done();
      // Ctrl+V is handled by the window 'paste' event (App), so it never fires twice
      case 'a': return done({ type: 'selectAll' });
    }
    if (key === 'Delete' || key === 'Backspace') return done({ type: 'clear' });
    return false;
  }

  if (key === 'Tab' && !e.shiftKey && state.tool === 'template') return done({ type: 'cycleTemplateRotation' });
  if (key === 'Escape' && ui?.is3DOpen()) { ui.close3D(); return done(); }
  if (key === 'Escape') return done({ type: 'setTool', tool: 'select' });
  if (key === 'Delete' || key === 'Backspace') {
    return deleteAction(state, dispatch) ? done() : false;
  }
  // Shift+P / Shift+E = Pen / Eraser (plain letters stay element keys)
  if (e.shiftKey && (e.code === 'KeyP' || e.code === 'KeyE')) {
    return done({ type: 'setTool', tool: e.code === 'KeyP' ? 'pen' : 'eraser' });
  }
  // T = Text tool, only while the pointer is over the canvas (SPEC Q1); never while typing in a field (isTyping above)
  if (key.toLowerCase() === 't' && !e.shiftKey && document.querySelector('svg[data-canvas]:hover')) {
    return done({ type: 'setTool', tool: 'text' });
  }

  const h = state.hover;
  if (!h) return false;
  if (h.kind === 'atom') {
    const el = HOVER_ELEMENT[key.toLowerCase()];
    if (el) return done({ type: 'setAtomElement', id: h.id, el });
    if (key === '+' || key === '=') return done({ type: 'changeCharge', id: h.id, delta: 1 });
    if (key === '-') return done({ type: 'changeCharge', id: h.id, delta: -1 });
  } else if (key === '1' || key === '2' || key === '3') {
    return done({ type: 'setBondOrder', id: h.id, order: Number(key) as 1 | 2 | 3 });
  }
  return false;
}
