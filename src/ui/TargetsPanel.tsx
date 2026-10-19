import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Download, Maximize2, Minimize2 } from 'lucide-react';
import type { Doc } from '../types';
import { getRDKit } from '../chem/rdkit';
import { download } from '../io/export';
import { largestFragmentSmiles } from '../targets/structure';
import { collectEvidence, emptyDetails, loadDetails, messageOf, rankedRows, withBudget } from '../targets/run';
import type { Details, Progress } from '../targets/run';
import { applicability, breakdown, classCategory, classLabel, SPECIES, toCsv } from '../targets/rank';
import type { Domain } from '../targets/rank';
import { TIER_MODERATE } from '../targets/rank';
import type { Evidence, Row, Species } from '../targets/rank';
import summaryJson from '../targets/eval/summary.json';
import splitJson from '../targets/eval/timesplit.json';

const chemblUrl = (id: string) => `https://www.ebi.ac.uk/chembl/explore/target/${id}`;
const uniprotUrl = (acc: string) => `https://www.uniprot.org/uniprotkb/${acc}/entry`;
const SHOW = [15, 25, 50, 0] as const; // 0 = all

type Summary = { drugs?: number; withOwnData?: { top10?: number }; leaveOneOut?: { top10?: number } };
const summary = summaryJson as unknown as Summary;
const pct = (x?: number) => (x === undefined ? null : Math.round(x * 100));

type TierStat = { all: { n: number; top15: number | null } };
const split = splitJson as unknown as { queries: number; chembl: string; cut: number; after: { top15: number }; tiers: Record<'High' | 'Moderate' | 'Out of domain', TierStat> };
const tierStat = (t: 'High' | 'Moderate' | 'Out of domain') => split.tiers[t].all;
const rate = (t: 'High' | 'Moderate' | 'Out of domain') => `${Math.round((tierStat(t).top15 ?? 0) * 100)}% (n = ${tierStat(t).n})`;

/** Applicability-domain notice: how far the nearest known active is, and what that meant for new compounds in the benchmark. */
function DomainNotice({ domain }: { domain: Domain }) {
  const t = domain.tmax.toFixed(2);
  const basis = `Measured on ${split.queries} compounds that first appeared in ${split.chembl} after ${split.cut}: a known target was in the top 15 for`;
  if (domain.tier === 'high') {
    return <p className="props-note tg-domain" data-tier="high" role="status"><strong>Close analogues found</strong> (nearest known active: similarity {t}). {basis} {rate('High')} in this tier.</p>;
  }
  if (domain.tier === 'moderate') {
    return <p className="props-note tg-domain tg-warn" data-tier="moderate" role="status"><AlertTriangle size={14} aria-hidden style={{ verticalAlign: 'text-bottom', marginRight: 4 }} /><strong>Weak analogue similarity</strong> (nearest known active: {t}). Treat the list as a lead to check, not an answer. {basis} {rate('Moderate')} in this tier.</p>;
  }
  return <p className="props-note tg-domain tg-warn" data-tier="out" role="status"><AlertTriangle size={14} aria-hidden style={{ verticalAlign: 'text-bottom', marginRight: 4 }} /><strong>Novel molecule.</strong> No compound with a measured activity in ChEMBL is similar enough (nearest {domain.tmax > 0 ? t : 'none'}, below {TIER_MODERATE.toFixed(2)}), so no targets are listed rather than guessing. {basis} {rate('Out of domain')} in this tier.</p>;
}

type Result = { smiles: string; doc: Doc; ev: Evidence; d: Details; multi: boolean; species: Species; v: number; at: Date };

const isAbort = (e: unknown) => (e as { name?: string } | null)?.name === 'AbortError';

function Ext({ href, children, label }: { href: string; children: string; label: string }) {
  return <a className="tg-link" href={href} target="_blank" rel="noopener" aria-label={label}>{children}</a>;
}

function EvidenceBar({ score }: { score: number }) {
  const s = score.toFixed(2);
  return (
    <span className="tg-ev" role="img" aria-label={`Similarity evidence ${s} out of 1`}>
      <span className="tg-bar"><span style={{ width: `${Math.round(score * 100)}%` }} /></span>
      <span className="num tg-ev-n">{s}</span>
    </span>
  );
}

