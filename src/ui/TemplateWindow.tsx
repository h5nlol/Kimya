import { useState } from 'react';
import { Dialog } from './Dialog';
import { FragTile } from './FragTile';
import { TEMPLATE_GROUPS } from '../chem/fragments';
import type { Template } from '../types';

/** ChemSketch Template Window (F5): group tabs + a grid of structure thumbnails. */
export function TemplateWindow({ onPick, onClose, phone }: { onPick: (t: Template) => void; onClose: () => void; phone?: boolean }) {
  const [i, setI] = useState(0);
  const g = TEMPLATE_GROUPS[Math.min(i, TEMPLATE_GROUPS.length - 1)];
  return (
    <Dialog title="Template Window" onClose={onClose} phone={phone} grid>
      {TEMPLATE_GROUPS.length > 1 && (
        <div className="tabs" role="tablist" aria-label="Template groups">
          {TEMPLATE_GROUPS.map((t, k) => (
            <button key={t.group} type="button" role="tab" className="tab" aria-selected={k === i} onClick={() => setI(k)}>{t.group}</button>
          ))}
        </div>
      )}
      {g ? (
        <div className="tile-grid" role="tabpanel" aria-label={g.group}>
          {g.items.map((d) => <FragTile key={d.name} def={d} onPick={onPick} />)}
        </div>
      ) : (
        <p className="muted">No templates.</p>
      )}
    </Dialog>
  );
}
