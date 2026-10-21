import type { Dispatch } from 'react';
import type { Action, Analysis, AppState, ColorScheme, Doc } from '../types';
import { SCHEMES } from '../chem/colors';
import { bringToFront, sendToBack } from '../chem/model';
import { addExplicitHs, removeExplicitHs } from '../chem/ops';
import { deleteAction } from './keys';
import { cleanAction, copyAction, fitView } from './structure';

export type Theme = 'system' | 'light' | 'dark';

export type MenuItem = {
  label: string;
  shortcut?: string;
  onSelect?: () => void;
  disabled?: boolean;
  checked?: boolean;
  items?: MenuItem[]; // submenu, shown inline
  separator?: boolean;
};
export type Menu = { label: string; items: MenuItem[] };

export type MenuCtx = {
  state: AppState;
  dispatch: Dispatch<Action>;
  theme: Theme;
  atomColors: ColorScheme;
  setAtomColors: (s: ColorScheme) => void;
  setTheme: (t: Theme) => void;
  propsOpen: boolean;
  toggleProps: () => void;
  openShortcuts: () => void;
  openIntro: () => void;
  openTemplates: () => void;
  openRadicals: () => void;
  analysis: Analysis | null;
  openCheck: () => void;
  openFromText: () => void;
  openImport: () => void;
  openSettings: () => void;
  open3D: () => void;
  file: {
    newDoc: () => void; open: () => void; save: () => void; saveAs: () => void; importFile: () => void;
    insertPicture?: () => void;
    exportAs: (kind: 'mol' | 'smi' | 'png' | 'svg') => void;
    copyText: (kind: 'smiles' | 'inchi') => void; copyImage: () => void;
    canNew: boolean;
  };
};

const sep: MenuItem = { label: '', separator: true };

