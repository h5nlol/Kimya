import type { Dispatch } from 'react';
import { AlignCenter, AlignLeft, AlignRight, Bold, Minus, Plus } from 'lucide-react';
import type { Action, AppState } from '../types';
import { updateText } from '../chem/model';
import { ColorSwatches } from './AtomSection';
import { useMedia } from './useMedia';

export function TextSection({ state, dispatch }: { state: AppState; dispatch: Dispatch<Action> }) {
  const phone = useMedia('(max-width: 767px)');
  const selObjs = state.selection.objects ?? [];
  if (selObjs.length !== 1 || state.selection.atoms.length > 0) return null;
  const obj = state.doc.objects?.find((o) => o.id === selObjs[0]);
  if (!obj || obj.kind !== 'text') return null;

  const update = (patch: Parameters<typeof updateText>[2]) => {
    const next = updateText(state.doc, obj.id, patch);
    if (next !== state.doc) dispatch({ type: 'commit', doc: next });
  };

  const setFontSize = (fs: number) => {
    const clamped = Math.min(200, Math.max(6, Math.round(fs)));
    update({ fontSize: clamped });
  };

  const align = obj.align ?? 'left';

  return (
    <section className="prop-sec text-sec" aria-label="Text properties">
      <h3>Text</h3>
      <dl className="prop-list">
      <div className="prop-row text-prop-row">
        <dt>Font size</dt>
        <dd className="font-size-control">
          <button
            type="button"
            className="btn-icon stepper-btn"
            aria-label="Decrease font size"
            disabled={obj.fontSize <= 6}
            onClick={() => setFontSize(obj.fontSize - 1)}
          >
            <Minus size={14} aria-hidden />
          </button>
          <input
            type="number"
            className="font-size-input num"
            aria-label="Font size in pixels"
            min={6}
            max={200}
            value={obj.fontSize}
            onChange={(e) => {
              const val = Number(e.target.value);
              if (!Number.isNaN(val)) setFontSize(val);
            }}
          />
          <button
            type="button"
            className="btn-icon stepper-btn"
            aria-label="Increase font size"
            disabled={obj.fontSize >= 200}
            onClick={() => setFontSize(obj.fontSize + 1)}
          >
            <Plus size={14} aria-hidden />
          </button>
          <span className="unit">px</span>
        </dd>
      </div>

      <div className="prop-row text-prop-row">
        <dt>Style</dt>
        <dd className="text-style-actions">
          <button
            type="button"
            className={`btn-icon style-toggle-btn${obj.bold ? ' active' : ''}`}
            aria-label="Bold"
            aria-pressed={!!obj.bold}
            title="Bold"
            onClick={() => update({ bold: !obj.bold })}
          >
            <Bold size={16} aria-hidden />
          </button>
          <div className="btn-group text-align-group" role="group" aria-label="Text alignment">
            <button
              type="button"
              className={`btn-icon align-btn${align === 'left' ? ' active' : ''}`}
              aria-label="Align left"
              aria-pressed={align === 'left'}
              title="Align left"
              onClick={() => update({ align: 'left' })}
            >
              <AlignLeft size={16} aria-hidden />
            </button>
            <button
              type="button"
              className={`btn-icon align-btn${align === 'center' ? ' active' : ''}`}
              aria-label="Align center"
              aria-pressed={align === 'center'}
              title="Align center"
              onClick={() => update({ align: 'center' })}
            >
              <AlignCenter size={16} aria-hidden />
            </button>
            <button
              type="button"
              className={`btn-icon align-btn${align === 'right' ? ' active' : ''}`}
              aria-label="Align right"
              aria-pressed={align === 'right'}
              title="Align right"
              onClick={() => update({ align: 'right' })}
            >
              <AlignRight size={16} aria-hidden />
            </button>
          </div>
        </dd>
      </div>
      </dl>

      <h3 style={{ marginTop: 6 }}>Colour</h3>
      <ColorSwatches value={obj.color} onPick={(hex) => update({ color: hex })} phone={phone} canReset={!!obj.color} />
    </section>
  );
}
