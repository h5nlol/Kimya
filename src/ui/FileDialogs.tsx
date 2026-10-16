import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Trash2 } from 'lucide-react';
import type { SavedDoc } from '../types';
import { deleteDoc, listDocs } from '../io/store';
import { DocView, fitViewBox } from '../sketcher/DocView';
import { Dialog } from './Dialog';
import { plural } from './PropertiesPanel';

type P = { onClose: () => void; phone?: boolean };

const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto', style: 'short' });
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [['second', 60], ['minute', 60], ['hour', 24], ['day', 30]];

/** "2 min. ago", "yesterday"; older than ~30 days falls back to a date. */
export function relativeDate(t: number, now = Date.now()): string {
  let v = Math.round((t - now) / 1000);
  for (const [unit, step] of UNITS) {
    if (Math.abs(v) < step) return rtf.format(v, unit);
    v = Math.round(v / step);
  }
  return new Date(t).toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric' });
}

/** File > Open: saved documents, newest first. */
export function OpenDialog({ onOpen, onClose, phone }: P & { onOpen: (d: SavedDoc) => void }) {
  const [docs, setDocs] = useState<SavedDoc[] | null>(null);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    listDocs().then((d) => { if (live) setDocs(d); }, () => { if (live) { setDocs([]); setError("Couldn't read saved documents."); } });
    return () => { live = false; };
  }, []);
  const remove = (id: string) => {
    setConfirm(null);
    deleteDoc(id).then(() => setDocs((d) => d && d.filter((x) => x.id !== id)), () => setError("Couldn't delete that document."));
  };
  return (
    <Dialog title="Open" onClose={onClose} phone={phone} grid className="open-docs">
      {error && <p className="props-error" role="alert">{error}</p>}
      {docs === null && <p className="muted">Loading…</p>}
      {docs?.length === 0 && !error && <p className="muted">No saved documents yet. Use File › Save.</p>}
      {docs && docs.length > 0 && (
        <ul className="doc-list">
          {docs.map((d) => (
            <li key={d.id} className="doc-row">
              <button type="button" className="doc-open" onClick={() => onOpen(d)}>
                <span className="doc-thumb">
                  <svg viewBox={fitViewBox(d.doc, 14, 6)} aria-hidden><DocView doc={d.doc} scale={14} /></svg>
                </span>
                <span className="doc-text">
                  <span className="doc-name">{d.name}</span>
                  <span className="doc-meta">{relativeDate(d.updatedAt)} · {plural(d.doc.atoms.length, 'atom')}</span>
                </span>
              </button>
              {confirm === d.id ? (
                <span className="doc-confirm">
                  <span>Delete?</span>
                  <button type="button" className="btn" onClick={() => remove(d.id)}>Yes</button>
                  <button type="button" className="btn" onClick={() => setConfirm(null)}>No</button>
                </span>
              ) : (
                <button type="button" className="btn-icon" aria-label={`Delete ${d.name}`} onClick={() => setConfirm(d.id)}><Trash2 size={16} aria-hidden /></button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

/** File > Save As. */
export function SaveAsDialog({ name, onSave, onClose, phone }: P & { name: string; onSave: (name: string) => Promise<void> }) {
  const [text, setText] = useState(name);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { const t = window.setTimeout(() => { input.current?.focus(); input.current?.select(); }, 0); return () => window.clearTimeout(t); }, []);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const n = text.trim();
    if (!n) return;
    onSave(n).then(onClose, () => setError("Couldn't save. Browser storage may be unavailable."));
  };
  return (
    <Dialog title="Save As" onClose={onClose} phone={phone}>
      <form className="from-text" onSubmit={submit}>
        <label htmlFor="save-name" className="muted">Name</label>
        <input
          id="save-name" ref={input} className="field" type="text" value={text} autoComplete="off" spellCheck={false}
          aria-invalid={error ? true : undefined} aria-describedby={error ? 'save-err' : undefined}
          onChange={(e) => { setText(e.target.value); setError(''); }}
        />
        {error && <p id="save-err" className="props-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={!text.trim()}>Save</button>
        </div>
      </form>
    </Dialog>
  );
}

/** Shown before New / Open when there are unsaved changes. */
export function DiscardDialog({ name, onDiscard, onClose, phone }: P & { name: string; onDiscard: () => void }) {
  return (
    <Dialog title="Unsaved changes" onClose={onClose} phone={phone}>
      <p>Discard changes to <strong>{name}</strong>?</p>
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" onClick={() => { onClose(); onDiscard(); }}>Discard</button>
      </div>
    </Dialog>
  );
}

export type PngBg = 'white' | 'transparent';
export const loadPngBg = (): PngBg => {
  try { if (localStorage.getItem('kimya.pngBg') === 'transparent') return 'transparent'; } catch { /* storage unavailable */ }
  return 'white';
};

/** Export > PNG Image options. */
export function PngDialog({ onExport, onClose, phone }: P & { onExport: (bg: PngBg) => void }) {
  const [bg, setBg] = useState<PngBg>(loadPngBg);
  const go = () => {
    try { localStorage.setItem('kimya.pngBg', bg); } catch { /* ignore */ }
    onClose();
    onExport(bg);
  };
  return (
    <Dialog title="Export PNG Image" onClose={onClose} phone={phone}>
      <fieldset className="radio-group">
        <legend className="muted">Background</legend>
        {(['white', 'transparent'] as const).map((v) => (
          <label key={v} className="radio-row">
            <input type="radio" name="png-bg" checked={bg === v} onChange={() => setBg(v)} />
            {v === 'white' ? 'White' : 'Transparent'}
          </label>
        ))}
      </fieldset>
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" onClick={go}>Export</button>
      </div>
    </Dialog>
  );
}

/** Small error / info dialog. */
export function MessageDialog({ title, text, onClose, phone }: P & { title: string; text: string }) {
  return (
    <Dialog title={title} onClose={onClose} phone={phone}>
      <p>{text}</p>
      <div className="dialog-actions"><button type="button" className="btn" onClick={onClose}>Close</button></div>
    </Dialog>
  );
}
