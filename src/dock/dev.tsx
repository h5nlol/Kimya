// Dev-only testbench for the docking panel (served at /dock-dev by the dev server; never part of the build).
// ?src=cif loads mmCIF from RCSB (the real in-app path); default is the bundled PDB 1HSG (offline, deterministic).
// Playwright reads window.__dock: { ready, result, box, pose }.
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../theme.css';
import type { Doc } from '../types';
import { smilesToDoc } from '../chem/rdkit';
import { DockPanel } from './DockPanel';
import { PDB_1HSG } from './fixtures/1hsg';
import type { DockingAtom, DockingBox, DockingPose, DockResult } from './types';

// Indinavir (MK1), CACTVS canonical SMILES from the wwPDB chemical component dictionary
export const INDINAVIR = 'CC(C)(C)NC(=O)[C@@H]1CN(CCN1C[C@@H](O)C[C@@H](Cc2ccccc2)C(=O)N[C@@H]3[C@H](O)Cc4ccccc34)Cc5cccnc5';

declare global {
  interface Window {
    __dock?: { ready: boolean; result: DockResult | null; box: DockingBox | null; pose: DockingPose | null; shown: number; error?: string };
  }
}

function Dev() {
  const params = new URLSearchParams(location.search);
  const [doc, setDoc] = useState<Doc>({ atoms: [], bonds: [], nextId: 1 });
  const [text, setText] = useState<string | null>(null);
  const [shown, setShown] = useState<DockingAtom[]>([]);
  window.__dock ??= { ready: false, result: null, box: null, pose: null, shown: 0 };

  useEffect(() => {
    smilesToDoc(params.get('smiles') ?? INDINAVIR).then(({ doc: d }) => setDoc(d));
    if (params.get('src') === 'cif') {
      fetch('https://files.rcsb.org/download/1HSG.cif').then((r) => r.text()).then(setText, (e) => { window.__dock!.error = String(e); });
    } else setText(PDB_1HSG);
  }, []);
  useEffect(() => { window.__dock!.ready = !!text && doc.atoms.length > 0; }, [text, doc]);

  return (
    <div style={{ display: 'flex', height: '100dvh', background: 'var(--bg)', color: 'var(--text)' }}>
      <div style={{ flex: 1, padding: 16, fontSize: 13 }}>
        <h2 style={{ margin: 0, fontSize: 16 }}>Docking testbench: 1HSG + indinavir</h2>
        <p className="muted">{doc.atoms.length} drawn atoms. Pose atoms shown: {shown.length}.</p>
      </div>
      <div style={{ width: 320, overflowY: 'auto', borderLeft: '1px solid var(--border)' }}>
        <DockPanel
          doc={doc}
          structure={text ? { text, format: params.get('src') === 'cif' ? 'cif' : 'pdb' } : null}
          coCrystalLigand="MK1"
          pdbId="1HSG"
          phone={params.get('phone') === '1' ? true : undefined}
          seed={params.has('seed') ? Number(params.get('seed')) : undefined}
          onSelectPose={(p) => { window.__dock!.pose = p; setShown(p?.atoms ?? []); }}
          onShowEntry={(a) => { window.__dock!.shown++; setShown(a); }}
          onBoxChange={(b) => { window.__dock!.box = b; }}
          onResult={(r) => { window.__dock!.result = r; }}
        />
      </div>
    </div>
  );
}

const root = document.getElementById('root')!;
createRoot(root).render(<Dev />);