function TargetRow({ row, d, onDraw }: { row: Row; d: Details; onDraw: (smiles: string) => void }) {
  const info = d.info.get(row.id)!;
  const path = d.classes.get(info.classAcc) ?? [];
  const smiles = d.smiles.get(row.nearest.mol);
  return (
    <div className="tg-row" role="row">
      <div className="tg-c tg-target" role="cell">
        <span className="tg-name">{info.name}</span>
        {row.measured && <span className="tg-badge" title="Your structure itself has a potent measurement on this target in ChEMBL">Measured</span>}
        <span className="tg-near">
          Closest active · pChEMBL {row.nearest.p.toFixed(1)} · similarity {row.nearest.sim.toFixed(2)}
          {smiles && (
            <button type="button" className="btn-text tg-smiles" title={`Draw ${smiles} on the canvas`} aria-label={`Draw the closest active on the canvas: ${smiles}`} onClick={() => onDraw(smiles)}>{smiles}</button>
          )}
        </span>
      </div>
      <div className="tg-c tg-gene" role="cell" data-label="Common name">{info.gene || '—'}</div>
      <div className="tg-c tg-uni" role="cell" data-label="UniProt">{info.uniprot ? <Ext href={uniprotUrl(info.uniprot)} label={`${info.name} in UniProt`}>{info.uniprot}</Ext> : '—'}</div>
      <div className="tg-c tg-chembl" role="cell" data-label="ChEMBL"><Ext href={chemblUrl(row.id)} label={`${info.name} in ChEMBL`}>{row.id}</Ext></div>
      <div className="tg-c tg-class" role="cell" data-label="Class">{classLabel(path)}</div>
      <div className="tg-c tg-evc" role="cell" data-label="Similarity evidence"><EvidenceBar score={row.score} /></div>
      <div className="tg-c tg-act num" role="cell" data-label="Known actives">{row.actives}</div>
    </div>
  );
}

/**
 * Targets tab: finds likely protein targets from the measured activities of similar compounds in ChEMBL (SwissTargetPrediction's 2D idea,
 * public data only). Runs only when the button is pressed. Every network call goes through fetchCached; the whole run has a 60 s budget.
 */
