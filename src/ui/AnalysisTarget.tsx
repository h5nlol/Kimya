// Single-molecule lock (SPEC V1.1-A): the one place that decides which structure ADME / Targets / Docking (and Smell) analyse.
import { createContext, useContext, useMemo, useRef } from 'react';
import type { ReactNode } from 'react';
import type { Analysis, AppState, Doc, Tool } from '../types';
import { analyze } from '../chem/analyze';
import { rdkitSync } from '../chem/rdkit';
import { classifyFragments, fragmentDoc, pickFragment } from '../chem/target';
import type { AnalysisTarget, Fragment } from '../chem/target';

export type AnalysisTargetInfo = {
  target: AnalysisTarget;
  /** Hill formula of the target structure (null until RDKit has loaded, or if it has valence errors). */
  formula: string | null;
  /** Counter-ion / solvent fragments: greyed on the canvas, never analysed. */
  ignored: Fragment[];
  tool: Tool;
  selectTool: () => void;
};

const Ctx = createContext<AnalysisTargetInfo | null>(null);
export const AnalysisTargetProvider = Ctx.Provider;

/** The structure the analysis panels work on, or a locked state when several structures are drawn and none is selected.
 *  null outside the app shell (testbenches): panels then use the doc they are given. */
export function useAnalysisTarget(): AnalysisTargetInfo | null {
  return useContext(Ctx);
}

/** Computes the context value; called once in App. `analysis` is the whole-canvas analysis, reused when the target is the whole canvas. */
export function useTargetValue(state: AppState, analysis: Analysis | null, selectTool: () => void): AnalysisTargetInfo {
  const doc = state.doc;
  const frags = useMemo(() => classifyFragments(doc), [doc]);
  const picked = pickFragment(doc, frags, state.selection);
  const count = frags.filter((f) => !f.ignored).length;
  const target = useMemo<AnalysisTarget>(() => {
    if (!count) return { status: 'ready', doc, atomIds: [], count };
    return picked ? { status: 'ready', doc: fragmentDoc(doc, picked), atomIds: picked.ids, count } : { status: 'locked', count };
  }, [doc, picked, count]);
  const ignored = useMemo(() => frags.filter((f) => f.ignored), [frags]);
  const loaded = analysis !== null;
  const formula = useMemo(() => {
    if (target.status !== 'ready' || !target.atomIds.length) return null;
    if (target.doc === doc) return analysis?.props?.formula ?? null;
    const R = rdkitSync();
    try { return R ? analyze(R, target.doc).props?.formula ?? null : null; } catch { return null; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, doc, loaded]);
  return useMemo(() => ({ target, formula, ignored, tool: state.tool, selectTool }), [target, formula, ignored, state.tool, selectTool]);
}

/** C13H18O2 with subscript counts. */
const Sub = ({ f }: { f: string }) => <bdi dir="ltr">{f.split(/(\d+)/).map((p, i) => (i % 2 ? <sub key={i}>{p}</sub> : p))}</bdi>;

/** "Analysing: C13H18O2": which structure the panel is showing. */
export function TargetChip() {
  const info = useAnalysisTarget();
  if (!info || info.target.status !== 'ready' || info.target.count < 2 || !info.formula) return null;
  return <div className="target-chip" role="status" aria-label="Analysis target"><span>Analysing: <Sub f={info.formula} /></span></div>;
}

/**
 * Wraps an analysis panel. One counted structure (or nothing drawn): the panel gets it. Several, none selected: the lock message.
 * The panel stays mounted (hidden) while locked so its results survive a click on empty canvas. Without the app context
 * (testbenches) the panel simply gets `doc`.
 */
export function TargetGate({ doc, children }: { doc: Doc; children: (doc: Doc) => ReactNode }) {
  const info = useAnalysisTarget();
  const last = useRef<Doc | null>(null);
  if (!info) return <>{children(doc)}</>;
  const t = info.target;
  if (t.status === 'ready') last.current = t.doc;
  return (
    <>
      {t.status === 'ready' && <TargetChip />}
      {t.status === 'locked' && (
        <div className="target-lock" role="status">
          <p className="target-lock-msg">Select a structure to analyze.</p>
          <p className="props-note">{t.count} structures are drawn. Click or tap any atom or bond of one of them, or drag a box around it.</p>
          {info.tool !== 'select' && <button type="button" className="btn" onClick={info.selectTool}>Use the Select tool</button>}
        </div>
      )}
      {(t.status === 'ready' || last.current) && <div hidden={t.status === 'locked'} className="target-body">{children(t.status === 'ready' ? t.doc : last.current!)}</div>}
    </>
  );
}
