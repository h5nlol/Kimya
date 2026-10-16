import { useEffect, useRef, useState } from 'react';
import type { Dispatch } from 'react';
import { Ellipsis } from 'lucide-react';
import type { Action, AppState, Template } from '../types';
import { RINGS } from '../chem/fragments';
import { RingIcon } from './RingIcon';

type Ring = Extract<Template, { kind: 'ring' }>;
type Props = { state: AppState; dispatch: Dispatch<Action> };

const PRIMARY = ['Benzene', 'Cyclohexane', 'Cyclopentane'];

export const ringActive = (state: AppState, r: Ring) =>
  state.tool === 'template' && state.template?.kind === 'ring' && state.template.name === r.name;

export function RingButton({ ring, active, onClick, size = 18 }: { ring: Ring; active: boolean; onClick: () => void; size?: number }) {
  return (
    <button type="button" className="btn-icon" aria-label={ring.name} aria-pressed={active} title={ring.name} onClick={onClick}>
      <RingIcon size={size} sides={ring.size} aromatic={ring.aromatic} aria-hidden />
    </button>
  );
}

/** Phone toolbar: every ring as its own button. */
export function ringButtons({ state, dispatch }: Props, size = 20) {
  return RINGS.map((r) => (
    <RingButton key={r.name} ring={r} size={size} active={ringActive(state, r)} onClick={() => dispatch({ type: 'setTemplate', template: r })} />
  ));
}

/** Desktop "Rings" group: three common rings + a popover with the rest. Renders nothing while RINGS is empty. */
export function RingsGroup({ state, dispatch }: Props) {
  const [pop, setPop] = useState<{ top: number; left: number } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!pop) return;
    const down = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setPop(null);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setPop(null); btn.current?.focus(); }
    };
    document.addEventListener('pointerdown', down);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('keydown', key);
    };
  }, [pop]);

  if (!RINGS.length) return null;
  let primary = RINGS.filter((r) => PRIMARY.includes(r.name));
  if (!primary.length) primary = RINGS.slice(0, 3);
  const rest = RINGS.filter((r) => !primary.includes(r));
  const pick = (r: Ring) => dispatch({ type: 'setTemplate', template: r });

  return (
    <>
      <div className="divider vdivider" role="separator" />
      <div className="ring-group" role="group" aria-label="Rings">
        {primary.map((r) => <RingButton key={r.name} ring={r} active={ringActive(state, r)} onClick={() => pick(r)} />)}
        {rest.length > 0 && (
          <button
            ref={btn}
            type="button"
            className="btn-icon"
            aria-label="More rings"
            title="More rings"
            aria-haspopup="menu"
            aria-expanded={!!pop}
            aria-pressed={rest.some((r) => ringActive(state, r))}
            onClick={() => {
              if (pop) { setPop(null); return; }
              const b = btn.current?.getBoundingClientRect();
              // Open over the canvas: clear both left columns (toolbar + AtomsBar).
              const edge = document.querySelector('.atomsbar')?.getBoundingClientRect().right ?? b?.right ?? 88;
              if (b) setPop({ top: Math.max(8, Math.min(b.top, window.innerHeight - rest.length * 32 - 16)), left: Math.max(edge, b.right) + 4 });
            }}
          >
            <Ellipsis size={18} aria-hidden />
          </button>
        )}
      </div>
      {pop && (
        <div className="ring-pop" ref={wrap} style={{ top: pop.top, left: pop.left }}>
          <div className="menu-list" role="menu" aria-label="More rings">
            {rest.map((r) => (
              <button
                key={r.name}
                type="button"
                role="menuitem"
                className="menu-item"
                aria-current={ringActive(state, r) || undefined}
                onClick={() => { pick(r); setPop(null); }}
              >
                <RingIcon size={18} sides={r.size} aromatic={r.aromatic} aria-hidden />
                <span className="label">{r.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
