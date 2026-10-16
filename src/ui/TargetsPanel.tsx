import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ExternalLink } from 'lucide-react';
import type { Doc } from '../types';
import { getRDKit } from '../chem/rdkit';
import { isModelLoaded, MEASURED, predictTargets } from '../targets/predict';
import type { TargetPrediction } from '../targets/predict';
import { findSimilarTargets } from '../targets/chembl';
import type { SimilarResult } from '../targets/chembl';
import { largestFragmentSmiles } from '../targets/structure';
import { zToFill, Z_FULL } from '../targets/scoring';

const chemblUrl = (id: string) => `https://www.ebi.ac.uk/chembl/explore/target/${id}`;
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

function ChemblLink({ id, name }: { id: string; name: string }) {
  return (
    <a className="btn-icon target-link" href={chemblUrl(id)} target="_blank" rel="noopener" aria-label={`Open ${name} in ChEMBL`} title="Open in ChEMBL">
      <ExternalLink size={16} aria-hidden />
    </a>
  );
}

function PredictionRow({ p }: { p: TargetPrediction }) {
  const sign = p.z >= 0 ? '+' : '−';
  const z = `${sign}${Math.abs(p.z).toFixed(1)}`;
  return (
    <li className="target-row">
      <div className="target-main">
        <span className="target-name">{p.name}</span>
        {p.organism && <span className="target-org">{p.organism}</span>}
        <div className="target-conf">
          <span className="conf" role="img" aria-label={`Relative score ${z} standard deviations above typical`}><span style={{ width: `${Math.round(zToFill(p.z) * 100)}%` }} /></span>
          <span className="num conf-n">{z} σ</span>
        </div>
      </div>
      <ChemblLink id={p.id} name={p.name} />
    </li>
  );
}

const outOf100 = Math.round(MEASURED.top10 * 100);

type Run<T> = { smiles: string; doc: Doc; data: T };

/** Targets tab: a local ChEMBL model guesses likely targets (offline after the first load); an optional ChEMBL lookup shows known targets of similar compounds. */
export function TargetsPanel({ doc }: { doc: Doc }) {
  const [pred, setPred] = useState<Run<TargetPrediction[]> | null>(null);
  const [busy, setBusy] = useState<'predict' | 'similar' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sim, setSim] = useState<Run<SimilarResult> | null>(null);
  const [simErr, setSimErr] = useState<string | null>(null);
  const [multi, setMulti] = useState(false);
  const ctl = useRef<AbortController | null>(null);
  useEffect(() => () => ctl.current?.abort(), []);

  /** Canonical SMILES of the largest fragment, or reports the problem and returns null. */
  const smilesOf = async (setError: (m: string) => void): Promise<string | null> => {
    await getRDKit();
    const r = largestFragmentSmiles(doc);
    if (!r) { setError("This structure can't be analyzed. Check it for valence errors."); return null; }
    setMulti(r.fragments > 1);
    return r.smiles;
  };

  const predict = async () => {
    const snap = doc;
    setBusy('predict'); setErr(null);
    try {
      const smiles = await smilesOf(setErr);
      if (smiles) setPred({ smiles, doc: snap, data: await predictTargets(smiles) });
    } catch (e) {
      setErr(msg(e));
    } finally {
      setBusy(null);
    }
  };

  const similar = async () => {
    const snap = doc;
    ctl.current?.abort();
    const c = (ctl.current = new AbortController());
    setBusy('similar'); setSimErr(null);
    try {
      const smiles = await smilesOf(setSimErr);
      if (smiles) setSim({ smiles, doc: snap, data: await findSimilarTargets(smiles, c.signal) });
    } catch (e) {
      if ((e as { name?: string })?.name !== 'AbortError') setSimErr(msg(e));
    } finally {
      setBusy(null);
    }
  };

  const empty = doc.atoms.length === 0;
  const stale = !!pred && pred.doc !== doc;
  const simStale = !!sim && sim.doc !== doc;
  const loading = busy === 'predict' && !isModelLoaded();
  return (
    <div className="props-body targets">
      <p className="targets-label">Prediction, not fact. Look up what is already known about similar compounds first.</p>

      <section className="prop-sec targets-sim">
        <div className="adme-bar">
          <button type="button" className="btn" disabled={empty || busy !== null} onClick={similar}>
            {busy === 'similar' ? 'Searching ChEMBL…' : 'Find known targets of similar compounds'}
          </button>
          {simStale && <span className="adme-stale" role="status">Out of date — Search again</span>}
        </div>
        {empty && !sim && <p className="props-note">Draw a structure, then press the button.</p>}
        {simErr && (
          <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <p className="props-note" style={{ margin: 0 }}>
              <AlertTriangle size={16} aria-hidden style={{ color: 'var(--danger)', verticalAlign: 'text-bottom', marginRight: 6 }} />
              {simErr}
            </p>
            <button type="button" className="btn-text" disabled={busy !== null} onClick={similar}>Try again</button>
          </div>
        )}
        {sim && (
          <div className={simStale ? 'stale' : undefined}>
            <h3>Known targets of similar compounds</h3>
            {sim.data.targets.length === 0 ? (
              <p className="props-note">No potent activities found for the {sim.data.compounds.length} most similar compounds.</p>
            ) : (
              <ul className="target-list">
                {sim.data.targets.slice(0, 10).map((t) => (
                  <li key={t.id} className="target-row">
                    <div className="target-main">
                      <span className="target-name">{t.name}</span>
                      {t.organism && <span className="target-org">{t.organism}</span>}
                      <span className="target-ev num">{t.compounds} of {sim.data.compounds.length} compounds · best pChEMBL {t.best.toFixed(1)}</span>
                    </div>
                    <ChemblLink id={t.id} name={t.name} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <p className="adme-caption">Uses the public ChEMBL service (measured activities of the 5 most similar compounds); results are cached.</p>
      </section>

      <details className="prop-sec targets-model">
        <summary className="btn-text">Experimental: model-based guesses</summary>
        <p className="props-note">
          A model trained on ChEMBL 37 data guesses targets from the structure alone. We tested it on {MEASURED.drugs} approved drugs with known targets:
          a known target was in its top 10 for only about {outOf100} of every 100 drugs (picking at random would give about {Math.round(MEASURED.chanceTop10 * 100)}).
          Treat these as hints to check, not answers.
        </p>
        <div className="adme-bar">
          <button type="button" className="btn" disabled={empty || busy !== null} onClick={predict}>{busy === 'predict' ? 'Predicting…' : 'Predict targets'}</button>
          {stale && <span className="adme-stale" role="status">Out of date — Predict again</span>}
        </div>
        {loading && <p className="props-note" role="status">Loading prediction model (about 6 MB, first time only)…</p>}
        {err && <p className="props-error" role="alert">{err}</p>}
        {pred && (
          <div className={stale ? 'stale' : undefined} aria-label="Predicted targets">
            <h3>Possible targets</h3>
            <ol className="target-list">{pred.data.map((p) => <PredictionRow key={p.id} p={p} />)}</ol>
            <p className="adme-caption">
              Relative score: how unusually high the model scores this target for your molecule compared with typical drug-like molecules
              (σ = standard deviations; the bar is full at +{Z_FULL} σ). It is not a probability or a confidence.
            </p>
            {multi && <p className="props-note">Largest fragment only.</p>}
          </div>
        )}
      </details>
    </div>
  );
}
