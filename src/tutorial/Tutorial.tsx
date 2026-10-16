import { Fragment, useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/500.css';
import '@fontsource/ibm-plex-sans-arabic/600.css';
import type { Analysis, Doc } from '../types';
import { t } from '../i18n';
import type { Key, Lang } from '../i18n';
import { Formula } from '../ui/PropertiesPanel';
import { snapshot, stepDone } from './detect';
import type { Live, Snapshot } from './detect';

const KEY = 'kimya.tutorial';
const LANG_KEY = 'kimya.tutorial.lang';
const STEPS = 4;
const DWELL = [0, 0, 2500, 0]; // ms a step stays up before auto-advance (step 3 would otherwise flash by)
const CARD_W = 320;

export const tutorialChoice = (): 'done' | 'skipped' | null => {
  try { const v = localStorage.getItem(KEY); return v === 'done' || v === 'skipped' ? v : null; } catch { return null; }
};
const rememberChoice = (v: 'done' | 'skipped') => { try { localStorage.setItem(KEY, v); } catch { /* storage unavailable */ } };
const loadLang = (): Lang => {
  try { const v = localStorage.getItem(LANG_KEY); if (v === 'en' || v === 'ar') return v; } catch { /* ignore */ }
  return typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('ar') ? 'ar' : 'en';
};
const rememberLang = (l: Lang) => { try { localStorage.setItem(LANG_KEY, l); } catch { /* ignore */ } };

/** Fill {placeholders}; each value goes in <bdi dir="ltr"> so formulas, tool names and numbers never mirror in RTL. */
function rich(text: string, vars: Record<string, ReactNode>): ReactNode {
  return text.split(/(\{\w+\})/).map((p, i) => {
    const m = /^\{(\w+)\}$/.exec(p);
    return m ? <bdi key={i} dir="ltr" className="tutorial-tk">{vars[m[1]]}</bdi> : <Fragment key={i}>{p}</Fragment>;
  });
}

const q = (sel: string) => document.querySelector<HTMLElement>(sel);
function findTarget(step: number, phone: boolean, propsOpen: boolean): HTMLElement | null {
  const bar = phone ? '.phone-toolbar' : '.toolbar';
  const btn = (label: string) => q(`${bar} [aria-label="${label}"]`);
  switch (step) {
    case 0: return btn('Draw Normal');
    case 1: return btn('Benzene');
    case 2: return phone ? q('.sheet') : propsOpen ? q('.props') : q('[aria-label="Toggle Properties panel"]');
    default: return btn('3D Optimization');
  }
}

type Layout = { t: [number, number, number, number] | null; dockBottom: number; cardH: number; vw: number; vh: number; atomsRight: number };

function cardStyle(step: number, phone: boolean, propsOpen: boolean, L: Layout): CSSProperties {
  if (phone) return { left: 8, right: 8, bottom: L.dockBottom };
  const [x, y, w, h] = L.t ?? [100, 80, 0, 0];
  const clampTop = (top: number) => Math.max(40, Math.min(top, L.vh - L.cardH - 32));
  if (step === 2) {
    if (!propsOpen) return { left: Math.max(8, L.vw - CARD_W - 12), top: y + h + 8 };
    return { left: Math.max(8, x - CARD_W - 12), top: clampTop(y + 40) };
  }
  return { left: Math.max(x + w, L.atomsRight) + 12, top: clampTop(y) };
}

type Props = {
  doc: Doc; hist: number; analysis: Analysis | null; pane3d: boolean; propsOpen: boolean; phone: boolean;
  onExit: () => void;
};

export function Tutorial({ doc, hist, analysis, pane3d, propsOpen, phone, onExit }: Props) {
  const [step, setStep] = useState(0); // 0..3 = steps, 4 = closing card
  const [lang, setLang] = useState<Lang>(loadLang);
  const [layout, setLayout] = useState<Layout>({ t: null, dockBottom: 72, cardH: 180, vw: 0, vh: 0, atomsRight: 88 });
  const card = useRef<HTMLDivElement>(null);

  const propsVisible = !!analysis?.props && (phone || propsOpen);
  const cur: Live = { ...snapshot(doc, hist, pane3d), propsVisible };
  const live = useRef(cur);
  live.current = cur;
  const base = useRef<Snapshot>(cur);
  const armed = useRef(false);
  const entered = useRef(Date.now());

  // Step entry: remember what was already true, so only a real action advances the step.
  useEffect(() => {
    base.current = live.current;
    armed.current = !stepDone(step, base.current, live.current);
    entered.current = Date.now();
  }, [step]);

  const satisfied = step < STEPS && stepDone(step, base.current, cur);
  useEffect(() => {
    if (step >= STEPS || (!armed.current && step !== 2) || !satisfied) return; // step 3 is satisfied on entry (props from the earlier molecule), so it advances after its dwell
    const go = () => setStep((s) => (s === step ? s + 1 : s));
    const wait = DWELL[step] - (Date.now() - entered.current);
    if (wait <= 0) { go(); return; }
    const id = setTimeout(go, wait);
    return () => clearTimeout(id);
  }, [step, satisfied]);

  const exit = (choice: 'done' | 'skipped') => { rememberChoice(choice); onExit(); };
  const exitRef = useRef(exit);
  exitRef.current = exit;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('[role="dialog"], [role="menu"]')) return;
      exitRef.current(step >= STEPS ? 'done' : 'skipped');
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [step]);

  // Track the highlighted target and the dock position (layout can change: resize, 3D pane, sheet).
  const tgtStep = Math.min(step, 3);
  useEffect(() => {
    let last: HTMLElement | null = null;
    let lastJson = '';
    const tick = () => {
      const el = findTarget(tgtStep, phone, propsOpen);
      if (phone && el && el !== last && el.closest('.phone-toolbar')) el.scrollIntoView?.({ inline: 'center', block: 'nearest' });
      last = el;
      const r = el?.getBoundingClientRect();
      const dockEl = phone ? q('.sheet') ?? q('.phone-toolbar') : null;
      const next: Layout = {
        t: r && r.width > 0 ? [r.left, r.top, r.width, r.height] : null,
        dockBottom: dockEl ? Math.round(window.innerHeight - dockEl.getBoundingClientRect().top + 8) : 0,
        cardH: card.current?.offsetHeight ?? 180,
        vw: window.innerWidth, vh: window.innerHeight,
        atomsRight: q('.atomsbar')?.getBoundingClientRect().right ?? 88,
      };
      const json = JSON.stringify(next);
      if (json !== lastJson) { lastJson = json; setLayout(next); }
    };
    tick();
    const id = setInterval(tick, 150);
    window.addEventListener('resize', tick);
    return () => { clearInterval(id); window.removeEventListener('resize', tick); };
  }, [tgtStep, phone, propsOpen, lang]);

  const rtl = lang === 'ar';
  const p = analysis?.props;
  const vars: Record<string, ReactNode> = {
    n: step + 1, total: STEPS,
    tool: step === 0 ? 'Draw Normal' : '3D Optimization',
    ring: 'Benzene',
    shortcut: 'Ctrl+Shift+3',
    formula: p ? <Formula text={p.formula} /> : '…',
    mw: p ? `${p.mw.toFixed(2)} g/mol` : '…',
    menu: 'Help › Tutorial',
  };
  const n = step + 1;
  const bodyKey = (step === 2 && !phone && !propsOpen
    ? 'step3.bodyClosed'
    : `step${n}.${phone ? 'bodyPhone' : 'body'}`) as Key;
  const last = step >= STEPS;
  const title = t((last ? 'end.title' : `step${n}.title`) as Key, lang);
  const body = t((last ? 'end.body' : bodyKey) as Key, lang);
  const T = layout.t;

  return (
    <>
      {!last && T && (
        <div className="tutorial-ring" aria-hidden style={{ left: T[0] - 3, top: T[1] - 3, width: T[2] + 6, height: T[3] + 6 }} />
      )}
      <div
        key={step}
        ref={card}
        className={'tutorial' + (phone ? ' phone' : '')}
        role="region"
        aria-live="polite"
        aria-label={t('label', lang)}
        dir={rtl ? 'rtl' : 'ltr'}
        lang={lang}
        style={cardStyle(tgtStep, phone, propsOpen, layout)}
      >
        <div className="tutorial-head">
          <span className="tutorial-progress">{last ? '' : rich(t('progress', lang), vars)}</span>
          <div className="tutorial-lang" dir="ltr" role="group" aria-label={t('langs', lang)}>
            <button type="button" lang="en" aria-pressed={lang === 'en'} onClick={() => { setLang('en'); rememberLang('en'); }}>English</button>
            <button type="button" lang="ar" aria-pressed={lang === 'ar'} onClick={() => { setLang('ar'); rememberLang('ar'); }}>العربية</button>
          </div>
        </div>
        <h2 className="tutorial-title">{title}</h2>
        <p className="tutorial-body">{rich(body, vars)}</p>
        <div className="tutorial-foot">
          {last ? <span /> : <button type="button" className="tutorial-skip" onClick={() => exit('skipped')}>{t('skip', lang)}</button>}
          <span className="tutorial-gap" />
          {step > 0 && !last && <button type="button" className="btn" onClick={() => setStep(step - 1)}>{t('back', lang)}</button>}
          {last
            ? <button type="button" className="btn btn-primary" onClick={() => exit('done')}>{t('finish', lang)}</button>
            : <button type="button" className={'btn' + (satisfied ? ' btn-primary' : '')} onClick={() => setStep(step + 1)}>{t('next', lang)}</button>}
        </div>
      </div>
    </>
  );
}
