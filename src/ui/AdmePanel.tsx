import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { Dispatch, ReactNode } from 'react';
import { ChevronDown, ChevronRight, Info as InfoIcon } from 'lucide-react';
import type { Action, Adme, AdmeRule, AlertHit, Doc, RuleCheck } from '../types';
import { analyzeAdme, largestFragment } from '../chem/adme';
import { INFO } from '../chem/adme/sources';
import { logpExpect, logsExpect } from '../chem/adme/accuracy';
import type { Expect } from '../chem/adme/accuracy';
import { getRDKit } from '../chem/rdkit';
import { BoiledEgg } from './BoiledEgg';
import { AdmeRadar } from './AdmeRadar';
import { AdmeServerResults } from './AdmeServer';
import { postAdme } from '../net/server';
import type { AdmeResponse } from '../net/server';
import { WAKING_TEXT, useServerHealth, whenReady } from '../net/serverHealth';

const neg = (s: string) => s.replace('-', '−');
const fmt = (n: number, d = 2) => neg(n.toFixed(d));
const num = (n: number) => neg(String(+n.toFixed(2)));
/** 9.09e-02 style, two-digit exponent as on SwissADME. */
const sci = (x: number) => x.toExponential(2).replace(/e([+-])(\d)$/, 'e$10$2');
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const MUTED_REASON = '(SwissADME-only model)';

/** "WLOGP 1.31 ≤ 5" when it holds; "WLOGP 6.20 > 5" or "MW 120 outside 160–480" when it doesn't. */
function checkText(c: RuleCheck): string {
  const v = num(c.value);
  if (c.limit.startsWith('≤')) return `${c.name} ${v} ${c.pass ? '≤' : '>'} ${c.limit.slice(2)}`;
  if (c.limit.startsWith('≥')) return `${c.name} ${v} ${c.pass ? '≥' : '<'} ${c.limit.slice(2)}`;
  return `${c.name} ${v} ${c.pass ? 'within' : 'outside'} ${c.limit}`;
}
/** "MW>500" / "MW<160" for a failed check, as SwissADME lists violations. */
function violationText(c: RuleCheck): string {
  const lim = c.limit.replace(/^[≤≥] /, '');
  if (c.limit.startsWith('≤')) return `${c.name}>${lim}`;
  if (c.limit.startsWith('≥')) return `${c.name}<${lim}`;
  const [lo, hi] = lim.split('–');
  return c.value < parseFloat(lo) ? `${c.name}<${lo}` : `${c.name}>${hi}`;
}
const ruleText = (r: AdmeRule) => (r.pass && r.violations === 0 ? 'Yes; 0 violation' : `${r.pass ? 'Yes' : 'No'}; ${plural(r.violations, 'violation')}: ${r.checks.filter((c) => !c.pass).map(violationText).join(', ')}`);

/** C13H18O2 with subscript counts. */
const Formula = ({ f }: { f: string }) => <bdi>{f.split(/(\d+)/).map((p, i) => (i % 2 ? <sub key={i}>{p}</sub> : p))}</bdi>;

const OpenInfo = createContext<{ open: string | null; toggle: (id: string) => void }>({ open: null, toggle: () => {} });

/** A label / value line with an info button; the popover opens under the line and shows what the value is and where it comes from. */
function Row({ id, label, info = id, children, muted, extra, expect }: { id: string; label: string; info?: string; children: ReactNode; muted?: boolean; extra?: ReactNode; expect?: Expect }) {
  const { open, toggle } = useContext(OpenInfo);
  const text = INFO[info];
  const isOpen = open === id;
  return (
    <div className={'arow' + (isOpen ? ' open' : '')}>
      <div className="alab">
        <span>{label}</span>
        {text && (
          <button type="button" className="info-btn" aria-label={`About ${label}`} aria-expanded={isOpen} onClick={() => toggle(id)}>
            <InfoIcon size={14} aria-hidden />
          </button>
        )}
      </div>
      <div className={'aval num' + (muted ? ' muted' : '')}>{children}{expect && <> <span className="aerr" title="Expected error, measured on public data. Tap the info button for details.">{expect.short}</span></>}</div>
      {isOpen && text && (
        <div className="apop" role="note">
          <p>{text.what}</p>
          {extra}
          {expect && <p>{expect.detail}</p>}
          <p className="cite">{text.cite}</p>
        </div>
      )}
    </div>
  );
}
/** A value that cannot be computed here: an em dash with the reason, never a number. */
const Dash = ({ why = MUTED_REASON }: { why?: string }) => <><span role="img" aria-label="not available">—</span> <span className="why">{why}</span></>;

