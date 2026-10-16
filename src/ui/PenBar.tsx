// Floating bar for the pen layer (Q3): shown while Pen or Eraser is the active tool.
// Desktop: one row, top-centre of the canvas. Phone: docked at the bottom of the canvas, width / colour behind popovers so every target is 44 px.
import { useEffect, useRef, useState } from 'react';
import type { Dispatch, ReactNode } from 'react';
import { Eraser, PenLine, Pipette, Redo2, SlidersHorizontal, Trash2, Undo2 } from 'lucide-react';
import type { Action, AppState } from '../types';
import { SWATCHES } from '../chem/colors';
import { PEN_MAX, PEN_MIN, useSettings } from '../settings';

export const PEN_WIDTHS = [1, 2, 4, 8];
const INK = 'var(--bond)';
const dotSize = (w: number) => Math.max(2, Math.min(w, 16));

type Pop = null | 'width' | 'color' | 'clear';

export function PenBar({ state, dispatch, phone }: { state: AppState; dispatch: Dispatch<Action>; phone: boolean }) {
  const { settings, update } = useSettings();
  const [pop, setPop] = useState<Pop>(null);
  const bar = useRef<HTMLDivElement>(null);
  const hasStrokes = (state.doc.strokes?.length ?? 0) > 0;
  const color = settings.penColor, width = settings.penWidth;

  useEffect(() => {
    if (!pop) return;
    const away = (e: PointerEvent) => { if (!bar.current?.contains(e.target as Node)) setPop(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setPop(null); } };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc, true); };
  }, [pop]);

  const toggle = (p: Exclude<Pop, null>) => setPop((cur) => (cur === p ? null : p));
  const tool = (id: 'pen' | 'eraser', label: string, icon: ReactNode) => (
    <button type="button" className="btn-icon" aria-label={label} aria-pressed={state.tool === id} title={`${label} (Shift+${id === 'pen' ? 'P' : 'E'})`} onClick={() => dispatch({ type: 'setTool', tool: id })}>{icon}</button>
  );

  const widths = (
    <>
      {PEN_WIDTHS.map((w) => (
        <button key={w} type="button" className="btn-icon pen-width" aria-label={`Width ${w}`} aria-pressed={width === w} title={`${w} px`} onClick={() => update({ penWidth: w })}>
          <span className="pen-dot" style={{ width: dotSize(w), height: dotSize(w) }} />
        </button>
      ))}
    </>
  );
  const slider = (
    <label className="pen-slider">
      <input type="range" aria-label="Pen width" min={PEN_MIN} max={PEN_MAX} step={0.5} value={width} onChange={(e) => update({ penWidth: Number(e.target.value) })} />
      <span className="num">{width} px</span>
    </label>
  );

  const custom = !SWATCHES.some((s) => s.hex === color.toLowerCase()) && color !== INK;
  const swatches = (
    <div role="group" aria-label="Pen colour" className={phone ? 'pen-swatches pen-pop-body' : 'pen-swatches'}>
      <button type="button" className="pen-swatch" aria-label="Ink" aria-pressed={color === INK} title="Ink (follows the theme)" onClick={() => update({ penColor: INK })}>
        <span style={{ background: INK }} />
      </button>
      {SWATCHES.map((s) => (
        <button key={s.hex} type="button" className="pen-swatch" aria-label={s.name} aria-pressed={color.toLowerCase() === s.hex} title={s.name} onClick={() => update({ penColor: s.hex })}>
          <span style={{ background: s.hex }} />
        </button>
      ))}
      <label className="pen-swatch" title="Custom colour" data-on={custom || undefined}>
        <span className="pen-custom" style={custom ? { background: color } : undefined}>{!custom && <Pipette size={12} aria-hidden />}</span>
        <input type="color" aria-label="Custom colour" value={/^#[0-9a-f]{6}$/i.test(color) ? color : '#18181b'} onChange={(e) => update({ penColor: e.target.value })} />
      </label>
    </div>
  );

  return (
    <div ref={bar} className={'pen-bar' + (phone ? ' pen-bar-phone' : '')} role="toolbar" aria-label="Pen options">
      {tool('pen', 'Pen', <PenLine size={18} aria-hidden />)}
      {tool('eraser', 'Eraser', <Eraser size={18} aria-hidden />)}
      <div className="divider hdivider" role="separator" />
      {phone ? (
        <>
          <button type="button" className="btn-icon" aria-label="Width" aria-expanded={pop === 'width'} title="Width" onClick={() => toggle('width')}>
            <span className="pen-dot" style={{ width: dotSize(width), height: dotSize(width) }} />
          </button>
          <button type="button" className="btn-icon" aria-label="Colour" aria-expanded={pop === 'color'} title="Colour" onClick={() => toggle('color')}>
            <span className="pen-chip" style={{ background: color }} />
          </button>
        </>
      ) : (
        <>
          {widths}
          <button type="button" className="btn-icon" aria-label="Width slider" aria-expanded={pop === 'width'} title="Width slider" onClick={() => toggle('width')}>
            <SlidersHorizontal size={16} aria-hidden />
          </button>
          <div className="divider hdivider" role="separator" />
          {swatches}
        </>
      )}
      <div className="divider hdivider" role="separator" />
      <button type="button" className="btn-icon" aria-label="Undo stroke" title="Undo (Ctrl+Z)" disabled={!state.past.length} onClick={() => dispatch({ type: 'undo' })}><Undo2 size={18} aria-hidden /></button>
      <button type="button" className="btn-icon" aria-label="Redo stroke" title="Redo (Ctrl+Y)" disabled={!state.future.length} onClick={() => dispatch({ type: 'redo' })}><Redo2 size={18} aria-hidden /></button>
      <button type="button" className="btn-icon" aria-label="Clear drawing" aria-expanded={pop === 'clear'} title="Clear drawing" disabled={!hasStrokes} onClick={() => toggle('clear')}><Trash2 size={18} aria-hidden /></button>

      {pop === 'width' && (
        <div className="pen-pop" role="group" aria-label="Pen width">
          {phone && <div className="pen-pop-row">{widths}</div>}
          {slider}
        </div>
      )}
      {pop === 'color' && phone && <div className="pen-pop">{swatches}</div>}
      {pop === 'clear' && (
        <div className="pen-pop pen-confirm" role="alertdialog" aria-label="Clear drawing">
          <span>Remove all pen strokes?</span>
          <button type="button" className="btn" onClick={() => { dispatch({ type: 'clearStrokes' }); setPop(null); }}>Remove strokes</button>
          <button type="button" className="btn" onClick={() => setPop(null)}>Cancel</button>
        </div>
      )}
    </div>
  );
}
