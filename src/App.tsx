import type { ReactNode } from 'react';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { Menu as MenuIcon, Redo2, Undo2 } from 'lucide-react';
import { initialState, reducer } from './state';
import { Canvas } from './sketcher/Canvas';
import type { ContextTarget, Template } from './types';
import { useAnalysis } from './chem/analyze';
import { buildMenus } from './ui/menus';
import type { Theme } from './ui/menus';
import { handleKey } from './ui/keys';
import { useMedia } from './ui/useMedia';
import { useSettings } from './settings';
import { MenuBar } from './ui/MenuBar';
import { Toolbar } from './ui/Toolbar';
import { PenBar } from './ui/PenBar';
import { AtomsBar } from './ui/AtomsBar';
import { Formula, PanelTabs, PropertiesPanel, plural } from './ui/PropertiesPanel';
import { Pane3D } from './ui/Pane3D';
import { StatusBar } from './ui/StatusBar';
import { PhoneToolbar } from './ui/PhoneToolbar';
import { BottomSheet } from './ui/BottomSheet';
import { Drawer } from './ui/Drawer';
import { ContextMenu } from './ui/ContextMenu';
import { PeriodicTable } from './ui/PeriodicTable';
import { TemplateWindow } from './ui/TemplateWindow';
import { RadicalsTable } from './ui/RadicalsTable';
import { ShortcutsDialog } from './ui/ShortcutsDialog';
import { CheckDialog, FromTextDialog } from './ui/StructureDialogs';
import { ImportDialog } from './ui/ImportDialog';
import { SettingsDialog } from './ui/SettingsDialog';
import { insertDocs, insertFromText, pasteAction } from './ui/structure';
import { ATOM_BAR } from './ui/tools';
import { useFiles } from './ui/useFiles';
import { Intro, introUnseen } from './intro/Intro';
import { AnalysisTargetProvider, useTargetValue } from './ui/AnalysisTarget';

function loadTheme(): Theme {
  try {
    const t = localStorage.getItem('kimya.theme');
    if (t === 'light' || t === 'dark' || t === 'system') return t;
  } catch { /* storage unavailable */ }
  return 'system';
}

