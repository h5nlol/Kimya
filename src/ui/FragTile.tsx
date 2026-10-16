import { useEffect, useState } from 'react';
import type { FragDef } from '../chem/fragments';
import { loadFragment } from '../chem/fragments';
import { DocView, fitViewBox } from '../sketcher/DocView';
import type { Template } from '../types';

type Frag = Extract<Template, { kind: 'frag' }>;
type Loaded = { status: 'loading' } | { status: 'error' } | { status: 'ok'; t: Frag };

/** A fragment tile: skeleton while RDKit loads, muted error if it fails, SVG thumbnail + name when ready. */
export function FragTile({ def, onPick, label }: { def: FragDef; onPick: (t: Template) => void; label?: boolean }) {
  const [s, setS] = useState<Loaded>({ status: 'loading' });
  useEffect(() => {
    let live = true;
    setS({ status: 'loading' });
    loadFragment(def).then(
      (t) => { if (live) setS(t.kind === 'frag' ? { status: 'ok', t } : { status: 'error' }); },
      () => { if (live) setS({ status: 'error' }); },
    );
    return () => { live = false; };
  }, [def]);

  return (
    <button
      type="button"
      className={'tile' + (label ? ' tile-label' : '')}
      disabled={s.status !== 'ok'}
      aria-busy={s.status === 'loading'}
      aria-label={def.name}
      title={def.name}
      onClick={() => s.status === 'ok' && onPick(s.t)}
    >
      <span className="tile-thumb">
        {s.status === 'ok' && (
          <svg viewBox={fitViewBox(s.t.doc, 14, 6)} aria-hidden>
            <DocView doc={s.t.doc} scale={14} />
          </svg>
        )}
        {s.status === 'loading' && <span className="tile-skel" />}
        {s.status === 'error' && <span className="tile-err">Unavailable</span>}
      </span>
      <span className="tile-name" dir="ltr">{def.name}</span>
    </button>
  );
}