function Group({ title, children, defaultOpen = true }: { title: string; children: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="agrp">
      <h3><button type="button" className="agrp-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}{title}
      </button></h3>
      {open && <div className="agrp-body">{children}</div>}
    </section>
  );
}

function Solu({ prefix, name, s, infoKey, expect }: { prefix: string; name: string; s: Adme['esol']; infoKey: string; expect: Expect }) {
  return (
    <>
      <Row id={`${prefix}-s`} label={`Log S (${name})`} info={infoKey} expect={expect}>{fmt(s.logS)}</Row>
      <Row id={`${prefix}-m`} label="Solubility" info="solclass"><div>{sci(s.mgml)} mg/mL</div><div>{sci(s.mol)} mol/L</div></Row>
      <Row id={`${prefix}-c`} label="Class" info="solclass">{s.cls}</Row>
    </>
  );
}

function AlertList({ set, hits, picked, stale, pick }: { set: AlertHit['set']; hits: { a: AlertHit; i: number }[]; picked: number | null; stale: boolean; pick: (a: AlertHit, i: number) => void }) {
  const mine = hits.filter((h) => h.a.set === set);
  if (!mine.length) return null;
  return (
    <ul className="alerts">
      {mine.map(({ a, i }) => (
        <li key={`${a.set}:${a.name}`}>
          <button type="button" className="alert-row" aria-pressed={picked === i} disabled={stale} onClick={() => pick(a, i)} title="Highlight the matching atoms on the canvas">
            <span className="alert-set">{a.set}</span>
            <span className="alert-name">{a.name}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Results({ adme, stale, dispatch, doc }: { adme: Adme; stale: boolean; dispatch: Dispatch<Action>; doc: Doc }) {
  const [open, setOpen] = useState<string | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const toggle = (id: string) => setOpen((o) => (o === id ? null : id));
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!(e.target as Element).closest('.info-btn, .apop')) setOpen(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(null); } };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc, true); };
  }, [open]);

  const pick = (a: AlertHit, i: number) => {
    const have = new Set(doc.atoms.map((x) => x.id));
    setPicked(i);
    dispatch({ type: 'select', selection: { atoms: a.atoms.filter((id) => have.has(id)), bonds: [] } });
  };
  const hits = adme.alerts.map((a, i) => ({ a, i }));
  const nPains = adme.alerts.filter((a) => a.set === 'PAINS').length;
  const nBrenk = adme.alerts.length - nPains;

  return (
    <OpenInfo.Provider value={{ open, toggle }}>
      <div className={'adme-results' + (stale ? ' stale' : '')}>
        <div className="adme-cols">
          <Group title="Bioavailability radar">
            <AdmeRadar axes={adme.radar} />
            <p className="props-note">Grey ring = optimal zone for oral bioavailability. <button type="button" className="link-btn" onClick={() => toggle('radar')} aria-expanded={open === 'radar'}>How to read it</button></p>
            {open === 'radar' && <div className="apop inline" role="note"><p>{INFO.radar.what}</p><p className="cite">{INFO.radar.cite}</p></div>}
          </Group>

          <Group title="Physicochemical properties">
            <Row id="formula" label="Formula"><Formula f={adme.formula} /></Row>
            <Row id="mw" label="Molecular weight">{fmt(adme.mw)} g/mol</Row>
            <Row id="heavy" label="Heavy atoms">{adme.heavy}</Row>
            <Row id="arom" label="Arom. heavy atoms">{adme.aromHeavy}</Row>
            <Row id="fsp3" label="Fraction Csp3">{fmt(adme.fsp3)}</Row>
            <Row id="rotb" label="Rotatable bonds">{adme.rotb}</Row>
            <Row id="hba" label="H-bond acceptors">{adme.hba}</Row>
            <Row id="hbd" label="H-bond donors">{adme.hbd}</Row>
            <Row id="mr" label="Molar refractivity">{fmt(adme.mr)}</Row>
            <Row id="tpsa" label="TPSA">{fmt(adme.tpsa)} Å²</Row>
          </Group>

          <Group title="Lipophilicity">
            <Row id="ilogp" label="iLOGP" muted><Dash /></Row>
            <Row id="xlogp3" label="XLOGP3" muted><Dash /></Row>
            <Row id="wlogp" label="WLOGP" expect={logpExpect('wlogp', adme.mw, adme.charged)}>{fmt(adme.wlogp)}</Row>
            <Row id="mlogp" label="MLOGP" expect={logpExpect('mlogp', adme.mw, adme.charged)}>{fmt(adme.mlogp)}</Row>
            <Row id="silicoslogp" label="SILICOS-IT" muted><Dash /></Row>
            <Row id="consensus" label="Consensus log P" expect={logpExpect('consensus', adme.mw, adme.charged)}>{fmt(adme.consensus)}</Row>
          </Group>

          <Group title="Water solubility">
            <Solu prefix="esol" name="ESOL" s={adme.esol} infoKey="esol" expect={logsExpect('esol', adme.mw, adme.charged)} />
            <Solu prefix="ali" name="Ali" s={adme.ali} infoKey="ali" expect={logsExpect('ali', adme.mw, adme.charged)} />
            <Row id="silicossol" label="Log S (SILICOS-IT)" muted><Dash /></Row>
            {adme.charged && <p className="props-note">This structure is charged (an ion or a salt form). ESOL and Ali were made for neutral molecules and are typically off by {logsExpect('esol', adme.mw, true).short} and {logsExpect('ali', adme.mw, true).short} log units for charged ones. Draw the neutral form to get the usual accuracy.</p>}
          </Group>

          <Group title="Pharmacokinetics">
            <Row id="gi" label="GI absorption">{adme.egg.gi ? 'High' : 'Low'}</Row>
            <Row id="bbb" label="BBB permeant">{adme.egg.bbb ? 'Yes' : 'No'}</Row>
            <Row id="pgp" label="P-gp substrate" muted><Dash why="(SwissADME-only model; no free browser API)" /></Row>
            <Row id="cyp" label="CYP inhibitors" muted><Dash why="1A2, 2C19, 2C9, 2D6, 3A4: SwissADME-only models" /></Row>
            <Row id="kp" label="Log Kp (skin)">{fmt(adme.logKp)} cm/s</Row>
            <div className="egg-wrap">
              <BoiledEgg tpsa={adme.tpsa} wlogp={adme.wlogp} />
              <p className="props-note num">BOILED-Egg: WLOGP {fmt(adme.wlogp)} · TPSA {adme.tpsa.toFixed(1)} Å². White = GI absorption, yolk = brain penetration.</p>
            </div>
          </Group>

          <Group title="Druglikeness">
            {adme.rules.map((r) => (
              <Row key={r.id} id={r.id} label={r.name.replace(' (Ro5)', '')}
                extra={<><p>{r.why}</p><ul className="num checks">{r.checks.map((c) => <li key={c.name} className={c.pass ? undefined : 'bad'}>{checkText(c)}</li>)}</ul></>}>
                <span className={r.pass ? undefined : 'bad'}>{ruleText(r)}</span>
              </Row>
            ))}
            <Row id="bioscore" label="Bioavailability score">{fmt(adme.bioscore)}</Row>
          </Group>

          <Group title="Medicinal chemistry">
            <Row id="pains" label="PAINS">{plural(nPains, 'alert')}</Row>
            <AlertList set="PAINS" hits={hits} picked={picked} stale={stale} pick={pick} />
            <Row id="brenk" label="Brenk">{plural(nBrenk, 'alert')}</Row>
            <AlertList set="Brenk" hits={hits} picked={picked} stale={stale} pick={pick} />
            {adme.alerts.length > 0 && <p className="props-note">An alert means look closer, not discard.</p>}
            <Row id="leadlike" label="Leadlikeness">{adme.leadlike.pass ? 'Yes; 0 violation' : `No; ${plural(adme.leadlike.violations.length, 'violation')}: ${adme.leadlike.violations.join(', ')}`}</Row>
            <Row id="sa" label="Synthetic accessibility" muted><Dash why="(needs a fragment table the browser build lacks)" /></Row>
          </Group>
        </div>
        <p className="props-note">Where SwissADME uses XLOGP3, this panel uses the consensus logP ({fmt(adme.consensus)}): solubility, skin permeation, Muegge, leadlikeness and the radar can differ a little.</p>
      </div>
    </OpenInfo.Provider>
  );
}

