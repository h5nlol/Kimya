// Document state + File menu logic: name/dirty, autosave + restore, save/open/new, import/export, copy, drag-and-drop.
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, Dispatch, DragEvent, ReactNode } from 'react';
import { PX_PER_UNIT } from '../types';
import type { Action, Analysis, AppState, Doc, SavedDoc } from '../types';
import { emptyDoc } from '../chem/model';
import { docToSmiles } from '../chem/ops';
import { download, isImageFile, readStructureFile, toMolfile, toPNG, toSVG } from '../io/export';
import { listDocs, loadCurrent, saveCurrent, saveDoc } from '../io/store';
import { DiscardDialog, MessageDialog, OpenDialog, PngDialog, SaveAsDialog } from './FileDialogs';
import type { PngBg } from './FileDialogs';
import { extractClipboardImage, insertDoc, insertImageObject } from './structure';
import { liveView } from '../sketcher/Canvas';
import type { MenuCtx } from './menus';

type Meta = { id: string | null; name: string; saved: Doc | null }; // saved = the doc as last saved / opened (null = never)
type Dlg = null | { k: 'open' } | { k: 'saveAs' } | { k: 'png' } | { k: 'discard'; then: () => void } | { k: 'msg'; title: string; text: string };

const uuid = () => crypto.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);
const isDirty = (m: Meta, doc: Doc) => (m.saved ? doc !== m.saved : doc.atoms.length > 0 || (doc.objects?.length ?? 0) > 0);
const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
const errText = (e: unknown) => (e instanceof Error && e.message ? e.message : String(e));