export function TargetsPanel({ doc, onInsertSmiles }: { doc: Doc; onInsertSmiles?: (smiles: string) => Promise<boolean> }) {
  const [species, setSpecies] = useState<Species>('Homo sapiens');
  const [result, setResult] = useState<Result | null>(null);
  const [prog, setProg] = useState<Progress | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [show, setShow] = useState<(typeof SHOW)[number]>(15);
  const [filter, setFilter] = useState('');
  const [wide, setWide] = useState(false);
  const ctl = useRef<AbortController | null>(null);
  useEffect(() => () => ctl.current?.abort(), []);

  /** One cancellable, time-boxed run. `work` gets the signal and the progress callback. */
  const run = async (work: (signal: AbortSignal, onProgress: (p: Progress) => void) => Promise<void>) => {
    ctl.current?.abort();
    const c = (ctl.current = new AbortController());
    setBusy(true); setErr(null); setNote(null); setProg({ stage: 'Starting…', step: 0, total: 1 });
    try {
      await withBudget(c.signal, (sig) => work(sig, setProg));
    } catch (e) {
      if (isAbort(e)) setNote('Cancelled.');
      else { console.error('[targets]', e); setErr(messageOf(e)); }
    } finally {
      if (ctl.current === c) { setBusy(false); setProg(null); }
    }
  };

  const predict = () => run(async (signal, onProgress) => {
    const snap = doc;
    await getRDKit();
    const r = largestFragmentSmiles(snap);
    if (!r) throw new Error("This structure can't be analyzed. Check it for valence errors.");
    const { evidence } = await collectEvidence(r.smiles, { signal, onProgress });
    const d = emptyDetails();
    await loadDetails(evidence, d, species, { signal, onProgress });
    setResult({ smiles: r.smiles, doc: snap, ev: evidence, d, multi: r.fragments > 1, species, v: 0, at: new Date() });
    setFilter('');
  });

  const changeSpecies = (s: Species) => {
    setSpecies(s);
    const cur = result;
    if (!cur) return;
    void run(async (signal, onProgress) => {
      await loadDetails(cur.ev, cur.d, s, { signal, onProgress });
      setResult({ ...cur, species: s, v: cur.v + 1, at: new Date() });
    });
  };

  const empty = doc.atoms.length === 0;
  const stale = !!result && result.doc !== doc;
  const domain = useMemo(() => (result ? applicability(result.ev) : null), [result]);
  // Out of domain: only targets measured for this very structure are listed; similarity-based guesses are not.
  const rows = useMemo(() => {
    if (!result) return [];
    const all = rankedRows(result.ev, result.d, result.species);
    return domain?.tier === 'out' ? all.filter((r) => r.measured) : all;
  }, [result, domain]);
  const top = show ? rows.slice(0, show) : rows;
  const classes = result ? breakdown(top.map((r) => classCategory(result.d.classes.get(result.d.info.get(r.id)!.classAcc) ?? []))) : [];
  const q = filter.trim().toLowerCase();
  const shown = !q || !result ? top : top.filter((r) => {
    const i = result.d.info.get(r.id)!;
    return [i.name, i.gene, i.uniprot, r.id, classLabel(result.d.classes.get(i.classAcc) ?? [])].some((t) => t.toLowerCase().includes(q));
  });

  const draw = async (smiles: string) => {
    setNote(null);
    if (!onInsertSmiles || !(await onInsertSmiles(smiles))) setNote("That structure couldn't be drawn.");
  };

  const exportCsv = () => {
    if (!result) return;
    const { d } = result;
    const csv = toCsv(
      ['Target', 'Common name', 'UniProt', 'ChEMBL ID', 'Class', 'Similarity evidence', 'Known actives', 'Measured for this structure', 'Closest active (SMILES)', 'Closest active pChEMBL', 'Closest active similarity'],
      top.map((r) => {
        const i = d.info.get(r.id)!;
        return [i.name, i.gene, i.uniprot, r.id, classLabel(d.classes.get(i.classAcc) ?? []), r.score.toFixed(3), r.actives, r.measured ? 'yes' : 'no',
          d.smiles.get(r.nearest.mol) ?? '', r.nearest.p.toFixed(2), r.nearest.sim.toFixed(3)];
      }));
    download(csv, 'targets.csv', 'text/csv');
  };

  const nSimilar = result ? new Set(result.ev.hits.filter((h) => !result.ev.family.includes(h.parent)).map((h) => h.parent)).size : 0;
  const own = pct(summary.withOwnData?.top10), loo = pct(summary.leaveOneOut?.top10);
  return (
    <div className={`props-body targets${wide ? ' wide' : ''}`}>
      <p className="targets-label">Prediction from similar known actives (ChEMBL), not fact.</p>

      <div className="tg-head">
        <label className="tg-species">
          <span className="tg-species-l">Species</span>
          <select className="field" value={species} disabled={busy} onChange={(e) => changeSpecies(e.target.value as Species)}>
            {SPECIES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <button type="button" className="btn btn-primary" disabled={empty || busy} onClick={predict}>Predict targets</button>
        {busy && <button type="button" className="btn" onClick={() => ctl.current?.abort()}>Cancel</button>}
        <button type="button" className="btn-icon tg-widen" aria-pressed={wide} aria-label={wide ? 'Narrow the panel' : 'Widen the panel to show the table'} title={wide ? 'Narrow the panel' : 'Widen the panel'} onClick={() => setWide((w) => !w)}>
          {wide ? <Minimize2 size={16} aria-hidden /> : <Maximize2 size={16} aria-hidden />}
        </button>
      </div>

      {busy && prog && <p className="props-note tg-prog" role="status">{prog.stage} {prog.step}/{prog.total}</p>}
      {empty && !result && !busy && <p className="props-note">Draw a structure, then press Predict targets.</p>}
      {note && !busy && <p className="props-note" role="status">{note}</p>}
      {err && (
        <div className="tg-err" role="alert">
          <p className="props-note"><AlertTriangle size={16} aria-hidden style={{ color: 'var(--danger)', verticalAlign: 'text-bottom', marginRight: 6 }} />{err}</p>
          <button type="button" className="btn" disabled={busy || empty} onClick={predict}>Retry</button>
        </div>
      )}

      {result && (
        <div className={stale ? 'stale' : undefined} aria-label="Predicted targets">
          {stale && <p className="adme-stale" role="status">Out of date: press Predict targets again.</p>}
          <p className="props-note">
            {result.ev.family.length
              ? 'This structure is in ChEMBL (any stereochemistry or salt form). Targets it was measured on come first, marked Measured.'
              : 'This structure is not in ChEMBL, so every target below comes from similar compounds.'}
            {` Based on ${nSimilar} similar ${nSimilar === 1 ? 'compound' : 'compounds'} (${result.ev.source}).`}
            {result.multi && ' Largest fragment only.'}
            {` Updated ${result.at.toLocaleTimeString()}.`}
          </p>
          {result.ev.note && <p className="props-note">{result.ev.note}</p>}
          {domain && <DomainNotice domain={domain} />}

          {rows.length === 0 ? (
            domain?.tier === 'out'
              ? null
              : <p className="props-note">No potent activities (pChEMBL 6 or higher) were found for similar compounds in {result.species}. Try another species.</p>
          ) : (
            <>
              <section className="tg-classes" aria-label="Target classes">
                <h3>Target classes{show ? ` (top ${Math.min(show, rows.length)})` : ` (all ${rows.length})`}</h3>
                <ul>
                  {classes.map((c, i) => (
                    <li key={c.label} className={i === 0 ? 'top' : undefined}>
                      <span className="tg-cl">{c.label}</span>
                      <span className="tg-cbar" aria-hidden><span style={{ width: `${c.pct}%` }} /></span>
                      <span className="num tg-cp">{c.pct.toFixed(0)}%</span>
                    </li>
                  ))}
                </ul>
              </section>

              <div className="tg-tools">
                <label className="tg-show">
                  <span>Show</span>
                  <select className="field" value={show} onChange={(e) => setShow(Number(e.target.value) as (typeof SHOW)[number])}>
                    {SHOW.map((n) => <option key={n} value={n}>{n || 'All'}</option>)}
                  </select>
                </label>
                <input className="field tg-filter" type="search" placeholder="Filter targets" aria-label="Filter targets" value={filter} onChange={(e) => setFilter(e.target.value)} />
                <button type="button" className="btn tg-csv" onClick={exportCsv}><Download size={16} aria-hidden /> CSV</button>
              </div>

              <div className="tg-table" role="table" aria-label="Predicted targets, best first">
                <div className="tg-row tg-headrow" role="row">
                  <span role="columnheader">Target</span>
                  <span role="columnheader">Common name</span>
                  <span role="columnheader">UniProt</span>
                  <span role="columnheader">ChEMBL ID</span>
                  <span role="columnheader">Class</span>
                  <span role="columnheader" title="Tanimoto similarity of the closest known active, raised when several similar compounds are active. Not a probability.">Similarity evidence</span>
                  <span role="columnheader">Known actives</span>
                </div>
                {shown.map((r) => <TargetRow key={r.id} row={r} d={result.d} onDraw={draw} />)}
                {shown.length === 0 && <p className="props-note">No target matches the filter.</p>}
              </div>
              <p className="adme-caption">
                Similarity evidence is how close the nearest known active is to your molecule (Tanimoto, 0 to 1), raised when several similar compounds are active. It is not a probability.
                Known actives are similar compounds with a measured pChEMBL of 6 or more on that target.
              </p>
            </>
          )}
        </div>
      )}
      <p className="adme-caption tg-foot">
        Uses the public ChEMBL service, with PubChem as a fallback; results are cached on this device.
        {` On ${split.queries} compounds that first appeared in ${split.chembl} after ${split.cut} (neighbours and activities taken from before 2024), a known target was in the top 15 for ${Math.round(split.after.top15 * 100)}% overall.`}
        {summary.drugs && own !== null && loo !== null && ` For ${summary.drugs} approved drugs the figure is higher (${loo}% in the top 10 with the drug left out) because close analogues of old drugs are everywhere in ChEMBL.`}
      </p>
    </div>
  );
}
