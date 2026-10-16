import type { Dispatch } from 'react';
import { Box, FlipHorizontal2, FlipVertical2, Redo2, RefreshCcwDot, RotateCw, Trash2, Undo2 } from 'lucide-react';
import type { Action, AppState } from '../types';
import { EDIT_TOOLS, MODE_TOOLS, PEN_TOOLS, tip } from './tools';
import type { ToolDef } from './tools';
import { deleteAction } from './keys';
import { RingsGroup } from './RingTools';
import { cleanAction } from './structure';

type Props = { state: AppState; dispatch: Dispatch<Action> };


export function ToolButton({ def, active, onClick, size = 18 }: { def: ToolDef; active: boolean; onClick: () => void; size?: number }) {
  const Icon = def.icon;
  return (
    <button type="button" className="btn-icon" aria-label={def.name} aria-pressed={active} title={tip(def.name, def.shortcut)} onClick={onClick}>
      <Icon size={size} aria-hidden />
    </button>
  );
}

export function ActionButtons({ state, dispatch, withHistory = true, size = 18 }: Props & { withHistory?: boolean; size?: number }) {
  const hasSel = state.selection.atoms.length + state.selection.bonds.length + (state.selection.objects?.length ?? 0) > 0;
  return (
    <>
      {withHistory && (
        <>
          <button type="button" className="btn-icon" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!state.past.length} onClick={() => dispatch({ type: 'undo' })}>
            <Undo2 size={size} aria-hidden />
          </button>
          <button type="button" className="btn-icon" aria-label="Redo" title="Redo (Ctrl+Y)" disabled={!state.future.length} onClick={() => dispatch({ type: 'redo' })}>
            <Redo2 size={size} aria-hidden />
          </button>
        </>
      )}
      <button type="button" className="btn-icon" aria-label="Delete" title="Delete (Del)" disabled={!hasSel && !state.hover} onClick={() => deleteAction(state, dispatch)}>
        <Trash2 size={size} aria-hidden />
      </button>
      <button type="button" className="btn-icon" aria-label="Clean Structure" title="Clean Structure (F9)" disabled={!state.doc.atoms.length} onClick={() => cleanAction(state, dispatch)}>
        <RefreshCcwDot size={size} aria-hidden />
      </button>
    </>
  );
}

export function TransformButtons({ state, dispatch, size = 18 }: Props & { size?: number }) {
  const hasAny = state.doc.atoms.length > 0;
  return (
    <>
      <button type="button" className="btn-icon" aria-label="Flip Left to Right" title="Flip Left to Right" disabled={!hasAny} onClick={() => dispatch({ type: 'flip', axis: 'leftRight' })}>
        <FlipHorizontal2 size={size} aria-hidden />
      </button>
      <button type="button" className="btn-icon" aria-label="Flip Top to Bottom" title="Flip Top to Bottom" disabled={!hasAny} onClick={() => dispatch({ type: 'flip', axis: 'topBottom' })}>
        <FlipVertical2 size={size} aria-hidden />
      </button>
      <button type="button" className="btn-icon" aria-label="Rotate 90°" title="Rotate 90°" disabled={!hasAny} onClick={() => dispatch({ type: 'rotate90' })}>
        <RotateCw size={size} aria-hidden />
      </button>
    </>
  );
}

export function Open3DButton({ onClick, active = false, size = 18 }: { onClick: () => void; active?: boolean; size?: number }) {
  return (
    <button type="button" className="btn-icon btn-neutral" aria-label="3D Optimization" aria-pressed={active} title="3D Optimization (Ctrl+Shift+3)" onClick={onClick}>
      <Box size={size} aria-hidden />
    </button>
  );
}

/** Desktop vertical toolbar, 44px wide. */
export function Toolbar({ state, dispatch, onOpen3D, view3d }: Props & { onOpen3D: () => void; view3d: boolean }) {
  const tool = (d: ToolDef) => (
    <ToolButton key={d.id} def={d} active={state.tool === d.id} onClick={() => dispatch({ type: 'setTool', tool: d.id })} />
  );
  return (
    <div className="toolbar" role="toolbar" aria-label="Tools" aria-orientation="vertical">
      {MODE_TOOLS.map(tool)}
      <div className="divider vdivider" role="separator" />
      {PEN_TOOLS.map(tool)}
      <div className="divider vdivider" role="separator" />
      {EDIT_TOOLS.map(tool)}
      <div className="divider vdivider" role="separator" />
      <ActionButtons state={state} dispatch={dispatch} />
      <div className="divider vdivider" role="separator" />
      <TransformButtons state={state} dispatch={dispatch} />
      <div className="divider vdivider" role="separator" />
      <Open3DButton onClick={onOpen3D} active={view3d} />
      <div className="divider vdivider" role="separator" />
      <RingsGroup state={state} dispatch={dispatch} />
    </div>
  );
}
