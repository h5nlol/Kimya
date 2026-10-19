import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Dispatch } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { Action, BondStereo, ContextTarget, Doc } from '../types';
import { withAtomColor } from '../chem/colors';
import { bringToFront, deleteObjects, sendToBack, setStereo } from '../chem/model';
import { liveEditText } from '../sketcher/Canvas';
import { ColorSwatches } from './AtomSection';
import { elColor } from './tools';
import { useDialog } from './useDialog';

const QUICK = ['C', 'N', 'O', 'S', 'F', 'Cl', 'Br'];
const STEREOS: [BondStereo, string][] = [['none', 'Plain'], ['up', 'Wedge'], ['down', 'Hash']];
const ORDERS: [1 | 2 | 3, string][] = [[1, 'Single'], [2, 'Double'], [3, 'Triple']];

type Props = {
  target: ContextTarget; doc: Doc; dispatch: Dispatch<Action>; onClose: () => void; phone: boolean;
  /** Selected atom ids: when the target atom is among them, Color applies to all of them. */
  selection?: number[];
};

/** Right-click (desktop) / long-press (phone) menu for an atom or bond. */
export function ContextMenu({ target, doc, dispatch, onClose, phone, selection }: Props) {
  const [colorOpen, setColorOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: target.clientX, top: target.clientY });
  useDialog(ref, onClose);

  useLayoutEffect(() => {
    if (phone || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    setPos({
      left: Math.max(4, Math.min(target.clientX, window.innerWidth - r.width - 4)),
      top: Math.max(4, Math.min(target.clientY, window.innerHeight - r.height - 4)),
    });
  }, [phone, target]);

  useEffect(() => {
    if (phone) return;
    const down = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    document.addEventListener('pointerdown', down);
    window.addEventListener('blur', onClose);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('pointerdown', down);
      window.removeEventListener('blur', onClose);
      window.removeEventListener('resize', onClose);
    };
  }, [phone, onClose]);

  const run = (a: Action) => { dispatch(a); onClose(); };
  const object = doc.objects?.find((o) => o.id === target.id);
  const atom = !object && target.kind === 'atom' ? doc.atoms.find((a) => a.id === target.id) : undefined;
  const bond = !object && target.kind === 'bond' ? doc.bonds.find((b) => b.id === target.id) : undefined;
  const colorIds = selection?.includes(target.id) ? selection : [target.id];
  const setColor = (hex: string | undefined) => {
    const next = withAtomColor(doc, colorIds, hex);
    if (next !== doc) dispatch({ type: 'commit', doc: next });
    onClose();
  };
  const del: Action = { type: 'deleteItem', kind: target.kind, id: target.id };

  const menuLabel = object ? (object.kind === 'text' ? 'Text' : 'Picture') : target.kind === 'atom' ? 'Atom' : 'Bond';
  const menu = (
    <div className="menu-list" role="menu" aria-label={menuLabel}>
      {object ? (
        <>
          {object.kind === 'text' && (
            <button
              type="button"
              role="menuitem"
              className="menu-item"
              onClick={() => {
                onClose();
                liveEditText.start?.(object.id);
              }}
            >
              Edit text
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            onClick={() => run({ type: 'commit', doc: bringToFront(doc, [object.id]) })}
          >
            Bring to Front
          </button>
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            onClick={() => run({ type: 'commit', doc: sendToBack(doc, [object.id]) })}
          >
            Send to Back
          </button>
          <div className="menu-sep" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="menu-item danger"
            onClick={() => run({ type: 'commit', doc: deleteObjects(doc, [object.id]), selection: { atoms: [], bonds: [], objects: [] } })}
          >
            Delete
          </button>
        </>
      ) : target.kind === 'atom' ? (
        <>
          <div className="ctx-els" role="group" aria-label="Element">
            {QUICK.map((el) => (
              <button
                key={el} type="button" className="el-btn" aria-pressed={atom?.el === el} aria-label={`Set element ${el}`} style={{ color: elColor(el) }}
                onClick={() => run({ type: 'setAtomElement', id: target.id, el })}
              >{el}</button>
            ))}
          </div>
          <div className="menu-sep" role="separator" />
          <button type="button" role="menuitem" className="menu-item" onClick={() => run({ type: 'changeCharge', id: target.id, delta: 1 })}>Charge +</button>
          <button type="button" role="menuitem" className="menu-item" onClick={() => run({ type: 'changeCharge', id: target.id, delta: -1 })}>Charge {'–'}</button>
          <button type="button" role="menuitem" className="menu-item" aria-haspopup="menu" aria-expanded={colorOpen} onClick={() => setColorOpen((o) => !o)}>
            <span className="label">Color</span>{colorOpen ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
          </button>
          {colorOpen && <ColorSwatches value={atom?.color} onPick={setColor} phone={phone} canReset={doc.atoms.some((a) => colorIds.includes(a.id) && !!a.color)} />}
        </>
      ) : (
        <>
          {ORDERS.map(([order, label]) => (
            <button
              key={order} type="button" role="menuitemradio" aria-checked={bond?.order === order} className="menu-item"
              onClick={() => run({ type: 'setBondOrder', id: target.id, order })}
            >{label}</button>
          ))}
          <div className="menu-sep" role="separator" />
          {STEREOS.map(([st, label]) => (
            <button
              key={st} type="button" role="menuitemradio" aria-checked={(bond?.stereo ?? 'none') === st} className="menu-item"
              onClick={() => run({ type: 'commit', doc: setStereo(doc, target.id, st) })}
            >{label}</button>
          ))}
        </>
      )}
      {!object && <div className="menu-sep" role="separator" />}
      {!object && <button type="button" role="menuitem" className="menu-item danger" onClick={() => run(del)}>Delete</button>}
    </div>
  );

  if (phone) {
    const title = object ? (object.kind === 'text' ? 'Text' : 'Picture') : target.kind === 'atom' ? `Atom ${atom?.el ?? ''}` : 'Bond';
    return (
      <div className="ctx-sheet-backdrop phone" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <div className="ctx-sheet" ref={ref} tabIndex={-1}>
          <div className="ctx-title">{title}</div>
          {menu}
        </div>
      </div>
    );
  }
  return <div className="ctx" ref={ref} tabIndex={-1} style={pos}>{menu}</div>;
}
