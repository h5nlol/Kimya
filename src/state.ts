// Reducer for every Action in types.ts. Doc-changing actions push the previous doc to `past` (cap 200).
import { BOND_LEN } from './types';
import type { Action, AppState, Doc, Selection } from './types';
import * as M from './chem/model';
import { RINGS } from './chem/fragments';

export const initialState: AppState = {
  doc: M.emptyDoc(),
  selection: { atoms: [], bonds: [], objects: [] },
  tool: 'draw', element: 'C', hover: null,
  view: { x: 0, y: 0, zoom: 1 },
  past: [], future: [], clipboard: null,
  template: RINGS[0], templateRotation: 0, showStereo: false,
};

const MAX_HISTORY = 200;

function prune(sel: Selection, doc: Doc): Selection {
  const a = new Set(doc.atoms.map((x) => x.id)), b = new Set(doc.bonds.map((x) => x.id)), o = new Set((doc.objects ?? []).map((x) => x.id));
  return {
    atoms: sel.atoms.filter((i) => a.has(i)),
    bonds: sel.bonds.filter((i) => b.has(i)),
    objects: (sel.objects ?? []).filter((i) => o.has(i)),
  };
}

/** Atoms of the selection plus the endpoints of selected bonds. */
function selectedAtomIds(s: AppState): number[] {
  const ids = new Set(s.selection.atoms);
  for (const b of s.doc.bonds) if (s.selection.bonds.includes(b.id)) { ids.add(b.a); ids.add(b.b); }
  return [...ids];
}

function edit(s: AppState, doc: Doc, selection?: Selection): AppState {
  return { ...s, doc, past: [...s.past, s.doc].slice(-MAX_HISTORY), future: [], selection: prune(selection ?? s.selection, doc) };
}

/** Doc-changing action that is a no-op when the doc is returned unchanged. */
const change = (s: AppState, doc: Doc): AppState => (doc === s.doc ? s : edit(s, doc));

function deleteSel(s: AppState): AppState {
  const { atoms, bonds, objects = [] } = s.selection;
  if (!atoms.length && !bonds.length && !objects.length) return s;
  return edit(s, M.deleteObjects(M.deleteAtoms(M.deleteBonds(s.doc, bonds), atoms), objects), { atoms: [], bonds: [], objects: [] });
}

/** Selected atoms (and bonds between them) + selected objects, or the whole doc when nothing is selected. */
function copyOf(s: AppState): Doc | null {
  const ids = selectedAtomIds(s), objs = s.selection.objects ?? [];
  if (ids.length || objs.length) return M.subDoc(s.doc, ids, objs);
  return s.doc.atoms.length || (s.doc.objects?.length ?? 0) > 0 ? s.doc : null;
}

export function reducer(s: AppState, a: Action): AppState {
  switch (a.type) {
    case 'setTool': return s.tool === a.tool ? s : { ...s, tool: a.tool };
    case 'setElement': return { ...s, element: a.el, tool: 'draw' };
    case 'commit': return edit(s, a.doc, a.selection);
    case 'select': return { ...s, selection: { atoms: a.selection.atoms, bonds: a.selection.bonds, objects: a.selection.objects ?? [] } };
    case 'hover':
      return s.hover?.kind === a.hover?.kind && s.hover?.id === a.hover?.id ? s : { ...s, hover: a.hover };
    case 'setView': return { ...s, view: a.view };
    case 'undo': {
      if (!s.past.length) return s;
      const doc = s.past[s.past.length - 1];
      return { ...s, doc, past: s.past.slice(0, -1), future: [s.doc, ...s.future], selection: prune(s.selection, doc) };
    }
    case 'redo': {
      if (!s.future.length) return s;
      const doc = s.future[0];
      return { ...s, doc, past: [...s.past, s.doc].slice(-MAX_HISTORY), future: s.future.slice(1), selection: prune(s.selection, doc) };
    }
    case 'selectAll':
      return {
        ...s,
        selection: {
          atoms: s.doc.atoms.map((x) => x.id),
          bonds: s.doc.bonds.map((x) => x.id),
          objects: (s.doc.objects ?? []).map((x) => x.id),
        },
      };
    case 'deleteSelection': return deleteSel(s);
    case 'clear':
      return M.hasContent(s.doc) || s.doc.bonds.length
        ? edit(s, M.emptyDoc(), { atoms: [], bonds: [], objects: [] })
        : s;
    case 'copy': {
      const c = copyOf(s);
      return c ? { ...s, clipboard: c } : s;
    }
    case 'cut': {
      // ponytail: cut with nothing selected is a no-op (spec says cut = copy + delete; copying the whole doc then deleting nothing is surprising)
      if (!s.selection.atoms.length && !s.selection.bonds.length && !(s.selection.objects?.length)) return s;
      return { ...deleteSel(s), clipboard: copyOf(s) };
    }
    case 'paste': {
      if (!s.clipboard) return s;
      const r = M.mergeDoc(s.doc, s.clipboard, BOND_LEN, BOND_LEN);
      return edit(s, r.doc, { atoms: r.atomIds, bonds: r.bondIds, objects: r.objectIds });
    }
    case 'setTemplate': return { ...s, template: a.template, tool: 'template' };
    case 'load': return { ...s, doc: a.doc, past: [], future: [], selection: { atoms: [], bonds: [], objects: [] }, hover: null };
    case 'addStroke': return a.pts.length >= 2 ? edit(s, M.addStroke(s.doc, a.pts, a.color, a.width).doc) : s;
    case 'eraseStrokes': return change(s, M.eraseStrokes(s.doc, a.ids));
    case 'clearStrokes': return change(s, M.clearStrokes(s.doc));
    case 'toggleStereo': return { ...s, showStereo: !s.showStereo };
    case 'cycleTemplateRotation': return { ...s, templateRotation: (s.templateRotation + 30) % 360 };
    case 'flip': return change(s, M.flipDoc(s.doc, selectedAtomIds(s), a.axis));
    case 'rotate90': return change(s, M.rotate90(s.doc, selectedAtomIds(s)));
    case 'setAtomElement': return change(s, M.setElement(s.doc, a.id, a.el));
    case 'changeCharge': return change(s, M.changeCharge(s.doc, a.id, a.delta));
    case 'setBondOrder': return change(s, M.setBondOrder(s.doc, a.id, a.order));
    case 'deleteItem':
      return edit(s, a.kind === 'atom' ? M.deleteAtoms(s.doc, [a.id]) : M.deleteBonds(s.doc, [a.id]));
  }
}
