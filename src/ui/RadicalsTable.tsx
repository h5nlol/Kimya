import { Dialog } from './Dialog';
import { FragTile } from './FragTile';
import { RADICALS } from '../chem/fragments';
import type { Template } from '../types';

/** ChemSketch Table of Radicals (F6): pick a radical, then click an atom to attach it. */
export function RadicalsTable({ onPick, onClose, phone }: { onPick: (t: Template) => void; onClose: () => void; phone?: boolean }) {
  return (
    <Dialog title="Table of Radicals" onClose={onClose} phone={phone} grid>
      <p className="props-note tile-note">Pick a radical, then click an atom to attach it.</p>
      <div className="tile-grid" role="group" aria-label="Radicals">
        {RADICALS.map((d) => <FragTile key={d.name} def={d} onPick={onPick} label />)}
      </div>
    </Dialog>
  );
}
