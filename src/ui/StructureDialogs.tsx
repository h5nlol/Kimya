import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { Analysis } from '../types';
import { rdkitReady } from '../chem/ops';
import { Dialog } from './Dialog';
import { plural } from './PropertiesPanel';

/** Tools > Check Structure result. */
export function CheckDialog({ analysis, onClose, phone }: { analysis: Analysis | null; onClose: () => void; phone?: boolean }) {
  const n = analysis?.errors ?? 0;
  const msg = !analysis ? 'RDKit is still loading. Try again in a moment.'
    : n === 0 ? 'No problems found'
    : `${plural(n, 'atom')} ${n === 1 ? 'has a valence error' : 'have valence errors'} (highlighted in red)`;
  return (
    <Dialog title="Check Structure" onClose={onClose} phone={phone}>
      <p className={n > 0 ? 'props-error' : undefined}>{msg}</p>
      <div className="dialog-actions"><button type="button" className="btn" onClick={onClose}>Close</button></div>
    </Dialog>
  );
}

/** Tools > Generate > Structure from SMILES. `onInsert` resolves false when the text can't be read (after waiting for RDKit). */
export function FromTextDialog({ onInsert, onClose, phone }: { onInsert: (text: string) => Promise<boolean>; onClose: () => void; phone?: boolean }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { const t = window.setTimeout(() => input.current?.focus(), 0); return () => window.clearTimeout(t); }, []);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    if (await onInsert(text)) onClose();
    else setError(rdkitReady() ? "Couldn't read that structure" : 'RDKit is still loading. Try again in a moment.');
  };
  return (
    <Dialog title="Structure from SMILES" onClose={onClose} phone={phone}>
      <form className="from-text" onSubmit={submit}>
        <label htmlFor="from-text-input" className="muted">SMILES</label>
        <input
          id="from-text-input" ref={input} className="field" type="text" dir="ltr" value={text}
          autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false}
          aria-invalid={error ? true : undefined} aria-describedby={error ? 'from-text-err' : undefined}
          onChange={(e) => { setText(e.target.value); setError(''); }}
        />
        {error && <p id="from-text-err" className="props-error" role="alert">{error}</p>}
        <div className="dialog-actions"><button type="submit" className="btn btn-primary" disabled={!text.trim()}>Insert</button></div>
      </form>
    </Dialog>
  );
}