/** ADME tab: Analyze runs RDKit on the current structure; results go stale as soon as the drawing changes.
 *  With an analysis server set (File > Settings), "Trusted analysis (server)" adds citable values next to the quick local estimate. */
export function AdmePanel({ doc, dispatch }: { doc: Doc; dispatch: Dispatch<Action> }) {
  const [res, setRes] = useState<{ adme: Adme | null; doc: Doc } | null>(null);
  const [busy, setBusy] = useState(false);
  const [srv, setSrv] = useState<{ res: AdmeResponse; doc: Doc } | null>(null);
  const [srvBusy, setSrvBusy] = useState(false);
  const [srvErr, setSrvErr] = useState<string | null>(null);
  const health = useServerHealth();
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const analyzeLocal = async (): Promise<Adme | null> => {
    const snap = doc;
    setBusy(true);
    try {
      await getRDKit();
      await new Promise((r) => setTimeout(r, 0)); // let "Analyzing…" paint before the synchronous matching
      const adme = analyzeAdme(snap);
      setRes({ adme, doc: snap });
      return adme;
    } catch {
      setRes({ adme: null, doc: snap });
      return null;
    } finally {
      setBusy(false);
    }
  };
  const run = () => { void analyzeLocal(); };

  const runServer = async () => {
    const snap = doc;
    setSrvBusy(true);
    setSrvErr(null);
    try {
      const adme = res && res.doc === doc ? res.adme : await analyzeLocal(); // the canonical SMILES comes from the local analysis
      if (!adme) throw new Error("This structure can't be analyzed. Check it for valence errors.");
      await whenReady(health.url);
      const r = await postAdme(adme.smiles);
      if (alive.current) setSrv({ res: r, doc: snap });
    } catch (e) {
      if (alive.current) setSrvErr(e instanceof Error ? e.message : String(e));
    } finally {
      if (alive.current) setSrvBusy(false);
    }
  };

  const empty = doc.atoms.length === 0;
  const stale = !!res && res.doc !== doc;
  const srvStale = !!srv && srv.doc !== doc;
  const frags = res ? largestFragment(res.doc).count : 1;
  const hs = health.state.status;
  const hasServer = !!health.url;
  return (
    <div className="props-body adme">
      <div className="adme-bar">
        <button type="button" className="btn btn-primary" disabled={empty || busy} onClick={run}>{busy && !srvBusy ? 'Analyzing…' : 'Analyze'}</button>
        {hasServer && (
          <button type="button" className="btn" disabled={empty || busy || srvBusy} onClick={runServer}>
            {srvBusy ? (hs === 'waking' || hs === 'checking' ? 'Waking the server…' : 'Analyzing on the server…') : 'Trusted analysis (server)'}
          </button>
        )}
        {(stale || srvStale) && <span className="adme-stale" role="status">Out of date — Analyze again</span>}
      </div>
      {hasServer && (
        <div className="adme-srvstate" role="status" aria-live="polite">
          {hs === 'waking' && <p className="props-note">{WAKING_TEXT}</p>}
          {hs === 'down' && (
            <p className="props-error">
              The analysis server is not reachable: {health.state.error}{' '}
              <button type="button" className="link-btn" onClick={health.recheck}>Retry</button>
            </p>
          )}
        </div>
      )}
      {srvErr && (
        <p className="props-error" role="alert">
          {srvErr}{' '}
          <button type="button" className="link-btn" disabled={srvBusy} onClick={runServer}>Retry</button>
        </p>
      )}
      {empty && !res && <p className="props-note">Draw a structure, then press Analyze.</p>}
      {srv && <AdmeServerResults res={srv.res} local={res?.adme ?? null} stale={srvStale} />}
      {res && !res.adme && <p className="props-error">This structure can't be analyzed. Check it for valence errors.</p>}
      {res?.adme && frags > 1 && <p className="props-note">Analyzing the largest structure (1 of {frags})</p>}
      {res?.adme && hasServer && srv && <h3 className="adme-h">Quick estimate (in browser)</h3>}
      {res?.adme && <Results key={res.adme.smiles} adme={res.adme} stale={stale} dispatch={dispatch} doc={doc} />}
      <p className="adme-caption">Computed in your browser with RDKit from published formulas. Rule-of-thumb filters, not verdicts.</p>
    </div>
  );
}
