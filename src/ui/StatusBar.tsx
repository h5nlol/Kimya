import type { Analysis, AppState } from '../types';
import { toolDef } from './tools';
import { Formula, plural } from './PropertiesPanel';

export function StatusBar({ state, analysis, view3d, note }: { state: AppState; analysis: Analysis | null; view3d?: boolean; note?: string }) {
  const t = state.tool === 'template'
    ? { name: state.template ? `Template: ${state.template.name}` : 'Template',
        hint: 'Click to place, click an atom to attach, a bond to fuse. Tab rotates. Shift+click an atom for spiro.' }
    : toolDef(state.tool);
  const p = analysis?.props;
  const errors = analysis?.errors ?? 0;
  return (
    <div className="statusbar">
      <span className="tool-name">{t.name}</span>
      <span className="hint">{t.hint}</span>
      {p
        ? <span className="stat"><Formula text={p.formula} /> · {p.mw.toFixed(2)} g/mol · {plural(state.doc.atoms.length, 'atom')}</span>
        : <span className="stat">{plural(state.doc.atoms.length, 'atom')}, {plural(state.doc.bonds.length, 'bond')}</span>}
      {errors > 0 && <span className="stat err">{plural(errors, 'error')}</span>}
      {note && <span className="stat" role="status">{note}</span>}
      {view3d && <span className="stat">3D: MMFF94s</span>}
      <span className="stat">{Math.round(state.view.zoom * 100)}%</span>
    </div>
  );
}