export default function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const analysis = useAnalysis(state.doc);
  const selectTool = useCallback(() => dispatch({ type: 'setTool', tool: 'select' }), []);
  const targetInfo = useTargetValue(state, analysis, selectTool);
  const phone = useMedia('(max-width: 767px)');
  const [theme, setTheme] = useState<Theme>(loadTheme);
  const { settings, update: updateSettings } = useSettings();
  const [propsOpen, setPropsOpen] = useState(true);
  const [drawer, setDrawer] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  const [intro, setIntro] = useState(introUnseen); // opens on the first visit; Help > Introduction & tutorial reopens it
  const systemDark = useMedia('(prefers-color-scheme: dark)');
  const [table, setTable] = useState(false);
  const [tplWin, setTplWin] = useState(false);
  const [radicals, setRadicals] = useState(false);
  const [check, setCheck] = useState(false);
  const [fromText, setFromText] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pane3d, setPane3d] = useState(false);
  const [run3d, setRun3d] = useState(0);
  const open3D = useCallback(() => { setPane3d(true); setRun3d((n) => n + 1); }, []);
  const close3D = useCallback(() => setPane3d(false), []);
  const pick3D = useCallback((id: number | null) => dispatch({ type: 'select', selection: { atoms: id == null ? [] : [id], bonds: [] } }), []);
  const [extra, setExtra] = useState<string[]>([]);
  const [ctx, setCtx] = useState<ContextTarget | null>(null);
  const closeCtx = useCallback(() => setCtx(null), []);
  const files = useFiles(state, dispatch, analysis, phone);
  const fileRef = useRef(files.file);
  fileRef.current = files.file;

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', theme);
    try { localStorage.setItem('kimya.theme', theme); } catch { /* ignore */ }
  }, [theme]);

  const open3dRef = useRef(pane3d);
  open3dRef.current = pane3d;
  const live = useRef(state);
  live.current = state;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { handleKey(e, live.current, dispatch, { save: () => fileRef.current.save(), openFile: () => fileRef.current.open(), newDoc: () => fileRef.current.newDoc(), openTemplates: () => setTplWin(true), openRadicals: () => setRadicals(true), open3D, openImport: () => setImportOpen(true), close3D, is3DOpen: () => open3dRef.current }); };
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      e.preventDefault();
      void pasteAction(() => live.current, dispatch, e.clipboardData);
    };
    document.addEventListener('keydown', onKey);
    window.addEventListener('paste', onPaste);
    return () => { document.removeEventListener('keydown', onKey); window.removeEventListener('paste', onPaste); };
  }, [open3D, close3D]);

  const menus = buildMenus({
    state, dispatch, theme, setTheme, propsOpen, atomColors: settings.atomColors, setAtomColors: (atomColors) => updateSettings({ atomColors }),
    toggleProps: () => setPropsOpen((o) => !o),
    openShortcuts: () => setShortcuts(true),
    openIntro: () => setIntro(true),
    openTemplates: () => setTplWin(true),
    openRadicals: () => setRadicals(true),
    analysis,
    openCheck: () => setCheck(true),
    openFromText: () => setFromText(true),
    openImport: () => setImportOpen(true),
    openSettings: () => setSettingsOpen(true),
    open3D,
    file: files.file,
  });

  const pickElement = (el: string) => {
    dispatch({ type: 'setElement', el });
    setExtra((x) => (ATOM_BAR.includes(el) || x.includes(el) ? x : [...x, el]));
    setTable(false);
  };

  const pickTemplate = (template: Template) => {
    dispatch({ type: 'setTemplate', template });
    setTplWin(false);
    setRadicals(false);
  };

  const { className: _c, ...dropHandlers } = files.drop;
  const canvas = (
    <>
      <Canvas state={state} dispatch={dispatch} onContextMenu={setCtx} analysis={analysis} />
      {(state.tool === 'pen' || state.tool === 'eraser') && <PenBar state={state} dispatch={dispatch} phone={phone} />}
    </>
  );
  const overlays = (
    <>
      {table && <PeriodicTable onPick={pickElement} onClose={() => setTable(false)} phone={phone} />}
      {tplWin && <TemplateWindow onPick={pickTemplate} onClose={() => setTplWin(false)} phone={phone} />}
      {radicals && <RadicalsTable onPick={pickTemplate} onClose={() => setRadicals(false)} phone={phone} />}
      {shortcuts && <ShortcutsDialog onClose={() => setShortcuts(false)} phone={phone} />}
      {check && <CheckDialog analysis={analysis} onClose={() => setCheck(false)} phone={phone} />}
      {fromText && <FromTextDialog onInsert={(t) => insertFromText(() => live.current, dispatch, t)} onClose={() => setFromText(false)} phone={phone} />}
      {importOpen && <ImportDialog onInsert={(docs) => insertDocs(() => live.current, dispatch, docs)} onClose={() => setImportOpen(false)} phone={phone} />}
      {settingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)} phone={phone} />}
      {files.dialogs}
      {intro && <Intro phone={phone} dark={theme === 'dark' || (theme === 'system' && systemDark)} onClose={() => setIntro(false)} />}
      {ctx && <ContextMenu target={ctx} doc={state.doc} dispatch={dispatch} onClose={closeCtx} phone={phone} selection={state.selection.atoms} />}
    </>
  );

  const pane = pane3d && <Pane3D doc={state.doc} selected={state.selection.atoms} onPick={pick3D} onClose={close3D} phone={phone} runKey={run3d} onInsertSmiles={(smiles) => insertFromText(() => live.current, dispatch, smiles)} />;

  const summary: ReactNode = analysis && analysis.errors > 0 ? `${plural(analysis.errors, 'atom')} with valence errors`
    : analysis?.props ? <><Formula text={analysis.props.formula} /> · {analysis.props.mw.toFixed(2)} g/mol</>
    : `${plural(state.doc.atoms.length, 'atom')} · ${plural(state.doc.bonds.length, 'bond')}`;

  if (phone) {
    return (
      <AnalysisTargetProvider value={targetInfo}>
      <div className="app phone">
        <header className="topbar">
          <button type="button" className="btn-icon" aria-label="Open menu" onClick={() => setDrawer(true)}><MenuIcon size={20} aria-hidden /></button>
          <h1 className="title">{files.name}{files.dirty ? ' •' : ''}</h1>
          <button type="button" className="btn-icon" aria-label="Undo" disabled={!state.past.length} onClick={() => dispatch({ type: 'undo' })}><Undo2 size={20} aria-hidden /></button>
          <button type="button" className="btn-icon" aria-label="Redo" disabled={!state.future.length} onClick={() => dispatch({ type: 'redo' })}><Redo2 size={20} aria-hidden /></button>
        </header>
        <main className="phone-main">
          <div className={'canvas-wrap' + files.drop.className} style={{ flex: 1 }} {...dropHandlers}>{canvas}</div>
          <BottomSheet summary={summary}>
            <PanelTabs state={state} analysis={analysis} dispatch={dispatch} />
          </BottomSheet>
        </main>
        <PhoneToolbar state={state} dispatch={dispatch} extra={extra} onMore={() => setTable(true)} onOpen3D={open3D} view3d={pane3d} />
        {drawer && <Drawer menus={menus} onClose={() => setDrawer(false)} />}
        {pane}
        {overlays}
      </div>
      </AnalysisTargetProvider>
    );
  }

  return (
    <AnalysisTargetProvider value={targetInfo}>
    <div className="app">
      <MenuBar menus={menus} propsOpen={propsOpen} toggleProps={() => setPropsOpen((o) => !o)} />
      <div className="app-body">
        <Toolbar state={state} dispatch={dispatch} onOpen3D={open3D} view3d={pane3d} />
        <AtomsBar state={state} dispatch={dispatch} extra={extra} onMore={() => setTable(true)} />
        <main className={'canvas-wrap' + files.drop.className} {...dropHandlers}>{canvas}</main>
        {pane}
        {propsOpen && <PropertiesPanel state={state} analysis={analysis} dispatch={dispatch} onClose={() => setPropsOpen(false)} />}
      </div>
      <StatusBar state={state} analysis={analysis} view3d={pane3d} note={files.note} />
      {overlays}
    </div>
    </AnalysisTargetProvider>
  );
}
