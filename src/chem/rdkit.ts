// The ONLY place that touches @rdkit/rdkit. Lazy: nothing loads until getRDKit() is called.
import type { MainModule } from '@rdkit/rdkit';
import type { Doc } from '../types';
import { molblockToDoc } from './molfile';

export type { MainModule, Mol } from '@rdkit/rdkit';

let inst: Promise<MainModule> | null = null;
let loaded: MainModule | null = null;

/** The RDKit module if it has finished loading, else null (for synchronous callers). */
export const rdkitSync = (): MainModule | null => loaded;

export function getRDKit(): Promise<MainModule> {
  inst ??= (async () => {
    const factory = (await import('@rdkit/rdkit')).default as unknown as (o?: unknown) => Promise<MainModule>;
    // browser: Vite serves the wasm as an asset URL; node (vitest): Emscripten finds it next to the .js
    if (typeof window === 'undefined') return factory();
    const wasmUrl = (await import('@rdkit/rdkit/RDKit_minimal.wasm?url')).default;
    return factory({ locateFile: () => wasmUrl });
  })();
  inst.then((m) => { loaded = m; }, () => { inst = null; }); // allow retry after a failed load
  return inst;
}

/**
 * SMILES → Doc (model units, y down, bbox-centred on origin, median bond = BOND_LEN, Kekulé orders).
 * `dummy` = id of the '*' atom (kept in the doc), or null.
 */
export async function smilesToDoc(smiles: string): Promise<{ doc: Doc; dummy: number | null }> {
  const R = await getRDKit();
  const mol = R.get_mol(smiles);
  if (!mol) throw new Error(`Invalid SMILES: ${smiles}`);
  try {
    mol.set_new_coords();
    const doc = molblockToDoc(mol.get_molblock());
    const d = doc.atoms.find((a) => a.el === '*');
    return { doc, dummy: d ? d.id : null };
  } finally {
    mol.delete();
  }
}
