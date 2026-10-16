import type { Dispatch } from 'react';
import { Ellipsis } from 'lucide-react';
import type { Action, AppState } from '../types';
import { ATOM_BAR, elColor } from './tools';

type Props = { state: AppState; dispatch: Dispatch<Action>; extra: string[]; onMore: () => void };

export function ElementButton({ el, active, onClick }: { el: string; active: boolean; onClick: () => void }) {
  return (
    <button type="button" className="el-btn" aria-label={`Element ${el}`} aria-pressed={active} title={`Atom: ${el}`} style={{ color: elColor(el) }} onClick={onClick}>
      {el}
    </button>
  );
}

export function MoreButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="btn-icon" aria-label="Periodic Table" title="Periodic Table" onClick={onClick}>
      <Ellipsis size={18} aria-hidden />
    </button>
  );
}

export function elementButtons({ state, dispatch, extra }: Omit<Props, 'onMore'>) {
  return [...ATOM_BAR, ...extra.filter((e) => !ATOM_BAR.includes(e))].map((el) => (
    <ElementButton key={el} el={el} active={state.tool === 'draw' && state.element === el} onClick={() => dispatch({ type: 'setElement', el })} />
  ));
}

/** Desktop Atoms column next to the toolbar. */
export function AtomsBar(props: Props) {
  return (
    <div className="atomsbar" role="toolbar" aria-label="Atoms" aria-orientation="vertical">
      {elementButtons(props)}
      <MoreButton onClick={props.onMore} />
    </div>
  );
}
