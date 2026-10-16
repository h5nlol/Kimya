import { useState } from 'react';
import type { Dispatch } from 'react';
import { Check, ChevronDown, ChevronRight, X } from 'lucide-react';
import type { Action, Adme, AdmeRule, AlertHit, Doc, RuleCheck } from '../types';
import { analyzeAdme, largestFragment } from '../chem/adme';
import { getRDKit } from '../chem/rdkit';
import { BoiledEgg } from './BoiledEgg';

const fmt = (n: number) => String(+n.toFixed(2));

/** "WLOGP 1.31 ≤ 5" when it holds; "WLOGP 6.20 > 5" or "MW 120 outside 160–480" when it doesn't. */
function checkText(c: RuleCheck): string {
  const v = fmt(c.value);
  if (c.limit.startsWith('≤')) return `${c.name} ${v} ${c.pass ? '≤' : '>'} ${c.limit.slice(2)}`;
  return `${c.name} ${v} ${c.pass ? 'within' : 'outside'} ${c.limit}`;
}

function RuleChip({ rule, open, toggle }: { rule: AdmeRule; open: boolean; toggle: () => void }) {
  const Icon = rule.pass ? Check : X;
  return (
    <div className="rule">
      <button type="button" className={'rule-chip' + (rule.pass ? '' : ' fail')} aria-expanded={open} onClick={toggle}>
        <Icon size={14} aria-hidden />
        <span className="rule-name">{rule.name}</span>
        <span className="rule-state">{rule.pass ? 'Pass' : 'Fail'}</span>
        {open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
      </button>
      {open && (
        <div className="rule-detail">
          <p>{rule.why}</p>
          <ul className="num">
            {rule.checks.map((c) => <li key={c.name} className={c.pass ? undefined : 'bad'}>{checkText(c)}</li>)}
          </ul>
          {rule.id === 'lipinski' && <p className="muted">SwissADME applies the logP limit to MLOGP, which can't be computed here, so WLOGP is used instead.</p>}
        </div>
      )}
    </div>
  );
}

function Results({ adme, stale, dispatch, doc }: { adme: Adme; stale: boolean; dispatch: Dispatch<Action>; doc: Doc }) {
  const [open, setOpen] = useState<string | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const pains = adme.alerts.filter((a) => a.set === 'PAINS').length;
  const pick = (a: AlertHit, i: number) => {
    const have = new Set(doc.atoms.map((x) => x.id));
    setPicked(i);
    dispatch({ type: 'select', selection: { atoms: a.atoms.filter((id) => have.has(id)), bonds: [] } });
  };
  return (
    <div className={'adme-results' + (stale ? ' stale' : '')}>
      <section className="prop-sec">
        <h3>Drug-likeness rules</h3>
        <div className="rules">
          {adme.rules.map((r) => <RuleChip key={r.id} rule={r} open={open === r.id} toggle={() => setOpen(open === r.id ? null : r.id)} />)}
        </div>
      </section>
      <section className="prop-sec">
        <h3>Structural alerts{adme.alerts.length ? ` (${adme.alerts.length})` : ''}</h3>
        {adme.alerts.length === 0 ? <p className="props-note">No alerts</p> : (
          <>
            <ul className="alerts">
              {adme.alerts.map((a, i) => (
                <li key={`${a.set}:${a.name}`}>
                  <button type="button" className="alert-row" aria-pressed={picked === i} disabled={stale} onClick={() => pick(a, i)} title="Highlight the matching atoms on the canvas">
                    <span className="alert-set">{a.set}</span>
                    <span className="alert-name">{a.name}</span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="props-note">{pains ? 'PAINS can show up as false positives in lab assays. ' : ''}An alert means look closer, not discard.</p>
          </>
        )}
      </section>
      <section className="prop-sec">
        <h3>BOILED-Egg</h3>
        <BoiledEgg tpsa={adme.tpsa} wlogp={adme.wlogp} />
        <p className="props-note num">WLOGP (Wildman–Crippen) {fmt(adme.wlogp)} · TPSA {adme.tpsa.toFixed(1)} Å²</p>
        <dl className="egg-read">
          <div><dt>GI absorption:</dt><dd>{adme.egg.gi ? 'High' : 'Low'}</dd></div>
          <div><dt>BBB permeant:</dt><dd>{adme.egg.bbb ? 'Yes' : 'No'}</dd></div>
        </dl>
        <p className="props-note">P-gp substrate prediction isn't available offline.</p>
      </section>
    </div>
  );
}

/** ADME tab: Analyze runs RDKit on the current structure; results go stale as soon as the drawing changes. */
export function AdmePanel({ doc, dispatch }: { doc: Doc; dispatch: Dispatch<Action> }) {
  const [res, setRes] = useState<{ adme: Adme | null; doc: Doc } | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async () => {
    const snap = doc;
    setBusy(true);
    try {
      await getRDKit();
      await new Promise((r) => setTimeout(r, 0)); // let "Analyzing…" paint before the synchronous matching
      setRes({ adme: analyzeAdme(snap), doc: snap });
    } catch {
      setRes({ adme: null, doc: snap });
    } finally {
      setBusy(false);
    }
  };

  const empty = doc.atoms.length === 0;
  const stale = !!res && res.doc !== doc;
  const frags = res ? largestFragment(res.doc).count : 1;
  return (
    <div className="props-body adme">
      <div className="adme-bar">
        <button type="button" className="btn btn-primary" disabled={empty || busy} onClick={run}>{busy ? 'Analyzing…' : 'Analyze'}</button>
        {stale && <span className="adme-stale" role="status">Out of date — Analyze again</span>}
      </div>
      {empty && !res && <p className="props-note">Draw a structure, then press Analyze.</p>}
      {res && !res.adme && <p className="props-error">This structure can't be analyzed. Check it for valence errors.</p>}
      {res?.adme && frags > 1 && <p className="props-note">Analyzing the largest structure (1 of {frags})</p>}
      {res?.adme && <Results key={res.adme.smiles} adme={res.adme} stale={stale} dispatch={dispatch} doc={doc} />}
      <p className="adme-caption">Computed in your browser with RDKit. Rule-of-thumb filters, not verdicts.</p>
    </div>
  );
}