export function buildMenus(c: MenuCtx): Menu[] {
  const { state, dispatch } = c;
  const objSel = state.selection.objects ?? [];
  const hasSel = state.selection.atoms.length + state.selection.bonds.length + objSel.length > 0;
  const hasAny = state.doc.atoms.length > 0;
  const hasContent = hasAny || (state.doc.objects?.length ?? 0) > 0 || (state.doc.strokes?.length ?? 0) > 0;
  const commitIfChanged = (doc: Doc) => { if (doc !== state.doc) dispatch({ type: 'commit', doc }); };
  const themeItem = (label: string, t: Theme): MenuItem => ({ label, checked: c.theme === t, onSelect: () => c.setTheme(t) });
  return [
    { label: 'File', items: [
      { label: 'New', shortcut: 'Ctrl+Alt+N', onSelect: c.file.newDoc, disabled: !c.file.canNew },
      { label: 'Open…', shortcut: 'Ctrl+O', onSelect: c.file.open },
      sep,
      { label: 'Save', shortcut: 'Ctrl+S', onSelect: c.file.save },
      { label: 'Save As…', onSelect: c.file.saveAs },
      sep,
      { label: 'Import…', onSelect: c.file.importFile },
      { label: 'Import Structure…', shortcut: 'Ctrl+Shift+I', onSelect: c.openImport },
      { label: 'Settings…', onSelect: c.openSettings },
      sep,
      { label: 'Export', items: [
        { label: 'MDL Molfile (.mol)', disabled: !hasAny, onSelect: () => c.file.exportAs('mol') },
        { label: 'SMILES (.smi)', disabled: !hasAny, onSelect: () => c.file.exportAs('smi') },
        { label: 'PNG Image (.png)', disabled: !hasContent, onSelect: () => c.file.exportAs('png') },
        { label: 'SVG Image (.svg)', disabled: !hasContent, onSelect: () => c.file.exportAs('svg') },
      ] },
    ] },
    { label: 'Edit', items: [
      { label: 'Undo', shortcut: 'Ctrl+Z', disabled: !state.past.length, onSelect: () => dispatch({ type: 'undo' }) },
      { label: 'Redo', shortcut: 'Ctrl+Y', disabled: !state.future.length, onSelect: () => dispatch({ type: 'redo' }) },
      sep,
      { label: 'Cut', shortcut: 'Ctrl+X', disabled: !hasSel, onSelect: () => copyAction(state, dispatch, true) },
      { label: 'Copy', shortcut: 'Ctrl+C', disabled: !hasSel, onSelect: () => copyAction(state, dispatch, false) },
      { label: 'Paste', shortcut: 'Ctrl+V', disabled: !state.clipboard, onSelect: () => dispatch({ type: 'paste' }) },
      { label: 'Delete', shortcut: 'Del', disabled: !hasSel && !state.hover, onSelect: () => deleteAction(state, dispatch) },
      sep,
      { label: 'Bring to Front', disabled: !objSel.length, onSelect: () => commitIfChanged(bringToFront(state.doc, objSel)) },
      { label: 'Send to Back', disabled: !objSel.length, onSelect: () => commitIfChanged(sendToBack(state.doc, objSel)) },
      sep,
      { label: 'Copy as SMILES', disabled: !c.analysis?.props, onSelect: () => c.file.copyText('smiles') },
      { label: 'Copy as InChI', disabled: !c.analysis?.props?.inchi, onSelect: () => c.file.copyText('inchi') },
      { label: 'Copy Image', disabled: !hasContent, onSelect: c.file.copyImage },
      sep,
      { label: 'Select All', shortcut: 'Ctrl+A', disabled: !hasContent, onSelect: () => dispatch({ type: 'selectAll' }) },
      { label: 'Clear', shortcut: 'Ctrl+Del', disabled: !hasContent, onSelect: () => dispatch({ type: 'clear' }) },
      sep,
      { label: 'Flip Left to Right', disabled: !hasAny, onSelect: () => dispatch({ type: 'flip', axis: 'leftRight' }) },
      { label: 'Flip Top to Bottom', disabled: !hasAny, onSelect: () => dispatch({ type: 'flip', axis: 'topBottom' }) },
      { label: 'Rotate 90°', disabled: !hasAny, onSelect: () => dispatch({ type: 'rotate90' }) },
    ] },
    { label: 'Insert', items: [
      { label: 'Picture…', onSelect: c.file.insertPicture },
    ] },
    { label: 'Tools', items: [
      { label: 'Clean Structure', shortcut: 'F9', disabled: !hasAny, onSelect: () => cleanAction(state, dispatch) },
      { label: 'Check Structure', disabled: !hasAny, onSelect: c.openCheck },
      sep,
      { label: 'Add Explicit Hydrogens', disabled: !hasAny || !c.analysis, onSelect: () => c.analysis && commitIfChanged(addExplicitHs(state.doc, c.analysis)) },
      { label: 'Remove Explicit Hydrogens', disabled: !hasAny, onSelect: () => commitIfChanged(removeExplicitHs(state.doc)) },
      sep,
      { label: 'Generate', items: [
        { label: 'Stereo Descriptors', checked: state.showStereo, onSelect: () => dispatch({ type: 'toggleStereo' }) },
        { label: 'Structure from SMILES…', onSelect: c.openFromText },
      ] },
      sep,
      { label: '3D Optimization', shortcut: 'Ctrl+Shift+3', onSelect: c.open3D },
    ] },
    { label: 'Templates', items: [
      { label: 'Template Window', shortcut: 'F5', onSelect: c.openTemplates },
      { label: 'Table of Radicals', shortcut: 'F6', onSelect: c.openRadicals },
    ] },
    { label: 'View', items: [
      { label: 'Theme', items: [themeItem('System', 'system'), themeItem('Light', 'light'), themeItem('Dark', 'dark')] },
      { label: 'Atom Colors', items: SCHEMES.map((s) => ({ label: s.label, checked: c.atomColors === s.id, onSelect: () => c.setAtomColors(s.id) })) },
      sep,
      { label: 'Fit to Window', shortcut: 'Ctrl+Alt+0', onSelect: () => fitView(state, dispatch) },
      { label: 'Properties panel', checked: c.propsOpen, onSelect: c.toggleProps },
    ] },
    { label: 'Help', items: [
      { label: 'Introduction & tutorial', onSelect: c.openIntro },
      { label: 'Keyboard shortcuts', onSelect: c.openShortcuts },
    ] },
  ];
}
