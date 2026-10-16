import type { Dispatch } from 'react';
import type { Action, AppState } from '../types';
import { TOOLS } from './tools';
import { ToolButton, ActionButtons, TransformButtons, Open3DButton } from './Toolbar';
import { elementButtons, MoreButton } from './AtomsBar';
import { ringButtons } from './RingTools';

type Props = { state: AppState; dispatch: Dispatch<Action>; extra: string[]; onMore: () => void; onOpen3D: () => void; view3d: boolean };

/** Phone bottom toolbar: one horizontally scrollable row, 56px tall. Tools, then elements. */
export function PhoneToolbar({ state, dispatch, extra, onMore, onOpen3D, view3d }: Props) {
  return (
    <div className="phone-toolbar phone" role="toolbar" aria-label="Tools and atoms">
      {TOOLS.map((d) => (
        <ToolButton key={d.id} def={d} size={20} active={state.tool === d.id} onClick={() => dispatch({ type: 'setTool', tool: d.id })} />
      ))}
      <ActionButtons state={state} dispatch={dispatch} withHistory={false} size={20} />
      <div className="divider hdivider" role="separator" />
      <TransformButtons state={state} dispatch={dispatch} size={20} />
      <Open3DButton onClick={onOpen3D} active={view3d} size={20} />
      <div className="divider hdivider" role="separator" />
      {ringButtons({ state, dispatch })}
      <div className="divider hdivider" role="separator" />
      {elementButtons({ state, dispatch, extra })}
      <MoreButton onClick={onMore} />
    </div>
  );
}
