import type { CSSProperties, Dispatch } from 'react';
import type { Action, AppState } from '../types';
import { SWATCHES, withAtomColor } from '../chem/colors';
import { useMedia } from './useMedia';

/** 12 neutral-friendly swatches + Reset. `value` = current override (hex) or undefined. Targets are 44 px on phones, 28 px on desktop. */
export function ColorSwatches({ value, onPick, phone, canReset = !!value }: { value?: string; onPick: (hex: string | undefined) => void; phone: boolean; canReset?: boolean }) {
  const hit = phone ? 44 : 28;
  const dot: CSSProperties = { width: 20, height: 20, borderRadius: '50%', boxSizing: 'border-box' };
  return (
    <div role="group" aria-label="Atom colour" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0, padding: '2px 0' }}>
      {SWATCHES.map((s) => {
        const on = value?.toLowerCase() === s.hex;
        return (
          <button
            key={s.hex} type="button" aria-label={s.name} aria-pressed={on} title={s.name} onClick={() => onPick(s.hex)}
            style={{ width: hit, height: hit, padding: 0, flex: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: 'transparent', border: 0 }}
          >
            <span style={{ ...dot, background: s.hex, border: on ? '2px solid var(--text)' : '1px solid var(--border)' }} />
          </button>
        );
      })}
      <button
        type="button" className="btn" disabled={!canReset} onClick={() => onPick(undefined)}
        style={{ height: hit, minWidth: hit, marginLeft: 4, ...(phone ? { fontSize: 13 } : {}) }}
      >Reset</button>
    </div>
  );
}

const chargeText = (c: number) => (c === 0 ? 'Neutral' : c > 0 ? `+${c}` : `−${-c}`);

/** Properties-panel section for the selected atom. Renders nothing unless exactly one atom is selected. */
export function AtomSection({ state, dispatch }: { state: AppState; dispatch: Dispatch<Action> }) {
  const phone = useMedia('(max-width: 767px)');
  if (state.selection.atoms.length !== 1) return null;
  const atom = state.doc.atoms.find((a) => a.id === state.selection.atoms[0]);
  if (!atom) return null;
  const pick = (hex: string | undefined) => {
    const doc = withAtomColor(state.doc, [atom.id], hex);
    if (doc !== state.doc) dispatch({ type: 'commit', doc });
  };
  return (
    <section className="prop-sec" aria-label="Atom">
      <h3>Atom</h3>
      <dl className="prop-list">
        <div className="prop-row"><dt>Element</dt><dd dir="ltr">{atom.el}</dd></div>
        <div className="prop-row"><dt>Charge</dt><dd dir="ltr">{chargeText(atom.charge)}</dd></div>
      </dl>
      <h3 style={{ marginTop: 6 }}>Colour</h3>
      <ColorSwatches value={atom.color} onPick={pick} phone={phone} />
    </section>
  );
}
