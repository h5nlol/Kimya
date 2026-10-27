// Smell tab (SPEC V1.1): POST /smell on the analysis server for the single selected structure. A multi-label odor model
// (OpenPOM-style MPNN, 138 words); results are probabilities that an expert would use the word, not intensities.
import { useEffect, useRef, useState } from 'react';
import type { Doc } from '../types';
import { getRDKit } from '../chem/rdkit';
import { docToSmiles } from '../chem/ops';
import { postSmell } from '../net/server';
import type { SmellResponse } from '../net/server';
import { WAKING_TEXT, useServerHealth, whenReady } from '../net/serverHealth';

const TOP = 5;
/** Canonical SMILES -> answer, for the session (the device cache in fetchCached lasts days). */
const memo = new Map<string, SmellResponse>();
const pct = (p: number) => (p < 0.005 ? '<1%' : `${Math.round(p * 100)}%`);

function Bars({ items, accentFirst }: { items: SmellResponse['descriptors']; accentFirst: boolean }) {
  return (
    <ul className="sm-bars">
      {items.map((d, i) => (
        <li key={d.name} className={accentFirst && i === 0 ? 'top' : undefined}>
          <span className="sm-name">{d.name}</span>
          <span className="sm-bar" aria-hidden><span style={{ width: `${Math.max(1, Math.round(d.probability * 100))}%` }} /></span>
          <span className="sm-pct num">{pct(d.probability)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Smell tab. "Predict smell" sends the canonical SMILES of the selected structure; results go stale as soon as the drawing changes. */
export function SmellPanel({ doc }: { doc: Doc }) {
  const [res, setRes] = useState<{ res: SmellResponse; doc: Doc } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const health = useServerHealth();
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const run = async () => {
    const snap = doc;
    setBusy(true);
    setErr(null);
    try {
      await getRDKit();
      const smiles = docToSmiles(snap);
      if (!smiles) throw new Error("This structure can't be analyzed. Check it for valence errors.");
      let r = memo.get(smiles);
      if (!r) {
        await whenReady(health.url);
        r = await postSmell(smiles);
        memo.set(smiles, r);
      }
      if (alive.current) { setRes({ res: r, doc: snap }); setAll(false); }
    } catch (e) {
      if (alive.current) setErr(e instanceof Error ? e.message : String(e));
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const empty = doc.atoms.length === 0;
  const stale = !!res && res.doc !== doc;
  const hs = health.state.status;
  const hasServer = !!health.url;
  const more = res && res.res.descriptors.length > TOP && (
    <button type="button" className="btn sm-more" aria-expanded={all} onClick={() => setAll(!all)}>
      {all ? 'Show top 5' : `Show all (${res.res.descriptors.length})`}
    </button>
  );
  const shown = res ? (all ? res.res.descriptors : res.res.descriptors.slice(0, TOP)) : [];
  return (
    <div className="props-body smell" data-testid="smell-panel">
      {!hasServer && <p className="props-note">Smell prediction runs on the Kimya analysis server. Add its address under File &gt; Settings.</p>}
      {hasServer && (
        <div className="adme-bar">
          <button type="button" className="btn btn-primary" disabled={empty || busy} onClick={() => void run()}>
            {busy ? (hs === 'waking' || hs === 'checking' ? 'Waking the server…' : 'Predicting…') : 'Predict smell'}
          </button>
          {stale && <span className="adme-stale" role="status">Out of date — Predict again</span>}
        </div>
      )}
      {hasServer && (
        <div className="adme-srvstate" role="status" aria-live="polite">
          {hs === 'waking' && <p className="props-note">{WAKING_TEXT}</p>}
          {hs === 'down' && !err && (
            <p className="props-error">
              The analysis server is not reachable: {health.state.error}{' '}
              <button type="button" className="link-btn" onClick={health.recheck}>Retry</button>
            </p>
          )}
        </div>
      )}
      {err && (
        <p className="props-error" role="alert">
          {err}{' '}
          <button type="button" className="link-btn" disabled={busy} onClick={() => void run()}>Retry</button>
        </p>
      )}
      {hasServer && empty && !res && <p className="props-note">Draw a structure, then press Predict smell.</p>}
      {res && (
        <section className={'sm-res' + (stale ? ' stale' : '')} aria-label="Predicted smell" data-testid="smell-result">
          <h3 className="adme-h">{all ? `All ${res.res.descriptors.length} odor words` : `Top ${Math.min(TOP, res.res.descriptors.length)} odor words`}</h3>
          {res.res.warnings.length > 0 && <ul className="adme-warn">{res.res.warnings.map((w, i) => <li key={i} className="props-note">{w}</li>)}</ul>}
          {!!res.res.recorded?.length && <p className="sm-recorded" data-testid="smell-recorded"><strong>Recorded in Good Scents / Leffingwell:</strong> {res.res.recorded.join(', ')}</p>}
          {all && more}
          <Bars items={shown} accentFirst />
          {!all && more}
          <p className="sm-caveat props-note"><strong>Predicted.</strong> Trained on fragrance molecules, may be inaccurate for drugs.</p>
          {res.res.note && <p className="props-note">{res.res.note}</p>}
          {!!res.res.recorded?.length && <p className="props-note">Descriptors come from perfumery databases, which describe smells as used diluted in perfumes, so notorious molecules (e.g. skatole, indole) may read as floral or animal.</p>}
        </section>
      )}
      <p className="adme-caption">Model: OpenPOM (Lee et al., Science 2023; MIT). Data: Leffingwell (CC BY-NC) and The Good Scents Company.</p>
    </div>
  );
}
