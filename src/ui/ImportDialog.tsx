import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Check, CircleAlert } from 'lucide-react';
import type { Doc } from '../types';
import { getRDKit } from '../chem/rdkit';
import { smilesToDocChecked } from '../chem/importParse';
import { cidOf, detectLineType, pubchemByCid, pubchemByInchi, pubchemByName } from '../net/pubchem';
import type { LineType, PubchemHit } from '../net/pubchem';
import { Dialog } from './Dialog';

export const MAX_LINES = 20;
const LOOKUP_DELAY_MS = 500; // wait for typing to pause before hitting PubChem

type Res = { ok: true; doc: Doc; note?: string } | { ok: false; error: string; transient?: boolean };
const TYPE_LABEL: Record<LineType, string> = { smiles: 'SMILES', inchi: 'InChI', name: 'Name', cid: 'CID' };

const fromSmiles = (smiles: string, note?: string): Res => {
  const r = smilesToDocChecked(smiles);
  return 'doc' in r ? { ok: true, doc: r.doc, note } : { ok: false, error: r.error };
};

/** Resolve one line to a structure. SMILES is parsed locally; everything else goes through PubChem first. */
async function resolve(line: string, type: LineType, signal: AbortSignal): Promise<Res> {
  try {
    if (type === 'smiles') return fromSmiles(line);
    let hit: PubchemHit | null;
    if (type === 'inchi') hit = await pubchemByInchi(line, { signal });
    else if (type === 'cid') hit = await pubchemByCid(cidOf(line)!, { signal });
    else hit = await pubchemByName(line, { signal });
    if (!hit) return { ok: false, error: type === 'inchi' ? 'InChI not found' : 'Not found' };
    return fromSmiles(hit.smiles, hit.title ? `${hit.title} (CID ${hit.cid})` : `CID ${hit.cid}`);
  } catch (e) {
    return { ok: false, error: (e as Error).message || 'Lookup failed', transient: true };
  }
}

/** File > Import Structure: one structure per line (SMILES, InChI, name, PubChem CID), checked line by line before anything is inserted. */
export function ImportDialog({ onInsert, onClose, phone }: { onInsert: (docs: Doc[]) => void; onClose: () => void; phone?: boolean }) {
  const [text, setText] = useState('');
  const [res, setRes] = useState<Record<string, Res>>({});
  const [ready, setReady] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const ctl = useRef<AbortController | null>(null);
  const inflight = useRef(new Set<string>());

  useEffect(() => {
    ctl.current = new AbortController();
    const t = window.setTimeout(() => input.current?.focus(), 0);
    let live = true;
    getRDKit().then(() => { if (live) setReady(true); }, () => { /* each line then shows "Loading RDKit…" */ });
    return () => { live = false; window.clearTimeout(t); ctl.current?.abort(); inflight.current.clear(); };
  }, []);

  const all = useMemo(() => text.split('\n').map((l) => l.trim()).filter(Boolean), [text]);
  const lines = all.slice(0, MAX_LINES);
  const key = lines.join('\n');

  useEffect(() => {
    if (!ready) return;
    const signal = ctl.current!.signal;
    const todo = key.split('\n').filter((l) => l && !(l in res) && !inflight.current.has(l));
    const local = todo.filter((l) => detectLineType(l) === 'smiles');
    const remote = todo.filter((l) => detectLineType(l) !== 'smiles');
    if (local.length) setRes((p) => ({ ...p, ...Object.fromEntries(local.map((l) => [l, fromSmiles(l)])) }));
    if (!remote.length) return;
    const timer = window.setTimeout(() => {
      for (const l of remote) {
        if (inflight.current.has(l)) continue;
        inflight.current.add(l);
        void resolve(l, detectLineType(l)!, signal).then((r) => {
          inflight.current.delete(l);
          if (!signal.aborted) setRes((p) => ({ ...p, [l]: r }));
        });
      }
    }, LOOKUP_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [key, ready, res]);

  const rows = lines.map((l) => ({ line: l, type: detectLineType(l)!, r: res[l] }));
  const pending = rows.some((x) => !x.r);
  const okDocs = rows.flatMap((x) => (x.r?.ok ? [x.r.doc] : []));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (pending || !okDocs.length) return;
    onInsert(okDocs);
    onClose();
  };
  const change = (v: string) => {
    setText(v);
    // a failed network lookup may succeed next time: forget it so editing the text retries
    setRes((p) => (Object.values(p).some((r) => !r.ok && r.transient) ? Object.fromEntries(Object.entries(p).filter(([, r]) => r.ok || !r.transient)) : p));
  };

  return (
    <Dialog title="Import Structure" onClose={onClose} phone={phone} grid className="import-dlg">
      <form className="imp-form" onSubmit={submit}>
        <label htmlFor="imp-input" className="muted">SMILES, InChI, name or PubChem CID (CID 3672), one per line, up to {MAX_LINES}</label>
        <textarea
          id="imp-input" ref={input} className="field imp-input" dir="ltr" rows={5} value={text}
          placeholder={'ibuprofen\nCC(=O)Oc1ccccc1C(=O)O\nCID 2244'}
          autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false}
          onChange={(e) => change(e.target.value)}
        />
        {all.length > MAX_LINES && <p className="props-error" role="alert">Only the first {MAX_LINES} lines are imported.</p>}
        {rows.length > 0 && (
          <ul className="imp-list" aria-label="Detected structures">
            {rows.map(({ line, type, r }, i) => (
              <li key={i} className="imp-row" data-state={!r ? 'pending' : r.ok ? 'ok' : 'error'}>
                <span className="imp-type">{TYPE_LABEL[type]}</span>
                <span className="imp-line" dir="ltr" title={line}>{line}</span>
                <span className="imp-status" role="status">
                  {!r ? (ready ? (type === 'smiles' ? 'Reading…' : 'Looking up…') : 'Loading RDKit…')
                    : r.ok ? <><Check size={14} aria-hidden /> {r.note ?? 'OK'}</>
                    : <><CircleAlert size={14} aria-hidden /> {r.error}</>}
                </span>
              </li>
            ))}
          </ul>
        )}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={pending || !okDocs.length}>{okDocs.length > 1 ? `Insert ${okDocs.length}` : 'Insert'}</button>
        </div>
      </form>
    </Dialog>
  );
}
