import { Fragment } from 'react';
import { ExternalLink, Loader2, PenTool, X } from 'lucide-react';
import { fmtResolution } from './rcsb';
import type { EntryRow, Ligand, PolymerEntity } from './rcsb';

export type DrawMsg = { ok: boolean; text: string };

type Props = {
  row: EntryRow;
  phone: boolean;
  onClose: () => void;
  /** Ligand row clicked: focus it in 3D. */
  onFocusLigand: (compId: string, name?: string) => void;
  onDraw2D: (compId: string) => Promise<void>;
  /** Phone only: the 2D canvas sits under the full-screen 3D sheet, so offer a way back to it. */
  onShow2D: () => void;
  drawingId: string | null;
  drawMsg: DrawMsg | null;
};

/** Molecular formula ("C36 H47 N5 O4") with subscript numbers. */
function ChemFormula({ formula }: { formula: string }) {
  return (
    <span dir="ltr" className="formula">
      {formula.split(/(\d+)/).map((part, i) => (i % 2 ? <sub key={i}>{part}</sub> : <Fragment key={i}>{part}</Fragment>))}
    </span>
  );
}

/** RCSB entry facts from the Data API: title, organism, method, resolution, date, polymer entities, ligands. Sits in the side column next to Mol*. */
export function ProteinInfoCard({ row, phone, onClose, onFocusLigand, onDraw2D, onShow2D, drawingId, drawMsg }: Props) {
  const facts = [
    { label: 'Organism', val: row.organisms.join(', ') || '—' },
    { label: 'Method', val: row.method || '—' },
    { label: 'Resolution', val: fmtResolution(row.resolution) },
    { label: 'Deposited', val: row.depositDate ?? '—' },
  ];

  return (
    <section className="prot-info-card" aria-label={`Structure information for ${row.id}`}>
      <div className="prot-info-head">
        <span className="prot-info-id">{row.id}</span>
        <button type="button" className="btn-icon" aria-label="Close info" title="Close" onClick={onClose}>
          <X size={16} aria-hidden />
        </button>
      </div>
      <div className="prot-info-body">
        <div className="prot-info-title">{row.title}</div>

        <dl className="prot-info-facts">
          {facts.map((p) => (
            <Fragment key={p.label}>
              <dt>{p.label}</dt>
              <dd>{p.val}</dd>
            </Fragment>
          ))}
        </dl>

        {row.polymers.length > 0 && (
          <div className="prot-info-sec">
            <h4 className="prot-info-sec-title">Polymer entities ({row.polymers.length})</h4>
            <ul className="prot-info-polymers">
              {row.polymers.map((p: PolymerEntity, i: number) => (
                <li key={i} className="prot-info-poly-item">
                  <span className="prot-poly-desc">{p.description}</span>
                  <span className="prot-poly-meta">
                    Chain{p.chains.length === 1 ? '' : 's'} {p.chains.join(', ') || '—'}{p.length != null ? ` · ${p.length} aa` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="prot-info-sec">
          <h4 className="prot-info-sec-title">Ligands ({row.ligands.length})</h4>
          {row.ligands.length === 0 ? (
            <span className="prot-info-empty">No small-molecule ligands in this entry.</span>
          ) : (
            <ul className="prot-info-ligands">
              {row.ligands.map((l: Ligand) => (
                <li key={l.id} className="prot-info-ligand">
                  <button type="button" className="prot-lig-focus" onClick={() => onFocusLigand(l.id, l.name)} title={`Focus ${l.id} in 3D`}>
                    <span className="prot-lig-id"><b>{l.id}</b>{l.formula ? <> · <ChemFormula formula={l.formula} /></> : null}</span>
                    <span className="prot-lig-name">{l.name}</span>
                  </button>
                  <div className="prot-info-actions">
                    <button type="button" className="btn" disabled={drawingId === l.id} onClick={() => void onDraw2D(l.id)} title={`Insert ${l.id} into the 2D canvas`}>
                      {drawingId === l.id ? <Loader2 size={14} aria-hidden /> : <PenTool size={14} aria-hidden />}
                      {drawingId === l.id ? 'Fetching…' : 'Draw in 2D'}
                    </button>
                    <a className="prot-info-link" href={`https://www.rcsb.org/ligand/${encodeURIComponent(l.id)}`} target="_blank" rel="noopener noreferrer" title={`${l.id} on rcsb.org`}>
                      rcsb.org <ExternalLink size={12} aria-hidden />
                    </a>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {drawMsg && (
            <p className={'prot-draw-msg' + (drawMsg.ok ? '' : ' err')} role="status">
              {drawMsg.text}
              {drawMsg.ok && phone && <button type="button" className="btn" onClick={onShow2D}>Show in 2D</button>}
            </p>
          )}
        </div>

        <a className="prot-info-link prot-info-footer" href={`https://www.rcsb.org/structure/${row.id}`} target="_blank" rel="noopener noreferrer">
          Open {row.id} on rcsb.org <ExternalLink size={12} aria-hidden />
        </a>
      </div>
    </section>
  );
}
