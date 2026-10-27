import { AtomSection } from './AtomSection';
import { TextSection } from './TextSection';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, KeyboardEvent, ReactNode } from 'react';
import { Check, Copy, X } from 'lucide-react';
import type { Action, Analysis, AppState, Doc, MolProps } from '../types';
import { AdmePanel } from './AdmePanel';
import { TargetsPanel } from './TargetsPanel';
import { SmellPanel } from './SmellPanel';
import { insertFromText } from './structure';
import { TargetGate, useAnalysisTarget } from './AnalysisTarget';
import { analyze } from '../chem/analyze';
import { rdkitSync } from '../chem/rdkit';
import { propertiesScope } from '../chem/target';

export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** Molecular formula with subscript digits and a superscript trailing charge, always left-to-right. */
export function Formula({ text }: { text: string }) {
  return (
    <span dir="ltr" className="formula">
      {text.split('.').map((frag, i) => {
        const m = /^(.*?)([+-]\d*)?$/.exec(frag);
        const body = m?.[1] ?? frag;
        const charge = m?.[2];
        return (
          <Fragment key={i}>
            {i > 0 && <>·<wbr /></>}
            {body.split(/(\d+)/).map((p, j) => (j % 2 ? <sub key={j}>{p}</sub> : p))}
            {charge && <sup>{charge}</sup>}
          </Fragment>
        );
      })}
    </span>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  const timer = useRef<number>(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = () => {
    navigator.clipboard?.writeText(text).then(() => {
      setDone(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setDone(false), 1100);
    }, () => { /* clipboard unavailable */ });
  };
  return (
    <button type="button" className="btn-icon" aria-label={done ? `${label} copied` : `Copy ${label}`} title={`Copy ${label}`} onClick={copy}>
      {done ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
    </button>
  );
}

const Row = ({ k, children }: { k: string; children: ReactNode }) => (
  <div className="prop-row"><dt>{k}</dt><dd>{children}</dd></div>
);

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="prop-sec">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function Ident({ label, value }: { label: string; value: string }) {
  return (
    <div className="id-block">
      <span className="id-label">{label}</span>
      <div className="id-row">
        <span className="id-text" dir="ltr" title={value}>{value}</span>
        <CopyButton text={value} label={label} />
      </div>
    </div>
  );
}

function PropsList({ p, mixture }: { p: MolProps; mixture?: boolean }) {
  const rules = [
    { k: 'MW', v: p.mw.toFixed(2), max: 500, bad: p.mw > 500 },
    { k: 'cLogP', v: p.clogp.toFixed(2), max: 5, bad: p.clogp > 5 },
    { k: 'HBD', v: String(p.hbd), max: 5, bad: p.hbd > 5 },
    { k: 'HBA', v: String(p.hba), max: 10, bad: p.hba > 10 },
  ];
  return (
    <>
      <section className="prop-top" aria-label="Formula">
        <div className="formula-big"><Formula text={p.formula} /></div>
        <div className="prop-pair">
          <div><span className="k">Formula Weight</span><span className="v num">{p.mw.toFixed(2)} <span className="unit">g/mol</span></span></div>
          <div><span className="k">Monoisotopic Mass</span><span className="v num">{p.exactMw.toFixed(4)}</span></div>
        </div>
      </section>
      <Section title="Composition">
        <dl className="prop-list">
          {p.composition.map((c) => <Row key={c.el} k={c.el}>{c.pct.toFixed(2)}%</Row>)}
        </dl>
      </Section>
      {mixture ? <p className="props-note">Drug-likeness is shown per molecule — select one.</p> : <>
      <Section title="Drug-likeness">
        <dl className="prop-list">
          <Row k="cLogP">{p.clogp.toFixed(2)}</Row>
          <Row k="TPSA">{p.tpsa.toFixed(1)} <span className="unit">Å²</span></Row>
          <Row k="H-bond donors">{p.hbd}</Row>
          <Row k="H-bond acceptors">{p.hba}</Row>
          <Row k="Rotatable bonds">{p.rotb}</Row>
        </dl>
      </Section>
      <Section title="Lipinski Rule of 5">
        <div className={'ro5' + (p.lipinski.pass ? '' : ' fail')}>
          {p.lipinski.pass ? <Check size={14} aria-hidden /> : <X size={14} aria-hidden />}
          <span>{p.lipinski.pass ? 'Pass' : 'Fail'}</span>
        </div>
        <p className="ro5-rules num">
          {rules.map((r, i) => (
            <Fragment key={r.k}>{i > 0 && ' · '}<span className={r.bad ? 'bad' : undefined}>{r.k} {r.v} {r.bad ? '>' : '≤'} {r.max}</span></Fragment>
          ))}
        </p>
      </Section>
      </>}
      <Section title="Identifiers">
        <Ident label="SMILES" value={p.smiles} />
        <Ident label="InChI" value={p.inchi} />
        <Ident label="InChIKey" value={p.inchikey} />
      </Section>
    </>
  );
}

export function PropertiesBody({ doc, analysis, mixture }: { doc: Doc; analysis: Analysis | null; mixture?: boolean }) {
  let content: ReactNode;
  if (!doc.atoms.length) {
    content = <p className="props-note">Draw a structure to see its properties.</p>;
  } else if (!analysis) {
    content = (
      <div aria-busy="true">
        <div className="skel-rows" aria-hidden>
          {[0, 1, 2, 3, 4].map((i) => <span key={i} className="skel" style={{ width: `${90 - i * 12}%` }} />)}
        </div>
        <p className="props-note">Loading RDKit…</p>
      </div>
    );
  } else if (analysis.errors > 0) {
    content = <p className="props-error">{plural(analysis.errors, 'atom')} with valence errors</p>;
  } else if (!analysis.props) {
    content = <p className="props-note">Properties are not available for this structure.</p>;
  } else {
    content = <PropsList p={analysis.props} mixture={mixture} />;
  }
  return <div className="props-body">{content}</div>;
}

/** Properties tab body under the single-molecule lock (SPEC V1.1-A): one substance (counted structure + its counter-ions) at a time, or a mixture of the selected ones. */
function PropertiesScoped({ state, analysis }: { state: AppState; analysis: Analysis | null }) {
  const { doc, selection } = state;
  const info = useAnalysisTarget();
  const scope = useMemo(() => propertiesScope(doc, selection), [doc, selection]);
  const sub = scope.status === 'single' || scope.status === 'mixture' ? scope.doc : null;
  const loaded = analysis !== null;
  const own = useMemo(() => {
    if (!sub || sub === doc) return analysis;
    const R = rdkitSync();
    try { return R ? analyze(R, sub) : null; } catch { return null; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sub, doc, loaded]);
  if (scope.status === 'locked') {
    return (
      <div className="target-lock" role="status">
        <p className="target-lock-msg">Select a molecule to see its properties.</p>
        <p className="props-note">{scope.count} molecules are drawn. Click or tap any atom or bond of one of them, or drag a box around it.</p>
        {info && info.tool !== 'select' && <button type="button" className="btn" onClick={info.selectTool}>Use the Select tool</button>}
      </div>
    );
  }
  const formula = scope.status === 'single' && scope.count > 1 ? own?.props?.formula : null;
  return (
    <>
      {formula && <div className="target-chip" role="status" aria-label="Analysis target"><span>Analysing: <Formula text={formula} /></span></div>}
      {scope.status === 'mixture' && <div className="target-chip" role="status" aria-label="Analysis target"><span>Mixture ({plural(scope.n, 'molecule')})</span></div>}
      <PropertiesBody doc={sub ?? doc} analysis={own} mixture={scope.status === 'mixture'} />
    </>
  );
}

type TabId = 'props' | 'adme' | 'targets' | 'smell';
const TABS: { id: TabId; label: string }[] = [
  { id: 'props', label: 'Properties' },
  { id: 'adme', label: 'ADME' },
  { id: 'targets', label: 'Targets' },
  { id: 'smell', label: 'Smell' },
];

/**
 * Properties · ADME · Targets · Smell. All stay mounted (inactive ones hidden) so ADME results survive a tab switch.
 * Desktop: tab bar replaces the panel title; `trailing` is the close button. Phone: the same bar sits at the top of the sheet body.
 */
export function PanelTabs({ state, analysis, dispatch, trailing }: { state: AppState; analysis: Analysis | null; dispatch: Dispatch<Action>; trailing?: ReactNode }) {
  const doc = state.doc;
  const [tab, setTab] = useState<TabId>('props');
  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const next = TABS[(TABS.findIndex((t) => t.id === tab) + d + TABS.length) % TABS.length].id;
    setTab(next);
    document.getElementById(`ptab-${next}`)?.focus();
  };
  return (
    <>
      <div className="ptabbar">
        <div className="ptabs" role="tablist" aria-label="Panel">
          {TABS.map((t) => (
            <button key={t.id} id={`ptab-${t.id}`} type="button" role="tab" className="ptab" aria-selected={tab === t.id} aria-controls={`ppanel-${t.id}`} tabIndex={tab === t.id ? 0 : -1} onClick={() => setTab(t.id)} onKeyDown={onKey}>{t.label}</button>
          ))}
        </div>
        {trailing}
      </div>
      <div id="ppanel-props" role="tabpanel" aria-labelledby="ptab-props" className="ppanel" hidden={tab !== 'props'}>
        <div className="props-sel">
          <AtomSection state={state} dispatch={dispatch} />
          <TextSection state={state} dispatch={dispatch} />
        </div>
        <PropertiesScoped state={state} analysis={analysis} />
      </div>
      <div id="ppanel-adme" role="tabpanel" aria-labelledby="ptab-adme" className="ppanel" hidden={tab !== 'adme'}>
        <TargetGate doc={doc}>{(d) => <AdmePanel doc={d} dispatch={dispatch} />}</TargetGate>
      </div>
      <div id="ppanel-targets" role="tabpanel" aria-labelledby="ptab-targets" className="ppanel" hidden={tab !== 'targets'}>
        <TargetGate doc={doc}>{(d) => <TargetsPanel doc={d} onInsertSmiles={(smiles) => insertFromText(() => state, dispatch, smiles)} />}</TargetGate>
      </div>
      <div id="ppanel-smell" role="tabpanel" aria-labelledby="ptab-smell" className="ppanel" hidden={tab !== 'smell'}>
        <TargetGate doc={doc}>{(d) => <SmellPanel doc={d} />}</TargetGate>
      </div>
    </>
  );
}

/** Desktop right panel, 280px, collapsible. */
export function PropertiesPanel({ state, analysis, dispatch, onClose }: { state: AppState; analysis: Analysis | null; dispatch: Dispatch<Action>; onClose: () => void }) {
  return (
    <aside className="props" aria-label="Properties, ADME, Targets and Smell">
      <PanelTabs
        state={state} analysis={analysis} dispatch={dispatch}
        trailing={<button type="button" className="btn-icon" aria-label="Close panel" title="Close" onClick={onClose}><X size={16} aria-hidden /></button>}
      />
    </aside>
  );
}
