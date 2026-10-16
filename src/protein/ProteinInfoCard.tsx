import { Fragment } from 'react';
import { ExternalLink, Eye, Loader2, PenTool, X } from 'lucide-react';
import type { EntryRow, Ligand, PolymerEntity } from './rcsb';

type Props = {
  row: EntryRow;
  phone: boolean;
  onClose: () => void;
  onFocusLigand: (compId: string, name?: string) => void;
  onDraw2D: (compId: string) => Promise<void>;
  drawingId: string | null;
  drawErr: string | null;
};

/** Molecular formula with subscript numbers. */
function ChemFormula({ formula }: { formula: string }) {
  return (
    <span dir="ltr" className="formula">
      {formula.split(/(\d+)/).map((part, i) => (i % 2 ? <sub key={i}>{part}</sub> : <Fragment key={i}>{part}</Fragment>))}
    </span>
  );
}

export function ProteinInfoCard({ row, phone: _phone, onClose, onFocusLigand, onDraw2D, drawingId, drawErr }: Props) {
  const parts = [
    { label: 'Organism', val: row.organisms.join(', ') || '—' },
    { label: 'Method', val: row.method || '—' },
    { label: 'Resolution', val: row.resolution != null ? `${row.resolution} Å` : '—' },
    { label: 'Deposited', val: row.depositDate ?? '—' },
  ];

  return (
    <aside className="prot-info-card" aria-label={`Structure information for ${row.id}`}>
      <div className="prot-info-head">
        <span className="prot-info-id">{row.id}</span>
        <button type="button" className="btn-icon" aria-label="Close info card" title="Close" onClick={onClose}>
          <X size={16} aria-hidden />
        </button>
      </div>
      <div className="prot-info-body">
        <div className="prot-info-title">{row.title}</div>

        <div className="prot-info-sec">
          <div className="prot-info-sec-title">Experimental Facts</div>
          <dl className="prot-info-facts">
            {parts.map((p) => (
              <Fragment key={p.label}>
                <dt>{p.label}</dt>
                <dd>{p.val}</dd>
              </Fragment>
            ))}
          </dl>
        </div>

        {row.polymers.length > 0 && (
          <div className="prot-info-sec">
            <div className="prot-info-sec-title">Polymer Entities ({row.polymers.length})</div>
            <ul className="prot-info-polymers">
              {row.polymers.map((p: PolymerEntity, i: number) => (
                <li key={i} className="prot-info-poly-item">
                  <span className="prot-poly-desc">{p.description}</span>
                  <span className="prot-poly-meta muted">
                    Chains: {p.chains.join(', ') || '—'}{p.length != null ? ` · ${p.length} aa` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="prot-info-sec">
          <div className="prot-info-sec-title">Ligands ({row.ligands.length})</div>
          {row.ligands.length === 0 ? (
            <span className="muted prot-info-empty">No small-molecule ligands in this entry.</span>
          ) : (
            <div className="prot-info-ligands">
              {row.ligands.map((l: Ligand) => (
                <div key={l.id} className="prot-info-ligand">
                  <div className="prot-info-ligand-head">
                    <span className="prot-lig-id"><b>{l.id}</b>{l.formula ? <> · <ChemFormula formula={l.formula} /></> : ''}</span>
                    <a
                      href={`https://www.rcsb.org/ligand/${encodeURIComponent(l.id)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="prot-info-link"
                      title={`View ${l.id} on rcsb.org`}
                    >
                      rcsb.org <ExternalLink size={12} aria-hidden />
                    </a>
                  </div>
                  <div className="prot-lig-name muted" title={l.name}>{l.name}</div>
                  <div className="prot-info-actions">
                    <button
                      type="button"
                      className="btn"
                      onClick={() => onFocusLigand(l.id, l.name)}
                      title={`Focus ${l.id} in 3D`}
                    >
                      <Eye size={14} aria-hidden /> Focus in 3D
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={drawingId === l.id}
                      onClick={() => void onDraw2D(l.id)}
                      title={`Draw ${l.id} in 2D canvas`}
                    >
                      {drawingId === l.id ? <Loader2 size={14} className="spin" aria-hidden /> : <PenTool size={14} aria-hidden />}
                      {drawingId === l.id ? 'Fetching…' : 'Draw in 2D'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {drawErr && <span className="pane3d-err">{drawErr}</span>}
        </div>

        <div className="prot-info-footer">
          <a
            href={`https://www.rcsb.org/structure/${row.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="prot-info-link"
          >
            Open {row.id} on rcsb.org <ExternalLink size={12} aria-hidden />
          </a>
        </div>
      </div>
    </aside>
  );
}