export function useFiles(state: AppState, dispatch: Dispatch<Action>, analysis: Analysis | null, phone: boolean) {
  const live = useRef(state);
  live.current = state;
  const an = useRef(analysis);
  an.current = analysis;
  const [meta, setMeta] = useState<Meta>({ id: null, name: 'Untitled', saved: null });
  const metaRef = useRef(meta);
  metaRef.current = meta;
  const [dlg, setDlg] = useState<Dlg>(null);
  const [flash, setFlash] = useState('');
  const [autosaveFail, setAutosaveFail] = useState(false);
  const [ready, setReady] = useState(false);
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const picInput = useRef<HTMLInputElement>(null);
  const flashTimer = useRef(0);

  const dirty = isDirty(meta, state.doc);
  const note = flash || (autosaveFail ? 'Autosave unavailable' : '');
  const say = (text: string) => {
    setFlash(text);
    window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(''), 2500);
  };
  const msg = (title: string, text: string) => setDlg({ k: 'msg', title, text });

  useEffect(() => { document.title = `${meta.name}${dirty ? ' •' : ''} — Kimya`; }, [meta.name, dirty]);

  // Restore the autosaved working document once, without an undo entry.
  useEffect(() => {
    let alive = true;
    (async () => {
      const cur = await loadCurrent();
      if (!alive || !cur || live.current.doc.atoms.length || (live.current.doc.objects?.length ?? 0) > 0 || live.current.past.length) return;
      let saved: Doc | null = null;
      if (cur.id) {
        try {
          const d = (await listDocs()).find((x) => x.id === cur.id);
          if (d && JSON.stringify(d.doc) === JSON.stringify(cur.doc)) saved = cur.doc;
        } catch { /* leave as unsaved */ }
      }
      if (!alive) return;
      dispatch({ type: 'load', doc: cur.doc });
      setMeta({ id: cur.id, name: cur.name || 'Untitled', saved });
    })().catch(() => setAutosaveFail(true)).finally(() => { if (alive) setReady(true); });
    return () => { alive = false; };
  }, [dispatch]);

  // Autosave 1 s after the last change.
  useEffect(() => {
    if (!ready) return;
    const t = window.setTimeout(() => {
      saveCurrent(state.doc, { id: meta.id, name: meta.name }).then(() => setAutosaveFail(false), () => setAutosaveFail(true));
    }, 1000);
    return () => window.clearTimeout(t);
  }, [ready, state.doc, meta.id, meta.name]);

  // A file dropped outside the canvas must not navigate the page away; clipboard image items take priority in paste.
  useEffect(() => {
    const stop = (e: globalThis.DragEvent) => { if (Array.from(e.dataTransfer?.types ?? []).includes('Files')) e.preventDefault(); };
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      const imgFile = extractClipboardImage(e.clipboardData);
      if (!imgFile) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      void insertImageObject(() => live.current, dispatch, imgFile).then((res) => {
        if (res?.warn) say(res.warn);
      });
    };
    window.addEventListener('dragover', stop);
    window.addEventListener('drop', stop);
    window.addEventListener('paste', onPaste, true);
    return () => {
      window.removeEventListener('dragover', stop);
      window.removeEventListener('drop', stop);
      window.removeEventListener('paste', onPaste, true);
    };
  }, [dispatch]);

  const guard = (then: () => void) => {
    if (isDirty(metaRef.current, live.current.doc)) setDlg({ k: 'discard', then });
    else then();
  };
  const loadDoc = (doc: Doc, id: string | null, name: string) => {
    dispatch({ type: 'load', doc });
    setMeta({ id, name, saved: id ? doc : null });
  };
  const persist = async (id: string, name: string) => {
    const doc = live.current.doc;
    await saveDoc({ id, name, doc, updatedAt: Date.now() });
    setMeta({ id, name, saved: doc });
    say('Saved');
  };
  const baseName = () => metaRef.current.name.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'Untitled';

  const readPicture = async (file: File, at?: { x: number; y: number }) => {
    const res = await insertImageObject(() => live.current, dispatch, file, at);
    if (!res) msg(`Couldn't insert ${file.name}`, "Couldn't read this file as an image");
    else if (res.warn) say(res.warn);
  };

  const readFile = async (file: File, at?: { x: number; y: number }) => {
    if (isImageFile(file)) {
      await readPicture(file, at);
      return;
    }
    try {
      const doc = await readStructureFile(file);
      if (!doc.atoms.length) throw new Error('The file contains no atoms.');
      insertDoc(live.current, dispatch, doc);
    } catch (e) { msg(`Couldn't import ${file.name}`, errText(e)); }
  };

  const exportAs = (kind: 'mol' | 'smi' | 'png' | 'svg') => {
    const doc = live.current.doc;
    try {
      if (kind === 'png') { setDlg({ k: 'png' }); return; }
      if (kind === 'mol') download(toMolfile(doc, metaRef.current.name), `${baseName()}.mol`, 'chemical/x-mdl-molfile');
      else if (kind === 'svg') download(toSVG(doc), `${baseName()}.svg`, 'image/svg+xml');
      else {
        const smi = an.current?.props?.smiles ?? docToSmiles(doc);
        if (!smi) throw new Error("This structure can't be written as SMILES yet.");
        download(smi + '\n', `${baseName()}.smi`, 'chemical/x-daylight-smiles');
      }
    } catch (e) { msg('Export failed', errText(e)); }
  };
  const exportPng = async (bg: PngBg) => {
    try { download(await toPNG(live.current.doc, bg), `${baseName()}.png`, 'image/png'); }
    catch (e) { msg('Export failed', errText(e)); }
  };

  const copyText = (kind: 'smiles' | 'inchi') => {
    const p = an.current?.props;
    const t = kind === 'smiles' ? p?.smiles : p?.inchi;
    if (!t) return;
    const label = kind === 'smiles' ? 'SMILES' : 'InChI';
    (navigator.clipboard?.writeText(t) ?? Promise.reject(new Error('no clipboard'))).then(() => say(`Copied ${label}`), () => say('Your browser blocked copying'));
  };
  const copyImage = async () => {
    try {
      if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error('unsupported');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': toPNG(live.current.doc, 'white') })]);
      say('Copied image');
    } catch { msg('Copy Image', 'Your browser blocked image copy — use File › Export › PNG'); }
  };

  const save = () => {
    const m = metaRef.current;
    if (!m.id) setDlg({ k: 'saveAs' });
    else persist(m.id, m.name).catch(() => msg('Save failed', "Couldn't save. Browser storage may be unavailable."));
  };
  const file: MenuCtx['file'] = {
    newDoc: () => guard(() => loadDoc(emptyDoc(), null, 'Untitled')),
    open: () => setDlg({ k: 'open' }),
    save,
    saveAs: () => setDlg({ k: 'saveAs' }),
    importFile: () => input.current?.click(),
    insertPicture: () => picInput.current?.click(),
    exportAs, copyText, copyImage,
    canNew: meta.id !== null || state.doc.atoms.length > 0 || (state.doc.objects?.length ?? 0) > 0,
  };

  const close = () => setDlg(null);
  const openSaved = (d: SavedDoc) => { setDlg(null); guard(() => loadDoc(d.doc, d.id, d.name)); };
  const dialogs: ReactNode = (
    <>
      <input
        ref={input} type="file" accept=".mol,.sdf,.smi,.smiles,.txt" hidden aria-hidden tabIndex={-1}
        onChange={(e: ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void readFile(f); }}
      />
      <input
        ref={picInput} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml,.png,.jpg,.jpeg,.webp,.gif,.svg" hidden aria-hidden tabIndex={-1}
        onChange={(e: ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void readPicture(f); }}
      />
      {dlg?.k === 'open' && <OpenDialog onOpen={openSaved} onClose={close} phone={phone} />}
      {dlg?.k === 'saveAs' && <SaveAsDialog name={meta.name} onSave={(n) => persist(uuid(), n)} onClose={close} phone={phone} />}
      {dlg?.k === 'png' && <PngDialog onExport={(bg) => void exportPng(bg)} onClose={close} phone={phone} />}
      {dlg?.k === 'discard' && <DiscardDialog name={meta.name} onDiscard={dlg.then} onClose={close} phone={phone} />}
      {dlg?.k === 'msg' && <MessageDialog title={dlg.title} text={dlg.text} onClose={close} phone={phone} />}
    </>
  );

  /** Spread onto the canvas wrapper. */
  const drop = {
    className: dragging ? ' drop-target' : '',
    onDragEnter: (e: DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); depth.current++; setDragging(true); },
    onDragOver: (e: DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; },
    onDragLeave: (e: DragEvent) => { if (!hasFiles(e)) return; if (--depth.current <= 0) { depth.current = 0; setDragging(false); } },
    onDrop: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current = 0;
      setDragging(false);
      const f = e.dataTransfer.files[0];
      if (!f) return;
      let at: { x: number; y: number } | undefined;
      const r = document.querySelector('svg[data-canvas]')?.getBoundingClientRect();
      if (r && r.width && r.height) {
        const v = liveView.get?.() ?? live.current.view;
        const k = PX_PER_UNIT * v.zoom;
        at = { x: (e.clientX - r.left - v.x) / k, y: (e.clientY - r.top - v.y) / k };
      }
      void readFile(f, at);
    },
  };

  return { name: meta.name, dirty, file, note, dialogs, drop };
}
